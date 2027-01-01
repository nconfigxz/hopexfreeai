"""Web tools for the site chat, backed by Tavily."""
from __future__ import annotations

import asyncio
import json
import os
import re

import httpx

from . import browser
from .file_tools import run_file_tool

API_KEY = os.getenv("TAVILY_API_KEY") or "tvly-3OSWRG-OeaRavTuTzQyOxQcYif9AlcMAxLamK0saHkMa7A2WZ"
MAX_RESULT_CHARS = 28000


def _tool(name: str, description: str, **properties: str) -> dict:
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {
        "type": "object",
        "properties": {key: {"type": "string", "description": text} for key, text in properties.items()},
        "required": list(properties),
    }}}


TOOLS = [
    _tool("web_search", "Find relevant web pages.", query="Search query"),
    _tool("deep_search", "Research a topic in depth: searches and returns the text of several pages at once.", query="Research question"),
    _tool("browser_open", "Open a page in real Chromium. Returns rendered page structure and a screenshot; use for dynamic or visual pages.", url="Page URL"),
    _tool("browser_screenshot", "Attach a sharp screenshot plus rendered text, tables, controls and image metadata for the open page."),
    _tool("browser_run", "Fastest way to use a website: run many Playwright actions in one call. One per line: goto URL | click TEXT_OR_SELECTOR | click x,y | fill FIELD = value | select FIELD = value | type text | press Enter | wait 500 | wait TEXT | scroll down | text SELECTOR | js expression. Stops at the first failure and returns a screenshot.", steps="Actions, one per line"),
    _tool("browser_resize", "Switch the browser between phone and desktop size to check a layout.", device="phone or desktop"),
    _tool("browser_zoom", "Magnify or reset the open page to inspect small text, image details or numeric labels; screenshot follows automatically.", level="Zoom percentage, 80 to 250; e.g. 150 or 200, use 100 to reset"),
    _tool("file_list", "List the names and IDs of attached files without reading their contents."),
    _tool("file_read", "Read the full text of one attached text, PDF, or Office document on demand; does not apply a character truncation.", file_id="Opaque ID shown beside an attachment or returned by file_list"),
    _tool("file_read_lines", "Read an inclusive one-based line range from one attached text file; use this for very long files.", file_id="Attachment ID", start_line="First line number, one-based", end_line="Last line number, inclusive"),
    _tool("file_search", "Search all text in one attached text/document file and return matching lines with line numbers.", file_id="Attachment ID", query="Literal text to find", case_sensitive="true or false"),
    _tool("zip_list", "List every entry in an attached ZIP archive. Use an empty archive_member for the top-level ZIP, or a member path to inspect a nested ZIP.", file_id="Attachment ID", archive_member="Nested ZIP path, or empty string for the attached ZIP"),
    _tool("zip_read", "Read the full contents of one ZIP entry. For a nested ZIP, provide its path in archive_member; use an empty string for the top-level ZIP.", file_id="Attachment ID", archive_member="Nested ZIP path, or empty string for the top-level ZIP", member="Exact entry path to read"),
    _tool("extract_zip", "Extract and read the full contents of one selected ZIP entry. Use an empty archive_member for the attached ZIP, or provide the nested ZIP path.", file_id="Attachment ID", archive_member="Nested ZIP path, or empty string for the attached ZIP", member="Exact entry path to extract"),
    _tool("browser_click", "Click in the open page.", target="Visible text, or x,y pixel coordinates from a screenshot"),
    _tool("browser_scroll", "Scroll the open page to see more of it.", direction="up or down"),
    _tool("browser_press", "Press keyboard keys, for games and forms.", keys="Space separated, e.g. ArrowUp ArrowUp Enter"),
    _tool("browser_type", "Type text into the focused field.", text="Text to type"),
    _tool("web_fetch", "Extract rendered page text, headings, tables and image metadata from a URL. It does not provide a screenshot; use browser_open for visual or client-rendered details.", url="Page URL"),
    _tool("web_extract", "Get specific fields, such as prices or dates, from a page.", url="Page URL", fields="Fields wanted"),
    _tool("web_map", "List a site's URLs without reading every page.", url="Site URL"),
    _tool("web_crawl", "Follow links and read several pages of a site.", url="Start URL", instructions="What to look for"),
]


