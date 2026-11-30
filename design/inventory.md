# IntentLock UI inventory

Built 2026-11-30 from the code at `design/full` (cut from `origin/main` c66ce81), not from memory. This is the
completeness checklist for `design/intentlock.fig`. `legacy-extension-source/` is not shipped and is not listed.
Every row names the line that draws or styles it. `build_full_fig.py` parses the Screens, Components and Flows tables
below and fails if any row has no frame, variant or flow in the file.

Extension surfaces (manifest.json): the new-tab override (`newtab.html`, manifest.json:13), the toolbar popup
(`popup.html`, manifest.json:56), the options page (`options.html`, manifest.json:51), three extension pages opened
from those (history, stats, diagnostics), the fallback lock page (`intervention.html`, opened by
worker/intervention-present.js:54) and two content-script overlays in closed shadow roots on every http(s) page
(`intervention-overlay.js` and `checkin-prompt.js`, manifest.json:30). The keyboard command Ctrl/Cmd+Shift+L
(manifest.json:61) starts or ends a session and opens the report (worker/listeners.js:54).

## Screens

One row per distinct screen state. Frame names are exact. "Themes" lists the frames drawn: extension pages follow the
theme setting (light and dark); the lock, the fallback lock page and the check-in card are always dark.

| Frame | Surface | Themes | Source |
|---|---|---|---|
| Screen / Onboarding / Declare intent | New tab, first run, step 1 | light, dark | onboarding.js:8 |
| Screen / Onboarding / Lock strength | New tab, first run, step 2 (category and strictness selects) | light, dark | onboarding.js:31 |
| Screen / Onboarding / Lock strength saving | Step 2 while saving ("Saving...", disabled) | light, dark | onboarding.js:101 |
| Screen / Onboarding / Lock strength error | Step 2 when the save fails (status line) | light, dark | onboarding.js:111 |
| Screen / Onboarding / Lock rehearsal | Step 3, the lock shown as a card | light, dark | onboarding.js:124 |
| Screen / New tab | Declare intent form, empty | light, dark | newtab.js:660, newtab.html:10 |
| Screen / New tab / Filled | Form with intent and minutes, budget field focused | light, dark | newtab.js:675 |
| Screen / New tab / Intent missing | Submit with no intent: field error | light, dark | newtab.js:853 |
| Screen / New tab / Budget invalid | Minutes not 1–480: field error | light, dark | newtab.js:860 |
| Screen / New tab / Starting | "Starting session…", button disabled | light, dark | newtab.js:873 |
| Screen / New tab / Start failed | Storage refused the session: error under the intent | light, dark | newtab.js:899 |
| Screen / New tab / Storage unavailable | Any page when the storage client cannot start: alert appended to body | light, dark | newtab.js:39 |
| Screen / New tab / Keyboard shortcuts | Shortcuts modal over the form | light, dark | newtab.js:776 |
| Screen / Active session | New tab during a session: intent, next step, Try the lock, timer, Pause, End | light, dark | newtab.js:342 |
| Screen / Active session / No budget | Timer counts up ("Elapsed") | light, dark | newtab.js:329 |
| Screen / Active session / Paused | "Paused", Resume timer, pause status | light, dark | newtab.js:310, newtab.js:393 |
| Screen / Active session / Budget exceeded | "Exceeded by", boxed timer | light, dark | newtab.js:324 |
| Screen / Active session / Try the lock failed | Try the lock status line | light, dark | newtab.js:371 |
| Screen / Active session / End session dialog | Confirm dialog over the session | light, dark | newtab.js:425 |
| Screen / Session report | Report after a session: on-intent %, stats, top domains, privacy note | light, dark | newtab.js:480 |
| Screen / Popup / No session | Toolbar popup, nothing recorded | light, dark | popup.js:192 |
| Screen / Popup / Last session | Popup idle with the last session | light, dark | popup.js:182 |
| Screen / Popup / Active | Popup during a session | light, dark | popup.js:224 |
| Screen / Popup / Paused | "Paused · N min remaining" | light, dark | popup.js:233 |
| Screen / Popup / Budget exceeded | "Budget exceeded by N min", bold | light, dark | popup.js:246 |
| Screen / Popup / AI paused | LLM back-off note | light, dark | popup.js:282 |
| Screen / Popup / End session dialog | Confirm dialog, stacked buttons (popup is under 520px) | light, dark | popup.js:102, newtab.css:1767 |
| Screen / Popup / Storage unavailable | Popup when the storage client cannot start | light, dark | popup.js:63 |
| Screen / Settings | Options page: AI provider, site policies, test, privacy, diagnostics, appearance | light, dark | options.html:10 |
| Screen / Settings / Custom provider | Provider = Custom: name, API format, authentication | light, dark | options.html:26, options.js:105 |
| Screen / Settings / Local provider | Ollama or LM Studio: no key, model and endpoint shown | light, dark | options.js:112 |
| Screen / Settings / Advanced open | Disclosure expanded: model and endpoint | light, dark | options.html:58, options.js:175 |
| Screen / Settings / API key error | Save without a key: field error | light, dark | options.js:375 |
| Screen / Settings / Site list error | Invalid domain line: field error and status | light, dark | options.js:472 |
| Screen / Settings / Saved | "Site policies saved." status | light, dark | options.js:478 |
| Screen / Settings / Delete armed | "Confirm delete" and its status (5 s) | light, dark | options.js:546 |
| Screen / Settings / Deleting | "Deleting...", disabled | light, dark | options.js:561 |
| Screen / History | Session history: search, filters, cards | light, dark | history.html:9, history.js:98 |
| Screen / History / Empty | No sessions recorded | light, dark | history.html:16, history.js:42 |
| Screen / History / No match | Search with no results (shows the empty copy) | light, dark | history.js:103 |
| Screen / Stats | This week: sessions and average on-intent | light, dark | analytics.html:9, analytics.js:57 |
| Screen / Stats / Empty | No sessions this week | light, dark | analytics.js:52 |
| Screen / Stats / Error | Stats could not load | light, dark | analytics.js:37 |
| Screen / Diagnostics | Error log with filters and entries | light, dark | diagnostics.html:9, diagnostics.js:50 |
| Screen / Diagnostics / Empty | No errors logged | light, dark | diagnostics.html:41 |
| Screen / Diagnostics / Copied | Copy log swapped to "Copied" | light, dark | diagnostics.js:107, newtab.css:1530 |
| Screen / Diagnostics / Hold to clear | Clear log mid-hold (fill is the clock) | light, dark | diagnostics.js:167, newtab.css:1573 |
| Screen / Lock | In-page lock over any site (drift) | dark | intervention-overlay.js:513 |
| Screen / Lock / Time budget | In-page lock, budget run out | dark | intervention-overlay.js:19 |
| Screen / Lock / Why missing | Continue with an empty why: error | dark | intervention-overlay.js:582 |
| Screen / Lock / Sending | Transition in flight: controls disabled | dark | intervention-overlay.js:400 |
| Screen / Lock / End session dialog | Opaque confirm inside the shadow root | dark | intervention-overlay.js:700 |
| Screen / Check-in | "Still on task?" card, bottom right, non-blocking | dark | checkin-prompt.js:101 |
| Screen / Check-in / Send failed | Answer could not be sent | dark | checkin-prompt.js:149 |
| Screen / Fallback lock | intervention.html when the content script cannot draw the lock | dark | intervention.html:11 |
| Screen / Fallback lock / Time budget | Fallback, budget run out | dark | intervention.js:222 |
| Screen / Fallback lock / Why missing | Empty why error | dark | intervention.js:388 |
| Screen / Fallback lock / Update failed | Worker refused the transition | dark | intervention.js:120 |
| Screen / Fallback lock / End session dialog | Confirm dialog over the fallback lock | dark | intervention.js:289 |
| Screen / Fallback lock / Could not load | Lookup failed: Try again, Close this tab | dark | intervention.js:236 |
| Screen / Fallback lock / No longer active | Expired lock: Close this tab, Start a new session | dark | intervention.js:244 |
| Screen / Fallback lock / Session ended | Ended, tab could not close: Close tab | dark | intervention.js:357 |
| Screen / Fallback lock / Override accepted | Override accepted, no URL to return to | dark | intervention.js:405 |
| Screen / Fallback lock / Lock disabled | Tracking turned off or data deleted while locked | dark | intervention.js:83 |
| Screen / Web page | Context only: the synthetic site the content scripts run on (not an IntentLock surface) | light | design/preview/page.html:1 |

