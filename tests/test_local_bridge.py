from __future__ import annotations

import io
import json
import zipfile

import httpx
import pytest

from app.main import SHOT_TEXT
from tests.helpers import ProviderMock, make_env

ORIGIN = "http://testserver"
WORKSPACE = "a" * 64
HEADERS = {"Origin": ORIGIN, "X-HopeXAI-Workspace": WORKSPACE}
FILE_ONE = "0123456789abcdef01234567"
FILE_TWO = "89abcdef0123456789abcdef"


def sse_response(events: list[dict]) -> httpx.Response:
    chunks = []
    for event in events:
        chunks.append(f"data: {json.dumps(event)}\n\n")
    chunks.append("data: [DONE]\n\n")
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, content="".join(chunks).encode())


def text_stream(text: str) -> httpx.Response:
    return sse_response([
        {"id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
         "choices": [{"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}]},
        {"id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
         "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
         "usage": {"prompt_tokens": 4, "completion_tokens": 2, "total_tokens": 6}},
    ])


def reasoning_stream(thought: str, text: str = "", calls: list[dict] | None = None) -> httpx.Response:
    delta: dict = {"role": "assistant", "reasoning_content": thought}
    if calls is not None:
        delta["tool_calls"] = [{
            "index": index, "id": call["id"], "type": "function",
            "function": {"name": call["name"], "arguments": json.dumps(call["arguments"]) if not isinstance(call["arguments"], str) else call["arguments"]},
        } for index, call in enumerate(calls)]
    elif text:
        delta["content"] = text
    return sse_response([
        {"id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
         "choices": [{"index": 0, "delta": delta, "finish_reason": None}]},
        {"id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
         "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls" if calls is not None else "stop"}]},
    ])


def tool_call_stream(calls: list[dict]) -> httpx.Response:
    events = []
    for index, call in enumerate(calls):
        arguments = call["arguments"]
        if not isinstance(arguments, str):
            arguments = json.dumps(arguments)
        events.append({
            "id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
            "choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{
                "index": index, "id": call["id"], "type": "function",
                "function": {"name": call["name"], "arguments": arguments},
            }]}, "finish_reason": None}],
        })
    events.append({
        "id": "up-stream", "object": "chat.completion.chunk", "model": "private-model-name",
        "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
    })
    return sse_response(events)


class ScriptedProvider(ProviderMock):
    def __init__(self, script):
        super().__init__()
        self.script = list(script)
        self.upstream_chats: list[dict] = []

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path == "/v1/chat/completions":
            body = json.loads(request.content or b"{}")
            self.upstream_chats.append(body)
            step = self.script.pop(0)
            return step(body) if callable(step) else step
        return await super().__call__(request)


def events_of(response: httpx.Response) -> list[dict]:
    events = []
    for line in response.text.splitlines():
        if not line.startswith("data: "):
            continue
        payload = line[6:].strip()
        if payload == "[DONE]":
            continue
        events.append(json.loads(payload))
    return events


def splice_local(resume: list[dict], local_items: list[dict], results: dict[str, str]) -> list[dict]:
    base = [dict(item) for item in resume]
    inserted = 0
    for item in local_items:
        at = max(0, min(len(base), item["insert_at"] + inserted))
        message = {"role": "tool", "tool_call_id": item["id"], "content": results[item["id"]]}
        base = [*base[:at], message, *base[at:]]
        inserted += 1
    return base


@pytest.mark.asyncio
async def test_file_view_image_bridge_attaches_vision_input_for_model(tmp_path):
    provider = ScriptedProvider([
        tool_call_stream([{"id": "call_view", "name": "file_view_image", "arguments": {"file_id": FILE_ONE}}]),
        text_stream("The picture shows a red circle."),
    ])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        payload = {
            "messages": [{"role": "user", "content": "Describe the image in my Files."}],
            "effort": "off",
            "files": [{"id": FILE_ONE, "name": "photo.png", "type": "image/png", "size": 1200}],
            "skills": [],
            "agents_md": "Answer in one sentence.",
        }
        first = await client.post("/api/test", headers=HEADERS, json=payload)
        assert first.status_code == 200, first.text
        events = events_of(first)
        local_event = next(event["local"] for event in events if "local" in event)
        resume_event = next(event["resume"] for event in events if "resume" in event)
        assert [item["name"] for item in local_event] == ["file_view_image"]
        assert local_event[0]["args"] == {"file_id": FILE_ONE}
        assert resume_event[-1]["tool_calls"][0]["id"] == "call_view"
        assert "photo.png" in (provider.upstream_chats[0]["messages"][0]["content"])
        assert "[image]" in provider.upstream_chats[0]["messages"][0]["content"]
        assert "Answer in one sentence." in provider.upstream_chats[0]["messages"][0]["content"]

        image = "data:image/jpeg;base64,Y2F0"
        spliced = splice_local(
            resume_event, local_event,
            {"call_view": "The image photo.png is attached below."},
        )
        payload["resume"] = spliced
        payload["local_images"] = [image]
        second = await client.post("/api/test", headers=HEADERS, json=payload)
        assert second.status_code == 200, second.text
        second_events = events_of(second)
        assert any(event.get("choices", [{}])[0].get("delta", {}).get("content") == "The picture shows a red circle."
                   for event in second_events)
        trace = next(event["trace"] for event in second_events if "trace" in event)
        assert trace[0]["tool_calls"][0]["function"]["name"] == "file_view_image"
        assert trace[1]["tool_call_id"] == "call_view"

        sent = provider.upstream_chats[1]["messages"]
        tool_messages = [item for item in sent if item.get("role") == "tool"]
        assert tool_messages[-1]["content"] == "The image photo.png is attached below."
        image_messages = [item for item in sent if item.get("role") == "user" and isinstance(item.get("content"), list)]
        assert len(image_messages) == 1
        assert image_messages[0]["content"][0]["text"] == SHOT_TEXT
        assert image_messages[0]["content"][1]["image_url"]["url"] == image


