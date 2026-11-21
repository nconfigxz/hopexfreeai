# HopeXAI

HopeXAI is a single-project OpenAI-compatible gateway. It exposes one public model name, **`hopexai`**, and routes compatible Chat Completions and Responses requests to the providers configured in the active YAML file.

## Deploy the whole project to GitHub and Vercel

One Vercel project serves the landing page and runs the FastAPI API. There is no separately hosted backend, proxy service, or external database to provision. The active provider file is **`config/hopexai.config.yaml`**; edit that file directly before deploying. Vercel bundles it with the Python Function.

### 1. Download, extract, and edit the active config

1. Download the HopeXAI ZIP and extract it. Keep the project files together at the repository root; do not upload the ZIP as a single file.
2. Open **`config/hopexai.config.yaml`** and verify each provider's base URL, API format, and endpoint match that provider's documentation. Keep provider secrets in Vercel environment variables; this active config already uses `${VARIABLE_NAME}` references. For `endpoint_overrides`, a path without a leading slash is relative to the base URL path; a leading slash starts at the origin root.
3. The included defaults request **4,096 output tokens** and enforce a HopeXAI maximum of **8,192**. If an upstream rejects an output-token parameter or limit, HopeXAI can switch to a recognized alternative parameter or retry with progressively lower limits, up to ten bounded retries, but only for a definite pre-output validation rejection. Known smaller model context windows are handled before selection. Streaming retries happen before the first token is sent to the client; HopeXAI never restarts a stream after output has begun. An unrelated invalid request is not silently modified.
4. For OpenAI Chat-compatible providers, use `api_format: openai_chat`. For OpenAI Responses-compatible providers, use `api_format: openai_responses`. For Anthropic Messages-compatible providers, use `api_format: anthropic` and the provider's documented auth settings (often `x-api-key`, not Bearer auth). Only mark capabilities as supported when the provider confirms them.

**Never put provider credentials in Git, YAML, client settings, or browser code.** The active config keeps the real secrets in Vercel environment variables. Add the variable(s) for each enabled provider:

- `HOPEXAI_XKIRO_API_KEY`
- `HOPEXAI_OPENROUTER_API_KEY`
- `HOPEXAI_NVIDIA_API_KEY`
- `HOPEXAI_TOKENHARBOR_API_KEY`
- `HOPEXAI_GOOGLE_GEMINI_API_KEY`

Each provider's `api_keys` entry references its corresponding `${VARIABLE_NAME}`. HopeXAI resolves those references server-side at startup. An enabled provider whose referenced variable is missing prevents the configuration from loading, so either set its secret or disable that provider in the YAML. The generated HopeXAI client key (`hx_v1...`) and `HOPEXAI_MASTER_KEY` do not replace upstream provider API keys.

### 2. Push the extracted project to GitHub

Create a GitHub repository and upload the **contents** of the extracted folder. A private repository is recommended for source control, but never put provider secrets in the YAML or Git history. With Git installed, the commands from the project directory are:

```bash
git init -b main
git add .
git commit -m "Deploy HopeXAI"
git remote add origin https://github.com/YOUR-ACCOUNT/YOUR-REPOSITORY.git
git push -u origin main
```

The active config already references server-side provider variables. Do not commit `.env` files, local databases, or a generated `private/master.key`.

### 3. Import the repository into Vercel and set environment variables

In Vercel, create a **New Project**, import the GitHub repository, and keep the project root pointed at the repository root. Vercel uses `pyproject.toml` (`app.main:app`) and `vercel.json` for the FastAPI Function and bundled static files.

In **Project → Settings → Environment Variables**, add this required variable for Production before deploying:

- **`HOPEXAI_MASTER_KEY`** — a stable random 32-byte signing key. Generate a URL-safe value locally with:

  ```bash
  python3 -c 'import secrets; print(secrets.token_urlsafe(32))'
  ```

  Paste the generated value into Vercel; do not put it in the provider YAML or browser code. Keep it unchanged across deployments. Changing it invalidates every HopeXAI API key already issued.

Also add the provider variables listed in step 1 for every enabled provider. Set them for Production (and Preview too only if you test preview deployments), then redeploy so the function can use them.

Choose **Production** for the live deployment. Add variables for Preview only if you will test preview deployments, ideally with separate test credentials. After adding or changing an environment variable, redeploy: Vercel applies changed values to new deployments.

No `DATABASE_URL`, second backend URL, proxy secret, or `HOPEXAI_CONFIG_YAML` variable is required for this single-Vercel setup. `HOPEXAI_MASTER_KEY` must decode to exactly 32 bytes (64 hex characters or base64url); a `secrets.token_urlsafe(32)` value meets that requirement.

### 4. Deploy and use `hopexfreeai.vercel.app`

