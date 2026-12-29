# IntentLock v1.0 — Design System Audit

**Scope:** Full audit of all 80+ existing v1.0 screens, extension popup, intervention overlays, specs, and `DESIGN.md` (`1.0 · Identity Lock`).

---

## 1. What Exists in v1.0 (As-Built System)

### Identity & Visual DNA
- **Aesthetic:** *Terminal Discipline* — high-contrast Swiss/brutalist monochrome instrument.
- **Palette (from `Spec: Tokens` & `newtab.css`):**
  - Dark mode (default in `newtab.css`): `--bg: #000000`, `--fg: #FFFFFF`, `--surface: #000000`, `--line: #FFFFFF`, `--muted: #A3A3A3`, plus redundant aliases `--bg-white: #FFFFFF`, `--fg-black: #000000`, `--muted-black: #666666`.
  - Light mode (used in New Tab, Active Session, History, Stats, Settings, Popup, Session Report): `#FFFFFF` canvas, `#000000` ink & borders, `#666666` muted text.
  - Semantic tokens: `--error: #FFFFFF` and `--success: #FFFFFF` in dark mode (zero visual distinction from standard ink).
- **Typography:**
  - Display / Statement: `Source Serif 4` (regular for headings, *italic* for the user's declared intent vow).
  - Telemetry / UI / Controls: `IBM Plex Mono` (labels, inputs, buttons, countdowns, metadata, logs).
- **Shape & Surface:**
  - `--corner-radius: 2px` (`--radius`, `--radius-sm`).
  - `1px solid var(--line)` wireframe borders everywhere.
  - `.vv-hatch` diagonal 45° subtle line pattern used on the Lock overlay and Active Session header strip.
- **Motion:**
  - `--transition: 160ms ease-out`, `--hold-duration: 1200ms`, `--hold-ease: cubic-bezier(0.23, 1, 0.32, 1)`.
  - Keyframes: `fadeIn`, `overlayEnter`, `slideUpFade`.
  - `prefers-reduced-motion: reduce` honored across 12 places.

### Screen Families Inventory (v1.0)
1. **Onboarding** (`Declare Intent`, `Lock Strength`, `Lock Rehearsal`)
2. **New Tab** (`Empty`, `Filled`, `Intent Missing`, `Budget Invalid`, `Starting`, `Keyboard Shortcuts`)
3. **Active Session** (`Default`, `No Budget`, `Budget Exceeded`, `Paused`, `Try Lock Failed`, `End Session Dialog`)
4. **Check-in Card** (`Default`, `Error`) — 340px bottom-right non-blocking HUD over host page
5. **Lock / Intervention** (`Lock`, `Time Budget`, `Why Missing`, `Sending`, `End Session Dialog`) + duplicate **Fallback Lock** family (7+ screens)
6. **Extension Popup** (`Active`, `Last Session`, `End Session Dialog`)
7. **Post-Session & Analytics** (`Session Report`, `History`, `History Empty/No Match`, `Stats`)
8. **Configuration & Debug** (`Settings`, `Advanced Open`, `API Key Error`, `Delete Armed/Deleting`, `Diagnostics` + 4 states)

---

## 2. Unharmonized Patterns & Clutter to Eliminate in 2.0

1. **Token & Semantic Redundancy**
   - Duplicate color variables (`--bg-white`, `--fg-black`, `--muted-black`) alongside `--bg`, `--fg`, `--muted`.
   - `--error` and `--success` both resolve to `#FFFFFF` in dark mode, forcing error states to rely on plain text or ad-hoc borders.
   - Zero tonal surface steps (`#000000` only in dark, `#FFFFFF` only in light) — nested cards and hover states have no subtle surface elevation.

2. **Fragmented Page Chrome & Missing Navigation**
   - `New Tab`, `Active Session`, and `Onboarding` sit in a centered `480px` box in an empty viewport with a lone `?` square button pinned to the bottom-right corner.
   - `Stats` (`This week`) has *no* card border at all—floating text with a dashed divider.
   - `History` places its header *outside* the card stack, with separate floating cards below.
   - `Diagnostics` wraps everything inside one outer box, with filter buttons and nested bordered log boxes inside.
   - `Settings` is an 8,134px-tall vertical scroll of stacked boxes with mixed divider styles (short `40px` centered rules, full-width solid rules, dashed rules).
   - No shared navigation bar across full-page extension views (`New Tab`, `History`, `Stats`, `Settings`, `Diagnostics`).

3. **Inconsistent Button & Action Hierarchy**
   - `New Tab` uses a solid inverted primary button (`Lock in`), whereas `Active Session` stacks three identical outlined buttons (`Try the lock`, `Pause timer`, `End session`) with no primary/secondary distinction.
   - `Popup Active` mixes an outlined button (`End session`), a left-aligned plain text link (`View stats`), a horizontal rule, and a centered muted link (`Settings`).
   - `Check In` places an optional text input *below* the action buttons instead of above or inline with the confirmation.

4. **Mixed Form Controls & Focus Rings**
   - Native OS `<select>` dropdowns (`Onboarding`, `Settings`) clash with custom monochrome segmented controls (`Site policies`: `block | warn | allow`).
   - Double-border focus rings vary between screens (`outline` + `border` gaps).

5. **Redundant Screens & Verbose Micro-Copy**
   - **Duplicate Lock Family:** `Fallback Lock` (7 screens) duplicates `Lock` (5 screens) with 95% identical UI—should be one unified Intervention component with state banners.
   - **Copy Bloat:** `Session Report` embeds a 4-line explanatory paragraph inside the hero `64%` metric card; `New Tab Filled` dumps a raw 3-line `"Rules: Deep Work..."` string above the CTA; `Lock` repeats instructions in two separate paragraphs.
   - **Decorative `40px` Hairlines:** Appears arbitrarily under some headings and is missing on others.