@pytest.mark.asyncio
async def test_mixed_local_and_server_tool_results_keep_call_order(tmp_path):
    provider = ScriptedProvider([
        tool_call_stream([
            {"id": "local_one", "name": "file_list", "arguments": {}},
            {"id": "server_one", "name": "unknown_tool", "arguments": {}},
            {"id": "local_two", "name": "list_skills", "arguments": {}},
        ]),
        text_stream("Done."),
    ])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        payload = {
            "messages": [{"role": "user", "content": "List files and skills."}],
            "effort": "off",
            "files": [{"id": FILE_TWO, "name": "notes.txt", "type": "text/plain", "size": 5}],
            "skills": [{"name": "study-buddy", "description": "Helps study"}],
        }
        first = await client.post("/api/test", headers=HEADERS, json=payload)
        assert first.status_code == 200, first.text
        events = events_of(first)
        local_items = next(event["local"] for event in events if "local" in event)
        resume = next(event["resume"] for event in events if "resume" in event)
        assert [item["id"] for item in local_items] == ["local_one", "local_two"]
        assert [item["insert_at"] for item in local_items] == [1, 2]
        assert resume[0]["role"] == "assistant"
        assert resume[1]["tool_call_id"] == "server_one"

        spliced = splice_local(resume, local_items, {
            "local_one": "notes.txt",
            "local_two": "study-buddy",
        })
        assert [(item.get("role"), item.get("tool_call_id")) for item in spliced] == [
            ("assistant", None), ("tool", "local_one"), ("tool", "server_one"), ("tool", "local_two"),
        ]
        payload["resume"] = spliced
        second = await client.post("/api/test", headers=HEADERS, json=payload)
        assert second.status_code == 200, second.text
        sent = provider.upstream_chats[1]["messages"]
        assert [item.get("tool_call_id") for item in sent if item.get("role") == "tool"] == [
            "local_one", "server_one", "local_two",
        ]


@pytest.mark.asyncio
async def test_local_images_keep_all_new_images_and_strip_older_screenshots(tmp_path):
    provider = ScriptedProvider([text_stream("First."), text_stream("Third.")])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        first_payload = {
            "messages": [{"role": "user", "content": "Compare these."}],
            "effort": "off",
            "local_images": ["data:image/jpeg;base64,b25l", "data:image/png;base64,dHdv"],
        }
        first = await client.post("/api/test", headers=HEADERS, json=first_payload)
        assert first.status_code == 200, first.text
        sent_first = provider.upstream_chats[0]["messages"]
        first_images = [item for item in sent_first if item.get("role") == "user" and isinstance(item.get("content"), list)]
        assert [item["content"][1]["image_url"]["url"] for item in first_images] == [
            "data:image/jpeg;base64,b25l", "data:image/png;base64,dHdv",
        ]

        old_shot = first_images[0]
        third = await client.post("/api/test", headers=HEADERS, json={
            "messages": [{"role": "user", "content": "Now this one."}],
            "effort": "off",
            "resume": [old_shot],
            "local_images": ["data:image/jpeg;base64,dGhyZWU="],
        })
        assert third.status_code == 200, third.text
        sent_third = provider.upstream_chats[1]["messages"]
        assert sent_third[2] == {"role": "user", "content": "(older screenshot removed)"}
        images_after = [item for item in sent_third if item.get("role") == "user" and isinstance(item.get("content"), list)]
        assert len(images_after) == 1
        assert images_after[0]["content"][1]["image_url"]["url"] == "data:image/jpeg;base64,dGhyZWU="
        assert "b25l" not in json.dumps(sent_third)

        rejected = await client.post("/api/test", headers=HEADERS, json={
            "messages": [{"role": "user", "content": "Bad image."}],
            "effort": "off",
            "local_images": ["javascript:alert(1)"],
        })
        assert rejected.status_code == 400


