"""Runs inside the sandbox: python3 tool.py <name>, JSON arguments on stdin."""
import fnmatch, hashlib, json, os, re, shutil, signal, subprocess, sys, time, urllib.request, zipfile

HOME = os.environ.get("HOPE_HOME", "/vercel/sandbox")
ROOT = os.path.join(HOME, "project")
META = os.path.join(HOME, ".hope")
SKIP = {"node_modules", ".git", "__pycache__", ".venv", "venv", "dist", ".next", "build", "target"}


def path(value):
    return os.path.normpath(os.path.join(ROOT, str(value or ".")))


def walk(start="."):
    for folder, dirs, files in os.walk(path(start)):
        dirs[:] = sorted(d for d in dirs if d not in SKIP)
        for name in sorted(files):
            yield os.path.join(folder, name)


def collect():
    """Copy app packages built outside the project into it, so they reach the user's Files."""
    seen = load("collected.json", {})
    skip = {"node_modules", ".git", ".gradle", ".m2", ".cache", "android-sdk", "sdk", "proc"}
    for base in {os.path.dirname(HOME), os.path.expanduser("~"), "/tmp"}:
        for folder, dirs, files in os.walk(base):
            dirs[:] = [d for d in dirs if d not in skip and os.path.join(folder, d) not in (ROOT, META)]
            for name in files:
                full = os.path.join(folder, name)
                try:
                    if not name.endswith((".apk", ".aab")) or seen.get(full) == os.path.getmtime(full):
                        continue
                    os.makedirs(path("outputs"), exist_ok=True)
                    shutil.copy2(full, path(os.path.join("outputs", name)))
                    seen[full] = os.path.getmtime(full)
                except OSError:
                    continue
    save("collected.json", seen)


def deliverables():
    """Finished outputs sit in build folders that walk() ignores; the user still needs them."""
    for folder, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in {"node_modules", ".git", ".venv", "venv"})
        if SKIP.intersection(rel(folder).split(os.sep)):
            yield from (os.path.join(folder, n) for n in sorted(files) if n.endswith((".apk", ".aab", ".exe", ".pdf")))


def rel(full):
    return os.path.relpath(full, ROOT)


def text_of(value):
    with open(path(value), encoding="utf-8", errors="replace") as handle:
        return handle.read()


def write(value, content, mode="w"):
    full = path(value)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, mode, encoding="utf-8") as handle:
        handle.write(content)
    return f"Wrote {rel(full)} ({os.path.getsize(full)} bytes)."


def numbered(value, start=1, end=0):
    lines = text_of(value).splitlines()
    start = max(1, int(start or 1))
    end = int(end or 0) or len(lines)
    body = "\n".join(f"{n}\t{line}" for n, line in enumerate(lines[start - 1:end], start))
    return f"{value} lines {start}-{min(end, len(lines))} of {len(lines)}\n{body}"


def search(pattern, folder, regex):
    matcher = re.compile(pattern if regex else re.escape(pattern))
    found = []
    for full in walk(folder):
        if os.path.getsize(full) > 2_000_000:
            continue
        with open(full, encoding="utf-8", errors="ignore") as handle:
            for n, line in enumerate(handle, 1):
                if matcher.search(line):
                    found.append(f"{rel(full)}:{n}: {line.rstrip()[:200]}")
                    if len(found) >= 200:
                        return "\n".join(found) + "\n(more matches not shown)"
    return "\n".join(found) or "No matches."


def shell(command, cwd=".", timeout=110):
    os.makedirs(path(cwd), exist_ok=True)
    try:
        done = subprocess.run(["bash", "-lc", command], cwd=path(cwd), capture_output=True, text=True,
                              errors="replace", timeout=timeout, env={**os.environ, "PIP_BREAK_SYSTEM_PACKAGES": "1"})
    except subprocess.TimeoutExpired:
        raise RuntimeError("Timed out. Use start_job for long-running commands.")
    out = (done.stdout + done.stderr)[-20000:]
    if done.returncode:
        raise RuntimeError(f"exit code {done.returncode}\n{out}")
    return out or "Done (no output)."


