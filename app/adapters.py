from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, AsyncIterator

import httpx

from .requests import CanonicalRequest
from .sse import iter_sse
from .types import Candidate, CanonicalDelta, CanonicalResponse


@dataclass(slots=True)
class RequestSpec:
    endpoint_kind: str
    body: dict[str, Any]
    headers: dict[str, str]


class AdapterError(ValueError):
    pass


def _is_string(value: Any) -> bool:
    return isinstance(value, str)


def _safe_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    try:
        result = int(value)
        return result if result >= 0 else None
    except (TypeError, ValueError):
        return None


def normalize_usage(value: Any, *, input_name: str = "prompt_tokens", output_name: str = "completion_tokens") -> dict[str, int]:
    if not isinstance(value, dict):
        return {}
    input_tokens = _safe_int(value.get("prompt_tokens", value.get("input_tokens", value.get("input_tokens_details", {}).get("total_tokens") if isinstance(value.get("input_tokens_details"), dict) else None)))
    output_tokens = _safe_int(value.get("completion_tokens", value.get("output_tokens", value.get("output_tokens_details", {}).get("total_tokens") if isinstance(value.get("output_tokens_details"), dict) else None)))
    if input_tokens is None and input_name in value:
        input_tokens = _safe_int(value[input_name])
    if output_tokens is None and output_name in value:
        output_tokens = _safe_int(value[output_name])
    result: dict[str, int] = {}
    if input_tokens is not None:
        result["prompt_tokens"] = input_tokens
    if output_tokens is not None:
        result["completion_tokens"] = output_tokens
    if input_tokens is not None or output_tokens is not None:
        result["total_tokens"] = (input_tokens or 0) + (output_tokens or 0)
    return result


def _join_text_parts(content: Any) -> str | None:
    if isinstance(content, str):
        return content
    if content is None:
        return None
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                if item.get("type") in {"text", "output_text", "input_text"} and isinstance(item.get("text"), str):
                    parts.append(item["text"])
        return "".join(parts) if parts else None
    return None


def _openai_messages(request: CanonicalRequest) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = [{"role": "system", "content": request.system_text()}]
    for original in request.provider_messages():
        item = dict(original)
        # Only the text/content and OpenAI-compatible tool history are forwarded.
        # Public summaries remain available in encrypted HopeXAI conversation state;
        # the system_text method includes them for provider-switch continuity.
        item.pop("reasoning_summary", None)
        messages.append(item)
    return messages


def _tool_choice_for_chat(choice: Any) -> Any:
    if isinstance(choice, dict) and choice.get("type") == "function" and isinstance(choice.get("name"), str):
        return {"type": "function", "function": {"name": choice["name"]}}
    return choice


def _response_format_to_chat(response_format: Any) -> dict[str, Any] | None:
    if not isinstance(response_format, dict):
        return None
    fmt_type = response_format.get("type")
    if fmt_type == "json_object":
        return {"type": "json_object"}
    if fmt_type != "json_schema":
        return None
    schema_info = response_format.get("json_schema", response_format)
    if not isinstance(schema_info, dict):
        schema_info = {"schema": schema_info}
    schema = schema_info.get("schema", schema_info)
    return {"type": "json_schema", "json_schema": {
        "name": schema_info.get("name", "hopexai_schema"),
        "strict": schema_info.get("strict", True),
        "schema": schema,
    }}


def _reasoning_effort(candidate: Candidate, request: CanonicalRequest) -> str | None:
    # A positive reasoning request without an explicit level still needs an
    # upstream setting. Use the gateway's neutral medium default rather than
    # silently accepting an enable flag that has no effect.
    effort = request.reasoning_effort or ("medium" if request.reasoning_enabled is True else None)
    if not effort:
        return None
    mapping = candidate.provider.reasoning.effort_map
    return mapping.get(effort, effort)