@pytest.mark.asyncio
async def test_install_skill_creates_browser_payload_then_resumes(tmp_path):
    provider = ScriptedProvider([
        tool_call_stream([{
            "id": "call_install",
            "name": "install_skill",
            "arguments": {
                "name": "Study Buddy",
                "description": "Builds flashcards",
                "instructions": "Turn the user's notes into short flashcards.",
                "files": [{"path": "templates/card.txt", "content": "Q: {q}\nA: {a}"}],
            },
        }]),
        text_stream("Installed Study Buddy."),
    ])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        payload = {
            "messages": [{"role": "user", "content": "Create a study skill."}],
            "effort": "off",
        }
        first = await client.post("/api/test", headers=HEADERS, json=payload)
        assert first.status_code == 200, first.text
        events = events_of(first)
        local_items = next(event["local"] for event in events if "local" in event)
        resume = next(event["resume"] for event in events if "resume" in event)
        item = local_items[0]
        assert item["name"] == "install_skill"
        skill = item["payload"]["skills"][0]
        assert skill["name"] == "study-buddy"
        assert skill["description"] == "Builds flashcards"
        assert skill["files"][0]["content_type"] == "text/plain"

        payload["resume"] = splice_local(resume, local_items, {
            "call_install": "Installed skill: study-buddy. It is saved in the user's browser Skills.",
        })
        second = await client.post("/api/test", headers=HEADERS, json=payload)
        assert second.status_code == 200, second.text
        assert any(event.get("choices", [{}])[0].get("delta", {}).get("content") == "Installed Study Buddy."
                   for event in events_of(second))
        sent = provider.upstream_chats[1]["messages"]
        assert any(item.get("role") == "tool" and "Installed skill: study-buddy" in item.get("content", "")
                   for item in sent)


@pytest.mark.asyncio
async def test_coding_tools_restore_linux_sandbox_path_without_blob_sync(tmp_path, monkeypatch):
    provider = ScriptedProvider([
        tool_call_stream([{"id": "call_term", "name": "terminal", "arguments": {"command": "uname -s"}}]),
        text_stream("Linux."),
    ])
    calls = []

    async def fake_allow(workspace, ip, store):
        calls.append(("allow", workspace, ip, store))
        return None

    async def fake_start(workspace):
        calls.append(("start", workspace))
        return object()

    def fake_is_running(workspace):
        return False

    async def fake_tool(name, args, workspace, store=None):
        calls.append(("tool", name, args, workspace, store))
        return True, "Linux\n"

    monkeypatch.setattr("app.sandbox.allow", fake_allow)
    monkeypatch.setattr("app.sandbox.start", fake_start)
    monkeypatch.setattr("app.sandbox.is_running", fake_is_running)
    monkeypatch.setattr("app.sandbox.tool", fake_tool)
    async with make_env(tmp_path, provider, vercel_runtime=True) as env:
        client = env["client"]
        payload = {"messages": [{"role": "user", "content": "Use the Linux terminal to check uname"}], "effort": "off"}
        response = await client.post("/api/test", headers=HEADERS, json=payload)
        assert response.status_code == 200, response.text
        events = events_of(response)
        step_names = [event["step"]["name"] for event in events if "step" in event]
        assert "linux" in step_names
        assert any(name in {"terminal", "install", "download"} for name in step_names)
        exported = [tool["function"]["name"] for tool in provider.upstream_chats[0]["tools"]]
        assert "terminal" in exported and "run_code" in exported and "git_clone" in exported
        assert any(event.get("choices", [{}])[0].get("delta", {}).get("content") == "Linux." for event in events)
        assert any(call[0] == "allow" and call[3] is None for call in calls)
        assert any(call[0] == "tool" and call[1] == "terminal" and call[4] is None for call in calls)


