# IntentLock Changelog

## [2.0.0] — not released yet

### AI models
- Settings lists the models the provider offers to your key. No model name is built in any more.
- If a saved model is retired, IntentLock says so and built-in rules check pages until another is picked.
- Reasoning models no longer run out of room before they answer, and are asked to think briefly.
- With an AI model set up, the AI judges each page against your intent, and "Still on task?" cards from the built-in rules stop. Pages that fit, or that it is unsure about, stay silent. Confident drift gets the 30 second warning on Balanced, a lock on Strict and one question on Relaxed.
- A cloud provider now receives your intent, the site's address and the page title. Recent browsing events are no longer sent, and nothing is sent for sites you allow, block or confirm.
- Built-in rules ask at most once per site, at least 3 minutes apart (30 seconds for feeds), and no longer ask because you stayed on a page for long.
- Pages you open during a session join its tab group only if they are not in a group already.
- "You're watching a video" needs a video that is playing, not just one on the page.
- Pages left open while the extension reloads go quiet instead of raising errors, and logged errors show their details.
- The AI check accepts background reading, related topics and searches, and waits for a page's real title before judging it. A warning goes away if the page turns out to fit.
- A lock stays with the site it was placed on. Opening another site in the same tab no longer shows it there; a spent budget still does.
- Closing a tab during its warning ends the warning. The lock no longer opens in a tab of its own.
- The toolbar popup opens at its full size and without a second fade.
- "Test connection" waits up to 28 seconds and tells a slow model from a failed connection.

### How it talks
- IntentLock speaks for itself now, in the first person: "This feels like a drift from your goal." The cards, the lock, setup, Settings and the console all use the same voice.

### Built-in rules
- Rules without AI catch more drift. They look for the words that make your task yours, and skip everyday words like "review", "plan" and "page".
- Words match as whole words, so "art" no longer matches "start". Country versions of a site (amazon.in, google.co.uk) count as that site.
- About 130 more sites are known, among them news, sports, streaming, games and food delivery.
- One topic word in a page's title is enough. On a distracting site, a passing mention in its description is not.
- Quick lookups such as the weather, a translation or a conversion stay silent, and a session meant for rest leaves feeds alone.
- Feeds can be asked about 30 seconds after the last card. Everything else still waits 3 minutes.

