"""Headless Chromium for the site chat, driven by Playwright.

No setup: the serverless Chromium build is downloaded to the temp folder on
first use (pinned and checksum-verified), then reused while the instance lives.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import ipaddress
import json
import os
import shutil
import socket
import tarfile
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

import httpx

PACK_URL = "https://github.com/Sparticuz/chromium/releases/download/v153.0.0/chromium-v153.0.0-pack.x64.tar"
PACK_SHA256 = "91b9f56d35a2cbb14279a1cbdaf1c86c0faa5fd82315bdd7334ff93bf35f224d"
HOME = Path(tempfile.gettempdir()) / "hope-chromium"
ARGS = [
    "--no-sandbox", "--no-zygote", "--disable-gpu", "--mute-audio", "--no-first-run",
    "--disable-dev-shm-usage", "--use-gl=angle", "--use-angle=swiftshader",
]
_lock = asyncio.Lock()


def _unpack(pack: bytes) -> None:
    import brotli

    staging = HOME.with_name(HOME.name + ".tmp")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    with tarfile.open(fileobj=io.BytesIO(pack)) as outer:
        for member in outer.getmembers():
            name = Path(member.name).name
            if not name.endswith(".br"):
                continue
            target = staging / name[:-3]
            source = outer.extractfile(member)
            decoder = brotli.Decompressor()
            with target.open("wb") as out:
                while chunk := source.read(1 << 20):
                    out.write(decoder.process(chunk))
            if target.suffix == ".tar":
                # al2023.tar holds lib/, fonts.tar holds fonts/, swiftshader sits beside the binary.
                with tarfile.open(target) as inner:
                    inner.extractall(staging, filter="data")
                target.unlink()
    (staging / "chromium").chmod(0o755)
    shutil.rmtree(HOME, ignore_errors=True)
    staging.rename(HOME)


async def _install() -> str:
    binary = HOME / "chromium"
    async with _lock:
        if not binary.exists():
            async with httpx.AsyncClient(timeout=90, follow_redirects=True) as client:
                response = await client.get(PACK_URL)
            response.raise_for_status()
            if hashlib.sha256(response.content).hexdigest() != PACK_SHA256:
                raise ValueError("Chromium download failed its checksum")
            await asyncio.to_thread(_unpack, response.content)
    return str(binary)


_hosts: dict[str, bool] = {}
_playwright = None
_browser = None


async def public_url(url: str) -> bool:
    """Only public http(s) addresses: the model must not reach internal services."""
    parts = urlsplit(url)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return False
    host = parts.hostname
    if host not in _hosts:
        try:
            found = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
            _hosts[host] = all(ipaddress.ip_address(item[4][0]).is_global for item in found)
        except (OSError, ValueError):
            return False
    return _hosts[host]


async def _guard(route) -> None:
    url = route.request.url
    if url.startswith(("data:", "blob:")) or await public_url(url):
        await route.continue_()
    else:
        await route.abort()


async def _launch():
    """One warm browser per server instance, shared by all replies."""
    global _playwright, _browser
    binary = await _install()
    async with _lock:
        if _browser is None or not _browser.is_connected():
            from playwright.async_api import async_playwright

            env = {**os.environ, "HOME": tempfile.gettempdir(), "FONTCONFIG_PATH": str(HOME / "fonts"),
                   "LD_LIBRARY_PATH": f"{HOME / 'lib'}:{os.environ.get('LD_LIBRARY_PATH', '')}"}
            if _playwright is None:
                _playwright = await async_playwright().start()
            _browser = await _playwright.chromium.launch(executable_path=binary, args=ARGS, env=env)
    return _browser


async def warm() -> None:
    try:
        await _launch()
    except Exception:
        pass  # the first real browser call reports the problem


# Visible controls (including clickable divs and canvases) as "label @ x,y", plus image descriptions.
SNAPSHOT = """() => {
  const elements = [];
  for (const e of document.querySelectorAll('body *')) {
    if (elements.length >= 60) break;
    const control = e.matches('button,a,input,select,textarea,canvas,summary,[role=button],[onclick]')
      || (getComputedStyle(e).cursor === 'pointer' && getComputedStyle(e.parentElement).cursor !== 'pointer');
    const r = e.getBoundingClientRect();
    if (!control || !r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
    const label = (e.innerText || e.value || e.placeholder || e.getAttribute('aria-label') || e.title || e.tagName).trim().slice(0, 60);
    elements.push(`${label} @ ${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)}`);
  }
  const images = [...document.images].map((i) => i.alt || i.src.split('/').pop().slice(0, 60)).filter(Boolean).slice(0, 30);
  return { text: document.body.innerText, elements, images };
}"""


async def read(url: str) -> str:
    """Full rendered text of a page, after scripts run and lazy content loads."""
    if not await public_url(url):
        raise PermissionError
    browser = await _launch()
    context = await browser.new_context()
    try:
        await context.route("**/*", _guard)
        page = await context.new_page()
        await page.goto(url, wait_until="domcontentloaded", timeout=15000)
        try:
            await page.wait_for_load_state("networkidle", timeout=2500)
        except Exception:
            pass
        for _ in range(4):
            await page.mouse.wheel(0, 3000)
            await page.wait_for_timeout(150)
        if not await public_url(page.url):
            raise PermissionError
        return (await page.inner_text("body"))[:14000]
    finally:
        await context.close()


class Session:
    """One page that stays open across the tool calls of a single reply."""

    def __init__(self) -> None:
        self.context = None
        self.page = None

    async def _open(self, url: str) -> None:
        if not await public_url(url):
            raise PermissionError
        if self.page is None:
            browser = await _launch()
            self.context = await browser.new_context(viewport={"width": 800, "height": 600})
            await self.context.route("**/*", _guard)
            self.page = await self.context.new_page()
        await self.page.goto(url, wait_until="domcontentloaded", timeout=20000)

    async def _settle(self) -> None:
        try:
            await self.page.wait_for_load_state("networkidle", timeout=1200)
        except Exception:
            pass  # busy pages (games) never go idle

    async def _state(self) -> str:
        data = await self.page.evaluate(SNAPSHOT)
        return json.dumps({"url": self.page.url, "title": await self.page.title(), "text": data["text"][:9000],
                           "elements": data["elements"], "images": data["images"]}, ensure_ascii=False)

    async def _shot(self) -> str:
        image = await self.page.screenshot(type="jpeg", quality=60)
        return "data:image/jpeg;base64," + base64.b64encode(image).decode()

    async def _check(self) -> None:
        if not await public_url(self.page.url):
            await self.page.goto("about:blank")
            raise PermissionError

    async def _act(self, name: str, args: dict) -> tuple[str, str | None]:
        if name == "browser_open":
            await self._open(str(args.get("url", ""))[:2000])
        elif self.page is None:
            raise LookupError
        elif name == "browser_screenshot":
            await self._check()
            return "Screenshot attached (800x600).", await self._shot()
        elif name == "browser_scroll":
            up = str(args.get("direction", "")).lower() == "up"
            await self.page.mouse.wheel(0, -500 if up else 500)
        elif name == "browser_click":
            target = str(args.get("target", ""))[:200].strip()
            x, _, y = target.partition(",")
            if x.strip().isdigit() and y.strip().isdigit():
                await self.page.mouse.click(int(x), int(y))
            else:
                await self.page.get_by_text(target).first.click(timeout=4000)
        elif name == "browser_press":
            for key in str(args.get("keys", "")).split()[:30]:
                await self.page.keyboard.press(key, delay=80)
        elif name == "browser_type":
            await self.page.keyboard.type(str(args.get("text", ""))[:500])
        else:
            raise LookupError
        await self._settle()
        await self._check()
        # Every action comes back with a picture, so the model always sees the result.
        return await self._state(), await self._shot()

    async def run(self, name: str, args: dict) -> tuple[bool, str, str | None]:
        """Returns (ok, text for the model, screenshot data URL or None)."""
        try:
            text, image = await asyncio.wait_for(self._act(name, args), timeout=100)
            return True, text, image
        except PermissionError:
            return False, "Only public web addresses can be opened.", None
        except LookupError:
            return False, "Open a page with browser_open first.", None
        except Exception as exc:  # a browser failure is a failed step, not a broken reply
            return False, f"Browser failed: {type(exc).__name__}.", None

    async def close(self) -> None:
        if self.context is not None:
            try:
                await self.context.close()
            except Exception:
                pass
            self.context = self.page = None
