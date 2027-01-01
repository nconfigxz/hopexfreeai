"""Schemas for the sandbox coding tools. Required arguments first; names ending in ? are optional."""
from __future__ import annotations

import re

_SPECS = {
    "read_file": ("Read a whole file with line numbers", "path"),
    "read_lines": ("Read a line range", "path start end"),
    "read_many": ("Read several files (comma separated)", "paths"),
    "list_dir": ("List a folder", "path?"),
    "tree": ("List all project files", "path?"),
    "file_info": ("Size and hash of a file", "path"),
    "search_text": ("Search files for literal text", "query path?"),
    "search_regex": ("Search files with a regex", "query path?"),
    "find_files": ("Find files by glob pattern", "pattern"),
    "find_definition": ("Find where a symbol is defined", "symbol"),
    "find_usages": ("Find where a symbol is used", "symbol"),
    "create_file": ("Create or overwrite a file", "path content"),
    "append_file": ("Append to a file", "path content"),
    "replace_text": ("Replace text that appears exactly once", "path old new"),
    "replace_lines": ("Replace a line range", "path start end content"),
    "insert_lines": ("Insert before a line", "path line content"),
    "delete_lines": ("Delete a line range", "path start end"),
    "apply_patch": ("Apply a unified diff", "patch"),
    "move_path": ("Move or rename", "source destination"),
    "copy_path": ("Copy a file or folder", "source destination"),
    "delete_path": ("Delete a file or folder", "path"),
    "make_folder": ("Create a folder", "path"),
    "zip_path": ("Zip a folder", "path? output?"),
    "unzip": ("Extract a zip", "path destination?"),
    "terminal": ("Run a bash command in the project folder (internet on, sudo available)", "command"),
    "run_code": ("Run a python, javascript or bash snippet", "language code"),
    "start_job": ("Start a background command, such as a server on port 3000", "command"),
    "list_jobs": ("List background jobs", ""),
    "job_logs": ("Read a job's output", "job"),
    "wait_job": ("Wait up to 100 seconds for a job to finish; call again if it is still running", "job"),
    "playwright_script": ("Run a full Python Playwright script in Linux (installed on first use); save screenshots in the project, then view_image them", "code"),
    "view_image": ("Look at an image file (png, jpg, webp, gif), such as a chart, render or screenshot", "path"),
    "stop_job": ("Stop a job", "job"),
    "run_tests": ("Run the tests", "command?"),
    "lint": ("Lint the project", ""),
    "format_code": ("Format the project", ""),
    "type_check": ("Type check the project", ""),
    "git_clone": ("Clone a repository into the project", "url folder?"),
    "git_status": ("Git status", ""),
    "git_diff": ("Uncommitted changes", ""),
    "git_log": ("Recent commits", ""),
    "git_commit": ("Commit all changes locally", "message"),
    "git_restore": ("Discard changes to a path", "path"),
    "preview_url": ("Public URL of the web app on port 3000; open it with browser_open to see it", ""),
    "preview_check": ("Request a page from the local web app", "path?"),
    "task_list": ("Save or show the task plan; pass the full list with [x] marks to update it", "tasks?"),
    "ask_user": ("Ask the user a question, then stop and wait", "question"),
    "save_note": ("Remember a fact about the project", "note"),
    "read_notes": ("Read saved project notes", ""),
}


def _schema(name: str, description: str, spec: str) -> dict:
    keys = spec.split()
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {
        "type": "object", "properties": {k.rstrip("?"): {"type": "string"} for k in keys},
        "required": [k for k in keys if not k.endswith("?")]}}}


CODING_TOOLS = [_schema(name, *spec) for name, spec in _SPECS.items()]
CODING_NAMES = frozenset(_SPECS)
_CODE = re.compile(r"\b(code|coding|program|script|app|website|web ?page|bug|debug|fix|build|compile|run|test|terminal|linux|install|"
                   r"python|javascript|typescript|node|react|html|css|java|rust|sql|api|repo|git|github|function|file|folder|project|zip|download)s?\b", re.I)


def wants_coding(messages: list[dict]) -> bool:
    """Load the large toolset only when the conversation looks like work on code or files."""
    for message in messages:
        if message.get("role") != "user":
            continue
        content = message.get("content")
        parts = [content] if isinstance(content, str) else [p.get("text", "") for p in content or [] if isinstance(p, dict)]
        if any(_CODE.search(str(part)) for part in parts):
            return True
    return False
