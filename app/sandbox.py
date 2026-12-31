"""One Linux microVM per chat workspace (Vercel Sandbox), created only when a tool needs it."""
from __future__ import annotations

import hashlib
import os
import time
from datetime import timedelta

HOME = "/vercel/sandbox"
DAILY_STARTS_PER_IP = 10
_starts: dict[str, list[float]] = {}  # best effort: resets when the function instance does
_live: set[str] = set()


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
        execution_time_limit=timedelta(minutes=5),
        resources=sandbox.SandboxResources(vcpus=1, memory=2048),
        snapshot_expiration=timedelta(days=1),
    )
    _live.add(workspace)
    return box


async def run(command: str, workspace: str, files) -> tuple[bool, str]:
    box = await _box(workspace)
    if files:
        await box.run_command("mkdir", ["-p", f"{HOME}/files"])
        for item in files:  # copy each attachment in once
            path = f"{HOME}/files/{item.name}"
            if (await box.run_command("test", ["-e", path])).returncode:
                await box.run_command("mkdir", ["-p", path.rsplit("/", 1)[0]])
                await box.run_command("tee", [path], input=item.data, capture_output=True)
    result = await box.run_command(
        "bash", ["-lc", f"cd {HOME} && {{ {command}\n}} 2>&1"], kill_after=120, capture_output=True,
    )
    output = result.stdout.decode("utf-8", "replace")
    return result.returncode == 0, f"exit code {result.returncode}\n{output[-20000:]}"


async def read(path: str, workspace: str) -> bytes:
    box = await _box(workspace)
    result = await box.run_command("bash", ["-c", f'cd {HOME} && head -c 4000001 -- "$0"', path], capture_output=True)
    if result.returncode:
        raise ValueError("That file does not exist in the sandbox.")
    return result.stdout


async def destroy(workspace: str) -> None:
    if workspace not in _live or not os.environ.get("VERCEL"):
        return
    _live.discard(workspace)
    box = await _box(workspace)
    _live.discard(workspace)
    await box.destroy()