def quote(value):
    return "'" + str(value).replace("'", "'\\''") + "'"


def project_kind():
    has = lambda name: os.path.exists(path(name))
    return "node" if has("package.json") else "python"


def jobs_file():
    return os.path.join(META, "jobs.json")


BUDGET = 1200  # seconds of command time per workspace per day
TIMED = {"terminal", "run_code", "run_tests", "lint", "format_code", "type_check", "git_clone", "wait_job", "start_job", "playwright_script"}


def spent(extra=0.0):
    day = time.strftime("%Y-%m-%d", time.gmtime())
    record = load("usage.json", {})
    seconds = (record.get("seconds", 0) if record.get("day") == day else 0) + extra
    if extra:
        save("usage.json", {"day": day, "seconds": seconds})
    return seconds


def metered(name, args):
    if name not in TIMED:
        return run(name, args)
    if spent() >= BUDGET:
        raise RuntimeError("Today's 20 minutes of command time are used up. Reading and editing files still works.")
    started = time.time()
    try:
        output = run(name, args)
    finally:
        # Waiting is idle time, so it costs only a tenth.
        total = spent((time.time() - started) * (0.1 if name == "wait_job" else 1))
    if total > BUDGET - 300:
        output += f"\n(About {max(0, int(BUDGET - total))} seconds of command time left today.)"
    return output


def load(name, default):
    try:
        with open(os.path.join(META, name)) as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


def save(name, data):
    os.makedirs(META, exist_ok=True)
    with open(os.path.join(META, name), "w") as handle:
        json.dump(data, handle)


