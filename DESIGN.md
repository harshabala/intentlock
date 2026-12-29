# IntentLock Design System

**Version:** 2.0
**Source of truth:** [`design/stitch/DESIGN.md`](design/stitch/DESIGN.md), exported from the owner's Stitch project with its screens, `motion.css`, `dither-field.js` and `tailwind.config.js`. Do not edit those files here: change the design in Stitch and export it again.

This file covers how the design becomes the extension.

## From design to code

| Design | In the extension |
|---|---|
| `tailwind.config.js` (colour, type, spacing, motion tokens) | Loaded as it is by `tailwind.config.cjs` |
| `motion.css` | Compiled as it is into `styles.css` and `overlay-design.js` |
| `dither-field.js` | `dither-engine.js` (the field) and `ui.js` (tooltips, dialogs, announcer) |
| Screen markup and classes | `views/*.html`, the page `.html` files, and the two overlay scripts |
| A screen's own `<style>` | `design/css/pages/*.css`; shared rules in `design/css/shared.css` |
| Phosphor web font | SVGs in `design/icons/`, turned into CSS masks |

Run `npm run design:build` after changing any of these. `styles.css`, `overlay-design.js` and the templates in `newtab.html` are generated, and a test fails if they are stale.

## Rules

- IBM Plex Mono only, in 400, 500 and 600. Phosphor regular icons only.
- Signal Vermilion `#FF2A00` marks live, drift and over-budget states. Nothing else is coloured.
- Show real values or none. The design's sample numbers never ship.
- Copy describes what the extension does today.
- Every animation has a still version for reduced motion and photosensitive safe mode.

## Checking against the design

`node design/preview/shot.mjs '/newtab.html?fx=active' --ref ActiveSession --out active` renders a page with sample data and writes the design, the app and their differences side by side. The design's own renders are in `design/stitch/ref/`.
