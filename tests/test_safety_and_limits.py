from __future__ import annotations

import asyncio
import copy

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select

from app.adapters import OpenAIChatAdapter
from app.config import EndpointOverrides, GatewayConfig, GatewayDefaults
from app.errors import PublicAPIError
from app.models import ResponseState
from app.requests import CanonicalRequest, parse_chat_request, parse_responses_request
from app.router import GatewayRouter
from app.types import Candidate, CanonicalDelta
from app.security import URLGuard, UnsafeUpstreamURL
from app.settings import Settings
from tests.helpers import ProviderMock, config_data, make_env


async def issue_key(client):
    response = await client.post("/api/keys", json={}, headers={"Origin": "http://testserver"})
    assert response.status_code == 200, response.text
    return response.json()["api_key"]


@pytest.mark.asyncio
async def test_default_output_tokens_and_configured_limit_are_enforced(tmp_path):
    config = config_data(extra_defaults={
        "default_max_output_tokens": 2048,
        "max_output_tokens_limit": 4096,
    })
    async with make_env(tmp_path, config=config) as env:
        key = await issue_key(env["client"])
        headers = {"Authorization": f"Bearer {key}"}
        valid = await env["client"].post(
            "/v1/chat/completions",
            headers=headers,
            json={"model": "hopexai", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert valid.status_code == 200, valid.text
        call = [call for call in env["mock"].calls if call["method"] == "POST"][-1]
        assert call["body"]["max_tokens"] == 2048

        before = len([call for call in env["mock"].calls if call["method"] == "POST"])
        too_large = await env["client"].post(
            "/v1/chat/completions",
            headers=headers,
            json={"model": "hopexai", "max_tokens": 4097, "messages": [{"role": "user", "content": "hello"}]},
        )
        assert too_large.status_code == 400
        assert too_large.json()["error"]["code"] == "max_output_tokens_exceeded"
        assert len([call for call in env["mock"].calls if call["method"] == "POST"]) == before

        responses_too_large = await env["client"].post(
            "/v1/responses",
            headers=headers,
            json={"model": "hopexai", "max_output_tokens": 4097, "input": "hello"},
        )
        assert responses_too_large.status_code == 400
        assert responses_too_large.json()["error"]["code"] == "max_output_tokens_exceeded"
        assert len([call for call in env["mock"].calls if call["method"] == "POST"]) == before


def test_tool_validation_reports_shape_and_count_separately():
    tool = {"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}
    body = {
        "model": "hopexai",
        "messages": [{"role": "user", "content": "hello"}],
        "tools": {"type": "function", "function": {"name": "lookup"}},
    }
    with pytest.raises(PublicAPIError) as invalid_shape:
        parse_chat_request(body, 20, 10)
    assert invalid_shape.value.code == "invalid_tools"
    assert "JSON array" in invalid_shape.value.message

    body["tools"] = [tool, {**tool, "function": {**tool["function"], "name": "search"}}]
    with pytest.raises(PublicAPIError) as over_limit:
        parse_chat_request(body, 20, 1)
    assert over_limit.value.code == "too_many_tools"
    assert "2 tools" in over_limit.value.message
    assert "maximum is 1" in over_limit.value.message
    assert "HOPEXAI_MAX_TOOLS" in over_limit.value.message


def test_tool_count_is_unlimited_by_default_and_can_be_capped_explicitly(monkeypatch, tmp_path):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("HOPEXAI_MAX_TOOLS", raising=False)
    monkeypatch.setenv("HOPEXAI_HOME", str(tmp_path))
    assert Settings.from_env().max_tools is None

    monkeypatch.setenv("HOPEXAI_MAX_TOOLS", "10000")
    assert Settings.from_env().max_tools == 10000

    monkeypatch.setenv("HOPEXAI_MAX_TOOLS", "0")
    assert Settings.from_env().max_tools == 0


def test_large_function_tool_arrays_and_tool_call_histories_have_no_default_count_cap():
    definitions = [
        {
            "type": "function",
            "function": {"name": f"tool_{index}", "parameters": {"type": "object", "properties": {}}},
        }
        for index in range(1025)
    ]
    chat_request = parse_chat_request({
        "model": "hopexai",
        "messages": [{"role": "user", "content": "choose"}],
        "tools": definitions,
    }, 20)
    assert len(chat_request.tools) == 1025

    responses_tools = [
        {"type": "function", "name": f"tool_{index}", "parameters": {"type": "object", "properties": {}}}
        for index in range(1025)
    ]
    responses_request = parse_responses_request({
        "model": "hopexai", "input": "choose", "tools": responses_tools,
    }, 20)
    assert len(responses_request.tools) == 1025

    call_history = [
        {
            "id": f"call_{index}",
            "type": "function",
            "function": {"name": f"tool_{index}", "arguments": "{}"},
        }
        for index in range(65)
    ]
    history_request = parse_chat_request({
        "model": "hopexai",
        "messages": [
            {"role": "user", "content": "choose"},
            {"role": "assistant", "tool_calls": call_history},
        ],
    }, 20)
    assert len(history_request.messages[1]["tool_calls"]) == 65


def test_tool_choice_and_json_schema_cross_protocol_translation():
    raw_config = config_data()
    raw_config.pop("_test_model", None)
    provider_config = GatewayConfig.model_validate(raw_config).providers[0]
    base = provider_config.base_urls[0]
    candidate = Candidate(
        provider=provider_config,
        base=base,
        model_id="internal-model",
        api_format="openai_chat",
        endpoints={"chat_completions": ["/v1/chat/completions"], "responses": ["/v1/responses"]},
        capabilities={"chat": True, "function_calling": True, "structured_output": True},
        pricing="unknown",
        context_window=None,
        provider_priority=provider_config.priority,
        provider_weight=provider_config.selection_weight,
        model_weight=1.0,
    )
    tool = {"type": "function", "name": "lookup", "parameters": {"type": "object", "properties": {}}}
    response_request = parse_responses_request({
        "model": "hopexai",
        "input": "hello",
        "tools": [tool],
        "tool_choice": {"type": "function", "name": "lookup"},
        "text": {"format": {"type": "json_schema", "name": "answer", "schema": {"type": "object"}, "strict": True}},
    }, 20, 5)
    chat_spec = OpenAIChatAdapter().build(candidate, response_request, "response", False)
    assert chat_spec.body["tool_choice"] == {"type": "function", "function": {"name": "lookup"}}
    assert chat_spec.body["response_format"] == {
        "type": "json_schema",
        "json_schema": {"name": "answer", "strict": True, "schema": {"type": "object"}},
    }

    chat_request = parse_chat_request({
        "model": "hopexai",
        "messages": [{"role": "user", "content": "hello"}],
        "tools": [{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}],
        "tool_choice": {"type": "function", "function": {"name": "lookup"}},
    }, 20, 5)
def test_default_output_tokens_cannot_exceed_the_hard_limit():
    with pytest.raises(ValidationError):
        GatewayDefaults.model_validate({"default_max_output_tokens": 2048, "max_output_tokens_limit": 1024})


def test_endpoint_overrides_reject_url_paths_and_traversal():
    for path in ("//evil.example/chat", "https://evil.example/chat", "/v1/../admin", "/v1%2f..%2fadmin"):
        with pytest.raises(ValidationError):
            EndpointOverrides.model_validate({"chat_completions": path})


@pytest.mark.asyncio
async def test_private_http_requires_opt_in_and_public_http_is_still_rejected():
    guard = URLGuard(resolver=lambda host, port: ["10.0.0.2"])
    with pytest.raises(UnsafeUpstreamURL):
        await guard.validate("http://internal.example")
    await guard.validate("http://internal.example", allow_private_network=True)
    with pytest.raises(UnsafeUpstreamURL):
        await guard.validate("http://8.8.8.8", allow_private_network=True)




@pytest.mark.asyncio
async def test_known_context_window_is_enforced_without_silent_truncation(tmp_path):
    config = config_data()
    config["providers"][0]["base_urls"][0]["manual_models"][0]["context_window"] = 4096
    async with make_env(tmp_path, config=config) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "messages": [{"role": "user", "content": "x" * 12_000}]},
        )
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "context_length_exceeded"
        assert not [call for call in env["mock"].calls if call["method"] == "POST"]




@pytest.mark.asyncio
async def test_manual_model_can_be_added_when_catalog_is_empty(tmp_path):
    config = config_data(free_only=True, model_id="manual-only-model")
    config["providers"][0]["base_urls"][0]["manual_models"] = [{
        "id": "manual-only-model",
        "pricing": "free",
        "context_window": 8192,
        "capabilities": {"chat": True, "streaming": True},
    }]
    async with make_env(tmp_path, ProviderMock(models=[]), config) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert response.status_code == 200, response.text
        post = [call for call in env["mock"].calls if call["method"] == "POST"][-1]
        assert post["body"]["model"] == "manual-only-model"










@pytest.mark.asyncio
async def test_reasoning_enable_and_disable_are_translated(tmp_path):
    async with make_env(tmp_path) as env:
        key = await issue_key(env["client"])
        headers = {"Authorization": f"Bearer {key}"}
        for reasoning_enabled, expected in ((True, "medium"), (False, "none")):
            response = await env["client"].post(
                "/v1/chat/completions",
                headers=headers,
                json={
                    "model": "hopexai",
                    "reasoning_enabled": reasoning_enabled,
                    "messages": [{"role": "user", "content": "hello"}],
                },
            )
            assert response.status_code == 200, response.text
            call = [call for call in env["mock"].calls if call["method"] == "POST"][-1]
            assert call["body"]["reasoning_effort"] == expected


@pytest.mark.asyncio
async def test_stream_usage_is_emitted_once(tmp_path):
    mock = ProviderMock()
    mock.streaming = True
    async with make_env(tmp_path, mock) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "stream": True, "messages": [{"role": "user", "content": "hello"}]},
        )
        assert response.status_code == 200
        assert response.text.count('"usage"') == 1
        assert '"prompt_tokens":4' in response.text
        assert '"completion_tokens":3' in response.text


