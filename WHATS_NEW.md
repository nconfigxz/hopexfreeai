# What's new in this session

This session moved `/test` Files and Skills to a local-first browser model, removed `/test` dependence on Vercel Blob, added compact upload progress and a Skills UI, and fixed image description for Files-panel uploads.

## Local-first Files and Skills

- Files and Skills now live in browser IndexedDB (`hopexai-local`, stores `files` and `skills`) per browser profile. Nothing is uploaded to or stored by the service for `/test`.
- Files remain free and uncapped by file count or aggregate size in the app; only the existing 50 MB per-file limit and the browser/device storage limit apply.
- The Files sheet now supports upload, preview (text editor with highlighting, images, video, audio, PDF/Office text, ZIP listing), edit/save, rename, delete, download, and ZIP export.
- AGENTS.md is stored locally and its contents are sent with each `/test` request as project instructions.
- Skills are read-only packages (`SKILL.md`, multi-skill ZIP packs, or flat Markdown files). The browser stores instructions and supporting files and never executes them.
- The new Skills UI adds a `Skills` button beside `Custom model` in the `/test` top bar. It opens an animated sheet listing installed skills and descriptions, a detail dialog with instructions/supporting files/delete, and a separate animated `.zip` installer with drag/drop-style file picker.
- New Skills and Files panels, rows, dialogs, and upload rows have matching monochrome enter/exit animations and reduced-motion overrides.

## Stateless browser bridge for model access

- `/api/test` no longer reads or writes Blob-backed workspaces, `file_store`, or the old workspace sync. Legacy `/api/files*`, `workspace_store`, `file_store`, and sandbox code remain for compatibility and existing tests only.
- Each `/api/test` request sends local file and skill catalogs plus AGENTS.md metadata. The server uses them only to build prompt metadata and instructions; contents are fetched on demand.
- Local tools (`file_list`, `file_read`, `file_read_lines`, `file_search`, `file_view_image`, `file_write`, `zip_list`, `zip_read`, `extract_zip`, `list_skills`, `use_skill`, `read_skill_file`) run in the browser against IndexedDB. The server emits an SSE `local` event and a `resume` snapshot, ends the stream, and the browser executes the calls, splices tool results into `resume` in original call order, and re-posts `/api/test` to continue the same model loop.
- `install_skill` is hybrid: the server validates a public HTTPS `.zip` URL or a created skill definition, sends the serialized skill payload to the browser, and the browser saves it in IndexedDB before resuming.
- New stateless endpoints handle binary extraction and ZIP skill import with no server-side storage:
  - `POST /api/extract?name=...&mode=text|zip_list|zip_read|extract_zip&member=...&archive_member=...`
  - `POST /api/skills/import` (raw ZIP body)
- Mixed turns containing server and local tool calls preserve call order when the browser splices results. `bridge_carried()` keeps images intact while trimming oversized tool results for transfer.
- Text/code reads and writes happen in the browser. PDF, Office, and ZIP extraction uses the stateless extract endpoint. Model file writes are saved directly to local Files.
- Linux and coding tools are restored in `/api/test` when `vercel_runtime` is enabled and the conversation looks like coding/file work (`wants_coding`). The model gets `CODING_TOOLS` (`terminal`, `run_code`, file/search/edit, git, job, preview, image-viewing tools) and the Vercel Sandbox execution path, including the `linux` boot step. The sandbox keeps its own persistent project folder and no longer syncs through Vercel Blob; browser Files remain local and separate, managed by the `file_*`/skill tools.

## Image description fix

- Images uploaded from the Files panel are now found through the local file catalog. The model calls `file_view_image`, the browser decodes/resizes/rotates the image to a JPEG data URL (up to 768 px), and sends it as `local_images` on the next request. The server attaches it as vision input using the existing image-message path and strips older screenshot messages.
- The browser keeps carried images out of the resume payload and sends them once per request as `local_images`, with a cap of 6 images and a 3.2M-character budget. Images beyond the cap get a tool-result note asking the model to call `file_view_image` separately.
- Fixed `file_view_image` / `read_skill_file` image and text flows so "Describe the image" works for Files-panel uploads instead of failing.

