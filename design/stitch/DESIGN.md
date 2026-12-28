---
name: "IntentLock 2.0 — Visualize Value & FUI Instrument"
description: "A pure monochrome Swiss-brutalist design system inspired by Visualize Value, ordered 1-bit dithering, and tactical FUI telemetry—punctuated by Signal Vermilion (#FF2A00)."
---

## Overview

IntentLock 2.0 is a **pure monochrome** personal discipline instrument. Inspired by **Visualize Value**, **ordered 1-bit dithering**, and **tactical FUI telemetry**, every surface, chart, and control is rendered in crisp black, white, and dithered dot/matrix densities—punctuated only in high-signal moments by **Signal Vermilion** (`#FF2A00`).

- **Visualize Value Geometry:** Ideas and states are expressed through razor-sharp `1px` black-and-white lines, concentric orbital rings, progress arcs, and crosshair axes.
- **Dithered Data & Gravity Field:** Data (focus ratios, session timelines, domain alignment, and active thresholds) is encoded through **ordered Bayer dithering** (`12%`, `25%`, `50%`, `75%` dot densities) and an interactive cursor gravity-warp field (`.dither-gravity`), with a photosensitive safe-mode toggle (`intentlock_reduce_dither`).
- **Theme Polarity:** Light Mode (`#FFFFFF` paper, `#000000` ink) for daytime workspace views (`New Tab`, `Active Session`, `Report`, `Settings`, `FUI Light`); Dark Mode (`#000000` void, `#FFFFFF` ink) for deliberate focus thresholds (`Lock Intervention`, `Check-in HUD`, `FUI Prototype`).

## Colors

Strict achromatic ink-and-paper palette, punctuated only in select high-signal moments by **IntentLock Signal Vermilion** (`#FF2A00`)—inspired by *Person of Interest* (Samaritan)—for targeting reticles, drift intercepts, budget overruns, and AI fallback alerts.

- **Light-mode contrast rule:** Never place `text-signal` (`#FF2A00`) directly on `#FFFFFF` (`3.76:1` < `4.5:1`). On light surfaces, pair `text-light-on-surface` (`#000000`) with a `bg-signal` status dot/swatch and `border-signal` hairline.

```yaml
colors:
  light:
    primary: "#000000"
    on-primary: "#FFFFFF"
    surface: "#FFFFFF"
    on-surface: "#000000"
    surface-container-low: "#F5F5F5"
    surface-container: "#EBEBEB"
    on-surface-variant: "#525252"
    outline: "#000000"
    outline-variant: "#D4D4D4"
    signal: "#FF2A00"
    on-signal: "#FFFFFF"
  dark:
    primary: "#FFFFFF"
    on-primary: "#000000"
    surface: "#000000"
    on-surface: "#FFFFFF"
    surface-container-low: "#121212"
    surface-container: "#1E1E1E"
    on-surface-variant: "#A3A3A3"
    outline: "#FFFFFF"
    outline-variant: "#333333"
    signal: "#FF2A00"
    on-signal: "#FFFFFF"
```

## Typography

**100% IBM Plex Mono** across every surface—display timers, headlines, intent vows, telemetry, controls, and `tabular-nums` figures—reinforcing a pure, unified instrument aesthetic.

```yaml
typography:
  display-lg:
    fontFamily: "IBM Plex Mono"
    fontSize: 40px
    fontWeight: 500
    lineHeight: 44px
    letterSpacing: -0.02em
  display-lg-mobile:
    fontFamily: "IBM Plex Mono"
    fontSize: 32px
    fontWeight: 500
    lineHeight: 36px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: "IBM Plex Mono"
    fontSize: 28px
    fontWeight: 500
    lineHeight: 34px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "IBM Plex Mono"
    fontSize: 20px
    fontWeight: 500
    lineHeight: 26px
    letterSpacing: -0.01em
  title-md:
    fontFamily: "IBM Plex Mono"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0em
  body-md:
    fontFamily: "IBM Plex Mono"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0em
  label-lg:
    fontFamily: "IBM Plex Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: "IBM Plex Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.04em
```

## Layout & Spacing

