# IntentLock Design System

**Version:** 2.0 · One line (2026-12-25)
**Source of truth:** `tokens.css` (colour, type, size, motion) and `design/icons/` (Phosphor). `newtab.css` styles the extension pages. `intervention-overlay.js` and `checkin-prompt.js` style the two shadow-root surfaces from the same tokens.

## 1. The idea

Your statement is the interface. One hairline runs under it on every screen, and the line says how the session is going.

| Line | Meaning |
|---|---|
| Solid | Time on intent, or time remaining |
| Hatch | Drift, or time over budget |
| Dashed | Paused |

No cards, boxes or badges. Space and hairlines separate things.

## 2. Colour

Strictly monochrome. Drift is never a colour; it is the hatch. Absolute black belongs to the lock only, so the lock reads as a different place.

Pages follow the system theme unless Settings says otherwise. Tokens are in `tokens.css` under `.page` and `.lock-surface`.

## 3. Type

| Role | Face |
|---|---|
| The user's statement | Source Serif 4 Display, italic |
| Headings and quotes | Source Serif 4 |
| Controls, numbers, everything else | IBM Plex Mono |

- Two weights only: 400 and 500. `tests/design-system.test.mjs` enforces this.
- Nothing below 12px. Body is 14px.
- The statement steps down in size as it gets longer (`statementSize` in `ui.js`).
- Numbers that change use tabular figures.

## 4. Shape and icons

- 2px corners. 44px minimum touch height.
- Phosphor regular only. Add the SVG to `design/icons/`, then run `npm run design:build`. Never draw an icon by hand.
- `icons.css` and `overlay-design.js` are generated. A test fails if they are stale.

## 5. Motion

| Token | Time | Use |
|---|---|---|
| `--press` | 120ms | Press, fast exits |
| `--hover` | 160ms | Hover, fades |
| `--move` | 220ms | Thumbs, dialogs |
| `--enter` | 280ms | Arrivals |
| `--morph` | 420ms | Screen changes and the line |

- Screens change with view transitions. The statement and the line travel; the rest hands over.
- The lock closes as two shutters that meet at the line.
- The check-in leaves faster than it arrives.
- `prefers-reduced-motion` removes all of it.

## 6. Screens

| Screen | What it does |
|---|---|
| New tab | Type the intent, drag the line to set minutes, press Enter |
| Locked in | Statement, line, timer, pause, end |
| Report | The same statement, its line split into on intent and drift |
| Lock | Why you are locked, your words, a reason field, three ways out |
| Check-in | A small non-blocking card with four answers |
| Popup, History, This week, Settings, Diagnostics | The same line and type, no new patterns |

Earlier explorations are in `docs/design/`.
