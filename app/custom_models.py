"""Bring-your-own-key providers: list their models and stream chat from them (OpenAI-compatible).

Keys arrive with each request from the user's browser. They are never stored or logged here."""
from __future__ import annotations

import json
import time
from types import SimpleNamespace
from urllib.parse import urlsplit

import httpx

from .browser import public_url
from .errors import PublicAPIError

CATALOG = "https://models.dev/api.json"
_catalog: tuple[float, dict] = (0, {})
EFFORTS = ("low", "medium", "high", "xhigh", "max")


def _fail(message: str, status: int = 400) -> PublicAPIError:
    return PublicAPIError(status, message, "invalid_request_error", "provider_error")


async def check(custom) -> dict:
    if not isinstance(custom, dict):
        raise _fail("Invalid custom model.")
    base = str(custom.get("base_url", "")).strip().rstrip("/")[:500]
    key = str(custom.get("api_key", "")).strip()[:500]
    parts = urlsplit(base)
    if parts.scheme != "https" or parts.username or not await public_url(base):
        raise _fail("The base URL must be a public https address.")
    if not key or not key.isascii() or not key.isprintable():
        raise _fail("Enter a valid API key.")
    return {"base": base, "key": key, "provider": str(custom.get("provider", "custom"))[:30],
            "model": str(custom.get("model", ""))[:200], "reasoning": bool(custom.get("reasoning"))}


def _root(base: str) -> str:
    for suffix in ("/v1beta/openai", "/v1beta", "/openai/v1", "/api/v1", "/v1"):
        if base.endswith(suffix):
            return base[: -len(suffix)]
    return base


def _chat_url(base: str) -> str:
    if "generativelanguage.googleapis.com" in base:
        return _root(base) + "/v1beta/openai/chat/completions"
    return base + ("/chat/completions" if urlsplit(base).path.strip("/") else "/v1/chat/completions")


def _entry(item: dict) -> tuple[str, dict] | None:
    name = str(item.get("id") or item.get("name") or item.get("model") or "").removeprefix("models/")
    if not name:
        return None
    info: dict = {}
    for key in ("context_length", "context_window", "max_input_tokens", "inputTokenLimit", "max_context_length"):
        if isinstance(item.get(key), int) and item[key] > 0:
            info["context"] = item[key]
            break
    if isinstance(item.get("supported_parameters"), list):
        info["reasoning"] = "reasoning" in item["supported_parameters"]
    if isinstance(item.get("thinking"), bool):
        info["reasoning"] = item["thinking"]
    # Google's "name" is the id, so its displayName comes first.
    for key in ("display_name", "displayName", "name"):
        label = item.get(key)
        if isinstance(label, str) and label and label.removeprefix("models/") != name and "/" not in label:
            info["name"] = label[:100]
            break
    return name, info


async def _catalog_models(client, provider: str) -> dict:
    global _catalog
    if time.time() - _catalog[0] > 21600:
        try:
            _catalog = (time.time(), (await client.get(CATALOG)).json())
        except Exception:
            _catalog = (time.time() - 21000, _catalog[1])
    found: dict = {}
    own = {"claude": "anthropic"}.get(provider, provider)
    for name, data in sorted(_catalog[1].items(), key=lambda pair: pair[0] == own):  # own provider wins
        for model_id, model in (data.get("models") or {}).items():
            found[model_id] = model
            found.setdefault(model_id.split("/")[-1], model)
    return found


