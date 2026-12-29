# IntentLock design system

> **2026-12-25:** `intentlock.fig`, `tokens.json`, `motion.json`, `inventory.md` and `screenshots/` still describe the previous design. `preview/renders/` shows the current one. See `../DESIGN.md`.

The complete design of IntentLock in OpenPencil, generated from the code so the owner can refine it in
`intentlock.fig` and hand the changes back to a coding agent. Reference example for the other products
(2026-12-01, branch `design/full`). Everything here except `CHANGES.md` is generated; edit the code or the tools,
then regenerate.

| File | What it holds |
|---|---|
| `intentlock.fig` | Six pages: **Tokens**, **Motion**, **Components**, **States**, **Screens**, **Flows** (below). |
| `inventory.md` | The completeness checklist: every screen, component (variant × state), flow and mode, each with `file:line`. |
| `component-map.json` | Every component set and screen frame: node id, page, theme and source file. |
| `flows.json` | Prototype links (hotspot node → screen) and the 23 journeys, for `tools/build_prototype.py`. |
| `prototype/` | Clickable HTML prototype built from the `.fig` and `flows.json` (open `prototype/index.html`). |
| `tokens.json`, `motion.json` | Design tokens and motion, extracted from `newtab.css` with `source: file:line`. |
| `fig.json` | Product name, slug and token roles for `build_fig.py`. |
| `preview/` | Fixture preview harness: `serve.py`, `chrome-shim.js`, `page.html`, `scenarios.json`, and `renders/` (reference captures). |
| `screenshots/` | One PNG per page of the `.fig`. |
| `CHANGES.md` | The owner's change list for the coding agent. |

## The pages

- **Tokens** and **Motion**: from `build_fig.py`. Colour collection `IntentLock / Colour` has the modes **Light**,
  **Dark**, **Lock** (always-dark lock surfaces) and **Root default** (`:root` with no theme class). `IntentLock /
  Dimension` holds the two CSS dimension tokens. `build_full_fig.js` adds:
  - literal colours the CSS hard-codes (`primary-hover`, `primary-hover-line`, `scrim`, `hatch-on-light`,
    `hatch-on-dark`, `card-shadow`, `native-accent`, `native-control`), each described with the line to edit;
  - `IntentLock / Scale`: the type sizes, spacing, control sizes and widths the CSS uses as literals (`type/sm` 12,
    `space/16`, `size/control` 44, `width/card` 480, …) and the font families (`font/mono`, `font/serif`). The CSS
    has no custom properties for these, so a change here maps to several lines (listed in each description).
- **Components**: 35 component sets, 141 variants, named `Set` with properties `Variant` and `State`
  (`Button` → `Variant=Primary, State=Hover`). Fills, strokes, text sizes, font families, padding, gaps, radius and
  stroke weights are bound to the variables. Each set's description names its source lines. `Card` has a slot
  (`Content`) that screens fill. Lock-only sets (check-in, rehearsal, lock confirm) carry the Lock mode.
- **States**: one row per set, every Variant × State as an instance, in Light and Dark (Lock for lock-only sets).
  Instances are named `Button / Primary / Hover`.
- **Screens**: 65 screen states, 112 frames (`Screen / New tab`, `Screen / New tab (dark)`), each a main component
  built from instances, with its description naming the source line. Beside each row are the reference captures
  from the running pages (`preview/renders`, fixture data only).
- **Flows**: 23 rows of Light screen instances joined by labelled connectors (the same links as `flows.json`).

## Coverage

| Item | inventory.md | .fig | Gap |
|---|---|---|---|
| Screens (states) | 65 | 65 | none |
| Screen frames (light + dark) | 112 | 112 | none |
| Components (sets) | 35 | 35 | none |
| States (variants) | 141 | 141 | none |
| State instances (States page, per mode) | 141 | 141 | none |
| Flows | 23 | 23 | none |

`build_full_fig.py` fails if any of these differ or a source line does not resolve. Not drawn, by design:
- Auto theme on a light OS: captured only (`preview/renders/new-session-auto.png`), see findings.
- The history reflections block and the unused classes listed in `inventory.md`: no page renders them.
- Native `<select>` menus open: the browser draws them.
- Keyboard command (Ctrl/Cmd+Shift+L): no UI of its own; it ends in `Screen / Session report`.

