# Privacy Policy for IntentLock

**Public URL:** https://harshabala.github.io/intentlock/privacy.html

**Effective Date:** December 28, 2026

IntentLock is a privacy-first browser extension designed to help you maintain focus and align your browsing actions with your stated intent. We believe your browsing history, intents, and keys are strictly your own. This Privacy Policy details how the extension handles data.

## 1. Local Data Storage

IntentLock stores session data, browsing metadata, settings, and diagnostic logs **locally by default** using the Chrome Extension Storage APIs (`chrome.storage.local` and, for API keys, `chrome.storage.session`). This includes:
- **Intent Declarations:** The focus statements and goals you declare at the start of a session.
- **Browsing History & Logs:** During an active session, the origin (for example `https://example.com`) of tabs you visit, with timing and whether the full address matched your intent. Paths, queries, fragments and page titles are not stored. A locked tab's full address is kept only until that lock is resolved, so the page can be restored.
- **Page signals for the topic check:** To tell a related page from an unrelated one, the content script reads the page title, the meta description or first heading (at most 300 characters) and whether the page has a video. The service worker holds these in memory for the open tab only, compares them with your intent on the device, and drops them when the tab navigates or closes. They are never written to storage. The description, the heading and whether there is a video never leave the device; the title does only if you set up a cloud or custom AI provider (section 2). Your answers to a check-in (a site or page you said is for your task, with an optional short reason) are stored on the active session and deleted when it ends.
- **Session summaries:** Intent text, times, counts, and the hostnames of sites you overrode or spent time on. Override reflections are kept only for the live session and are not saved in summaries; other fields are discarded.
- **Decision log:** What IntentLock decided and why: the hostname, the verdict and score, what decided it (rules or the AI model), how long it took, and session events such as start and pause. It never contains your intent, reflections, page titles or full addresses, is not written while tracking is off, and stays on the device.
- **Your own notes:** An optional note you add to a finished session is stored with its summary.
- **Alignment Events & Drift Logs:** Heuristic evaluations, tab-switch counts, and drift-intervention history.

IntentLock does not use analytics, advertising, or telemetry services. You can view, export, or delete all local data through Settings (Options). Session history is automatically limited to the newest 100 entries from the last 30 days, and the diagnostic and decision logs to the newest 200 entries each from the last 14 days; all are pruned in storage at startup and hourly. A session that is not ended within 24 hours is ended automatically and stops collecting.

## 2. API Key & LLM Drift Evaluation

If you enable tracking and configure a cloud or custom remote provider for LLM-powered features (optional providers include OpenAI, Google Gemini, Grok, Ollama, and LM Studio):
- **Key storage:** When `chrome.storage.session` is available, the API key is kept there and is **automatically cleared** when you close the browser. The key is never written to local storage; if session storage is unavailable, a key cannot be saved and AI checks stay off. Changing the provider or endpoint without re-entering the key removes it. The extension does not sync keys to a remote service.
- **Direct API Communication:** IntentLock sends your declared intent, the current site's address (for example `https://example.com`) and the page's title directly to the provider you selected, once for each page it judges. A title can itself be private, such as a mail subject or a document name. Paths, query strings, fragments, page contents and your other tabs are not sent, and nothing is sent for sites you always allow or block, or sites you said are for your task. Testing the connection sends one fixed sentence and none of your data. When you set up AI in Settings, IntentLock asks the provider which models your key can use; that request carries the key and nothing else. Choosing rules only stops all AI checks and clears the saved key.
- **Provider choice matters:** The selected provider receives the request under its own privacy policy. Local providers such as Ollama and LM Studio keep the request on your machine. IntentLock does not operate an intermediary analytics or proxy service.
- **Tracking control:** Turning tracking off suppresses provider requests and browsing-event collection.

## 3. No Analytics or Telemetry

We do not track you. IntentLock has **zero** built-in:
- Third-party analytics (e.g., Google Analytics).
- Telemetry or crash reporting sent to external servers.
- Advertising trackers, cookies, or user profiling scripts.

Your usage patterns, success rates, and configuration settings are stored locally. Data sent to an explicitly selected remote provider is governed by that provider's terms and privacy policy.
