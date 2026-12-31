# Chat progress/final-answer visual fix

## Outcome
The `/test` chat now keeps streamed commentary visible in the answer bubble across tool-step handoffs, while retaining the same commentary in the collapsible Working trace. The final bubble renders the complete accumulated response rather than only the last segment. This is a client-side presentation change; server streaming and answer content are unchanged.

## Files changed
- `app/static/site.js`
- `FIX_CONTEXT.md` (this context note)

## Key code landmarks
- `app/static/site.js:888-897`: `full()` combines prior commentary with the currently visible text; the typing renderer and context estimate use the accumulated display.
- `app/static/site.js:910-923`: streamed text is copied into the Working trace at tool handoff without clearing it from the final answer bubble.
- `app/static/site.js:925-932`: completion renders the full response and saves the same content to chat history.

## Decision
Keep the change in the `/test` browser client only. Commentary can appear in both the step trace and the persistent answer bubble, avoiding the visual disappearance/replacement when steps arrive.

## Validation
- `node --check app/static/site.js`: passed.
- `python -m compileall -q app migrations tests`: passed.
- `git diff --check`: passed.
- `make test`: blocked because `pytest` is not installed (`make: pytest: No such file or directory`).

## Open issues
The Python pytest suite and a browser screenshot/reproduction were not run in this environment. No backend or test-suite code was changed.