class BaseAdapter:
    format_name = ""

    def endpoint_kind(self, candidate: Candidate, public_kind: str) -> str:
        raise NotImplementedError

    def build(self, candidate: Candidate, request: CanonicalRequest, public_kind: str, stream: bool) -> RequestSpec:
        raise NotImplementedError

    def parse_response(self, data: Any, request: CanonicalRequest) -> CanonicalResponse:
        raise NotImplementedError

    async def stream_deltas(self, response: httpx.Response, request: CanonicalRequest) -> AsyncIterator[CanonicalDelta]:
        raise NotImplementedError


class OpenAIChatAdapter(BaseAdapter):
    format_name = "openai_chat"

    def endpoint_kind(self, candidate: Candidate, public_kind: str) -> str:
        if candidate.endpoints.get("chat_completions"):
            return "chat_completions"
        if candidate.endpoints.get("responses"):
            return "responses"
        return "chat_completions"

    def build(self, candidate: Candidate, request: CanonicalRequest, public_kind: str, stream: bool) -> RequestSpec:
        body: dict[str, Any] = {
            "model": candidate.model_id,
            "messages": _openai_messages(request),
            "stream": stream,
        }
        if request.max_output_tokens is not None:
            body[candidate.max_output_parameter or "max_tokens"] = request.max_output_tokens
        if request.temperature is not None:
            body["temperature"] = request.temperature
        if request.top_p is not None:
            body["top_p"] = request.top_p
        if request.stop is not None:
            body["stop"] = request.stop
        if request.tools:
            body["tools"] = request.tools
        if request.tool_choice is not None:
            body["tool_choice"] = _tool_choice_for_chat(request.tool_choice)
        if request.response_format is not None:
            body["response_format"] = (
                _response_format_to_chat(request.response_format)
                if request.kind == "response"
                else request.response_format
            )
        if request.extra_params:
            body.update(request.extra_params)
        if getattr(request, "reasoning_budget", None):
            body["reasoning"] = {"max_tokens": request.reasoning_budget}
        elif candidate.capabilities.get("reasoning") is True:
            reasoning_config = candidate.provider.reasoning
            if request.reasoning_effort or request.reasoning_enabled is True:
                mapped = _reasoning_effort(candidate, request)
                if reasoning_config.effort_parameter and mapped:
                    body[reasoning_config.effort_parameter] = mapped
            elif request.reasoning_enabled is False and reasoning_config.effort_parameter and reasoning_config.disabled_effort_value:
                body[reasoning_config.effort_parameter] = reasoning_config.disabled_effort_value
            if request.reasoning_enabled is True and reasoning_config.enabled_parameter:
                body[reasoning_config.enabled_parameter] = True
        if request.include_reasoning and candidate.capabilities.get("reasoning_summary") is True:
            parameter = candidate.provider.reasoning.summary_parameter
            if parameter:
                body[parameter] = True
        return RequestSpec(self.endpoint_kind(candidate, public_kind), body, {})

    def parse_response(self, data: Any, request: CanonicalRequest) -> CanonicalResponse:
        if not isinstance(data, dict):
            raise AdapterError("upstream response was not a JSON object")
        choices = data.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise AdapterError("upstream response did not contain a completion choice")
        choice = choices[0]
        message = choice.get("message", choice.get("delta", {}))
        if not isinstance(message, dict):
            message = {}
        content = _join_text_parts(message.get("content"))
        calls = message.get("tool_calls", [])
        normalized_calls: list[dict[str, Any]] = []
        if isinstance(calls, list):
            for index, call in enumerate(calls):
                if not isinstance(call, dict):
                    continue
                function = call.get("function", {})
                if not isinstance(function, dict):
                    function = {}
                normalized_calls.append({
                    "id": call.get("id") or f"call_{index}",
                    "type": "function",
                    "function": {
                        "name": function.get("name", ""),
                        "arguments": function.get("arguments", "{}"),
                    },
                })
        reasoning_text = _extract_reasoning_summary(message, data)
        summary = reasoning_text if request.include_reasoning else None
        reasoning_content = reasoning_text if request.reasoning_enabled is not False else None
        finish = choice.get("finish_reason") or ("tool_calls" if normalized_calls else "stop")
        return CanonicalResponse(
            content=content,
            tool_calls=normalized_calls,
            reasoning_summary=summary,
            reasoning_content=reasoning_content,
            finish_reason=_normalize_finish(finish),
            usage=normalize_usage(data.get("usage")),
            refusal=message.get("refusal") if isinstance(message.get("refusal"), str) else None,
        )

    async def stream_deltas(self, response: httpx.Response, request: CanonicalRequest) -> AsyncIterator[CanonicalDelta]:
        finish_seen = False
        async for event in iter_sse(response):
            if event.data == "[DONE]":
                if not finish_seen:
                    yield CanonicalDelta(finish_reason="stop")
                return
            try:
                data = json.loads(event.data)
            except (ValueError, TypeError):
                continue
            if not isinstance(data, dict):
                continue
            if event.event == "error" or "error" in data or data.get("type") == "error":
                raise AdapterError("upstream Chat Completions stream reported an error")
            choices = data.get("choices", [])
            if isinstance(choices, list) and choices and isinstance(choices[0], dict):
                choice = choices[0]
                delta = choice.get("delta", {})
                if not isinstance(delta, dict):
                    delta = {}
                tool_calls = []
                if isinstance(delta.get("tool_calls"), list):
                    for call in delta["tool_calls"]:
                        if not isinstance(call, dict):
                            continue
                        function = call.get("function", {})
                        tool_calls.append({
                            "index": call.get("index", 0),
                            "id": call.get("id"),
                            "type": call.get("type", "function"),
                            "function": function if isinstance(function, dict) else {},
                        })
                reasoning_text = _extract_reasoning_summary(delta, data)
                summary = reasoning_text if request.include_reasoning else None
                reasoning_content = reasoning_text if request.reasoning_enabled is not False else None
                finish = choice.get("finish_reason")
                if finish is not None:
                    finish_seen = True
                yield CanonicalDelta(
                    content=_join_text_parts(delta.get("content")),
                    tool_calls=tool_calls,
                    reasoning_summary=summary,
                    reasoning_content=reasoning_content,
                    finish_reason=_normalize_finish(finish) if finish else None,
                    usage=normalize_usage(data.get("usage")),
                    refusal=delta.get("refusal") if isinstance(delta.get("refusal"), str) else None,
                )
            elif data.get("usage"):
                yield CanonicalDelta(usage=normalize_usage(data.get("usage")))