- **Standard App Shell:** Full-page extension views share a responsive `<header>` (`max-w-2xl`, `flex-wrap sm:flex-nowrap`) with the synced `22×22` FUI orbital timer mark (`images/intentlock-icon-light.svg` on light surfaces; `images/intentlock-icon-dark.svg` on dark FUI/HUD) + `IntentLock` on row 1 (`h-[48px] sm:h-[56px]`), and `<nav>` (`Session`, `Console`, `History`, `Settings`, plus the `ph-keyboard` shortcuts modal trigger) on row 2 on mobile (`h-[44px] sm:h-[56px]`).
- **FUI Architectural Deck:** Console views (`max-w-[1240px]`) use a 12-column hairline-divided instrument grid (`3` cols Domain Matrix & Focus Density · `6` cols Orbital Core & Command Bar · `3` cols IntentLock Trace Log).
- **Overlays & Popups:** Threshold overlays (`Lock`, `Fallback Block`, `Onboarding`) center a `480px` panel. The **Check-in HUD** is `360px` wide bottom-right; the **Extension Popup** is `380px` wide.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
```

## Elevation & Depth

Flat architectural separation using `1px solid` hairline borders (`outline` for active frames, `outline-variant` for internal grid divisions) and **ordered dithering** (`dither-12`, `dither-25`, `dither-50`, `dither-75`) to create tactile, print-like tonal depth without blur or soft shadows.

- **Mechanical Keycaps:** Tactile buttons use a crisp `2px` bottom keycap lip (`box-shadow: 0 2px 0 0 #000000` in light mode) that depresses `translateY(2px)` with zero size deformation (`scale` never changes) and inverts text cleanly on active/pressed states.
- **Segmented Controls:** `.seg-btn` toggles use instant ink/paper inversion inside a fixed-dimension frame—never shifting layout or width.
- **Dither Patterns:** Built from crisp CSS radial dot matrices or inline SVG `<pattern>` grids—never blurred gradients or `data:` URIs.
- **Floating HUD only:** The Check-in HUD uses a `1px solid` white outline and a tight `0 12px 32px rgba(0, 0, 0, 0.35)` shadow to lift off host web pages.

## Shapes

Machined `2px` corners (`rounded-sm`) on cards, buttons, and inputs. Geometric data visualizations use pure circles (`50%`) and `0px` sharp rectangles.

```yaml
rounded:
  none: 0px
  sm: 2px
  DEFAULT: 2px
  md: 2px
  lg: 4px
```

## Orbital Lifecycle & Telemetry Semantics

Every timer, ring, and matrix cell in IntentLock maps directly to session state:

1. **4-State Orbital Lifecycle (`STANDBY / ACTIVE / INTERCEPT / EXPIRED`):**
   - **STANDBY:** Outer cadence ring static, middle budget arc zeroed (`00:00`), inner IntentLock alignment ring dim, scan line idle.
   - **ACTIVE:** Outer cadence ring rotates smoothly, middle budget arc fills proportionally to elapsed `30:00` budget, inner ring tracks alignment.
   - **INTERCEPT:** Budget cadence pauses, scan line locks onto drift target, Signal Vermilion (`#FF2A00`) reticle and quick-action recovery (`+5m Exception` or `Return to anchor`) engage.
   - **EXPIRED:** Progress arc locks at `100%` in Signal Vermilion (`#FF2A00`); IntentLock tracks overrun until session closes or extends (`+5m`).
2. **Focus Density Grid:** A `15×2` (`30`-cell) matrix representing `1` minute per cell across a `30:00` focus budget (`0/30M` -> `OVERRUN`), synchronized in real time with the orbital timer and trace log.

## Motion & Micro-interaction

Crisp, mechanical transitions (`100ms` state changes, `160ms` surface entrances, `1200ms` hold-to-confirm). `prefers-reduced-motion: reduce` and `html[data-reduce-dither="true"]` disable orbital motion, pulse rings, and gravity-warp dithering.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  hold-confirm:
    duration: 1200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
```

## Voice & Content Strategy

- **Agent Identity:** Refer to the reasoning/enforcement engine as **IntentLock** (`INTENTLOCK`, `AGENT // INTENTLOCK`)—never `System 2` or `SYS.02`.
- **Tone:** Sparse, aphoristic, calm—like a Visualize Value diagram caption.
- **Capitalization:** Sentence case across body copy and actions; uppercase monospace stamps for FUI telemetry headers.
- **Content Economy:** Show the geometry and dithered data first; keep explanatory text to a single crisp line.

## Do's and Don'ts

