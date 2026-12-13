# HopeXAI

HopeXAI is a free, OpenAI-compatible API gateway with one stable model id, `hopexai`, powered by Void V1 Flash from 0vai. Clients connect once to `https://hopexfreeai.vercel.app/v1` and keep working through upstream changes, because the upstream model, provider, and credentials stay entirely server-side.

Live site: https://hopexfreeai.vercel.app

## Features

### Free API keys, one model id

- Generate a free gateway API key (`hx_...`) on the homepage. Keys are shown once and are used as `Authorization: Bearer hx_...`.
- Every request uses the same public model id, `hopexai`, in both the Chat Completions and Responses APIs.
- Keys are rate limited per key by default (120 requests per minute), and key generation is throttled per IP.

### Reasoning, exposed properly

- Responses include native `reasoning_content` in Chat Completions (streamed and non-streamed) and reasoning items in the Responses API.
- Control depth with `reasoning_effort` (`minimal`, `low`, `medium`, `high`, `extra_high`, `maximum`), a numeric `reasoning_budget` in tokens, or turn reasoning off explicitly.
- Set `include_reasoning: true` (or `include: ["reasoning.summary"]` on the Responses API) to also receive cleaned reasoning summaries.

### Tool calling and agentic workflows

- Full function tool support: declare `tools`, set `tool_choice`, receive streamed `tool_calls`, return results as `tool` messages, and continue the conversation.
- The Responses API supports `function_call` and `function_call_output` items, plus local `previous_response_id` chaining outside serverless runtimes.
- Reasoning produced before and after tool calls is preserved in the stream, so agent frameworks can display a complete trace.

### Vision and long context

- Image inputs are supported end to end and passed through to the model.
- Context window is 262,144 tokens, enforced before dispatch with a clear error instead of silent truncation.
- Output tokens default to 8192 and can be raised to a 65536 maximum per request.

### Built for production gateways

- Chat Completions and Responses APIs in one deployment, both with streaming if requested.
- Structured output through `response_format`, including JSON schema mode.
- SSRF-guarded outbound requests with DNS pinning, strict request validation, and size limits.
- Stateless signed gateway keys on Vercel, so keys work across serverless instances without a shared database.
- A small private homepage for key generation, with no provider or upstream details exposed to clients.

## Quick start

Generate a key on the homepage, then call the API:

```bash
curl https://hopexfreeai.vercel.app/v1/chat/completions \
  -H "Authorization: Bearer hx_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "hopexai",
    "messages": [
      {"role": "user", "content": "Write a haiku about autumn leaves."}
    ],
    "stream": false
  }'
```

The same key and model id work against `POST /v1/responses`:

```bash
curl https://hopexfreeai.vercel.app/v1/responses \
  -H "Authorization: Bearer hx_YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "hopexai",
    "input": "Write a haiku about autumn leaves."
  }'
```

## Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /` | Landing page with key generation |
| `GET /healthz` | Liveness check |
| `GET /readyz` | Database and configuration readiness |
| `POST /api/keys` | Issue a gateway API key (same-site requests only) |
| `GET /v1/models` | List the public model |
| `POST /v1/chat/completions` | Chat completions, streamed or not |
| `POST /v1/responses` | Responses API, streamed or not |

## Configuration

There is exactly one upstream: Void V1 Flash served by 0vai at `https://0vai.vercel.app/api/v1`, configured in `config/hopexai.config.yaml` with a single manual model entry (`void-v1-flash`, 262,144 context, chat, streaming, vision, function calling, structured output, and reasoning capabilities). There is no provider discovery or model switching.

The upstream 0vai key currently lives in that YAML file in this private repository, so a fresh deployment works without extra setup. To move it to a server environment variable instead, set `HOPEXAI_0VAI_API_KEY` in Vercel and change the provider `api_keys` entry to `${HOPEXAI_0VAI_API_KEY}`. Never put the upstream key in client settings or browser code, and rotate it from the 0vai API keys page if this repository is ever shared.

On Vercel you must also set **`HOPEXAI_MASTER_KEY`**: a stable random 32-byte signing key (64 hex characters or base64url; `python3 -c 'import secrets; print(secrets.token_urlsafe(32))'` generates one). It signs gateway keys and encrypts stored conversation state. Changing it invalidates every issued gateway key, so keep it unchanged across deployments.

## Run locally

```bash
make setup      # create local state and encryption key
make validate   # validate the active configuration
make test       # compile checks and the test suite
make run        # serve on http://127.0.0.1:8000
```

Requirements are in `pyproject.toml` (Python 3.11 or later). Locally, gateway keys are stored hashed in SQLite and can be listed or revoked with the `hopexai keys` CLI commands. No `DATABASE_URL`, second backend, or proxy secret is required for the single-Vercel-project setup.

## Security notes

- Upstream credentials and provider details never reach clients; responses always report the public model `hopexai`.
- Gateway keys are stored only as hashes locally, or as signed stateless tokens on Vercel.
- Requests are size-limited, tool definitions are validated, and outbound calls go through an SSRF-guarded transport.