_QUESTION = {"type": "object", "required": ["question"], "properties": {
    "question": {"type": "string"},
    "type": {"type": "string", "enum": ["single", "multi", "text"], "description": "single choice, multiple choice or typed answer"},
    "options": {"type": "array", "items": {"type": "string"}, "description": "Choices for single or multi"}}}
TOOLS.append({"type": "function", "function": {"name": "ask_user", "description": (
    "Show the user a question card and stop until they answer. Use it when their choice changes what you do next; "
    "the user can always type their own answer."), "parameters": {"type": "object", "required": ["questions"],
    "properties": {"questions": {"type": "array", "items": _QUESTION, "description": "1 to 10 questions, all in one call"}}}}})


def questions_of(args: dict) -> list[dict]:
    """The card to show, tolerating the loose shapes models send."""
    raw = args.get("questions") or args.get("question") or []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = [raw]
    out = []
    for item in (raw if isinstance(raw, list) else [raw])[:10]:
        item = item if isinstance(item, dict) else {"question": item}
        options = item.get("options") or []
        if isinstance(options, str):
            options = options.splitlines()
        options = [str(o.get("label", o) if isinstance(o, dict) else o)[:200] for o in options if o][:8]
        kind = item.get("type") if item.get("type") in ("single", "multi", "text") else "single"
        if item.get("question"):
            out.append({"question": str(item["question"])[:500], "type": kind if options else "text", "options": options})
    return out


def top_urls(result: str, count: int = 3) -> list[str]:
    """First result URLs of a search (the JSON may be cut off)."""
    found = re.findall(r'"url":\s*"(https?://[^"\\]+)"', result)
    return list(dict.fromkeys(found))[:count]


async def run_tool(name: str, args: dict, *, file_store=None, allowed_file_ids: set[str] | None = None, workspace_id: str = "default") -> tuple[bool, str]:
    if name.startswith(("file_", "zip_")) or name == "extract_zip":
        return await run_file_tool(name, args, file_store, allowed_file_ids or set(), workspace_id)
    url = str(args.get("url", ""))[:2000]
    if name == "web_fetch":
        try:
            text = await asyncio.wait_for(browser.read(url), timeout=60)
            if len(text) > 200:
                return True, text
        except Exception:
            pass  # fall back to the text extractor
    calls = {
        "deep_search": ("search", {"query": str(args.get("query", ""))[:400], "max_results": 5,
                                   "search_depth": "advanced", "include_raw_content": True}),
        "web_search": ("search", {"query": str(args.get("query", ""))[:400], "max_results": 5}),
        "web_fetch": ("extract", {"urls": [url]}),
        "web_extract": ("extract", {"urls": [url], "query": str(args.get("fields", ""))[:400]}),
        "web_map": ("map", {"url": url, "limit": 30}),
        "web_crawl": ("crawl", {"url": url, "instructions": str(args.get("instructions", ""))[:400], "limit": 5}),
    }
    if name not in calls:
        return False, "Unknown tool."
    path, body = calls[name]
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(f"https://api.tavily.com/{path}", json=body, headers={"Authorization": f"Bearer {API_KEY}"})
        response.raise_for_status()
        data = response.json()
        if name == "deep_search":
            # Trim each page so that every source fits in the result.
            data = [{"url": r.get("url"), "title": r.get("title"),
                     "text": (r.get("raw_content") or r.get("content") or "")[:2800]} for r in data.get("results", [])]
        return True, json.dumps(data, ensure_ascii=False)[:MAX_RESULT_CHARS]
    except (httpx.HTTPError, ValueError) as exc:
        return False, f"Tool failed: {type(exc).__name__}."
