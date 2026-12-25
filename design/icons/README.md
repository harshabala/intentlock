# Icons

Phosphor, regular weight, v2.1.1 (MIT, see `LICENSE`). These files are the only source of icons in the product.

To add one, copy its SVG from `@phosphor-icons/core` (`assets/regular/`) into this folder and run
`npm run design:build`. That regenerates `icons.css` for the extension pages and `overlay-design.js` for the
lock and the check-in. Use it as `<i class="ph ph-timer" aria-hidden="true"></i>`.

Do not draw icons by hand and do not mix in another set. `npm test` fails if the generated files are stale.