@pytest.mark.asyncio
async def test_stream_does_not_fallback_after_public_output(tmp_path):
    provider = ProviderMock()
    provider.stream_fail_after_first = True
    async with make_env(tmp_path, provider) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "stream": True, "messages": [{"role": "user", "content": "stream"}]},
        )
        assert response.status_code == 200
        assert "first output" in response.text
        assert '"error"' in response.text
        calls = [call for call in provider.calls if call["method"] == "POST"]
        assert len(calls) == 1

@pytest.mark.asyncio
async def test_revoking_key_deletes_encrypted_response_state(tmp_path):
    async with make_env(tmp_path) as env:
        key = await issue_key(env["client"])
        headers = {"Authorization": f"Bearer {key}"}
        response = await env["client"].post(
            "/v1/responses", headers=headers,
            json={"model": "hopexai", "input": "private conversation"},
        )
        assert response.status_code == 200, response.text
        response_id = response.json()["id"]
        key_record = await env["app"].state.key_service.authenticate(key)
        async with env["app"].state.sessions() as session:
            response_count = await session.scalar(select(func.count()).select_from(ResponseState))
            assert response_count == 1
        assert await env["app"].state.key_service.revoke(key_record.id)
        async with env["app"].state.sessions() as session:
            response_count = await session.scalar(select(func.count()).select_from(ResponseState))
            assert response_count == 0
        late_save = await env["app"].state.runtime_state.save_response_messages(
            "resp_late", key_record.id, [], 3600, None, None, None,
        )
        assert late_save is False
        continuation = await env["client"].post(
            "/v1/responses", headers=headers,
            json={"model": "hopexai", "previous_response_id": response_id, "input": "continue"},
        )
        assert continuation.status_code == 401