- **Do** use pure black (`#000000`) and pure white (`#FFFFFF`) with ordered dithering for all data visualizations, progress rings, and state indicators.
- **Do** reserve Signal Vermilion (`#FF2A00`) strictly for targeting reticles, drift intercepts, budget overruns, and AI fallback alerts (respecting light-mode contrast).
- **Do** use `1px` geometric linework (crosshairs, concentric arcs, diverging vectors) to illustrate intent vs. drift.
- **Don't** use generic colored status badges (green, amber), soft gradients, drop shadows on page cards, or `scale()` deformation on buttons.
- **Don't** use `data:image/...` URIs for dither patterns; use pure CSS dot matrices or inline SVG `<pattern>` elements.

## Iconography, Disclosure & Tooltips

- **Icon Family:** **Phosphor Icons** (`@phosphor-icons/web@2.1.1/src/regular/style.css`, `<i class="ph ph-..." aria-hidden="true"></i>`). Reserve inline `<svg>` strictly for data/vector diagrams and the FUI orbital timer. Use `ph-stop-circle` (not hollow `ph-stop`) for **End / Stop** actions so monochrome buttons never resemble a missing-glyph box.
- **Chrome Extension Icons & Favicons (`images/intentlock-icon-light.svg`, `images/intentlock-icon-dark.svg`):**
  - **Motif:** `128×128` FUI orbital timer — `270°` active countdown arc with orbital satellite, segmented cadence ring, corner calibration hairlines, `#FF2A00` alignment chevron (`12:00`), and `#FF2A00` core dot.
  - **Light Variant (`intentlock-icon-light.svg`):** `#FFFFFF` frame (`rx="20"`), `#D4D4D4` outer hairline, `#000000` 270° countdown arc & satellite, `#FF2A00` alignment chevron & core dot.
  - **Dark Variant (`intentlock-icon-dark.svg`):** `#000000` frame (`rx="20"`), `#333333` outer hairline, `#FFFFFF` 270° countdown arc & satellite, `#FF2A00` alignment chevron & core dot.
  - **MV3 Toolbar Icon Switching:** Export `16×16`, `32×32`, `48×48`, and `128×128` PNGs from both SVGs into `icons/light/` and `icons/dark/`. Chrome's static `manifest.json` `"icons"` / `"action.default_icon"` do not auto-switch on browser theme; instead, detect `window.matchMedia('(prefers-color-scheme: dark)')` in an offscreen document or extension page (plus `change` listener) and call `chrome.action.setIcon({ path: { 16, 32, 48, 128 } })` from the MV3 service worker.
  - **Tab Favicons & Header Brand Sync:** Every extension HTML `<head>` includes theme-aware `<link rel="icon" type="image/svg+xml">` tags with `media="(prefers-color-scheme: light)"` and `media="(prefers-color-scheme: dark)"` plus a default fallback. All app headers render the synced `24×24` (`20×20` in Check-in HUD, `32×32` in Extension Popup) SVG asset directly (`<img>`), never an out-of-sync inline reticle.
- **Progressive Disclosure:** Secondary configuration panels (`Local AI engine`, `Site policies`, `Domain breakdown`, `Decision pipeline`, JSON `Payload`, `Inspect rule`) remain collapsed behind `aria-expanded` triggers until requested. Opening a disclosure applies `.disclosure-enter` (`200ms` fluid translate/fade); closing a modal or transient banner applies `.surface-exit` (`150ms` ease-in) before hiding.
- **Control Grid & Button Width Uniformity:** Every button of the same role in a view shares an exact width rail on desktop/tablet (`4px` grid):
  - **Row Toggles & Section Save Actions:** `w-[136px] min-h-[44px] justify-center` (e.g., `Dither: On`, `Theme: Light`, `Save`).
  - **Disclosure Status Pills:** `w-[112px] justify-center` (e.g., `Configure`, `Edit rules`) paired with a `16px` caret.
  - **Paired Action Buttons & Modal Footers:** `w-full sm:w-[144px] min-h-[44px] justify-center` for horizontal pairs (e.g., `View log` / `Clear data`), or equal `grid-cols-2 gap-sm` tracks in cards/modals.