## Compact upload progress

- All uploads go through one shared queue (`window.hopeFiles.upload()`), including Files-sheet uploads, attachment copies, and AGENTS.md.
- The Files sheet shows a compact upload strip with filename, status text (`Queued`, `Uploading · Local write <speed>`, `Saving locally`, `Saved locally`, or an error with dismiss), and a small circular SVG progress ring.
- Speed is measured live from a sliding window over `Blob.stream()` reads. Uploads are serialized; completed rows fade out after about 2.4 seconds, errors stay until dismissed, and queued items wait their turn.
- Added enter/exit row animations and reduced-motion overrides.

## Files changed

- `app/skills.py` (new): skill frontmatter parsing, ZIP validation/parsing, creation validation, serialization, guarded HTTPS download, file/skill catalog normalization and prompt text.
- `app/main.py`: `/api/test` local bridge and vision flow, stateless `/api/extract` and `/api/skills/import`, `read_limited_body`, removed `/test` Blob/workspace/sandbox usage, fixed local image attachment loop.
- `app/file_tools.py`: added stateless `extract_local()` with nested ZIP and friendly missing-member errors.
- `app/tools.py`: added local file/skill/zip tool schemas and `install_skill`; fixed `_tool()` parameter naming so a `name` tool property works.
- `app/static/local.js` (new): IndexedDB layer, catalogs, local tool implementations, `window.hopeLocal` API, change events.
- `app/static/workspace.js`: local Files sheet, shared upload queue/ring/speed, preview/edit/rename/delete/download/ZIP export.
- `app/static/skills.js` (new): animated Skills sheet, detail dialog, delete confirmation, `.zip` installer, `window.hopeSkills`.
- `app/static/site.js`: local bridge request loop, local step callbacks, `local_images` carrying/capping, `Use skill <name>` step title, local catalog wiring.
- `app/static/files.js`: local attachments via `hopeFiles.upload()`, local delete, local AGENTS.md, keeps workspace header provider for compatibility.
- `app/static/index.html`: Skills button and script wiring.
- `app/static/site.css`: upload strip/ring and Skills UI styles, animations, reduced-motion rules.
- `tests/test_skills.py` (new): skill parser/ZIP safety/catalog/extract_local tests.
- `tests/test_local_bridge.py` (new): vision bridge, mixed local/server tool order, local image stripping/validation, `install_skill` creation bridge, stateless extract/import routes.

## Reasoning selection persistence