async def list_models(custom: dict) -> list[dict]:
    """Try every common list format, follow pages and merge."""
    base, key, root = custom["base"], custom["key"], _root(custom["base"])
    bearer = {"Authorization": f"Bearer {key}"}
    claude = {"x-api-key": key, "anthropic-version": "2023-06-01"}
    google = {"x-goog-api-key": key}
    if "anthropic.com" in base:
        tries = [(f"{root}/v1/models?limit=1000", claude)]
    elif "googleapis.com" in base:
        tries = [(f"{root}/v1beta/models?pageSize=1000", google), (f"{root}/v1beta/openai/models", bearer)]
    else:
        urls = dict.fromkeys([f"{base}/models", f"{base}/v1/models", f"{root}/v1/models", f"{root}/api/v1/models",
                              f"{root}/api/tags", f"{root}/models"])
        tries = [(url, bearer) for url in urls]
    models: dict[str, dict] = {}
    denied = False
    async with httpx.AsyncClient(timeout=20) as client:  # redirects stay off: a key must not follow them
        for url, headers in tries:
            next_url = url
            for _ in range(20):
                try:
                    response = await client.get(next_url, headers=headers)
                    denied = denied or response.status_code in (401, 403)
                    data = response.json() if response.status_code == 200 else None
                except (httpx.HTTPError, ValueError):
                    break
                items = data if isinstance(data, list) else (data or {}).get("data") or (data or {}).get("models")
                if not isinstance(items, list):
                    break
                for item in items:
                    entry = _entry(item) if isinstance(item, dict) else None
                    if entry:
                        models[entry[0]] = {**models.get(entry[0], {}), **entry[1]}
                join = "&" if "?" in url else "?"
                if isinstance(data, dict) and data.get("has_more") and data.get("last_id"):
                    next_url = f"{url}{join}after_id={data['last_id']}"
                elif isinstance(data, dict) and data.get("nextPageToken"):
                    next_url = f"{url}{join}pageToken={data['nextPageToken']}"
                else:
                    break
        if not models:
            raise _fail("The API key was rejected." if denied else "No model list found at that address.")
        catalog = await _catalog_models(client, custom["provider"])
    out = []
    for name in sorted(models)[:2000]:
        info, extra = models[name], catalog.get(name) or catalog.get(name.split("/")[-1]) or {}
        reasoning = info.get("reasoning", extra.get("reasoning"))
        levels = [v for option in extra.get("reasoning_options") or [] if isinstance(option, dict)
                  for v in option.get("values") or [] if v in EFFORTS]
        out.append({"id": name, "name": info.get("name") or extra.get("name"), "context": info.get("context") or (extra.get("limit") or {}).get("context"),
                    "reasoning": reasoning, "levels": (levels or (["low", "medium", "high"] if reasoning else []))})
    return out


async def stream(custom: dict, messages: list, tools: list, effort: str):
    """Yields (None, delta) like the router. Drops reasoning or tools if the provider refuses them."""
    body = {"model": custom["model"], "messages": messages, "stream": True, "tools": tools}
    if custom["reasoning"] and effort in EFFORTS:
        if "openrouter.ai" in custom["base"]:
            body["reasoning"] = {"effort": effort}
        else:
            body["reasoning_effort"] = effort
    headers = {"Authorization": f"Bearer {custom['key']}"}
    async with httpx.AsyncClient(timeout=httpx.Timeout(120, connect=15)) as client:
        while True:
            async with client.stream("POST", _chat_url(custom["base"]), json=body, headers=headers) as response:
                if response.status_code != 200:
                    text = (await response.aread()).decode("utf-8", "replace")[:600].replace(custom["key"], "***")
                    dropped = [k for k in ("reasoning_effort", "reasoning", "tools")
                               if k in body and k.split("_")[0] in text.lower()]
                    if response.status_code in (400, 404, 422) and dropped:
                        body.pop(dropped[0])
                        continue
                    raise _fail(f"The provider returned {response.status_code}: {text[:300]}", 502)
                async for line in response.aiter_lines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        chunk = json.loads(data)
                        delta = (chunk.get("choices") or [{}])[0].get("delta") or {}
                    except (ValueError, AttributeError, IndexError):
                        continue
                    if chunk.get("error"):
                        raise _fail("The provider stopped with an error.", 502)
                    yield None, SimpleNamespace(content=delta.get("content") or "", tool_calls=delta.get("tool_calls"),
                                                reasoning_content=delta.get("reasoning_content") or delta.get("reasoning"))
                return
