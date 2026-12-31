"""One Linux microVM per chat workspace (Vercel Sandbox), created only when a tool needs it."""
from __future__ import annotations

import hashlib
import json
import os
import time
from datetime import timedelta
from pathlib import Path

HOME = "/vercel/sandbox"
DAILY_STARTS_PER_IP = 10
_starts: dict[str, list[float]] = {}  # best effort: resets when the function instance does
_live: set[str] = set()
HELPER = Path(__file__).with_name("sandbox_helper.py").read_bytes()
TOOL = f"{HOME}/.hope/tool-{hashlib.sha256(HELPER).hexdigest()[:12]}.py"
STATE = f"{HOME}/.hope/sync.json"


def _name(workspace: str) -> str:
    return "ws-" + hashlib.sha256(workspace.encode()).hexdigest()[:40]


def allow(workspace: str, ip: str) -> bool:
    if workspace in _live:
        return True
    now = time.time()
    recent = [t for t in _starts.get(ip, []) if now - t < 86400]
    if len(recent) >= DAILY_STARTS_PER_IP:
        return False
    _starts[ip] = [*recent, now]
    return True


async def _box(workspace: str):
    from vercel import sandbox

    box, _ = await sandbox.get_or_create_sandbox(
        name=_name(workspace), persistent=True,
        execution_time_limit=timedelta(minutes=15),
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


async def tool(name: str, args: dict, workspace: str, store) -> tuple[bool, str]:
    box = await start(workspace)
    if name == "preview_url":
        url = next((route.url for route in box.routes if route.port == 3000), None)
        return bool(url), url or "No preview port on this sandbox."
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