- Reasoning level is now saved per model in localStorage (`hope-effort`, keyed by `hope` or `provider:model`). Selected levels such as Max survive page refresh and New chat.
- `models.js` restores the saved valid level for the current model on load instead of forcing Off. Slider and menu changes are remembered.
- Switching models now selects `Default` when that option exists (falling back to the model's first option, e.g. Off for the built-in Hope model), rather than changing to Off.

## Skills dismissal and delete tool

- Removed the X close buttons from the Skills sheet and installer; users dismiss them by tapping outside the panel (Escape still works). Detail dialog also closes on outside tap.
- Added model-facing `delete_skill` local tool (schema, bridge routing, `Deleted skill` step title, local handler with delete/uninstall aliases) so the model can remove installed skills itself instead of telling the user to do it in browser Skills. Prompt now lists `delete_skill`.

## Local step visibility, `new_convo`, and slider alignment

- Local browser tool steps (skills, files) now hold their running state for at least ~400ms so actions like `Deleting skill` / `Use skill` are visible before changing to done.
- Added `new_convo` model tool end to end: schema, local bridge routing, `Starting new chat` / `Started new chat` step titles, and local handler. It triggers the same reset as the New chat button, with a session guard so the aborted reply cannot save the old chat.
- Fixed the reasoning slider handle alignment: fill bar, handle, slider thumb, and tick dots now share the same 34px height and 2px inset, so the moving square is centered on and aligned with the bar at both ends.

## Offline `/test` previews, `get_model`, and model list polish

- Added local tool `show_preview`: single `html`/`css`/`js`, `markdown`, static multi-file `files` + `entry`, or a browser Files `path`/`file_id`. It builds an offline preview, stores it in IndexedDB (`previews` store, DB version 2), shows a `Building preview` → `Preview ready` step, and adds a persistent `Preview` card to chat.
- Tapping a Preview card opens an animated full-screen preview screen with Back, offline pill, phone/desktop and reload controls (model-configurable `viewport`, `theme`, `background`, `accent`, `controls`), and a sandboxed iframe (`allow-scripts allow-forms allow-modals`, no `allow-same-origin`) loading `/preview-shell`.
- `/preview-shell` has its own CSP allowing inline preview code with `connect-src 'none'`, `X-Frame-Options: SAMEORIGIN`, and receives compiled HTML via `postMessage`; main CSP adds `frame-src 'self'`. Preview builder inlines relative HTML/CSS/JS/assets and injects an offline CSP meta so external requests/CDNs are blocked. Card/screen/toast animations respect reduced motion.
- Opening a preview shows a monochrome fading toast: `Offline preview. External network requests and CDN assets are limited.`
- Added local tool `get_model` with `Checking model` → `Checked model` step; returns current model name/ID, provider, context window/used/remaining/percent, and reasoning option/label without exposing API keys or base URLs.
- Fixed custom model list rows: model name stays single-line with ellipsis truncation; context size stays fixed right-aligned (`nowrap`, tabular numerals) and never stacks. Full model name/id remains in the title attribute.

## Built-in skills read one by one and per-round Reasoning steps

- `read_builtin` now takes one `name` and returns only that built-in skill, so every skill read appears as its own Work step instead of one step loading every chosen skill. The prompt tells the model to read the four priority skills and any fitting extras one call at a time.
- `GET /api/test` reasoning phases are now all named `thinking` (including after tool results and local browser bridge resumes), so every model round shows its own expandable Thinking/Thought step instead of being folded under "Reading results".
- Updated the Vercel includeFiles test to match the bundled `app/builtin_skills/*.md` files.

## Validation

- `pytest` via temporary virtualenv: 80 tests passed excluding the untouched legacy `tests/test_workspace_store.py`. `tests/test_skills.py` and `tests/test_local_bridge.py`: 12 passed. Full suite: 81 passed, 3 pre-existing failures in `tests/test_workspace_store.py` (legacy Blob sweep/marker tests, unrelated to these changes).
- `node --check` on all changed JS files, `py_compile` on changed Python files, and `git diff --check`: passed.
- Headed Chromium 161 under Xvfb at phone width 390x844 against a live local server with a mock upstream:
  - Files upload strip showed `Queued`, `Uploading · Local write <speed>`, `Saving locally`, and `Saved locally` with advancing ring progress.
  - Files-panel `red.png` upload then "Describe the image in my Files" triggered `file_view_image`, sent a `data:image/jpeg;base64,...` vision input upstream, and rendered the mock description.
  - Skills sheet opened with empty state, installer imported `helper-skill.zip`, detail showed description/instructions/supporting files, and reload preserved installed skills and Files.
  - Chat `Use my skill to format my notes` showed the visible `Use skill helper` step when the Work trace was expanded and completed with the mock reply.
  - Model `file_write` saved `notes.txt` locally; preview showed the saved text, edit persisted, single-file download and ZIP export (`files.zip` containing all three files) worked.
  - Reduced-motion media query reported `0.001s` animation duration for skill rows.

## Open notes

- The three failing tests in `tests/test_workspace_store.py` predate this session and cover untouched legacy Blob code; they were left unchanged to avoid unrelated edits.
- Local image payloads are intentionally capped at 6 images / 3.2M characters per request to stay under the default request body limit.
- Browser validation used a deterministic mock upstream to verify the bridge, vision payload, and UI flows; no live third-party model call was made.
- Legacy `/api/files*` and workspace code remain for backward compatibility but are not called by `/test`.
