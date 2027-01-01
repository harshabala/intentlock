# Chrome Web Store screenshots

Required size: **1280x800** (Chrome Web Store listing screenshots).

Run `npm run screenshots:store` to capture all five from the real unpacked extension in Playwright's Chromium against synthetic local pages (no real browsing data). They land in `store/screenshots/generated/`, which git ignores. A human reviews them, or recaptures from Chrome by hand, before anything is uploaded. Do not invent or commit fake PNG screenshots.

## Shot list (capture in this order)

1. **new tab intent form**: what you are working on, an optional time budget, Lock in.
2. **active session**: the timer and focus density after locking in.
3. **intervention**: the lock on a page after drift.
4. **settings, site policies**: the 21 site categories and your own domains.
5. **settings, top of the page**: work mode, lock strength and the optional AI panel, closed.

## Capture notes

- Load an unpacked build (`chrome://extensions` → Developer mode → Load unpacked).
- Use a clean window at 1280×800 viewport (or crop to 1280×800).
- Prefer real product UI over mockups; no fabricated browser chrome.
