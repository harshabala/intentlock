# Storage Schema

IntentLock uses Chrome's local and session storage areas. Stored data stays in the browser unless you explicitly enable a remote LLM provider; in that case, minimized intent and browsing context may be sent to that provider while tracking is enabled.

---

## `chrome.storage.local` — persisted across browser restarts

### `activeSession`

The currently running session. Absent when no session is active.

```js
{
  id: string,                  // UUID
  intent: string,              // user's declared intent text
  startTime: number,           // Date.now() at session start
  endTime: number | null,      // set when session ends
  isActive: boolean,
  timeBudget: number | null,   // minutes; null = unlimited
  pausedAt?: number | null,    // set while the timer is paused (no budget, no dwell, no dwell locks)
  pausedMs?: number,           // total completed pause time; excluded from elapsed time and the budget
  budgetAccepted?: number,     // the timeBudget the user chose to go past ("Continue anyway"); no budget lock while it equals timeBudget
  events: Array<{
    actionType: 'TAB_SWITCH' | 'PAGE_LOAD' | 'PAGE_DWELL'
              | 'SPA_NAVIGATION' | 'OVERRIDE',
    url: string | null,    // origin only (scheme://host:port); paths, queries and fragments are never stored
    intentMatch?: boolean, // whether the full URL mentioned an intent keyword, computed before the path is dropped
    timestamp: number,
    dwellMs?: number,      // PAGE_DWELL / SPA_NAVIGATION — cumulative active milliseconds on page
    dwellDeltaMs?: number, // active milliseconds since the previous report (counted once)
    previousUrl?: string, navigationUrl?: string, // SPA_NAVIGATION only — origins
    reflection?: string,   // OVERRIDE only — kept only while the session is active; never copied into history
  }>,
  metrics?: {
    activeMs: number,
    alignedActiveMs: number,
    interventionCount: number,
    overrideCount: number,
    domains: { [hostname: string]: { activeMs: number, alignedMs: number } },
    budgetLockCount?: number, // the part of interventionCount that was "Time budget exceeded"; absent on sessions started before it was kept
    minutes: string,       // one character per full active minute, at most 480: 'a' aligned, 'l' low or uncertain, 'd' drift
    minuteTally?: { a: number, l: number, d: number }, // milliseconds of the unfinished minute, so a worker restart loses nothing
  },
  lastCheck?: {            // the latest finished check; absent until one has run, and after the intent is rewritten
    host: string,          // hostname only
    score: number | null,  // alignment, 0..1; null when there is no honest score
    verdict: 'aligned' | 'uncertain' | 'drift' | 'blocked',
    engine: 'rules' | 'local' | 'cloud', // what decided
    ms: number,            // measured duration of the check
    at: number,
  },
  tokensUsed?: number,     // sum of the usage the AI provider reported this session; absent when it reported none
}
```

**`metrics.minutes`** grows from the same dwell reports as `activeMs`, so hidden, idle and paused time is not in it. A minute is named after the class that took most of it. Time counts as aligned exactly when it counts toward `alignedActiveMs`; the rest is drift when the site's last check was `drift` or `blocked` or the user called the site a drift, and low otherwise.

**`lastCheck.score`** is `1 - drift score`:

| What decided | Verdict | Score |
|---|---|---|
| Rules: on topic, or the user said the site is for the task | `aligned` | 1 |
| Rules: the site's category is allowed by policy | `aligned` | null (permission is not closeness) |
| Rules: asked with a check-in | `uncertain` | 0.5 |
| Rules: could not judge the page | `uncertain` | null |
| Rules: back on a site the user called a drift | `drift` | 0.1 |
| Rules: blocked site or category | `blocked` | 0.05 |
| AI: aligned | `aligned` | its confidence |
| AI: not aligned | `drift` | 1 - its confidence |
| AI: confidence below 0.7 | `uncertain` | as above |

During an active session, `activeSession.metrics` accumulates real-time tracking data for the current session.

An active session expires 24 hours after `startTime` (or immediately if `startTime` is not a number). The worker ends it on startup or on the retention alarm, writes the normal bounded summary, and stops collecting for it.

---


### `heuristicPolicy`

The user's site policy, version 1. Set during onboarding step 3 or Settings save.

```js
{
  version: 1,
  intentCategoryId: string | null,   // one of the 12 INTENT_CATEGORIES ids
  strictness: 'relaxed' | 'balanced' | 'strict',
  categoryPolicies: {
    // one key per SITE_CATEGORY id, 21 total
    social_media: 'block' | 'warn' | 'allow',
    short_video:  'block' | 'warn' | 'allow',
    streaming:    'block' | 'warn' | 'allow',
    // ... all 21 categories
  },
  customBlockDomains: string[],   // hostnames that always block
  customAllowDomains: string[],   // hostnames that always allow
  setupCompleted: boolean,
}
```