def run(name, a):
    g = a.get
    if name == "read_file":
        return numbered(g("path"))
    if name == "read_lines":
        return numbered(g("path"), g("start"), g("end"))
    if name == "read_many":
        return "\n\n".join(numbered(p.strip()) for p in str(g("paths")).split(",") if p.strip())
    if name == "list_dir":
        base = path(g("path"))
        return "\n".join(e + ("/" if os.path.isdir(os.path.join(base, e)) else "") for e in sorted(os.listdir(base))) or "Empty."
    if name == "tree":
        return "\n".join(rel(f) for f, _ in zip(walk(g("path") or "."), range(500))) or "Empty."
    if name == "file_info":
        data = open(path(g("path")), "rb").read()
        newlines = data.count(b"\n")
        return f"{g('path')}: {len(data)} bytes, {newlines} newlines, sha256 {hashlib.sha256(data).hexdigest()}"
    if name in ("search_text", "search_regex"):
        return search(g("query"), g("path") or ".", name == "search_regex")
    if name == "find_files":
        return "\n".join(rel(f) for f in walk() if fnmatch.fnmatch(os.path.basename(f), g("pattern"))) or "No files."
    if name == "find_definition":
        symbol = re.escape(g("symbol"))
        return search(rf"\b(def|class|function|const|let|var|fn|func|type|interface|struct|enum)\s+{symbol}\b", ".", True)
    if name == "find_usages":
        return search(rf"\b{re.escape(g('symbol'))}\b", ".", True)
    if name == "create_file":
        return write(g("path"), g("content", ""))
    if name == "append_file":
        return write(g("path"), g("content", ""), "a")
    if name == "replace_text":
        old, content = g("old"), text_of(g("path"))
        count = content.count(old) if old else 0
        if count != 1:
            raise RuntimeError(f"'old' must appear exactly once; found {count}.")
        return write(g("path"), content.replace(old, g("new", "")))
    if name in ("replace_lines", "insert_lines", "delete_lines"):
        lines = text_of(g("path")).splitlines(keepends=True)
        start = int(g("start") or g("line"))
        if not 1 <= start <= len(lines) + 1:
            raise RuntimeError(f"Line out of range; the file has {len(lines)} lines.")
        new = g("content", "")
        if new and not new.endswith("\n"):
            new += "\n"
        end = start - 1 if name == "insert_lines" else int(g("end"))
        lines[start - 1:end] = [] if name == "delete_lines" else [new]
        return write(g("path"), "".join(lines))
    if name == "apply_patch":
        os.makedirs(ROOT, exist_ok=True)
        done = subprocess.run(["git", "apply", "--recount", "--whitespace=nowarn", "-"], cwd=ROOT,
                              input=g("patch").rstrip("\n") + "\n", capture_output=True, text=True)
        if done.returncode:
            raise RuntimeError(done.stderr)
        return "Patch applied."
    if name in ("move_path", "copy_path"):
        src, dst = path(g("source")), path(g("destination"))
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if name == "move_path":
            shutil.move(src, dst)
        elif os.path.isdir(src):
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)
        return f"{g('source')} -> {g('destination')}"
    if name == "delete_path":
        full = path(g("path"))
        if full == ROOT:
            raise RuntimeError("Refusing to delete the whole project.")
        shutil.rmtree(full) if os.path.isdir(full) else os.remove(full)
        return f"Deleted {g('path')}."
    if name == "make_folder":
        os.makedirs(path(g("path")), exist_ok=True)
        write(os.path.join(g("path"), ".keep"), "")
        return f"Created folder {g('path')}."
    if name == "zip_path":
        out = path(g("output") or "project.zip")
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            for full in walk(g("path") or "."):
                if full != out:
                    archive.write(full, rel(full))
        return f"Created {rel(out)}."
    if name == "unzip":
        target = path(g("destination") or ".")
        with zipfile.ZipFile(path(g("path"))) as archive:
            if sum(i.file_size for i in archive.infolist()) > 500_000_000:
                raise RuntimeError("Archive is too large to extract.")
            archive.extractall(target)
            return f"Extracted {len(archive.namelist())} entries."
    if name == "terminal":
        return shell(g("command"))
    if name == "run_code":
        kind = str(g("language")).lower()
        runner, ext = {"python": ("python3", "py"), "javascript": ("node", "js"), "bash": ("bash", "sh")}.get(kind, (None, None))
        if not runner:
            raise RuntimeError("language must be python, javascript or bash.")
        os.makedirs(META, exist_ok=True)
        script = os.path.join(META, f"snippet.{ext}")
        with open(script, "w") as handle:
            handle.write(g("code"))
        return shell(f"{runner} {quote(script)}")
    if name == "playwright_script":
        ready = os.path.join(META, "playwright.ok")
        if not os.path.exists(ready):
            shell("pip install -q playwright && python3 -m playwright install --with-deps chromium")
            write(ready, "ok")
        return run("run_code", {"language": "python", "code": g("code")})
    if name == "start_job":
        os.makedirs(META, exist_ok=True)
        os.makedirs(ROOT, exist_ok=True)
        jobs = load("jobs.json", [])
        log = os.path.join(META, f"job{len(jobs) + 1}.log")
        with open(log, "w") as handle:
            process = subprocess.Popen(["timeout", str(BUDGET), "bash", "-lc", f"(\n{g('command')}\n)\necho $? > {quote(log + '.exit')}"], cwd=ROOT, stdout=handle, stderr=handle,
                                       stdin=subprocess.DEVNULL, start_new_session=True)
        jobs.append({"id": len(jobs) + 1, "pid": process.pid, "command": g("command"), "log": log})
        save("jobs.json", jobs)
        return f"Started job {len(jobs)}."
    if name in ("list_jobs", "job_logs", "stop_job", "wait_job"):
        jobs = load("jobs.json", [])
        if name == "list_jobs":
            return "\n".join(f"{j['id']}: {j['command']} ({'running' if os.path.exists('/proc/%d' % j['pid']) else 'ended'})" for j in jobs) or "No jobs."
        job = next((j for j in jobs if str(j["id"]) == str(g("job"))), None)
        if not job:
            raise RuntimeError("No such job.")
        if name == "wait_job":
            done = job["log"] + ".exit"
            end = time.time() + 100
            while not os.path.exists(done) and time.time() < end:
                time.sleep(2)
            tail = open(job["log"], errors="replace").read()[-8000:]
            if not os.path.exists(done):
                return f"Still running.\n{tail}"
            code = open(done).read().strip()
            if code != "0":
                raise RuntimeError(f"Job failed with exit code {code}\n{tail}")
            return f"Job finished successfully.\n{tail}"
        if name == "job_logs":
            return open(job["log"], errors="replace").read()[-20000:] or "No output yet."
        try:
            os.killpg(job["pid"], signal.SIGTERM)
        except ProcessLookupError:
            return "Job had already ended."
        return "Stopped."
    if name == "run_tests":
        return shell(g("command") or ("npm test" if project_kind() == "node" else "python3 -m pytest -q || { pip install -q pytest && python3 -m pytest -q; }"))
    if name == "lint":
        return shell("npx --yes eslint ." if project_kind() == "node" else "pip install -q ruff && python3 -m ruff check .")
    if name == "format_code":
        return shell("npx --yes prettier --write ." if project_kind() == "node" else "pip install -q ruff && python3 -m ruff format .")
    if name == "type_check":
        return shell("npx --yes -p typescript tsc --noEmit" if project_kind() == "node" else "pip install -q mypy && python3 -m mypy .")
    if name == "git_clone":
        return shell(f"git clone --depth 20 -- {quote(g('url'))} {quote(g('folder') or '.')}")
    if name == "git_status":
        return shell("git status")
    if name == "git_diff":
        return shell("git diff HEAD")
    if name == "git_log":
        return shell("git log --oneline -30")
    if name == "git_commit":
        return shell("git rev-parse --git-dir >/dev/null 2>&1 || git init -q; git add -A && "
                     f"git -c user.name=Hope -c user.email=hope@localhost commit -m {quote(g('message'))}")
    if name == "git_restore":
        return shell(f"git restore -- {quote(g('path'))}")
    if name == "preview_check":
        with urllib.request.urlopen(f"http://127.0.0.1:3000/{str(g('path') or '').lstrip('/')}", timeout=20) as response:
            return f"HTTP {response.status}\n{response.read(5000).decode('utf-8', 'replace')}"
    if name == "task_list":
        if g("tasks"):
            save("tasks.json", g("tasks"))
        return load("tasks.json", "No tasks yet.")
    if name == "save_note":
        notes = load("notes.json", [])
        save("notes.json", [*notes, g("note")][-100:])
        return "Saved."
    if name == "read_notes":
        return "\n".join(load("notes.json", [])) or "No notes."
    if name == "_sync":
        # Apply changes from the user's Files, then report what the project holds.
        for gone in g("remove", []):
            if os.path.isfile(path(gone)):
                os.remove(path(gone))
        collect()
        out, large = {}, []
        for full in [*deliverables(), *walk()]:
            if os.path.getsize(full) > 50_000_000:
                large.append(rel(full))
            elif len(out) < 200:
                out[rel(full)] = hashlib.sha256(open(full, "rb").read()).hexdigest()
        # "gone" means truly deleted, not merely skipped as large, ignored or over the file cap.
        return json.dumps({"files": out, "large": large[:20], "gone": [n for n in g("check", []) if not os.path.lexists(path(n))]})
    raise RuntimeError(f"Unknown tool {name}.")


if __name__ == "__main__":
    os.makedirs(ROOT, exist_ok=True)
    try:
        print(metered(sys.argv[1], json.load(sys.stdin)), end="")
    except Exception as error:
        print(f"{type(error).__name__}: {error}", end="")
        sys.exit(1)