- **Contextual Info Tooltips (`ph-info`) & Global Tooltip Portal:** Complex concepts include an inline `.info-tip-wrap` with a `.info-tip-btn` (`data-component-variant="icon"`, `aria-label="About ..."`) and `.info-tip-panel` (`role="tooltip"`). At runtime, `dither-field.js` mounts a single viewport-clamped `#il-tooltip-portal` on `<body>` (`data-tip-portal="1"`), suppressing the inline CSS panel so tooltips never clip inside `380px` popups or bordered cards. The portal auto-flips above/below triggers, clamps `12px` from viewport edges, dismisses on `Escape` or `scroll`, and detects dark card ancestors (`.bg-dark-surface`, `.dark`) to set `data-tip-dark="1"` (`#FFFFFF` bg / `#000000` text on dark surfaces; `#000000` bg / `#FFFFFF` text on light surfaces). Never place `overflow-hidden` on outer cards that host interactive tooltips.
- **Unified Hover Contract (`motion.css`):** Secondary buttons (`bg-light-surface` / `bg-dark-surface`) shift to container-low (`#F5F5F5` light / `#1E1E1E` dark) with crisp full-contrast borders (`#000000` / `#FFFFFF`); primary buttons (`bg-light-primary` / `bg-dark-primary`) dim cleanly to `opacity: 0.88`; segmented/filter/preset pills highlight border to full contrast.
- **Keyboard Shortcuts (in Settings):** Keyboard shortcuts live directly inside **Settings** (`screens/settings/Settings.html`) rather than as a standalone icon in the top navigation bar; pressing `?` also toggles the `#shortcuts-modal` overlay (`Escape` to close).

## Chrome Extension Surface Modes & User Journey

IntentLock operates across three distinct Chrome MV3 surface modes, with clear entry and return paths:

1. **Toolbar Popup (`html/Popup.html`, `380px` Pocket FUI Instrument):** Opens over the user's current web tab when clicking the extension toolbar icon.
   - **Header (`32px`-aligned controls):** `32×32` app icon + `IntentLock`, live status badge (`Active` / `Paused` / `Idle`), a single full-view expand link (`↗`, `ph-arrows-out-simple`), and an adjacent `ⓘ` info tooltip explaining how to return to the web page.
   - **Pocket FUI Telemetry & Reticle:** `+` crosshair `01 // INTENT` strip (`ALIGNED · 94%`, active host, `VEC +0.94`), `180×180` orbital reticle with dithered budget track, live elapsed arc, `#FF2A00` alignment marker, core scan line, and centered `Remaining` countdown + `% ELAPSED` (all rings pause cleanly in `Paused` and `Idle` states).
   - **Mechanical Keycap Actions & Footer:** `.fui-keycap` `Pause`/`Resume` (`ph-pause`/`ph-play`) and `End` (`ph-stop-circle`) buttons with inline confirmations, plus direct footer links to **Console**, **History**, and **Settings**.
   - **Popup → Full Extension Tab:** Clicking the header expand icon (`↗`), `Start new session`, or **Console** / **History** / **Settings** opens the matching full-page extension view in a new tab (`target="_blank" rel="noopener noreferrer"`) rather than squeezing into the `380px` popup.
   - **Full Extension Tab → Popup / Web Page:** Every full-page workspace screen includes a labeled `Popup` return pill in its header nav (`../../html/Popup.html`) to jump back to the compact popup view, or the user can close the extension tab / switch back to their previous web tab.
2. **Full Extension Tab (`screens/*`):** Full-page workspace (`NewTab`, `ActiveSession`, `SessionPaused`, `SessionComplete`, `BudgetExceeded`, `TokenLimit`, `AgentConsoleFUILight`, `SessionReport`, `Settings`, `Diagnostics`, plus empty/error states) sharing the unified 4-item header (`Session`, `Console`, `History`, `Settings`) + `Popup` return pill.
3. **In-Page Overlays (`CheckinHud.html`, `LockIntervention.html`, `FallbackBlock.html`):** Dark-mode threshold surfaces injected on distracting tabs (`360px` bottom-right non-blocking HUD, full-page drift intercept, or user site-policy block) that resolve back to the user's tab or `ActiveSession.html`.

## Production Surface Inventory (22 Canonical 2.0 Surfaces)