Modal and dialog surfaces inside those frames: the end-session confirm dialog (newtab.js:425, popup.js:102,
intervention.js:289, intervention-overlay.js:700) and the keyboard-shortcuts modal (newtab.js:776). Native `<select>`
menus are drawn closed; the open list is the browser's own.

## Components

`Variant` and `State` become the component-set properties. A dash means the component has no such property.

| Component | Variant | States | Source |
|---|---|---|---|
| Button | Primary | Default, Hover, Pressed, Focus, Disabled, Busy | newtab.css:344, newtab.css:512, newtab.css:531, newtab.js:873 |
| Button | Secondary | Default, Hover, Pressed, Focus, Disabled, Busy | newtab.css:493, newtab.css:504, onboarding.js:156 |
| Button | Danger | Default, Hover, Pressed, Focus, Disabled, Armed, Busy | newtab.css:710, options.js:548, options.js:561 |
| Link button | Underline | Default, Hover, Focus, Disabled | newtab.css:583, intervention-overlay.js:203 |
| Link button | Muted | Default, Hover, Focus | newtab.css:1083, newtab.css:1103 |
| Icon button | — | Default, Hover, Focus | newtab.css:1004, newtab.js:759 |
| Input | Text | Placeholder, Filled, Focus, Error | newtab.css:307, newtab.css:328, newtab.css:249 |
| Input | Textarea | Placeholder, Filled, Focus, Error, Disabled | newtab.css:320, intervention-overlay.js:135, intervention-overlay.js:407 |
| Input | Password | Placeholder, Saved, Focus, Error | options.html:54, options.js:133 |
| Input | Search | Placeholder, Filled, Focus | newtab.css:1315, newtab.css:1327 |
| Select | — | Default, Focus | newtab.css:203, newtab.css:223, newtab.css:227 |
| Checkbox | — | Unchecked, Checked, Focus, Disabled | intervention.css:54, intervention-overlay.js:262 |
| Toggle | — | On, Off, Focus | newtab.css:669, newtab.css:694 |
| Segment | — | Default, Hover, Selected, Focus | newtab.css:783, newtab.css:799, newtab.css:803, newtab.css:808 |
| Policy control | — | Block, Warn, Allow | newtab.css:761, options.js:228 |
| Theme switch | — | Auto, Dark, Light | newtab.css:1268, newtab.css:1301, options.html:138 |
| Category row | — | Default, Hover | newtab.css:738, newtab.css:750, options.js:220 |
| Filter chip | — | Default, Hover, Active, Focus | newtab.css:1342, newtab.css:1360, newtab.css:1365 |
| Disclosure | — | Collapsed, Expanded, Hover, Focus | newtab.css:262, newtab.css:280, newtab.css:296 |
| Card | Lock container | — | newtab.css:119, newtab.css:130 |
| Card | Section | — | newtab.css:613 |
| Card | Popup | — | newtab.css:832 |
| Card | Lock panel | — | intervention-overlay.js:75, newtab.css:159 |
| Card | Rehearsal | — | newtab.css:1436 |
| Header | Centered | — | newtab.css:164, newtab.css:182 |
| Header | Left | — | newtab.css:552, newtab.css:556 |
| Header | Popup | — | newtab.css:841, newtab.css:850 |
| Header | Section title | — | newtab.css:621, newtab.css:629 |
| Intent quote | Statement | — | newtab.css:137, newtab.css:154, newtab.js:350 |
| Intent quote | Boxed | — | newtab.css:854, popup.js:54 |
| Intent quote | Lock | — | intervention.css:23, intervention-overlay.js:118 |
| Intent quote | Report | — | newtab.css:408, newtab.css:423, newtab.js:492 |
| Session timer | — | Remaining, Elapsed, Paused, Exceeded | newtab.css:891, newtab.css:914, newtab.js:307 |
| Time line | — | Remaining, Elapsed, Paused, Exceeded | newtab.css:869, newtab.css:879, popup.js:231 |
| Stat | Row | — | newtab.css:938, newtab.js:569 |
| Stat | Hero | Scored, Unscored | newtab.js:523, newtab.js:537 |
| Glance row | — | Default | newtab.css:1646, analytics.js:14 |
| History card | — | Default | newtab.css:1029, history.js:114 |
| Diagnostics entry | With details | — | newtab.css:1591, diagnostics.js:55 |
| Diagnostics entry | Message only | — | newtab.css:1591, diagnostics.js:66 |
| Copy log button | — | Default, Copied | newtab.css:1507, diagnostics.js:107 |
| Hold-to-clear button | — | Default, Hover, Holding, Disabled | newtab.css:1541, newtab.css:1567, newtab.css:1573, diagnostics.js:167 |
| Confirm dialog | Page | Row, Stacked | newtab.css:1107, newtab.css:1130, newtab.css:1767, newtab.js:425 |
| Confirm dialog | Lock | Row | intervention-overlay.js:224, intervention-overlay.js:700 |
| Shortcuts dialog | — | Default | newtab.css:1195, newtab.css:1218, newtab.js:776 |
| Shortcut row | — | Default | newtab.css:1235, newtab.js:797 |
| Key cap | — | Default | newtab.css:1252 |
| Status text | Feedback | — | newtab.css:722, options.js:331 |
| Status text | Field error | — | newtab.css:240, newtab.js:69 |
| Status text | Hint | — | newtab.css:232 |
| Status text | Alert | — | intervention.css:69, intervention-overlay.js:277, newtab.js:41 |
| Status text | Muted note | — | newtab.css:1074, popup.js:283 |
| Empty state | Popup | — | newtab.css:884, popup.js:193 |
| Empty state | History | — | history.html:16 |
| Empty state | Stats | — | analytics.js:52 |
| Empty state | Diagnostics | — | diagnostics.html:41 |
| Popup footer | — | Default | newtab.css:1064, popup.js:73 |
| Check-in card | — | Default, Busy, Error | checkin-prompt.js:19, checkin-prompt.js:137, checkin-prompt.js:149 |
| Check-in button | Primary | Default, Hover, Focus, Disabled | checkin-prompt.js:55, checkin-prompt.js:62 |
| Check-in button | Option | Default, Hover, Focus, Disabled | checkin-prompt.js:43, checkin-prompt.js:56 |
| Check-in button | Link | Default, Focus, Disabled | checkin-prompt.js:57, checkin-prompt.js:60 |
| Lock rehearsal | — | Default | newtab.css:1436, onboarding.js:136 |
| Hatch | Light | — | newtab.css:147 |
| Hatch | Dark | — | intervention-overlay.js:96, newtab.css:159 |

