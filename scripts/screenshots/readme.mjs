// Captures the README screenshots at 2x from the real unpacked extension: node scripts/screenshots/readme.mjs [out]
// Every page is a plain sample served here, the AI is a local stand-in, and the sessions are made up.
import { chromium } from '@playwright/test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.argv[2] || join(root, 'docs/screenshots');
const MIN = 60_000;
const HOUR = 60 * MIN;
const intent = 'Write the budget section of the Q1 report';
const WIDE = { width: 1280, height: 800 };

const ai = createServer((req, res) => {
  let body = '';
  req.on('data', (part) => { body += part; });
  req.on('end', () => {
    const verdict = { aligned: /budget/i.test(body.match(/"page_title\\?":\\?"([^"\\]*)/)?.[1] || ''), confidence: 0.94 };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }] }));
  });
});

const samplePage = (title) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>
<style>body{margin:0;background:#f4f4f2;font:16px/1.6 system-ui;color:#222}main{max-width:720px;margin:56px auto;padding:0 24px}
h1{font-size:34px;line-height:1.2}i{display:block;height:12px;margin:14px 0;border-radius:3px;background:#deded9}.p{height:220px}</style>
<main><h1>${title}</h1><i class="p"></i>${[96, 100, 88, 94, 60, 98, 91, 72].map((w) => `<i style="width:${w}%"></i>`).join('')}</main></html>`;

const policy = {
  version: 1, intentCategoryId: 'writing', strictness: 'balanced', setupCompleted: true,
  categoryPolicies: { social_media: 'block', short_video: 'block', streaming: 'block' }, customBlockDomains: ['reddit.com'], customAllowDomains: [],
};
const domain = (hostname, minutes, alignedMinutes = minutes) => ({
  hostname, activeMs: minutes * MIN, aligned: alignedMinutes > minutes / 2, alignedMs: alignedMinutes * MIN,
});
const MINUTES = 'aaaaaaaalaaaaaaaddaaaaaaaalaaaaaaaaa';

function activeSession(now) {
  return {
    id: 'sample-active', intent, startTime: now - 18 * MIN, endTime: null, isActive: true, timeBudget: 45, events: [], heuristicPolicy: policy,
    metrics: {
      activeMs: 17 * MIN, alignedActiveMs: 15 * MIN, interventionCount: 1, overrideCount: 0, minutes: 'aaaaaalaaaaaadaaa',
      domains: {
        'docs.google.com': { activeMs: 11 * MIN, alignedMs: 11 * MIN },
        'en.wikipedia.org': { activeMs: 4 * MIN, alignedMs: 4 * MIN },
        'news.ycombinator.com': { activeMs: 2 * MIN, alignedMs: 0 },
      },
    },
    lastCheck: { host: 'docs.google.com', score: 0.94, verdict: 'aligned', engine: 'local', ms: 412, at: now - 20_000 },
  };
}

function history(now) {
  const entry = (id, text, hoursAgo, minutes, ratio, drifts, domains) => ({
    id, intent: text, startTime: now - hoursAgo * HOUR - minutes * MIN, endTime: now - hoursAgo * HOUR, timeBudget: 45,
    driftCount: drifts, totalEvents: 40, activeMs: (minutes - 2) * MIN, alignedActiveMs: Math.round((minutes - 2) * ratio) * MIN,
    onIntentRatio: ratio, interventionCount: drifts, overrideCount: 0, budgetLockCount: 0, pausedMs: 0, topDomains: domains, minutes: MINUTES,
  });
  return [
    entry('s1', 'Write the budget section of the Q1 report', 1, 42, 0.92, 1, [domain('docs.google.com', 27), domain('en.wikipedia.org', 9), domain('news.ycombinator.com', 3, 0)]),
    entry('s2', 'Learn how Rust ownership works', 20, 50, 0.88, 2, [domain('doc.rust-lang.org', 36), domain('news.ycombinator.com', 5, 0)]),
    entry('s3', 'Plan the release notes for v2', 27, 31, 0.97, 0, [domain('github.com', 29)]),
    entry('s4', 'Read three papers on prenatal screening', 51, 58, 0.81, 3, [domain('pubmed.ncbi.nlm.nih.gov', 44), domain('youtube.com', 8, 0)]),
  ];
}

function trace(now) {
  const check = (ago, host, verdict, score, message) => ({
    id: `t${ago}`, at: now - ago * MIN, type: 'ai_trace', host, verdict, score, engine: 'local', model: 'sample-model', ms: 380 + ago * 7, message,
    payload: { host, intentMatch: score, verdict },
  });
  return [
    check(1, 'docs.google.com', 'aligned', 0.94, 'The AI check says docs.google.com matches your intent.'),
    check(4, 'news.ycombinator.com', 'drift', 0.08, 'The AI check says news.ycombinator.com does not match your intent.'),
    check(7, 'en.wikipedia.org', 'aligned', 0.9, 'The AI check says en.wikipedia.org matches your intent.'),
    check(16, 'docs.google.com', 'aligned', 0.95, 'The AI check says docs.google.com matches your intent.'),
  ];
}

const profile = await mkdtemp(join(tmpdir(), 'intentlock-shots-'));
let context;
try {
  await mkdir(out, { recursive: true });
  await new Promise((resolve) => { ai.listen(0, '127.0.0.1', resolve); });
  const endpoint = `http://127.0.0.1:${ai.address().port}/v1/chat/completions`;
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: WIDE, deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`],
  });
  context.setDefaultTimeout(10_000);
  const titles = { 'docs.google.com': 'Q1 budget draft', 'news.ycombinator.com': 'The strange history of the office chair', 'www.theverge.com': 'The strange history of the office chair', 'www.reddit.com': 'Ask me anything about trains' };
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.fulfill({
    contentType: 'text/html', body: samplePage(titles[new URL(route.request().url()).hostname] || 'Sample page'),
  }));
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const url = (path) => new URL(path, worker.url()).href;
  const store = (values) => worker.evaluate((data) => chrome.storage.local.set(data), values);

  async function shot(name, path, { theme = 'light', size = WIDE, act, clip, wait = 1500 } = {}) {
    await store({ theme });
    const page = await context.newPage();
    await page.setViewportSize(size);
    await page.goto(path.startsWith('http') ? path : url(path));
    await page.waitForTimeout(wait);
    if (act) await act(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, `${name}.png`), ...(clip ? { clip } : {}) });
    await page.close();
    console.log(name);
  }

  await shot('setup', 'newtab.html');

  await worker.evaluate(() => chrome.storage.session.set({ llmApiKey: 'synthetic' }));
  await store({
    trackingEnabled: true, hasSeenOnboarding: true, heuristicPolicy: policy, aiDisabled: false, sessionHistory: history(Date.now()),
    llmProviderConfig: { providerId: 'custom', customLabel: 'Sample AI', model: 'sample-model', baseUrl: endpoint, authType: 'bearer', apiStyle: 'openai' },
  });
  for (const theme of ['light', 'dark']) {
    await shot(`declare-${theme}`, 'newtab.html', { theme, act: (page) => page.locator('#intent-input').fill(intent) });
  }
  await shot('week', 'history.html');
  await shot('report', 'history.html?session=s1');
  await shot('settings-light', 'options.html');
  await shot('settings-dark', 'options.html', { theme: 'dark' });
  await shot('sites', 'options.html#sites');

  await store({ activeSession: activeSession(Date.now()), decisionTrace: trace(Date.now()) });
  for (const theme of ['light', 'dark']) await shot(`session-${theme}`, 'newtab.html', { theme, size: { width: 1280, height: 860 } });
  await shot('popup', 'popup.html', { size: { width: 380, height: 490 } });
  await shot('console', 'console.html');
  await shot('diagnostics', 'diagnostics.html');
  await shot('warning', 'https://news.ycombinator.com/item', { wait: 7000 });
  await shot('blocked', 'https://www.reddit.com/r/trains', { wait: 4500 });
  await new Promise((resolve) => { setTimeout(resolve, 2000); }); // the worker finishes saving the closed tab first
  const strict = { ...policy, strictness: 'strict' };
  await store({ heuristicPolicy: strict, activeSession: { ...activeSession(Date.now()), id: 'sample-strict', heuristicPolicy: strict }, interventionStates: {} });
  await shot('lock', 'https://www.theverge.com/chairs', { wait: 7000 });
} finally {
  await context?.close();
  ai.close();
  await rm(profile, { recursive: true, force: true });
}
