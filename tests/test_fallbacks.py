from __future__ import annotations

import pytest

from tests.helpers import ProviderMock, config_data, make_env


async def issue_key(client):
    response = await client.post("/api/keys", json={}, headers={"Origin": "http://testserver"})
    assert response.status_code == 200, response.text
    return response.json()["api_key"]


@pytest.mark.asyncio
async def test_upstream_500_returns_503_after_single_attempt(tmp_path):
    provider = ProviderMock()
    provider.return_500 = True
    async with make_env(tmp_path, provider) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert response.status_code == 503, response.text
        calls = [c for c in provider.calls if c["method"] == "POST"]
        assert len(calls) == 1


@pytest.mark.asyncio
async def test_relative_chat_override_keeps_the_configured_version_prefix(tmp_path):
    async with make_env(tmp_path) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert response.status_code == 200, response.text
        calls = [c for c in env["mock"].calls if c["method"] == "POST"]
        assert calls and calls[-1]["path"] == "/v1/chat/completions"
        assert calls[-1]["body"]["model"] == "void-v1-flash"


@pytest.mark.asyncio
async def test_invalid_endpoint_is_not_retried(tmp_path):
    provider = ProviderMock()
    provider.host_failures["provider.mock"] = (404, {"error": {"message": "not found"}}, {})
    async with make_env(tmp_path, provider) as env:
        key = await issue_key(env["client"])
        response = await env["client"].post(
            "/v1/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json={"model": "hopexai", "messages": [{"role": "user", "content": "hello"}]},
        )
        assert response.status_code == 503, response.text
        calls = [c for c in provider.calls if c["method"] == "POST"]
        assert len(calls) == 1
