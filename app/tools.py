"""Web tools for the site chat, backed by Tavily."""
from __future__ import annotations

import asyncio
import json
import os
import re

import httpx

from . import browser

API_KEY = os.getenv("TAVILY_API_KEY") or "tvly-3OSWRG-OeaRavTuTzQyOxQcYif9AlcMAxLamK0saHkMa7A2WZ"
MAX_RESULT_CHARS = 14000


def _tool(name: str, description: str, **properties: str) -> dict:
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {
        "type": "object",
        "properties": {key: {"type": "string", "description": text} for key, text in properties.items()},
        "required": list(properties),
    }}}


TOOLS = [
    _tool("web_search", "Find relevant web pages.", query="Search query"),
    _tool("deep_search", "Research a topic in depth: searches and returns the text of several pages at once.", query="Research question"),
    _tool("browser_open", "Open a page in real Chromium. The page stays open for the other browser tools.", url="Page URL"),
    _tool("browser_screenshot", "See the open page as an image."),
    _tool("browser_click", "Click in the open page.", target="Visible text, or x,y pixel coordinates from a screenshot"),
    _tool("browser_scroll", "Scroll the open page to see more of it.", direction="up or down"),
    _tool("browser_press", "Press keyboard keys, for games and forms.", keys="Space separated, e.g. ArrowUp ArrowUp Enter"),
    _tool("browser_type", "Type text into the focused field.", text="Text to type"),
    _tool("web_fetch", "Read a page from a known URL.", url="Page URL"),
    _tool("web_extract", "Get specific fields, such as prices or dates, from a page.", url="Page URL", fields="Fields wanted"),
    _tool("web_map", "List a site's URLs without reading every page.", url="Site URL"),
    _tool("web_crawl", "Follow links and read several pages of a site.", url="Start URL", instructions="What to look for"),
]


def top_urls(result: str, count: int = 3) -> list[str]:
    """First result URLs of a search (the JSON may be cut off)."""
    found = re.findall(r'"url":\s*"(https?://[^"\\]+)"', result)
    return list(dict.fromkeys(found))[:count]


async def run_tool(name: str, args: dict) -> tuple[bool, str]:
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
                     "text": (r.get("raw_content") or r.get("content") or "")[:1400]} for r in data.get("results", [])]
        return True, json.dumps(data, ensure_ascii=False)[:MAX_RESULT_CHARS]
    except (httpx.HTTPError, ValueError) as exc:
        return False, f"Tool failed: {type(exc).__name__}."
