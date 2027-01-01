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


def _font_config() -> str:
    """The pack's own fonts.conf never looks in HOME, which leaves pages with no text."""
    path = HOME / "hope-fonts.conf"
    path.write_text('<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>'
                    f'<dir>{HOME / "fonts"}</dir><cachedir>{HOME / "fonts-cache"}</cachedir>'
                    '<match target="pattern"><edit name="family" mode="append_last"><string>Open Sans</string></edit></match>'
                    '</fontconfig>')
    return str(path)


async def _launch():
    """One warm browser per server instance, shared by all replies."""
    global _playwright, _browser
    binary = await _install()
    async with _lock:
        if _browser is None or not _browser.is_connected():
            from playwright.async_api import async_playwright

            env = {**os.environ, "HOME": tempfile.gettempdir(), "FONTCONFIG_FILE": _font_config(),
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


# Rendered page text and visual metadata complement the attached screenshot.
SNAPSHOT = """() => {
  const clean = (value, limit = 180) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, limit);
  const text = (document.body?.innerText || '').slice(0, 30000);
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,[role=heading]')]
    .map((e) => clean(e.innerText || e.getAttribute('aria-label'), 240)).filter(Boolean).slice(0, 100);
  const tables = [...document.querySelectorAll('table')].slice(0, 20).map((table) =>
    [...table.rows].slice(0, 60).map((row) =>
      [...row.cells].map((cell) => clean(cell.innerText, 180)).join(' | ')
    ).filter(Boolean).join('\\n')
  ).filter(Boolean);
  const elements = [];
  for (const e of document.querySelectorAll('button,a,input,select,textarea,canvas,summary,[role=button],[role=slider],[onclick],[contenteditable=true]')) {
    if (elements.length >= 120) break;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    const label = clean(e.getAttribute('aria-label') || e.title || e.placeholder || e.innerText || e.value || e.tagName, 120);
    const value = clean(e.value || e.getAttribute('aria-valuenow') || '', 80);
    const detail = value && value !== label ? ` = ${value}` : '';
    elements.push(`${label}${detail} @ ${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)}`);
  }
  const images = [...document.images].slice(0, 80).map((i) => ({
    alt: clean(i.alt, 240), title: clean(i.title, 120),
    file: clean((i.currentSrc || i.src || '').split('/').pop().split('?')[0], 120),
    width: i.naturalWidth || Math.round(i.getBoundingClientRect().width),
    height: i.naturalHeight || Math.round(i.getBoundingClientRect().height),
    loaded: Boolean(i.complete && i.naturalWidth),
  }));
  const visuals = [...document.querySelectorAll('svg,canvas')].slice(0, 40).map((e) => ({
    type: e.tagName.toLowerCase(),
    label: clean(e.getAttribute('aria-label') || e.getAttribute('title') || e.querySelector('title')?.textContent, 180),
    width: Math.round(e.getBoundingClientRect().width), height: Math.round(e.getBoundingClientRect().height),
  }));
  return { text, headings, tables, elements, images, visuals };
}"""


async def read(url: str) -> str:
    """Read rendered text, headings, tables and image metadata after scripts and lazy loading."""
    if not await public_url(url):
        raise PermissionError
    browser = await _launch()
    context = await browser.new_context(viewport={"width": 1280, "height": 900})
    try:
        await context.route("**/*", _guard)
        page = await context.new_page()
        await page.goto(url, wait_until="domcontentloaded", timeout=15000)
        try:
            await page.wait_for_load_state("networkidle", timeout=2500)
        except Exception:
            pass
        snapshots = []
        previous_height = 0
        settled_at_bottom = 0
        for _ in range(12):
            snapshot = await page.evaluate(SNAPSHOT)
            current_text = snapshot.get("text", "")
            if current_text:
                snapshots.append(snapshot)
            height = await page.evaluate("document.documentElement.scrollHeight")
            at_bottom = await page.evaluate("window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2")
            if at_bottom and height == previous_height:
                settled_at_bottom += 1
                if settled_at_bottom >= 2:
                    break
            else:
                settled_at_bottom = 0
            previous_height = height
            await page.evaluate("window.scrollBy(0, Math.max(innerHeight * 0.8, 500))")
            await page.wait_for_timeout(200)
        if not await public_url(page.url):
            raise PermissionError
        final = await page.evaluate(SNAPSHOT)
        if not snapshots or snapshots[-1].get("text") != final.get("text"):
            snapshots.append(final)
        collected = {key: [] for key in ("headings", "tables", "elements", "images", "visuals")}
        limits = {"headings": 100, "tables": 40, "elements": 240, "images": 160, "visuals": 80}
        seen = {key: set() for key in collected}
        text_chunks = []
        for item in snapshots:
            value = item.get("text", "")
            if value and not text_chunks:
                text_chunks.append(value)
            elif value and value.startswith(text_chunks[-1]):
                text_chunks[-1] = value
            elif value and not text_chunks[-1].startswith(value):
                text_chunks.append(value)
            for key in collected:
                for entry in item.get(key, []):
                    if len(collected[key]) >= limits[key]:
                        break
                    serialized = json.dumps(entry, ensure_ascii=False, sort_keys=True)
                    if serialized not in seen[key]:
                        seen[key].add(serialized)
                        collected[key].append(entry)
        result = {
            "url": page.url, "title": await page.title(),
            "text": "\n\n[Scrolled page content]\n\n".join(text_chunks)[:30000],
            **collected,
        }
        return json.dumps(result, ensure_ascii=False)
    finally:
        await context.close()


class Session:
    """One page that stays open across the tool calls of a single reply."""

    def __init__(self) -> None:
        self.context = None
        self.page = None
        self.problems: list[str] = []
        self.size = {"width": 1280, "height": 900}

    def _note(self, text: str) -> None:
        if len(self.problems) < 30:
            self.problems.append(text[:300])

    async def _open(self, url: str) -> None:
        if not await public_url(url):
            raise PermissionError
        if self.page is None:
            browser = await _launch()
            self.context = await browser.new_context(viewport=self.size, device_scale_factor=1)
            await self.context.route("**/*", _guard)
            self.page = await self.context.new_page()
            self.page.on("console", lambda m: m.type in ("error", "warning") and self._note(f"console {m.type}: {m.text}"))
            self.page.on("pageerror", lambda e: self._note(f"uncaught: {e}"))
            self.page.on("requestfailed", lambda r: self._note(f"request failed: {r.url}"))
            self.page.on("response", lambda r: r.status >= 400 and self._note(f"HTTP {r.status}: {r.url}"))
        self.problems.clear()
        await self.page.goto(url, wait_until="domcontentloaded", timeout=20000)

    async def _settle(self) -> None:
        try:
            await self.page.wait_for_load_state("networkidle", timeout=1200)
        except Exception:
            pass  # busy pages (games) never go idle

    async def _state(self) -> str:
        data = await self.page.evaluate(SNAPSHOT)
        return json.dumps({"url": self.page.url, "title": await self.page.title(), "console_errors": self.problems,
                           "text": data["text"][:18000], "headings": data["headings"],
                           "tables": data["tables"], "elements": data["elements"],
                           "images": data["images"], "visuals": data["visuals"]}, ensure_ascii=False)

    async def _shot(self) -> str:
        image = await self.page.screenshot(type="jpeg", quality=85)
        return "data:image/jpeg;base64," + base64.b64encode(image).decode()

    async def _check(self) -> None:
        if not await public_url(self.page.url):
            await self.page.goto("about:blank")
            raise PermissionError

    async def _script(self, steps: str) -> str:
        """Run many browser actions in one call, so a task needs no model turn per click."""
        done = []
        for number, line in enumerate([s.strip() for s in steps.splitlines() if s.strip()][:40], 1):
            verb, _, rest = line.partition(" ")
            verb, rest = verb.lower(), rest.strip()
            try:
                if verb == "goto":
                    await self._open(rest[:2000])
                    done.append(f"{number}. {line}")
                    continue
                if self.page is None:
                    raise ValueError("start with: goto <url>")
                x, _, y = rest.partition(",")
                if verb == "click" and x.strip().isdigit() and y.strip().isdigit():
                    await self.page.mouse.click(int(x), int(y))
                elif verb == "click":
                    await self._find(rest).click(timeout=5000)
                elif verb in ("fill", "select"):
                    target, _, value = rest.partition(" = ")
                    field = self._find(target)
                    await (field.fill(value, timeout=5000) if verb == "fill" else field.select_option(value, timeout=5000))
                elif verb == "type":
                    await self.page.keyboard.type(rest[:500])
                elif verb == "press":
                    for key in rest.split()[:30]:
                        await self.page.keyboard.press(key, delay=40)
                elif verb == "wait" and rest.isdigit():
                    await self.page.wait_for_timeout(min(int(rest), 10000))
                elif verb == "wait":
                    await self._find(rest).wait_for(timeout=10000)
                elif verb == "scroll":
                    await self.page.mouse.wheel(0, -600 if rest == "up" else 600)
                elif verb == "text":
                    done.append(f"{number}. " + (await self._find(rest or "body").inner_text(timeout=5000))[:4000])
                    continue
                elif verb == "js":
                    done.append(f"{number}. " + json.dumps(await self.page.evaluate(rest), default=str)[:4000])
                    continue
                else:
                    raise ValueError("unknown action")
                await self._check()
                done.append(f"{number}. {line}")
            except PermissionError:
                raise
            except Exception as exc:
                done.append(f"{number}. FAILED {line}: {str(exc).splitlines()[0][:200] if str(exc) else type(exc).__name__}")
                break
        return "\n".join(done)

    def _find(self, target: str):
        """A CSS/Playwright selector when it looks like one, otherwise visible text."""
        if target.startswith(("#", ".", "[", "css=", "xpath=", "//", "role=", "text=")) or target in ("body", "input", "button", "textarea", "select", "canvas", "form", "h1"):
            return self.page.locator(target).first
        return self.page.get_by_text(target).or_(self.page.get_by_label(target)).or_(self.page.get_by_placeholder(target)).first

    async def _act(self, name: str, args: dict) -> tuple[str, str | None]:
        if name == "browser_open":
            await self._open(str(args.get("url", ""))[:2000])
        elif name == "browser_resize":
            phone = str(args.get("device", "")).lower().startswith(("phone", "mobile"))
            self.size = {"width": 390, "height": 844} if phone else {"width": 1280, "height": 900}
            if self.page is None:
                return f"Viewport set to {self.size}. Open a page next.", None
            await self.page.set_viewport_size(self.size)
        elif name == "browser_run":
            report = await self._script(str(args.get("steps", "")))
            if self.page is None:
                return report, None
            await self._settle()
            await self._check()
            return f"{report}\n\nPage now: {await self._state()}", await self._shot()
        elif self.page is None:
            raise LookupError
        elif name == "browser_screenshot":
            await self._check()
            await self._settle()
            state = await self._state()
            return f"Current page snapshot with screenshot attached: {state}", await self._shot()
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
        elif name == "browser_zoom":
            raw_level = str(args.get("level", "150"))[:16].strip().removesuffix("%").strip()
            try:
                level = float(raw_level)
            except ValueError as exc:
                raise ValueError("Zoom level must be a percentage from 80 to 250.") from exc
            if not 80 <= level <= 250:
                raise ValueError("Zoom level must be a percentage from 80 to 250.")
            await self.page.evaluate("(value) => { document.documentElement.style.zoom = `${value}%`; }", level)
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
