# Architecture (summary)

Full detail lives in [`docs/architecture.md`](docs/architecture.md); storage layout in
[`docs/storage-schema.md`](docs/storage-schema.md); heuristics in [`docs/heuristic-policy.md`](docs/heuristic-policy.md).

## Components

| Piece | Files | Role |
| --- | --- | --- |
| Service worker | `background.js`, `worker/` | Owns session state, drift pipeline, alarms, history retention. `background.js` is the entry; the seams live in `worker/`. Terminated when idle; state is restored from `storage.local` and alarms on wake. |
| Content scripts | `page-tracker.js`, `intervention-overlay.js`, `content.js` | Report dwell, render the lock overlay. Untrusted page context: they can only send an allowlisted set of messages. |
| Extension pages | `newtab`, `popup`, `options`, `history`, `console`, `diagnostics`, `intervention` | UI. Only these may mutate session or settings state. |
| Drift logic | `drift-decision.js`, `heuristic-policy.js`, `drift.js`, `drift-cache.js` | `decideDrift` returns silent, check-in or lock from local rules. With an AI set up, it judges each page the user has not ruled on, and the rules step in when it cannot answer. |
| Check-in | `checkin-controller.js`, `checkin-prompt.js` | Small non-blocking prompt; answers are stored on the active session only. |
| LLM | `providers.js`, `llm.js`, `llm-backoff.js` | Calls only the user-selected provider with minimized context. |
| Storage | `storage-authority.js`, `storage-client.js`, `storage-queue.js`, `privacy-utils.js` | Epoch-guarded serialized writes, sanitization, redaction. |
| Diagnostics | `error-log.js`, `diagnostics.*` | Local, redacted, bounded error log with manual copy/export. |

## Trust boundaries

page -> content script -> (allowlisted messages, sender.tab required) -> service worker -> `storage.local` (state) / `storage.session` (API key) -> optional HTTPS call to the chosen LLM provider.

## Legacy snapshot

`legacy-extension-source/` is an old v1.4.1 copy of the extension kept for history only. It is not
loaded, packaged, linted or tested. See `docs/PRODUCTION_READINESS.md` (Blocked on owner) for the removal proposal.
