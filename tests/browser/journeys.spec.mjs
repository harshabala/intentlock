import { test, expect, closedOverlay } from './fixtures.mjs';
import { lockHost, onboard, configure, start, visit, locked } from './steps.mjs';

test('first run, blank budget, related work, real lock, reflection, reload and session-scoped exception', async ({ journey }) => {
  const home = await onboard(journey);
  await configure(journey);
  await home.reload(); // pick up the saved policy through the production UI
  const firstId = await start(home, journey);
  const work = await visit(journey, 'work.localhost', '/quarterly/report');
  await expect.poll(async () => (await journey.storage()).activeSession.events
    .some(event => event.url === new URL(work.url()).origin && event.intentMatch === true)).toBe(true);
  // Stored events keep origins only; the path's keyword verdict is precomputed.
  expect(JSON.stringify((await journey.storage()).activeSession.events)).not.toContain('/quarterly/report');
  await work.locator('#document').fill('Quarterly report draft');
  await work.getByRole('button', { name: 'Save local draft' }).click();
  await expect(work.locator(lockHost)).not.toBeVisible();

  const distraction = await visit(journey, 'distraction.localhost', '/feed');
  await locked(distraction, journey);
  const beforeReload = Object.values((await journey.storage()).interventionStates)
    .find(state => state.originalUrl === distraction.url());
  await distraction.reload();
  await locked(distraction, journey);
  const afterReload = Object.values((await journey.storage()).interventionStates)
    .find(state => state.originalUrl === distraction.url());
  expect(afterReload.nonce).toBe(beforeReload.nonce);
  const block = await closedOverlay(distraction);
  try {
    // The user's own block list decided this: it explains the rule and offers no override.
    expect(afterReload.kind).toBe('policy');
    await expect.poll(() => block.read('.return-btn', 'this.textContent.trim()')).toBe('Return to session');
    expect(await block.read('.override-btn', 'true')).toBeNull();
    await distraction.keyboard.press('Enter');
    await locked(distraction, journey);
    await block.click('.return-btn');
    await expect.poll(() => distraction.url()).toBe(journey.extensionUrl('newtab.html'));
  } finally {
    await block.close();
  }
  expect((await journey.storage()).activeSession.events.filter(e => e.actionType === 'OVERRIDE')).toHaveLength(0);

  // Leaving the lock restarts the time budget. Wait for that write: the next step edits the session behind the worker's back.
  await expect.poll(async () => {
    const { activeSession } = await journey.storage();
    return (activeSession.lockedAt ?? null) === null && activeSession.pausedMs > 0;
  }).toBe(true);

  // A site the user already called a drift locks with the reflection. Strict locks without Balanced's countdown.
  await journey.worker.evaluate(async () => {
    const { activeSession } = await chrome.storage.local.get('activeSession');
    activeSession.checkins = { lastAt: 0, sites: {}, pending: {}, aligned: [], drifted: ['video.localhost'], count: 1 };
    activeSession.heuristicPolicy.strictness = 'strict';
    await chrome.storage.local.set({ activeSession });
  });
  const drift = await visit(journey, 'video.localhost', '/watch');
  await locked(drift, journey);
  const overlay = await closedOverlay(drift);
  try {
    // Without a reason, Continue is disabled and nothing is recorded.
    expect(await overlay.read('.override-btn', 'this.disabled')).toBe(true);
    await overlay.click('.override-btn');
    await locked(drift, journey);
    expect((await journey.storage()).activeSession.events.filter(e => e.actionType === 'OVERRIDE')).toHaveLength(0);
    await overlay.click('#intentlock-reflection');
    await drift.keyboard.type('This source provides evidence for the quarterly report.');
    await overlay.click('#intentlock-mark-related');
    await overlay.click('.override-btn');
    await expect(drift.locator(lockHost)).not.toBeVisible();
    await expect.poll(async () => (await journey.storage()).relatedDomainMarks?.['video.localhost']?.count).toBe(1);
    const overrides = (await journey.storage()).activeSession.events.filter(e => e.actionType === 'OVERRIDE');
    expect(overrides).toHaveLength(1);
    expect(overrides[0].reflection).toBe('This source provides evidence for the quarterly report.');
    await drift.reload();
    await drift.locator('#work-action').click();
    await expect(drift.locator(lockHost)).not.toBeVisible();
  } finally {
    await overlay.close();
  }

  await home.bringToFront();
  await home.getByRole('button', { name: 'End session', exact: true }).click();
  await home.getByRole('dialog').getByRole('button', { name: 'End session', exact: true }).click();
  await expect(home.getByRole('heading', { name: 'Session report', exact: true })).toBeVisible();
  await home.goto(journey.extensionUrl('newtab.html'));
  expect(await start(home, journey)).not.toBe(firstId);
  expect((await journey.storage()).relatedDomainMarks || {}).toEqual({});
  const again = await visit(journey, 'distraction.localhost', '/feed');
  await locked(again, journey);
});