@pytest.mark.asyncio
async def test_stream_iterator_closes_upstream_on_cancellation():
    raw_config = config_data()
    raw_config.pop("_test_model", None)
    config = GatewayConfig.model_validate(raw_config)
    provider = config.providers[0]
    base = provider.base_urls[0]
    candidate = Candidate(
        provider=provider,
        base=base,
        model_id="model",
        api_format="openai_chat",
        endpoints={"chat_completions": ["/v1/chat/completions"]},
        capabilities={"chat": True},
        pricing="unknown",
        context_window=None,
        provider_priority=provider.priority,
        provider_weight=provider.selection_weight,
        model_weight=1.0,
    )
    canonical: CanonicalRequest = parse_chat_request(
        {"model": "hopexai", "stream": True, "messages": [{"role": "user", "content": "cancel"}]}, 20, 5,
    )

    class FakeSession:
        closed = False

        async def deltas(self):
            yield CanonicalDelta(content="first")
            await asyncio.Event().wait()

        async def close(self):
            self.closed = True

    class FakeRegistry:
        async def candidates(self, config, request):
            return [candidate]

        def choose(self, candidates, request, **kwargs):
            return candidate

        def endpoint_kind(self, candidate, public_kind):
            return "chat_completions"

    class FakeState:
        async def load_affinity(self, key):
            return None

    class FakeUpstream:
        session = FakeSession()

        async def begin_stream(self, *args):
            return self.session

    upstream = FakeUpstream()
    router = GatewayRouter(FakeRegistry(), upstream, FakeState())
    iterator = router.stream(config, canonical, "request-id", "key-id", None)
    candidate_result, delta = await anext(iterator)
    assert candidate_result is candidate
    assert delta.content == "first"
    await iterator.aclose()
    assert upstream.session.closed is True