### Design
- IntentLock 2.0: every screen rebuilt from the new design. Monochrome with one signal colour, IBM Plex Mono throughout, ordered dithering that reacts to the pointer, and an orbital timer.
- New: Agent Console, completion screen for sessions without drift, token-limit screen, site-block screen, empty and error screens, workspace theme (light, dark, auto) and photosensitive safe mode.
- "This week" opens History: the 7-day average, each session's score, and the report of the one you pick. Sessions without a score are listed but left out of the average.
- The 30 second warning shows its own countdown next to the time left in the session, offers Retry when an answer cannot be saved, and has a still version.
- Every lock has its own screen: over budget, a site on your list, a session without a budget, and what follows a lock (expired, session ended, override accepted, turned off).
- While a lock stops the time budget, the session page, popup, console and lock say so and name the site.
- Ending a session with a score shows a result card (on intent, drifts, budget) that leads to the full report.
- Setup has a work mode step. Settings lists all 12 work modes and all 21 site categories, and the theme is a Light, Dark, Auto switch.
- When the chosen AI engine cannot be used, Settings shows the chosen engine and the one really in use.
- Focus density shows aligned, unsure and drift minutes, and says how much time one cell covers.
- A session report has its date, the saved outcome note, and up to 20 sites (was five).
- Clearing the diagnostics log takes a 1.5 second hold.
- Settings has one AI panel for built-in rules, local AI and cloud AI. It says which engine is in use, whether a key is saved, and why a connection failed.
- Chrome 127 or newer is now required (the header's Popup button opens the toolbar popup).
- Styles are compiled with Tailwind from the design's own configuration (`npm run design:build`). Nothing is loaded from the network.

### Changed
- A session can be extended by 5 or 10 minutes, its intent refined, and a site allowed for 5 minutes from the console. A finished session can keep a short outcome note.
- "Default work mode" in Settings applies when an intent is unclear.
- Balanced warns for 30 seconds before a drift lock. Answering, or leaving the site, cancels it; reloading does not restart it. Sites you block still lock at once, and so does Strict.
- "Continue anyway" on an over-budget lock lasts until you extend the budget or end the session. The lock used to return after a pause or a restart of the extension's worker.
- The time budget waits while a lock is on the tab in front of you.
- Leaving a page, or choosing "Return to session" on a lock, no longer brings the lock back when the page change is slow.
- "Built-in rules" turns AI off without deleting the provider settings.
- Sites you block no longer offer an override on the lock: return to the session or edit the policy.
- Diagnostics shows each decision with its real score and time. Only site names are stored, never page addresses or titles.
- Pauses no longer count towards a session's duration in history, and trying the lock no longer counts as a drift.

### Security
- API keys live only in `chrome.storage.session`; no local-storage fallback is written or read. Without session storage a key cannot be saved and AI stays off.
- A saved key is removed when a change of the provider, custom endpoint, auth placement or API style is saved without a new key, so it is never sent to a new destination.
- AI verdicts must be a plain object with a boolean verdict and a 0–1 confidence; anything else cannot lock.

### Privacy
- Session events store only origins plus a precomputed intent-keyword flag; stored events from older versions are rewritten.
- Session summaries drop reflection text and keep only a fixed set of known fields; stored summaries are rewritten.
- Page titles are no longer collected or stored.
- Sessions not ended within 24 hours end automatically; history and diagnostics are pruned in storage at startup and hourly.

### Added
- Held-out drift set (`tests/drift-set-heldout/`, 114 sequences) and `npm run score:drift -- --set heldout`; first result in `docs/drift-heldout-2026-11-17.md` (balanced: 0.0% wrong locks, 13.8% prompts, 25.4% missed drifts; targets for prompts and missed drifts not met on unseen data).
- Relaxed preset: check-in after a 30 second stay on social and streaming sites, and it never locks from inference. After a "yes", a page on a different topic earns one further check-in after 3 minutes. Journey proving a check-in card still answers correctly after a service-worker restart. See `docs/drift-round2-2026-11-17.md`.
- Check-in before lock: when the rules are unsure the extension asks ("Still on task?") in a small non-blocking card instead of locking. Answers: yes (aligns the site, or the page on hubs like YouTube, for this session only), just a quick check (5 minute grace), I drifted (go back or close). One check-in per site per session and a 90 s global gap. A lock now needs clear drift or a custom block; the optional AI can only ask. Page title and a 300-character snippet are compared with the intent locally and held in memory only.
- Rule changes driven by `npm run score:drift` (balanced: wrong locks 21.8% to 0.0%, prompts on legitimate pages 7.6%, missed drifts 7.3% to 7.3%); see `docs/drift-after-checkin-2026-11-16.md`.
- Labelled drift set (`tests/drift-set/`, 239 agent-labelled sequences pending owner review) and `npm run score:drift`, which replays it through the real decision code and reports wrong locks and missed drifts per preset. Baseline in `docs/drift-baseline-2026-11-16.md`. No rules changed.
- ESLint (`npm run lint`), `npm run audit:prod`, `npm run check`, and a CI quality job (lint + dependency audit); package contents are checked in CI.
- `SECURITY.md`, `CONTRIBUTING.md`, root `ARCHITECTURE.md`, and `tests/store-readiness.test.mjs` (manifest permissions, CSP, listing justifications and packaged files stay in sync).
- Pause timer / Resume timer on the new-tab session view. Paused time does not count toward dwell or the time budget, no dwell lock fires while paused, and the state survives worker restarts.

### Changed
- Dwell rules (2 minutes on an unaligned or watched site) now lock the page in place instead of only at the next navigation. Checks use local rules only; existing locks and override cooldowns prevent repeats.
- Research intents no longer treat every forum as aligned.

### Fixed
- The in-page lock overlay fell back to Courier/system fonts: Chrome ignores `@font-face` inside shadow roots. The bundled fonts are now registered on the document under IntentLock-only family names (verified in Chromium via a browser test).
- The idle context-switch lock never fired (returning from idle cleared its timestamp). It now locks a tab switched to within 10 s of returning from idle only when that site is off-intent, not on override cooldown and the timer is not paused.
- Dwell time counted cumulative reports repeatedly (90 s read as 180 s).
- Custom allows and session-related corrections can no longer be overruled by the dwell rule or optional AI.
- Custom block/allow rules cover subdomains, most specific rule wins; `m.`/`mobile.` hosts follow their base site.
- Legacy custom blocks of catalogued sites (e.g. GitHub) survive migration.
- Stack Overflow / Stack Exchange count as aligned for coding and learning sessions.
- Provider outages pause AI for one minute; rate limits honor `Retry-After`; opt-out aborts are not logged as failures.
- Corrupted stored events, history records or time budgets no longer crash ending a session or lock a tab at startup.
- Time budgets accept only blank or whole minutes 1–480; Settings no longer silently drops unrecognized domain lines and accepts pasted URLs.

### CI
- A Chromium job runs the browser journeys; every Node matrix run also validates the manifest version and builds the package.

## [1.6.0] — 2026-08-24

### Added
- MIT license
- GitHub Pages privacy policy
- Chrome Web Store listing pack under `store/`

### Changed
- First-run onboarding is welcome + default policy only; LLM stays in Settings
- README leads with a two-minute GitHub Release install
- Onboarding lives in `onboarding.js`
- Visualized Value UI: white/black pages, inverted lock, vow-only new tab
- Lock CTAs: Close this tab primary, Continue anyway after reflection
- Stats live in popup summary and analytics.html, not the new-tab vow

## [1.5.1] — 2026-08-18

### Fixed
- Made the MV3 content-script dependency chain load as ordered classic scripts.
- Added alarms permission and release checks for manifest/runtime assets.
- Added deterministic, allowlisted GitHub Release packaging and tag/version validation.

## [1.5.0] — 2026-06-22

### Added
- Heuristic self-setup engine (`heuristic-policy.js`): intent taxonomy (12 categories), site taxonomy (21 categories, 529 domains), policy schema with strictness presets, category-aware drift evaluator
- Onboarding step 3: intent category and strictness picker
- Settings category grid: per-category block/warn/allow controls replacing flat domain textarea
- Migration from legacy `customDistractionSites` flat list to `heuristicPolicy` schema
- Deterministic heuristics work with zero API key

## [1.4.0] - 2026-06-22

### Added
- In-page intervention overlay (shadow DOM) with tab-replacement fallback.
- Per-page dwell time tracking and SPA navigation detection via module content script.
- LLM drift response cache (60s TTL) to reduce redundant API calls.
- Dwell-aware heuristic drift scoring for extended time on unrelated pages.
- Shared `DRIFT_CONFIDENCE_THRESHOLD` (0.7) for heuristic and LLM drift checks.

### Changed
- LLM drift now requires confidence ≥ 0.7 before triggering intervention.
- Active session view shows monitoring hint for drift detection behavior.

## [1.2.1] - 2026-06-17

### Added
- Migrated OpenAI API key to secure session memory (`chrome.storage.session`) with automatic local storage migration on startup/options load.
- Added a minimalist 2-step onboarding wizard for first-run users.
- Added comprehensive unit tests for per-domain override cooldown logic.

### Fixed
- Scoped down host permissions in `manifest.json` from `<all_urls>` to explicit web protocols (`http://*/*` and `https://*/*`).
- Cleaned up state parser and options data resetting logic.
- Fixed an infinite intervention loop after override via the 5-minute per-domain cooldown.

## Version 1.2 — V1 Scope Tightening

### Fixed

- Added packaged PNG extension icons referenced by `manifest.json`.
- Removed unused extension permissions so the manifest only asks for V1 needs.
- Restored time-budget alarms when an active session is restored after service worker restart.
- Ensured time-budget interventions take over the active browsing tab when possible.
- Synced intervention override events back to the background session state.
- Avoided permanently storing detailed browsing event URLs in completed session history.
- Made "Delete all data" clear all local extension data, including API keys and configuration.
- Replaced native confirm dialogs with an inline two-step delete confirmation.
- Improved focus visibility, touch target sizing, responsive layout, and muted text contrast.

### Changed

- Kept V1 focused on behavior correction: intent declaration, optional time budget, active session tracking, drift intervention, local summary history, export, delete, and settings.
- Removed out-of-scope habit-tracking and analytics surfaces such as goals, session favorites, event-log inspection, passive budget notifications, onboarding progress, break customization, and quick-start intent shortcuts.
- Added local heuristic drift scoring for known distraction domains, repeated unrelated browsing, and rapid context switching.
- Added Node smoke tests for manifest assets, JavaScript parsing, V1 scope constraints, and drift scoring.

## Version 1.1 — Baseline

- New tab override with intent declaration form.
- Optional time budget per session.
- LLM-powered plan generation and drift detection when an OpenAI API key is configured.
- Configurable distraction site detection.
- Full-page intervention on drift detection.
- Reflection prompt requiring user input to override.
- Session summary history, JSON export, and local data deletion.
- Tracking toggle, theme preference, keyboard shortcut, tab grouping, and idle context-switch checks.
