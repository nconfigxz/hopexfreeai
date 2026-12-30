"""Web tools for the site chat, backed by Tavily."""
from __future__ import annotations

import json
import os
import re

import httpx

API_KEY = os.getenv("TAVILY_API_KEY") or "tvly-3OSWRG-OeaRavTuTzQyOxQcYif9AlcMAxLamK0saHkMa7A2WZ"
MAX_RESULT_CHARS = 8000


def _tool(name: str, description: str, **properties: str) -> dict:
    return {"type": "function", "function": {"name": name, "description": description, "parameters": {
        "type": "object",
        "properties": {key: {"type": "string", "description": text} for key, text in properties.items()},
        "required": list(properties),
    }}}


TOOLS = [
    _tool("web_search", "Find relevant web pages.", query="Search query"),
    _tool("web_fetch", "Read a page from a known URL.", url="Page URL"),
    _tool("web_extract", "Get specific fields, such as prices or dates, from a page.", url="Page URL", fields="Fields wanted"),
    _tool("web_map", "List a site's URLs without reading every page.", url="Site URL"),
    _tool("web_crawl", "Follow links and read several pages of a site.", url="Start URL", instructions="What to look for"),
]


def top_url(result: str) -> str:
    """First result URL of a search, or "" (the JSON may be cut off)."""
    match = re.search(r'"url":\s*"(https?://[^"\\]+)"', result)
    return match.group(1) if match else ""


async def run_tool(name: str, args: dict) -> tuple[bool, str]:
    url = str(args.get("url", ""))[:2000]
    calls = {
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
        return True, json.dumps(response.json(), ensure_ascii=False)[:MAX_RESULT_CHARS]
    except (httpx.HTTPError, ValueError) as exc:
        return False, f"Tool failed: {type(exc).__name__}."