Not drawn as components (with the reason): `.reflection-item` and the history "reflections" block
(newtab.css:980, history.js:166) never render, because `sanitizeHistoryEntry` drops reflection text
(privacy-utils.js:109); `.session-stats`/`.stat-box`, `.mode-option`, `.security-notice`, `.monitoring-hint`,
`.edit-intent-btn`, `.export-actions` and `.vv-chevron` (newtab.css:1163–1754) are styled but no current page creates
them. Both are listed as design findings in README.md.

## Flows

Each flow lists its frames in order; consecutive frames are joined by a link in `design/flows.json`.

| Flow | Frames | Source |
|---|---|---|
| First run | Onboarding / Declare intent → Onboarding / Lock strength → Onboarding / Lock rehearsal → New tab | onboarding.js:7, newtab.js:218 |
| Onboarding save fails | Onboarding / Lock strength → Onboarding / Lock strength saving → Onboarding / Lock strength error | onboarding.js:96 |
| Start a focus session | New tab → New tab / Filled → New tab / Starting → Active session | newtab.js:840, newtab.js:897 |
| Session start errors | New tab → New tab / Intent missing → New tab / Filled → New tab / Budget invalid | newtab.js:853, newtab.js:860 |
| Keyboard shortcuts | New tab → New tab / Keyboard shortcuts → New tab | newtab.js:764, newtab.js:827 |
| Try the lock | Active session → Active session / Try the lock failed | newtab.js:364 |
| Pause and resume | Active session → Active session / Paused → Active session | newtab.js:399 |
| Check-in on an unclear page | Active session → Web page → Check-in → Web page | checkin-controller.js:83, content.js:255 |
| Drift intervention and override | Web page → Lock → Lock / Why missing → Lock / Sending → Web page | content.js:225, intervention-overlay.js:582 |
| End session from the lock | Lock → Lock / End session dialog → Web page | intervention-overlay.js:700, worker/intervention-state.js:135 |
| Time budget runs out | Active session / Budget exceeded → Lock / Time budget → Lock / End session dialog | intervention-overlay.js:19 |
| End session and review | Active session → Active session / End session dialog → Session report → History | newtab.js:417, newtab.js:466, newtab.js:651 |
| End session from the popup | Popup / Active → Popup / End session dialog → Session report | popup.js:257, popup.js:267 |
| Change settings | Popup / Last session → Settings → Settings / Saved | popup.js:81, options.js:459 |
| Set up an AI provider | Settings → Settings / Advanced open → Settings / API key error | options.js:153, options.js:175, options.js:375 |
| Delete all data | Settings → Settings / Delete armed → Settings / Deleting | options.js:544 |
| Stats and history | Popup / Active → Stats → History → History / No match | popup.js:90, analytics.html:20, history.js:61 |
| Diagnostics | Settings → Diagnostics → Diagnostics / Copied | options.js:351, diagnostics.js:118 |
| Clear the diagnostic log | Diagnostics → Diagnostics / Hold to clear → Diagnostics / Empty | diagnostics.js:167, diagnostics.js:157 |
| Fallback lock override | Fallback lock → Fallback lock / Why missing → Fallback lock / Override accepted | intervention.js:381 |
| Fallback lock errors | Fallback lock / Could not load → Fallback lock → Fallback lock / Update failed | intervention.js:236, intervention.js:120 |
| Fallback end session | Fallback lock → Fallback lock / End session dialog → Fallback lock / Session ended | intervention.js:349 |
| Stale fallback lock | Fallback lock / No longer active → New tab | intervention.js:244 |