@pytest.mark.asyncio
async def test_preview_tools_bridge_and_preview_shell_csp(tmp_path):
    provider = ScriptedProvider([
        tool_call_stream([
            {"id": "call_preview", "name": "show_preview", "arguments": {"title": "Demo", "html": "<h1>Hello</h1>"}},
            {"id": "call_model", "name": "get_model", "arguments": {}},
        ]),
    ])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        payload = {"messages": [{"role": "user", "content": "Preview a page and show my model."}], "effort": "off"}
        response = await client.post("/api/test", headers=HEADERS, json=payload)
        assert response.status_code == 200, response.text
        events = events_of(response)
        local = next(event["local"] for event in events if "local" in event)
        assert [item["name"] for item in local] == ["show_preview", "get_model"]
        assert local[0]["args"]["title"] == "Demo"
        step_names = [event["step"]["name"] for event in events if "step" in event]
        assert "show_preview" in step_names and "get_model" in step_names
        assert {"show_preview", "get_model"} <= {event.get("step", {}).get("name") for event in events}
        csp = (await client.get("/test")).headers["content-security-policy"]
        assert "frame-src 'self'" in csp
        shell = await client.get("/preview-shell")
        assert shell.status_code == 200
        shell_csp = shell.headers["content-security-policy"]
        assert "script-src 'unsafe-inline'" in shell_csp
        assert "connect-src 'none'" in shell_csp
        assert "hope-preview-ready" in shell.text


@pytest.mark.asyncio
async def test_import_extract_routes_are_stateless_and_validated(tmp_path):
    async with make_env(tmp_path) as env:
        client = env["client"]
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("helper/SKILL.md", "---\nname: Helper\ndescription: Formats notes\n---\nKeep notes short.")
            archive.writestr("helper/reference.txt", "reference text")
        archive_bytes = buffer.getvalue()
        imported = await client.post(
            "/api/skills/import", headers={**HEADERS, "Content-Type": "application/zip"}, content=archive_bytes,
        )
        assert imported.status_code == 200, imported.text
        skills = imported.json()["skills"]
        assert skills[0]["name"] == "helper"
        assert skills[0]["files"][0]["path"] == "reference.txt"
        bad = await client.post(
            "/api/skills/import", headers={**HEADERS, "Content-Type": "application/zip"}, content=b"not a zip",
        )
        assert bad.status_code == 400
        assert "not a valid ZIP" in bad.json()["error"]["message"]

        extracted = await client.post(
            "/api/extract?name=notes.txt&mode=text", headers=HEADERS, content=b"line one\nline two",
        )
        assert extracted.status_code == 200, extracted.text
        assert extracted.json()["text"] == "line one\nline two"
        listing = await client.post(
            "/api/extract?name=helper.zip&mode=zip_list", headers=HEADERS, content=archive_bytes,
        )
        assert listing.status_code == 200, listing.text
        assert "helper/SKILL.md" in listing.json()["text"]
        read = await client.post(
            "/api/extract?name=helper.zip&mode=zip_read&member=helper/reference.txt",
            headers=HEADERS, content=archive_bytes,
        )
        assert read.status_code == 200, read.text
        assert read.json()["text"] == "reference text"
        forbidden = await client.post(
            "/api/extract?name=notes.txt&mode=text",
            headers={"Origin": "https://evil.example", "X-HopeXAI-Workspace": WORKSPACE},
            content=b"nope",
        )
        assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_builtin_reads_one_skill_per_step_and_reasoning_rounds_are_thinking_steps(tmp_path):
    provider = ScriptedProvider([
        reasoning_stream("First thought", calls=[
            {"id": "call_read_a", "name": "read_builtin", "arguments": {"name": "karpathy-guidelines"}},
            {"id": "call_read_b", "name": "read_builtin", "arguments": {"name": "frontend-design"}},
        ]),
        reasoning_stream("Second thought", text="Done."),
    ])
    async with make_env(tmp_path, provider) as env:
        client = env["client"]
        response = await client.post("/api/test", headers=HEADERS, json={
            "messages": [{"role": "user", "content": "Build a page"}], "effort": "high",
        })
        assert response.status_code == 200, response.text
        steps = [event["step"] for event in events_of(response) if "step" in event]
        reads = [step for step in steps if step["name"] == "read_builtin" and step["status"] == "done"]
        assert [step["detail"] for step in reads] == ["karpathy-guidelines", "frontend-design"]
        assert "## Built-in skill: karpathy-guidelines" in reads[0]["output"]
        assert "## Built-in skill: frontend-design" not in reads[0]["output"]
        assert "## Built-in skill: frontend-design" in reads[1]["output"]
        assert "## Built-in skill: karpathy-guidelines" not in reads[1]["output"]
        thoughts = [step for step in steps if step["name"] == "thinking" and step.get("thought")]
        assert [step["thought"] for step in thoughts] == ["First thought", "Second thought"]
        assert len({step["id"] for step in thoughts}) == 2
        assert not any(step["name"] == "reading" for step in steps)
        schema = next(tool["function"]["parameters"] for tool in provider.upstream_chats[0]["tools"]
                      if tool["function"]["name"] == "read_builtin")
        assert list(schema["properties"]) == ["name"]
