"""One Linux microVM per chat workspace (Vercel Sandbox), created only when a tool needs it."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import time
from datetime import timedelta
from pathlib import Path

HOME = "/vercel/sandbox"
DAILY_PER_IP = 5  # workspaces with Linux, per visitor per day
DAILY_TOTAL = 40  # and for the whole site, to protect the shared monthly plan
_usage: dict[str, dict] = {}
_live: set[str] = set()
HELPER = Path(__file__).with_name("sandbox_helper.py").read_bytes()
TOOL = f"{HOME}/.hope/tool-{hashlib.sha256(HELPER).hexdigest()[:12]}.py"
STATE = f"{HOME}/.hope/sync.json"


def _name(workspace: str) -> str:
    return "ws-" + hashlib.sha256(workspace.encode()).hexdigest()[:40]


async def allow(workspace: str, ip: str, store) -> str | None:
    """Why this workspace may not use Linux today, or None. The count survives server restarts.

    Only a workspace's first start of the day is written, because storage writes are a limited quota."""
    day = time.strftime("%Y-%m-%d", time.gmtime())
    who = hashlib.sha256(f"{day}:{ip}".encode()).hexdigest()[:16]
    box = _name(workspace)[3:19]
    path = f"quota/{day}.json"
    blob = store._sdk() if hasattr(store, "_sdk") else None
    used = _usage.get(day, {})
    if blob is not None:
        try:
            used = json.loads((await blob.get_blob(path, access="private")).body)
        except Exception:
            pass  # no record yet today, or storage is unavailable: use this server's count
    mine = used.get(who, [])
    if box in mine:
        return None
    if len(mine) >= DAILY_PER_IP:
        return "The daily Linux limit for this visitor is reached. Try again tomorrow."
    if sum(map(len, used.values())) >= DAILY_TOTAL:
        return "The site's daily Linux limit is reached. Try again tomorrow."
    used[who] = [*mine, box]
    _usage.clear()
    _usage[day] = used
    if blob is not None:
        try:
            await blob.put_blob(path, json.dumps(used).encode(), access="private", content_type="application/json",
                                allow_overwrite=True, cache_control_max_age=60)
        except Exception:
            pass
    return None


async def image(path: str, workspace: str, store=None) -> str:
    """A picture from the project as a data URL the model can look at."""
    kinds = {"png": "png", "jpg": "jpeg", "jpeg": "jpeg", "webp": "webp", "gif": "gif"}
    kind = kinds.get(path.rsplit(".", 1)[-1].lower())
    if not kind:
        raise ValueError("Only png, jpg, webp or gif images can be viewed. Convert it first.")
    box = await start(workspace)
    if store is not None:
        await pull(box, store, workspace)
    full = path if path.startswith("/") else f"{HOME}/project/{path}"
    data = await _bytes(box, full)
    if len(data) > 3_000_000:
        raise ValueError("That image is over 3 MB. Make a smaller copy first.")
    return f"data:image/{kind};base64," + base64.b64encode(data).decode()


async def _box(workspace: str):
    from vercel import sandbox

    box, _ = await sandbox.get_or_create_sandbox(
        name=_name(workspace), persistent=True,
        execution_time_limit=timedelta(minutes=10),
        ports=[3000],
        resources=sandbox.SandboxResources(vcpus=1, memory=2048),
        snapshot_expiration=timedelta(days=1),
    )
    _live.add(workspace)
    return box


def is_running(workspace: str) -> bool:
    return workspace in _live


async def start(workspace: str):
    box = await _box(workspace)
    if (await box.run_command("test", ["-e", TOOL])).returncode:
        # The default image's user does not own HOME, so create it once.
        await box.run_command("bash", ["-c", f'sudo mkdir -p {HOME}/.hope {HOME}/project && sudo chown -R "$(id -u):$(id -g)" {HOME}'])
        await box.run_command("tee", [TOOL], input=HELPER, capture_output=True)
    return box


async def _call(box, name: str, args: dict) -> tuple[bool, str]:
    result = await box.run_command("python3", [TOOL, name], input=json.dumps(args).encode(),
                                   kill_after=150, capture_output=True)
    out = result.stdout.decode("utf-8", "replace")
    return result.returncode == 0, out if name == "_sync" else out[-30000:]


async def _bytes(box, path: str) -> bytes:
    result = await box.run_command("cat", ["--", path], capture_output=True)
    if result.returncode:
        raise ValueError(f"Cannot read {path}.")
    return result.stdout


async def pull(box, store, workspace: str) -> dict:
    """Bring the user's Files into the project. Returns {name: [file_id, sha256]}."""
    result = await box.run_command("cat", [STATE], capture_output=True)
    state = json.loads(result.stdout) if result.returncode == 0 else {}
    listed = {item.name: item.file_id for item in await store.list(workspace=workspace)
              if not item.name.startswith(".part/")}
    for name, file_id in listed.items():
        if state.get(name, [None])[0] == file_id:
            continue
        item = await store.get(file_id, None, workspace)
        if item is None:
            continue
        path = f"{HOME}/project/{name}"
        await box.run_command("mkdir", ["-p", path.rsplit("/", 1)[0]])
        await box.run_command("tee", [path], input=item.data, capture_output=True)
        state[name] = [file_id, hashlib.sha256(item.data).hexdigest()]
    gone = [name for name in state if name not in listed]
    await _call(box, "_sync", {"remove": gone})
    for name in gone:
        del state[name]
    return state


async def push(box, store, workspace: str, state: dict) -> list[str]:
    """Copy what the project changed back into the user's Files."""
    ok, output = await _call(box, "_sync", {"check": list(state)})
    if not ok:
        return []
    report = json.loads(output)
    try:
        await _store_changes(box, store, workspace, state, report)
    finally:
        await box.run_command("tee", [STATE], input=json.dumps(state).encode(), capture_output=True)
    return report["large"]


async def _store_changes(box, store, workspace: str, state: dict, report: dict) -> None:
    for name, digest in report["files"].items():
        old = state.get(name)
        if old and old[1] == digest:
            continue
        data = await _bytes(box, f"{HOME}/project/{name}")
        item = await store.add(name, "application/octet-stream", data, workspace)
        if old:
            await store.delete(old[0], workspace)
        state[name] = [item.file_id, digest]
    for name in report["gone"]:
        await store.delete(state.pop(name)[0], workspace)


async def tool(name: str, args: dict, workspace: str, store=None) -> tuple[bool, str]:
    box = await start(workspace)
    if name == "preview_url":
        url = next((route.url for route in box.routes if route.port == 3000), None)
        return bool(url), url or "No preview port on this sandbox."
    if store is None:
        # The sandbox keeps its own persistent project folder; browser Files are separate.
        return await _call(box, name, args)
    state = await pull(box, store, workspace)
    ok, output = await _call(box, name, args)
    try:
        large = await push(box, store, workspace, state)
        if large:
            output += ("\n(Over 50 MB, so NOT in the user's Files: " + ", ".join(large) +
                       ". Offer to upload to a temporary file host and ask first.)")
    except OverflowError as exc:
        output += f"\n(Not all files were copied to Files: {exc})"
    return ok, output


async def destroy(workspace: str) -> None:
    if workspace not in _live or not os.environ.get("VERCEL"):
        return
    _live.discard(workspace)
    box = await _box(workspace)
    _live.discard(workspace)
    await box.destroy()