## Regenerate

    python3 -I design/tools/render_previews.py .     # reference captures (headless Chromium, temp profile, 127.0.0.1 only)
    python3 -I design/tools/build_full_fig.py .      # build_fig.py + all six pages, flows.json, component-map.json, screenshots
    python3 -I design/tools/build_prototype.py .     # design/prototype/
    openpencil lint design/intentlock.fig --preset strict

Tokens come from `python3 -I design/tools/extract_css_tokens.py . newtab.css .` (then drop keyframes found only under
`legacy-extension-source/`). To preview any page by hand: `python3 -I design/preview/serve.py` and open
`http://127.0.0.1:8799/newtab.html?fx=active&theme=dark` (fixtures and `do=` actions are listed in `chrome-shim.js`).
To add a screen: a row in `inventory.md`, an entry in `preview/scenarios.json`, a builder in `BUILD` in
`tools/build_full_fig.js`, and for a new journey a row in the Flows table plus its hotspots in `HOTSPOTS` in
`tools/build_full_fig.py`.

## Lint

`openpencil lint design/intentlock.fig --preset strict` at build time: **0 errors, 2740 warnings, 0 info**.

| Rule | Count | Why |
|---|---|---|
| text-style-required | 1054 | Text binds size and family to variables, not to text styles. |
| no-mixed-styles | 967 | Reported for single-run text with a bound font family (one style run); a lint quirk. |
| consistent-spacing | 351 | The product's own spacing (2, 3, 6, 10, 14px) is off the lint's 4/8 scale. |
| no-detached-instances | 142 | Heuristic on repeated layout rows (`Row · Primary` on States); they are frames by intent. |
| pixel-perfect | 124 | Centred text at half pixels. |
| min-text-size | 51 | 10–11px labels on the Tokens and Motion reference sheets. |
| prefer-auto-layout | 20 | Tokens and Motion sheets, component-set grids. |
| touch-target-size | 10 | Product: check-in Close link (32px) and reason input (36px), checkin-prompt.js:58,64. |
| others | 21 | Effect style for the check-in shadow, sheet radii, empty slots, two default names. |

The six contrast errors from my own drawing (lock-only components on a light set background) were fixed by giving
those sets the Lock mode.

## Design findings for the owner

1. **Auto theme on a light OS is broken.** `auto` (the default) sets no theme class on a light OS, so `:root`'s
   dark values apply inside the hard-coded white card: black fields, black `?` button, #a3a3a3 labels on white
   (about 2.5:1). theme.js:9, newtab.css:25, newtab.css:119. Capture: `preview/renders/new-session-auto.png`.
2. **Two different hover rules in the lock.** The fallback page's primary hover is #e5e5e5 (newtab.css:536); the
   in-page overlay's inverts to black (intervention-overlay.js:187).
3. **The in-page lock's confirm buttons are unstyled** (Chrome's grey face): no class on them,
   intervention-overlay.js:725.
4. **The related checkbox uses Chrome's blue accent**, the only colour in the product: intervention.css:59.
5. **The storage alert lands beside the card**, unstyled, because it is appended to the flex body: newtab.js:41.
6. **History "No match" reuses the empty copy** ("No sessions recorded yet."): history.js:103.
7. **History reflections never render**: `sanitizeHistoryEntry` drops reflection text (privacy-utils.js:109), so the
   block at history.js:166 is dead, along with several unused classes (inventory.md).
8. **Literal colours and no spacing tokens**: #e5e5e5, rgba scrims and hatch colours, and every size are literals;
   the Scale collection names them so the design can move them, but apply-back touches many lines.
9. **Theme flash**: theme.js applies the theme after first paint, so the 160ms colour transitions run from the dark
   root values on every page load (seen in captures before reduced motion was forced).
10. Check-in Close link and reason input are under 44px (touch-target-size above).

## The loop

1. Open `intentlock.fig`. Change variables (Colour, Dimension, Scale); components, states, screens and flows follow.
2. Record each change in `CHANGES.md` with the source line from the variable or component description.
3. Ask the coding agent: "Apply design/CHANGES.md in IntentLock." It edits the lines, regenerates, rebuilds and
   takes before-and-after captures with `render_previews.py`.