Deploy the imported project. In Vercel's **Settings → Domains**, use or assign `hopexfreeai.vercel.app` to this project if that domain is available in your Vercel account. The site and API share the same origin; the API base URL displayed by the page is `https://hopexfreeai.vercel.app/v1`.

Open the deployed site and select **Generate API key**. Copy the key immediately; it is shown once. That key authenticates your client to HopeXAI; the server separately needs valid upstream provider credentials from the Vercel variables above. Use the HopeXAI key as a Bearer token:

```bash
curl https://hopexfreeai.vercel.app/v1/chat/completions \
  -H 'Authorization: Bearer hx_v1.YOUR_HOPEXAI_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"model":"hopexai","messages":[{"role":"user","content":"Hello"}]}'
```

`GET /v1/models` returns only the public `hopexai` name. Requests are served by the same Vercel project as the landing page.

#### Function tools

HopeXAI supports OpenAI-compatible function tools on both public request endpoints. Chat Completions expects `tools` to be a JSON array such as `[{"type":"function","function":{"name":"lookup","parameters":{"type":"object","properties":{}}}}]`; Responses expects the corresponding array form with `name` and `parameters` at the top level of each function item. `tool_choice` supports `auto`, `none`, `required`, or a declared function.

There is **no tool-count cap by default**: HopeXAI forwards all valid function tools that fit in the request body, and assistant `tool_calls` histories have no separate count cap. Set `HOPEXAI_MAX_TOOLS` to a non-negative integer only if you want an explicit per-request cap (`0` rejects any non-empty tools array). The request body is still limited to 2 MB by default and can be raised with `HOPEXAI_MAX_REQUEST_BYTES` (up to 50 MB). The `tools` value must be an array, not a single object. Only OpenAI-compatible function tools are currently supported (not provider-specific MCP or computer-use tool types). Requests containing tools are routed only to upstream models whose metadata or configuration confirms `function_calling`; configure that capability only when the provider supports it. The upstream provider may impose its own tool-count, request-size, or schema limits. HopeXAI does not silently remove tools and retry, because that would change the request's meaning.

### 5. If key generation fails

The refreshed project includes a Vercel-mode key-issuance smoke test. Key issuance requires the stable `HOPEXAI_MASTER_KEY`; if the site was deployed without it, add the variable and redeploy. Also check that `config/hopexai.config.yaml` is present in the GitHub repository and that any `${...}` provider-key references have matching Vercel environment variables. For a continuing 500/503, open the latest Vercel deployment's **Function/Runtime Logs** and check the startup/configuration error. The page now shows the HTTP status, API error code when present, and request ID to help find the matching log entry; never send anyone your API key or provider credentials.

A 429 message means the per-instance key-issuance throttle was reached; wait and retry. These limits are best-effort and local to a warm function instance, not a global account quota.

The deployed site will not change just because a new ZIP exists: push the refreshed project to GitHub and let Vercel create a new deployment. The scroll and button styling fixes in this project take effect in that deployment.

## Configuration and local development

The single active provider file is `config/hopexai.config.yaml`. The same file is used locally and bundled for Vercel. Do not create a second example file or set `HOPEXAI_CONFIG_YAML` for Vercel. Run configuration validation before pushing:

```bash
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
python -m app.cli setup
python -m app.cli config validate
```

If the file references provider keys through `${VARIABLE_NAME}`, set those environment variables in the shell before validation or running the app. For local development, start the gateway with:

```bash
python -m app.cli db migrate
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Then open `http://localhost:8000`. Local mode stores keys and state in its local database and a permission-restricted master key. It is different from Vercel's serverless key mode.

To run the automated suite:

```bash
pip install -e '.[test]'
pytest -q
make validate
```

Tests use mocked providers; they do not make a paid call or verify the live credentials in your Vercel account.

## Serverless behavior and security notes

- Vercel function filesystems are ephemeral. SQLite is only an instance-local cache for discovery and health; it is not durable database storage. HopeXAI keys are signed and work across instances when `HOPEXAI_MASTER_KEY` remains stable.
- In Vercel mode, individual API keys cannot be listed or revoked. Rotating the master key invalidates all issued HopeXAI keys. Key-generation and request throttles, provider health/cooldowns, and discovery caches are per warm function instance—not global quotas.
- Responses `previous_response_id` history is not persisted in Vercel mode. Send full conversation context in each request; Responses reports `store: false`.
- Ambiguous upstream failures are not replayed by default because a provider might already have processed a billable request. Output-token retries are limited to recognized validation errors, and streams are never switched after client output begins.
- Provider credentials are used by the server-side function and are not sent to the browser. Public API responses do not reveal upstream provider names, model IDs, URLs, or credentials. Do not treat instance-local rate limits as provider billing controls; set spending limits with your upstream provider.