## Modes

| Mode | What changes | Source |
|---|---|---|
| Light | `:root.theme-light`: bg white, fg black, muted #666666, line black | newtab.css:56, theme.js:6 |
| Dark | `:root.theme-dark`: bg black, fg white, muted #a3a3a3, line white; primary hover #e5e5e5 | newtab.css:46, newtab.css:531 |
| Auto (default setting) | Follows `prefers-color-scheme`. On a light OS no theme class is set, so fields, the `?` button and labels use the root (dark) values inside a white card (design finding) | theme.js:9, newtab.css:25, newtab.css:119 |
| Lock (always dark) | `body.intervention` and both shadow-root overlays hard-code the dark values | newtab.css:93, intervention-overlay.js:52, checkin-prompt.js:23 |
| Reduced motion | Transitions and animations off; lock panel and check-in card appear without scale or slide; hold-to-clear becomes a click | newtab.css:1789, intervention.css:80, intervention-overlay.js:283, checkin-prompt.js:68, diagnostics.js:149 |
| Narrow (≤ 520px) | Body top-aligned, 16px padding, confirm actions stacked, lock actions full width; the 300px popup always hits it | newtab.css:1762, intervention.css:74, newtab.css:820 |
| High contrast | Not handled separately (the palette is already black and white) | — |

## Counts

- **65 screens**: 64 IntentLock screen states plus the Web page context frame; **112 frames** drawn on the Screens
  page (48 states in light and dark, 16 always-dark states, 1 context frame).
- **10 surfaces**: new tab (with onboarding and report), popup, options, history, stats, diagnostics, fallback lock
  page, in-page lock, check-in card, and the two dialogs drawn inside them.
- **35 components** (component sets), 64 variant rows, **141 states** (every Variant × State combination above).
- **23 flows**.
- **Modes**: light, dark and lock drawn; reduced motion, auto on a light OS and narrow noted (auto has a reference
  capture, `design/preview/renders/new-session-auto.png`).
