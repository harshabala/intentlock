# Chrome Web Store listing — IntentLock

Paste-ready fields for the Chrome Web Store developer dashboard.

## Name

IntentLock

## Short description

Tell IntentLock what you want to get done. It notices when you drift, asks about it, and helps you get back. Works with no API key.

## Full description

IntentLock keeps your browsing on the one thing you said you would do.

1. Open a new tab, write what you are working on, and set a time budget if you want one.
2. Browse as usual. IntentLock holds each page up against your goal, using rules that run on your device.
3. When a page feels like a drift from your goal, it tells you. Say why you need the page, close the tab, or go back to your session.

Choose how firm it is
• Gentle asks, and locks only the sites you block.
• Balanced warns, then locks after 30 seconds.
• Strict locks at once.
When a page is unclear, IntentLock asks "Still on task?" in a small card instead of locking.

Your rules
• Block, warn or allow 21 kinds of site, and list your own domains.
• 12 work modes, from Coding to Job Search.
• Sites you block have no override during a session.

See how it went
• A timer you can pause or extend. It waits while a locked page is in front of you.
• A report after each session: time on intent, drifts and where the time went.
• This week, a seven-day view of your sessions.
• An Agent Console and a log that show why each decision was made.

Private by design
• No account, no sync, no analytics. Session data stays on this device and is deleted after 30 days.
• AI is optional and off until you set it up. Use a local model, or your own key for a cloud provider. A cloud provider then receives your intent, the current site's address and the page's title, never full page addresses or page contents. It judges whether each page fits your goal.

Light and dark themes, keyboard control, reduced motion and a photosensitive safe mode.

IntentLock replaces your new tab page. It needs Chrome 127 or newer.

## Category

Productivity

## Language

English

## Privacy

### Single purpose

Enforce declared browsing intent: monitor tab activity against the user’s stated session goal and intervene when behavior drifts.

### Privacy policy URL

https://harshabala.github.io/intentlock/privacy.html

### Permissions justification

- **tabs** — Read the address of the tab in front so it can be compared with the declared intent, and close or return a locked tab when the user asks.
- **storage** — Persist session state, settings, and bounded local history on this device.
- **idle** — Notice when the user comes back from a break, so switching straight to an off-intent site can be caught.
- **tabGroups** — Group session-related tabs to keep the workspace aligned with the active intent.
- **alarms** — End the time budget, run the 30 second warning and delete old records on time while the service worker is suspended.
- **Host permissions (`http://*/*`, `https://*/*`)** — Show the check-in, the warning and the lock on the page the user is on, and measure time there. Any site can be off-intent, so the list cannot be known in advance.

## Install note (pre-CWS)

Use the GitHub Release zip and **Load unpacked** until Chrome Web Store review completes:
https://github.com/harshabala/IntentLock/releases/latest
