# Chat progress/final-answer visual fix

## Outcome
On `/test`, streamed commentary now lives in the collapsible Working trace only. The answer bubble is cleared when commentary moves into the trace, and the completed bubble contains only the final answer. The underlying stream and assistant history are unchanged; this is a client-side presentation fix.

## Files changed
- `app/static/site.js`
- `FIX_CONTEXT.md` (this context note)
- `hopexfreeai-fix-demo.mp4` will be regenerated locally after the code push; it is not a repository source file.

## Key code landmarks
- `app/static/site.js:888-897`: `full()` retains commentary for context/history, while the visible typing renderer displays only the current answer segment.
- `app/static/site.js:910-923`: commentary moves to the collapsible step trace and is removed from the answer bubble at the tool-step handoff.
- `app/static/site.js:925-932`: the completed bubble renders only the final answer; conversation history continues to preserve the full streamed content.

## Decision
Keep commentary in the collapsible step trace, so the collapsed “Worked for …” row hides it; render only the final response as the assistant message.

## Validation
- `node --check app/static/site.js`: passed.
- `python -m compileall -q app migrations tests`: passed.
- `git diff --check`: passed.
- Playwright drove the actual repository `/test` page in Chromium with only `/api/test` stubbed. Assertions passed that commentary is in the active trace while the answer bubble is empty, and after completion the collapsed trace hides commentary while the answer bubble contains only the final answer.
- `make test` was previously blocked because `pytest` is not installed; the Python pytest suite has not been run.

## Open issues
The Python pytest suite remains unrun because `pytest` is not installed. No backend or test-suite code was changed.
