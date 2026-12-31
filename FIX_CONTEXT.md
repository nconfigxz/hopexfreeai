# Chat progress/final-answer visual fix

## Outcome
On `/test`, the Working trace is open before generated text arrives. Each streamed segment stays in a live note inside that trace until a later tool step confirms it is commentary or the stream ends. Confirmed commentary remains in the trace; the provisional note is removed when the segment is the final answer, which is then rendered as the assistant response. The server stream and conversation-history format are unchanged; this is a client-side presentation fix.

## Files changed
- `app/static/site.js`
- `FIX_CONTEXT.md` (this context note)
- `hopexfreeai-fix-demo.mp4` is a local recording of the repository UI, generated after the code push and not committed to GitHub.

## Key code landmarks
- `app/static/site.js:686-761`: `createWork()` opens the trace; `comment()` updates one provisional note; `commitComment()` preserves commentary on tool handoff; `clearComment()` removes a final-answer preview.
- `app/static/site.js:889-905`: `send()` creates an empty response node and the typewriter renders only the answer segment after stream completion.
- `app/static/site.js:907-947`: abort retains partial work, streamed text updates the open trace, non-writing running steps commit commentary, and a completed segment is promoted to the visible answer. `full(answer)` preserves commentary plus final text for context/history.

## Decision
Do not infer from the `writing` step alone whether text is commentary, because server streams can emit text before a later tool call. Keep the live segment in the open trace until the next tool step or the end of the stream resolves that ambiguity. Only a completed final segment is rendered as the assistant response.

## Validation
- `node --check app/static/site.js`, `python -m compileall -q app migrations tests`, `python -m py_compile capture_real_ui.py`, and `git diff --check`: passed.
- Playwright drove the actual repository `/test` page in Chromium with only `/api/test` stubbed. Both ordered SSE cases passed: commentary appears in the open trace while the response bubble is empty, remains there after tool handoff, and only final text appears in the assistant response; the no-tool case removes the provisional trace note and displays only its final answer.
- After the code push, the refreshed video used repository HTML, CSS, and JavaScript with only `/api/test` stubbed. `ffprobe`: H.264, 800×600, 16 fps, 8.0 seconds, silent, 31,254 bytes. Reviewed the 1.4-second active frame (open Working trace, commentary there, empty answer) and 5.5-second completed frame (trace collapsed, final answer only).
- `make test` was not run because `pytest` is unavailable in this environment.

## Open issues
The Python pytest suite remains unverified because `pytest` is not installed. No backend or test-suite code was changed.