**Precedence:** `customAllowDomains` > `customBlockDomains` > `categoryPolicies` > neutral.

**Migration:** if this key is absent and `customDistractionSites` is present, `background.js` runs `migrateLegacyDistractionSites()` automatically on startup and writes the result here.

`intentCategoryId` is the default work mode. A session gets its own copy: a clear intent replaces the category, an unclear one uses the work mode and is marked `intentCategoryAssumed: true` on that copy. Sites that suit an assumed mode count as aligned, but the drift rules only ask, and never lock, about the category of a site. `lockStrength` changes the mode or strictness in one write and keeps custom domains and every rule that differs from the old preset.

---

### `sessionHistory`

Array of completed session summaries. Appended to on `END_ACTIVE_SESSION` and when an abandoned session expires. The worker prunes entries at rest to the newest 100 from the last 30 days on startup and on an hourly `intentlock-retention` alarm (kept only while data remains); reads and exports sanitize again.

```js
Array<{
  id: string,
  intent: string,
  startTime: number,
  endTime: number,
  timeBudget: number | null,
  driftCount: number,    // number of OVERRIDE events
  totalEvents: number,
  activeMs?: number,
  alignedActiveMs?: number,
  onIntentRatio?: number | null,    // 0.0 to 1.0, or null if tracking off / no activity
  interventionCount?: number,
  overrideCount?: number,
  topDomains?: Array<{ hostname: string, activeMs: number, aligned: boolean, alignedMs: number }>, // the 20 longest, longest first
  reportViewed?: boolean,
  overrides?: Array<{ timestamp: number, hostname: string | null }>,
  pausedMs?: number,     // total paused time, a pause still open at the end included; absent on older entries: unknown, not zero
  budgetLockCount?: number, // budget locks, already part of interventionCount; absent on older entries: unknown, not zero
  minutes?: string,      // same string as activeSession.metrics.minutes
  outcome?: string,      // the user's own note, at most 280 characters, secret-shaped text redacted
}>
```

Exportable as JSON via Settings → Export session history. Full event arrays, legacy override URLs and reflection text are not retained in the history summary; overrides keep only a timestamp and hostname. Only the fields listed above are kept (`HISTORY_ENTRY_FIELDS` in `privacy-utils.js`); any other field is dropped. Older stored summaries are rewritten to this shape by the startup/hourly retention pass.
Note: `overrides[].hostname` replaces `overrides[].url` per privacy rules (only hostname is stored).

---

### `activationState`

Written when the user views the session report for a session lasting ≥ 10 minutes (`REPORT_VIEWED` message). Represents the single activation event (`ACTIVATION_EVENT`).

```js
{
  activatedAt: number | null,   // Date.now() when first activated
  sessionId: string | null,     // ID of the qualifying session
}
```

---

### `aiDisabled`

`boolean` — `true` when the user chose rules only (`rulesOnly`). No provider request is made and the session key is cleared; the saved provider settings stay. Saving a provider sets it to `false`. Absent on older installs, which behave as `false`.

---

### `llmProviderConfig`

Selected AI provider and its settings. Absent until the user configures one.

```js
{
  providerId: 'openai' | 'gemini' | 'grok' | 'ollama' | 'lmstudio' | 'custom',
  model?: string,
  baseUrl?: string,
  authType?: 'bearer' | 'header' | 'query' | 'none',
  label?: string,    // custom provider display name
  apiStyle?: 'openai' | 'gemini' | 'ollama',  // custom provider only
}
```

---

### `trackingEnabled`

`boolean` — whether `PAGE_DWELL` and `SPA_NAVIGATION` events are recorded. Default `true`. Toggled in Settings → Privacy.

---

### `theme`

`'auto' | 'dark' | 'light'` — color scheme preference. Default `'light'` when unset.

---

### `reduceDither`

`boolean` — safe mode: no moving dither fields. Default `false`.

---

### `iconDark`

`boolean` — whether the browser's own colours are dark, reported by extension pages. The worker reapplies the matching toolbar icon when it starts.

---

### `decisionTrace`

What IntentLock decided and why, newest first. At most 200 entries from the last 14 days, pruned like `errorLog`, removed by delete-all-data and by "clear log". Never written while tracking is off or data is being deleted.