| Surface | Theme | Path | Purpose |
| :--- | :--- | :--- | :--- |
| **New Tab (Declare Intent)** | Light | `screens/new-tab/NewTab.html` | Intent vow, templates, time budget, 30-cell matrix |
| **Active Session** | Light | `screens/active-session/ActiveSession.html` | Countdown ring, focus density, pause confirmation, end controls |
| **Session Paused** | Light | `screens/session-paused/SessionPaused.html` | Explicit `"Session paused."` hold state, frozen orbital seal, `#FF2A00` hold cursor, resume/extend/end |
| **Intent Completed (Celebration)** | Light | `screens/session-complete/SessionComplete.html` | 100% orbital lock seal, 30/30 cascade, streak & outcome log |
| **Budget Exceeded** | Light | `screens/budget-exceeded/BudgetExceeded.html` | Overrun timer, dithered overrun bar, wrap-up/extend |
| **AI Token Limit Hit** | Light | `screens/token-limit/TokenLimit.html` | `HTTP 429` quota exhausted notice, 100% token bar, local AI fallback |
| **Session Report & History** | Light | `screens/session-report/SessionReport.html` | Alignment score, domain breakdown, searchable history |
| **Settings & Policies** | Light | `screens/settings/Settings.html` | Lock strength, collapsible Local AI & Site policies, safe mode |
| **Diagnostics & AI Traces** | Light | `screens/diagnostics/Diagnostics.html` | Decision pipeline, filterable trace log, hold-to-clear |
| **Onboarding** | Light | `screens/onboarding/Onboarding.html` | 4-step walkthrough (`Overview`, `Intent`, `Lock`, `Ready`) & calibration |
| **Extension Popup** | Light | `html/Popup.html` | Compact 380px pocket-FUI reticle, crosshair intent telemetry, `.fui-keycap` pause/end, single expand & Console/History/Settings links |
| **Extension Icons (Light & Dark)** | Both | `html/ExtensionIcons.html` | MV3 toolbar/tab icon preview (128/48/32/16px) & theme-switching spec |
| **Agent Console (FUI Light)** | Light | `screens/agent-console-fui-light/AgentConsoleFUILight.html` | 12-col tactical FUI deck (`STANDBY/ACTIVE/INTERCEPT/EXPIRED`) |
| **Agent Console (FUI Dark)** | Dark | `screens/agent-console-fui/AgentConsoleFUI.html` | Dark-mode 12-col tactical FUI deck |
| **Lock Intervention** | Dark | `screens/lock-intervention/LockIntervention.html` | Drift intercept, reflection form, 5m grace or full-session allow |
| **Check-in HUD** | Dark | `screens/checkin-hud/CheckinHud.html` | Non-blocking 360px bottom-right triage HUD (`1`/`2`/`3`) |
| **Fallback Block** | Dark | `screens/fallback-block/FallbackBlock.html` | User site-policy block with collapsible `Inspect rule` |
| **Session Empty & Lock Error** | Light | `screens/session-empty/SessionEmpty.html` | `No active session` + `ERR_TAB_RESTRICTED` state switcher |
| **Console Error & Telemetry** | Light | `screens/console-error/ConsoleError.html` | `Engine unreachable` (`127.0.0.1:11434`) + `No live telemetry` |
| **History Empty & No Match** | Light | `screens/history-empty/HistoryEmpty.html` | `No sessions` + `No search match` empty states |
| **Settings Error & Cleared** | Light | `screens/settings-error/SettingsError.html` | `Connection failed` + `Data cleared` states |
| **Diagnostics Empty & Error** | Light | `screens/diagnostics-empty/DiagnosticsEmpty.html` | `No events` + `ERR_LOG_READ` states |

---

## 12. Global Keyboard, Focus & Motion Ergonomics (`dither-field.js` & `motion.css`)
- **Escape Dismissal:** Pressing `Esc` closes any active tooltip portal, dismisses an open `[role="dialog"]` (restoring focus to the trigger), or collapses an expanded `[aria-expanded="true"]` disclosure.
- **Modal Focus Trap:** Opening any `[role="dialog"]` moves focus to its first focusable control (or `[data-autofocus]`), traps `Tab` / `Shift+Tab` inside the dialog, and restores focus on close.
- **Quick Submit (`Cmd/Ctrl + Enter`):** Pressing `Cmd/Ctrl + Enter` inside any input, textarea, or form triggers the primary submit action in that scope.
- **Polite Status Announcer (`#il-sr-announcer`):** Global `aria-live="polite"` region exposed via `window.ilAnnounce(message)` for non-intrusive screen-reader confirmation.
- **Reduced Motion (`prefers-reduced-motion: reduce`):** Disables orbital ring rotation, scan-line sweep, dither drift/shimmer, and spring/disclosure animations cleanly.