class AdapterRegistry:
    def for_candidate(self, candidate: Candidate) -> BaseAdapter:
        return OpenAIChatAdapter()


def _normalize_finish(value: Any) -> str:
    if not isinstance(value, str):
        return "stop"
    if value in {"stop", "end_turn", "completed", "complete"}:
        return "stop"
    if value in {"length", "max_tokens", "incomplete"}:
        return "length"
    if value in {"tool_calls", "tool_use"}:
        return "tool_calls"
    if value == "content_filter":
        return "content_filter"
    return "stop"


def _extract_reasoning_summary(message: dict[str, Any], data: dict[str, Any]) -> str | None:
    # Surface explicitly labeled reasoning text. The upstream emits thinking as
    # reasoning_content (duplicated as reasoning); accept summary fields
    # first, then the plain string fields. reasoning_details stays hidden.
    value = message.get("reasoning_summary")
    if isinstance(value, str):
        return value
    value = data.get("reasoning_summary")
    if isinstance(value, str):
        return value
    value = message.get("reasoning_content")
    if isinstance(value, str):
        return value
    reasoning = message.get("reasoning")
    if isinstance(reasoning, str):
        return reasoning
    if isinstance(reasoning, dict):
        summary = reasoning.get("summary")
        if isinstance(summary, str):
            return summary
        if isinstance(summary, list):
            return "\n".join(part.get("text", "") for part in summary if isinstance(part, dict) and isinstance(part.get("text"), str)) or None
    return None


def candidate_summary_allowed(request: CanonicalRequest) -> bool:
    return request.include_reasoning