test('independent tab locks, opt-out, deletion and fresh onboarding', async ({ journey }) => {
  const home = await onboard(journey);
  const options = await configure(journey);
  await home.reload();
  await start(home, journey);
  const first = await visit(journey, 'distraction.localhost', '/feed');
  await locked(first, journey);
  const second = await visit(journey, 'other.localhost', '/feed');
  await locked(second, journey);
  let states = Object.values((await journey.storage()).interventionStates);
  expect(states).toHaveLength(2);
  expect(new Set(states.map(s => s.originalTabId)).size).toBe(2);
  expect(new Set(states.map(s => s.nonce)).size).toBe(2);
  await first.bringToFront();
  const overlay = await closedOverlay(first);
  try {
    await overlay.click('.return-btn');
    await expect.poll(() => first.url()).toBe(journey.extensionUrl('newtab.html'));
  } finally {
    await overlay.close();
  }
  await locked(second, journey);
  states = Object.values((await journey.storage()).interventionStates);
  expect(states).toHaveLength(1);
  expect(states[0].originalUrl).toBe(second.url());

  await options.bringToFront();
  await options.locator('#more-data-btn').click();
  await options.locator('#tracking-toggle').click();
  await expect(options.locator('#data-status')).toHaveText('Tracking disabled.');
  await expect(second.locator(lockHost)).not.toBeVisible();
  const optedOut = (await journey.storage()).activeSession.events;
  await second.goto(journey.fixtureUrl('other.localhost', '/after-opt-out'));
  await second.locator('#document').fill('Untracked work');
  await expect(second.locator(lockHost)).not.toBeVisible();
  expect((await journey.storage()).activeSession.events).toEqual(optedOut);
  expect((await journey.storage()).trackingEnabled).toBe(false);

  await options.getByRole('button', { name: 'Clear data', exact: true }).click();
  await options.getByRole('button', { name: 'Confirm clear?', exact: true }).click();
  await expect(options.getByRole('heading', { name: 'Local data cleared' })).toBeVisible();
  await expect.poll(async () => (await journey.storage()).activeSession).toBeUndefined();
  const deleted = await journey.storage();
  for (const key of ['sessionHistory', 'relatedDomainMarks', 'interventionStates', 'overrideCooldowns']) {
    expect(deleted[key] == null || Object.keys(deleted[key]).length === 0, key).toBe(true);
  }
  expect(await journey.worker.evaluate(() => chrome.storage.session.get(null))).toEqual({});
  await second.reload();
  await expect(second.locator('#document')).toBeEditable();
  await home.reload();
  await expect(home.getByRole('heading', { name: 'How IntentLock works' })).toBeVisible();
  expect((await journey.storage()).activeSession).toBeUndefined();
});

test('trying the lock from the session page locks the last website and does not count as drift', async ({ journey }) => {
  const home = await onboard(journey);
  await configure(journey);
  await home.reload();
  await start(home, journey);
  const work = await visit(journey, 'work.localhost', '/quarterly/report');
  await expect(work.locator(lockHost)).not.toBeVisible();
  await home.bringToFront();
  await home.getByRole('button', { name: 'Test lock' }).click();
  await locked(work, journey);
  await expect.poll(() => work.evaluate(() => document.visibilityState)).toBe('visible');
  const { activeSession } = await journey.storage();
  expect(activeSession.metrics?.interventionCount || 0).toBe(0);
});

test('Built-in rules turns AI off and a changed lock strength keeps the rules set by hand', async ({ journey }) => {
  await onboard(journey);
  await visit(journey, 'work.localhost', '/quarterly/report');
  const options = await configure(journey);
  await options.locator('#strictness [data-value="strict"]').click();
  await expect.poll(async () => (await journey.storage()).heuristicPolicy.strictness).toBe('strict');
  expect((await journey.storage()).heuristicPolicy.customBlockDomains).toEqual(['distraction.localhost', 'other.localhost']);
  await options.goto(journey.extensionUrl('options.html#ai'));
  await options.locator('#engine-choice [data-value="rules"]').click();
  await options.locator('#save-provider-btn').click();
  await expect.poll(async () => (await journey.storage()).aiDisabled).toBe(true);
  await options.reload();
  await expect(options.locator('#engine-choice [data-value="rules"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(options.locator('#engine-mode-badge')).toHaveText('Active: Built-in rules');
});

test('This week lists recent sessions, opens a report and changes the theme', async ({ journey }) => {
  await onboard(journey);
  await visit(journey, 'work.localhost', '/quarterly/report');
  await journey.worker.evaluate(() => {
    const entry = (id, hoursAgo, onIntentRatio) => ({ id, intent: `Synthetic ${id}`, onIntentRatio, activeMs: 60_000, alignedActiveMs: 48_000,
      startTime: Date.now() - (hoursAgo + 1) * 3_600_000, endTime: Date.now() - hoursAgo * 3_600_000 });
    return chrome.storage.local.set({ sessionHistory: [entry('one', 1, 0.9), entry('two', 30, 0.7), entry('three', 40, null)] });
  });
  const page = await journey.context.newPage();
  await page.goto(journey.extensionUrl('history.html'));
  await expect(page.locator('#week-avg-pct')).toHaveText('80%');
  await expect(page.locator('#week-rows li')).toHaveCount(3);
  await page.locator('#week-rows').getByRole('button', { name: /Synthetic two/ }).click();
  await expect(page.locator('#report-intent')).toHaveText('Synthetic two');
  await expect(page.locator('#week-rows').getByRole('button', { name: /Synthetic two/ })).toBeFocused();
  await page.locator('#workspace-theme-toggle').click();
  await expect(page.locator('html')).toHaveClass(/workspace-dark/);
  await expect(page.locator('#workspace-theme-label')).toHaveText('Theme: Dark');
  await expect.poll(async () => (await journey.storage()).theme).toBe('dark');
});