```js
Array<{
  id: string,
  at: number,
  type: 'ai_trace' | 'screen_block' | 'user_block' | 'api' | 'session',
  host: string | null,       // hostname only
  score: number | null,      // as lastCheck.score
  verdict: 'aligned' | 'uncertain' | 'drift' | 'blocked' | null,
  engine: 'rules' | 'local' | 'cloud' | null,
  model: string | null,
  ms: number | null,
  message: string,           // written by IntentLock; never the intent, a reflection, a page title or a provider's own text
  payload: { [key: string]: string | number | boolean } | null,
}>
```

`ai_trace` is a finished check (rules or AI), `screen_block` a lock that was placed, `user_block` an answer by the user (override, exception, check-in, closing the tab), `api` a failed AI request or a connection test, `session` a start, pause, resume, extension, rewrite or end. The 30-second checks of an open page are recorded only when the site or verdict changes.

---

### `llmBackoffUntil` / `llmBackoffKind`

When AI checks may resume after a provider failure, and why they are paused: `'rate_limited' | 'unreachable'`. Removed when a session starts or a connection test succeeds.

---

### `errorLog`

Array of diagnostic entries, capped at 200 and retained for 14 days. The worker prunes and redacts entries at rest on startup and on the hourly retention alarm; reads and exports redact secret-shaped fields and prune expired entries again. Written by `error-log.js`. Viewable at Settings → Diagnostics.

```js
Array<{
  id: string,
  timestamp: number,
  type: 'api' | 'config' | 'ui' | 'storage' | 'validation' | 'runtime',
  code: string,      // e.g. 'invalid_api_key', 'quota_exceeded', 'network_error'
  message: string,   // human-readable
  providerId?: string,
  details?: string,  // provider error message if available
}>
```

---

### `interventionStates`

Ephemeral — present only while an intervention is active. Cleared on override, close-tab, end-session, tracking disable, or deletion.

```js
{
  [`${sessionId}:${tabId}`]: {
    sessionId: string,
    nonce: string,           // every answer must carry it
    reason: string,          // human-readable reason shown to user
    kind: 'policy' | 'budget' | 'drift',
    category: string | null, // site category label; null for a custom domain rule and for the budget
    rule?: { source: 'custom' | 'category', pattern: string, action: 'block' }, // policy only
    timeLeftMs: number | null, // budget time left when the lock was placed
    intent: string,
    timestamp: number,
    originalTabId: number | null,
    fallbackTabId: number | null,
    originalUrl: string | null, // full address, kept only until the lock is resolved
    mode: 'pending' | 'overlay' | 'fallback',
    displayed: boolean,
  }
}
```

---

### `overrideCooldowns`

Serialised form of the in-memory `Map<domain, expiryTimestamp>`. Written whenever the map changes.

```js
Array<[string, number]>   // [domain, Date.now() + 5*60*1000]
```

Domains on cooldown skip drift evaluation entirely for 5 minutes after the user overrides an intervention or allows the site for 5 minutes (`GRANT_EXCEPTION`).

---

### `customDistractionSites` (legacy)

Pre-v1.5.0 flat domain list. Still read on startup for migration; not written by v1.5.0+ code. Migrated automatically to `heuristicPolicy` on first load.

```js
string[]   // bare hostnames, e.g. ['twitter.com', 'reddit.com']
```

---

### `isCurrentlyIdle` / `lastIdleTime`

Written by the `chrome.idle.onStateChanged` listener (3-minute threshold). A tab switch within 10 seconds of returning from idle to an off-intent site (not aligned, not on override cooldown, timer not paused) locks that tab.

```js
isCurrentlyIdle: boolean
lastIdleTime: number   // timestamp the user returned from idle; 0 while idle or once the next tab switch was checked
```

---

## `chrome.storage.session` — cleared on browser close when available

| Key | Type | Description |
|-----|------|-------------|
| `llmApiKey` | string | The only API key used for provider requests |
| `openaiApiKey` | string | Legacy alias; migrated to `llmApiKey` and removed |

The API key lives only here (trusted contexts; content scripts cannot read it). It is never synced, backed up, or written to `local`, and it does not survive a browser restart, so the user re-enters it after closing Chrome. If session storage is unavailable, saving a key fails with a visible error and AI stays off; the local lock keeps working.

On startup, `background.js` migrates legacy `openaiApiKey` / `llmApiKey` values from `local` (and a session `openaiApiKey`) to the canonical session `llmApiKey`, removing the sources only after the canonical copy is verified. Without session storage, legacy local keys are removed. Remove key and a provider switch clear every alias. Saving a different provider, custom endpoint, auth placement or API style without entering a key removes the saved key so it is never sent to the new destination.
