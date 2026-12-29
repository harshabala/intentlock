import assert from 'node:assert/strict';
import test from 'node:test';
import { openSessionPage } from './helpers/session-page.mjs';

const MINUTE = 60000;
const START = 1_800_000_000_000;

function sessionOf(over = {}) {
  return {
    id: 'session-1', intent: 'Draft the synthetic report', isActive: true, startTime: START, timeBudget: 30, events: [],
    metrics: { minutes: '', driftCount: 0 }, ...over,
  };
}

// The worker's answers and storage events, without the worker.
function fakeBrowser(local = {}, answers = {}, session = {}) {
  const data = { local: { hasSeenOnboarding: true, ...local }, session };
  const changed = [];
  const messages = [];
  const sent = [];
  const area = (name) => ({
    get(keys, callback) {
      const wanted = keys == null ? Object.keys(data[name]) : [].concat(keys);
      callback(structuredClone(Object.fromEntries(wanted.filter((key) => key in data[name]).map((key) => [key, data[name][key]]))));
    },
    set(values, callback) { browser.write(name, values); callback?.(); },
    remove(keys, callback) { [].concat(keys).forEach((key) => delete data[name][key]); callback?.(); },
  });
  const chrome = {
    runtime: {
      id: 'test', lastError: undefined, getURL: (path) => `chrome-extension://test/${path}`,
      onMessage: { addListener: (handler) => messages.push(handler) },
      sendMessage(message, callback) {
        sent.push(message);
        const answer = answers[message.type];
        callback?.(typeof answer === 'function' ? answer(message, browser) : answer);
      },
    },
    storage: { local: area('local'), session: area('session'), onChanged: { addListener: (handler) => changed.push(handler) } },
  };
  const browser = {
    chrome, data, sent,
    write(name, values) {
      const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) => [key, { oldValue: data[name][key], newValue }]));
      Object.assign(data[name], values);
      changed.forEach((handler) => handler(structuredClone(changes), name));
    },
    message: (message) => messages.forEach((handler) => handler(message)),
    sentTypes: (type) => sent.filter((message) => message.type === type),
  };
  return browser;
}

async function open(local, { answers = {}, minutes = 0, search = '', session = {} } = {}) {
  const now = { ms: START + minutes * MINUTE };
  const browser = fakeBrowser(local, answers, session);
  const shared = { 'storage-client.js': {
    initializeStorageClient: async () => {},
    captureStorageEpoch: async () => 'epoch',
    mutateStorage: async () => {},
    sendStorageAction: (message) => new Promise((resolve, reject) => {
      browser.chrome.runtime.sendMessage(message, (response) => (response?.status === 'ok' ? resolve(response) : reject(new Error(response?.message || 'No answer.'))));
    }),
    guardStorageContinuation: (action) => action,
  } };
  const page = await openSessionPage({ chrome: browser.chrome, search, shared, now });
  return { page, browser, at: (value) => { now.ms = START + value * MINUTE; page.tick(); } };
}

test('the first screen follows the stored state', async () => {
  const cases = [
    [{ hasSeenOnboarding: false }, {}, 'step-next-btn'],
    [{}, {}, 'intent-form'],
    [{}, { search: '?view=session' }, 'panel-empty'],
    [{ activeSession: sessionOf() }, { minutes: 3 }, 'test-lock-btn'],
    [{ activeSession: sessionOf({ pausedAt: START + MINUTE }) }, { minutes: 3 }, 'resume-btn'],
    [{ activeSession: sessionOf() }, { minutes: 42 }, 'overrun-timer'],
  ];
  for (const [local, options, id] of cases) {
    const { page } = await open(local, options);
    assert.ok(page.get(id), `${id} should be on screen`);
  }
});

test('the active screen counts the real budget down and turns over budget live', async () => {
  const { page, browser, at } = await open({ activeSession: sessionOf() }, {
    minutes: 3,
    answers: { EXTEND_SESSION: (message, b) => {
      const activeSession = { ...b.data.local.activeSession, timeBudget: 40 };
      b.write('local', { activeSession });
      return { status: 'ok', session: activeSession };
    } },
  });
  assert.equal(page.text('session-intent'), 'Draft the synthetic report');
  assert.equal(page.text('countdown-readout'), '27:00');
  assert.equal(page.text('elapsed-readout'), '03:00 elapsed');
  assert.equal(page.get('session-density').children.length, 30);
  at(31);
  assert.equal(page.text('overrun-timer'), '+01:00');
  assert.match(page.text('app-header'), /Overrun/);
  page.get('grace-btn').click();
  await page.settle();
  assert.equal(browser.sentTypes('EXTEND_SESSION')[0].minutes, 10);
  assert.equal(page.text('overrun-timer'), '09:00');
  assert.doesNotMatch(page.text('app-header'), /Overrun/);
  page.get('grace-return-link').click();
  assert.equal(page.text('countdown-readout'), '09:00');
});

test('an extension made elsewhere returns straight to the active screen', async () => {
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 31 });
  browser.write('local', { activeSession: sessionOf({ timeBudget: 40 }) });
  assert.equal(page.text('countdown-readout'), '09:00');
  assert.doesNotMatch(page.text('app-header'), /Overrun/);
});

test('a session without a budget shows time spent and never an invented countdown', async () => {
  const { page } = await open({ activeSession: sessionOf({ timeBudget: null }) }, { minutes: 3 });
  assert.equal(page.text('countdown-label'), 'Elapsed');
  assert.equal(page.text('countdown-readout'), '03:00');
  assert.equal(page.get('session-meter').hidden, true);
  assert.equal(page.text('budget-label'), 'No budget');
  assert.doesNotMatch(page.view.textContent, /30:00/);
});

test('Space asks before pausing, and resumes a paused session', async () => {
  const answers = { PAUSE_SESSION: (message, b) => {
    const activeSession = { ...b.data.local.activeSession, pausedAt: message.paused ? START + 3 * MINUTE : null };
    b.write('local', { activeSession });
    return { status: 'ok', session: activeSession };
  } };
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 3, answers });
  page.press(' ', page.document.body);
  assert.equal(page.get('pause-modal').hidden, false);
  assert.equal(browser.sentTypes('PAUSE_SESSION').length, 0, 'Space alone must not pause');
  page.get('confirm-pause').click();
  await page.settle();
  assert.equal(page.text('paused-headline'), 'Session paused.');
  assert.equal(page.document.querySelectorAll('[aria-modal="true"]').length, 0);
  page.press(' ', page.document.body);
  await page.settle();
  assert.deepEqual(browser.sentTypes('PAUSE_SESSION').map((m) => m.paused), [true, false]);
  assert.equal(page.text('paused-headline'), 'Session resumed.');
  page.get('open-active').click();
  assert.ok(page.get('test-lock-btn'));
});

test('the end dialog names the session, traps focus, and gives focus back', async () => {
  const { page, browser } = await open({ activeSession: sessionOf({ metrics: { overrideCount: 2 } }) }, { minutes: 3 });
  page.get('end-btn').focus();
  page.get('end-btn').click();
  const modal = page.get('end-modal');
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  assert.ok(page.get(modal.getAttribute('aria-labelledby')), 'the dialog has a visible title');
  assert.equal(page.text('end-summary'), '3 minutes elapsed · 2 overrides.');
  assert.equal(page.document.activeElement, page.get('cancel-end'));
  page.get('confirm-end').focus();
  assert.equal(page.press('Tab').defaultPrevented, true);
  assert.equal(page.document.activeElement, page.get('cancel-end'), 'Tab stays inside the dialog');
  page.press('Escape');
  await page.settle();
  assert.equal(modal.hidden, true);
  assert.equal(page.document.activeElement, page.get('end-btn'));
  assert.equal(browser.sentTypes('END_ACTIVE_SESSION').length, 0);
});

test('a clean run gets the seal, any other scored end gets the result card with its report', async () => {
  const clean = { endTime: START + 25 * MINUTE, activeMs: 24 * MINUTE, onIntentRatio: 1, driftCount: 0, interventionCount: 0, overrideCount: 0, isActive: false };
  const cases = [
    ['unbroken', {}, 'seal'],
    ['no budget', { timeBudget: null }, 'seal'],
    ['below 100%', { onIntentRatio: 0.91 }, 'card'],
    ['drift', { driftCount: 1 }, 'card'],
    ['override', { overrideCount: 1 }, 'card'],
    ['drift minute', { minutes: 'aada' }, 'card'],
    ['over budget', { endTime: START + 31 * MINUTE }, 'card'],
    ['unscored', { onIntentRatio: null, activeMs: 59999 }, 'report'],
  ];
  for (const [name, over, expected] of cases) {
    const ended = { ...sessionOf(), ...clean, ...over };
    const { page } = await open({ activeSession: sessionOf({ timeBudget: ended.timeBudget }) }, {
      minutes: 25, answers: { END_ACTIVE_SESSION: { status: 'ok', session: ended } },
    });
    page.get('end-btn').click();
    page.get('confirm-end').click();
    await page.settle();
    assert.equal(Boolean(page.get('completion-note-form')), expected === 'seal', name);
    assert.equal(Boolean(page.get('result-report-link')), expected === 'card', name);
    assert.equal(page.location.href === 'history.html?session=session-1', expected === 'report', name);
  }
});

test('the result card states what happened, and starts a new session', async () => {
  const ended = { ...sessionOf({ timeBudget: 30 }), endTime: START + 42 * MINUTE, activeMs: 40 * MINUTE, onIntentRatio: 0.64, driftCount: 3, isActive: false };
  const { page } = await open({ activeSession: sessionOf() }, { minutes: 3, answers: { END_ACTIVE_SESSION: { status: 'ok', session: ended } } });
  page.get('end-btn').click();
  page.get('confirm-end').click();
  await page.settle();
  assert.equal(page.text('result-badge'), 'Session complete · Over budget');
  assert.equal(page.text('result-time'), '42m / 30m');
  assert.equal(page.text('result-summary'), 'Session finished 12 minutes over budget with 3 drifts.');
  assert.equal(page.text('result-percent'), '64%');
  assert.equal(page.text('result-budget'), '+12m');
  assert.equal(page.get('result-report-link').getAttribute('href'), 'history.html?session=session-1');
  page.get('result-new-link').click();
  assert.ok(page.get('intent-form'));
});

test('a lock on the tab in front shows as waiting, names the site, and clears by itself', async () => {
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 3 });
  browser.write('local', { interventionStates: { 7: { sessionId: 'session-1', originalUrl: 'https://www.youtube.com/watch?v=private', displayed: true, timestamp: START } } });
  browser.write('local', { activeSession: sessionOf({ lockedAt: START + 2 * MINUTE }) });
  assert.equal(page.text('status-badge'), 'Waiting · Page locked');
  assert.equal(page.text('countdown-label'), 'Waiting');
  assert.equal(page.text('wait-host'), 'youtube.com');
  assert.equal(page.get('test-lock-btn').hidden, true);
  assert.equal(page.get('wait-note').hidden, false);
  browser.write('local', { activeSession: sessionOf() });
  assert.equal(page.text('status-badge'), 'Locked in');
  assert.equal(page.get('wait-note').hidden, true);
  assert.equal(page.get('test-lock-btn').hidden, false);
});

test('tracking turned off shows on the session page at once', async () => {
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 3 });
  browser.write('local', { trackingEnabled: false });
  assert.equal(page.text('status-badge'), 'Tracking turned off');
  assert.match(page.text('next-step'), /Tracking is turned off/);
  browser.write('local', { trackingEnabled: true });
  assert.equal(page.text('status-badge'), 'Locked in');
});

test('a failed action says which one failed', async () => {
  const { page } = await open({ activeSession: sessionOf() }, { minutes: 3, answers: { PAUSE_SESSION: { status: 'error', message: 'Storage is full.' } } });
  page.get('pause-btn').click();
  page.get('confirm-pause').click();
  await page.settle();
  assert.match(page.text('view-problem'), /Could not pause the timer\. Storage is full\./);
  assert.equal(page.text('status-badge'), 'Action failed');
});

test('the popup report address opens the last session', async () => {
  const last = { ...sessionOf(), isActive: false, endTime: START + 5 * MINUTE, activeMs: 5 * MINUTE, driftCount: 2 };
  const { page } = await open({ sessionHistory: [last] }, { search: '?report=last', minutes: 6 });
  assert.equal(page.location.href, 'history.html?session=session-1');
});

test('a failed lock test explains itself and leads back to the session', async () => {
  let code = 'ERR_TAB_RESTRICTED';
  const { page } = await open({ activeSession: sessionOf() }, { minutes: 3, answers: { TEST_INTERVENTION: () => (code ? { ok: false, code } : { ok: true }) } });
  page.get('test-lock-btn').click();
  assert.equal(page.get('panel-error').hidden, false);
  assert.equal(page.text('lock-error-code'), 'ERR_TAB_RESTRICTED');
  code = null;
  page.get('retry-lock-btn').click();
  assert.match(page.text('retry-feedback'), /Lock check passed/);
  page.get('back-to-session').click();
  assert.equal(page.text('countdown-readout'), '27:00');
});

test('the token limit shows once for each backoff, until dismissed', async () => {
  const backoffUntil = START + 10 * MINUTE;
  const answers = { GET_ENGINE_STATUS: { state: 'rate_limited', providerId: 'openai', backoffUntil } };
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 3, answers });
  assert.ok(page.get('token-continue'));
  page.get('token-continue').click();
  assert.ok(page.get('test-lock-btn'), 'dismissing returns to the session');
  assert.equal(browser.data.session.tokenLimitDismissed, backoffUntil);
  browser.write('local', { llmBackoffUntil: backoffUntil });
  assert.ok(page.get('test-lock-btn'), 'the same backoff does not interrupt again');
  const other = await open({ activeSession: sessionOf() }, { minutes: 4, answers, session: { tokenLimitDismissed: backoffUntil } });
  assert.ok(other.page.get('test-lock-btn'), 'another new tab stays quiet too');
});

test('the declare form offers recent intents, keeps text as text, and starts one session', async () => {
  const past = (id, intent) => ({ ...sessionOf({ id, intent }), isActive: false, endTime: START + MINUTE });
  const { page, browser } = await open({ sessionHistory: [past('a', 'Older task'), past('b', 'Fix the <b>login</b> bug in our react app'), past('c', 'older task')] }, {
    minutes: 5, answers: { SESSION_STARTED: { status: 'ok' } },
  });
  const chips = page.get('intent-templates').children;
  assert.deepEqual(chips.map((chip) => chip.textContent), ['older task', 'Fix the <b>login</b> bug in our react app']);
  page.get('intent-form').requestSubmit();
  assert.equal(page.get('intent-input').getAttribute('aria-invalid'), 'true');
  assert.equal(browser.sentTypes('SESSION_STARTED').length, 0);
  chips[1].click();
  page.press('Enter', page.get('intent-input'));
  await page.settle();
  const [message] = browser.sentTypes('SESSION_STARTED');
  assert.equal(message.session.intent, 'Fix the <b>login</b> bug in our react app');
  assert.equal(message.session.timeBudget, 30);
  assert.equal(message.session.heuristicPolicy.intentCategoryId, 'coding');
  assert.equal(page.text('session-intent'), 'Fix the <b>login</b> bug in our react app');
});

test('a session that cannot start leaves the form usable with the reason', async () => {
  const { page } = await open({}, { answers: { SESSION_STARTED: { status: 'error', message: 'Storage is full.' } } });
  page.get('intent-input').value = 'Write';
  page.get('intent-form').requestSubmit();
  await page.settle();
  assert.match(page.text('view-problem'), /Storage is full\./);
  assert.equal(page.get('start-btn').disabled, false);
  assert.equal(page.get('intent-input').value, 'Write');
});

test('setup hands its intent and budget to the declare form', async () => {
  const { page } = await open({ hasSeenOnboarding: false });
  page.get('step-next-btn').click();
  page.get('onboard-intent-input').value = 'Write the synthetic outline';
  page.get('step-next-btn').click();
  page.get('step-next-btn').click();
  await page.settle();
  page.get('step-finish-btn').click();
  assert.equal(page.get('intent-input').value, 'Write the synthetic outline');
  assert.equal(page.get('time-budget').value, '45');
  assert.equal(page.text('budget-readout'), '45m armed');
});

test('data deletion clears the session from the page at once and stops its timer', async () => {
  const { page, browser } = await open({ activeSession: sessionOf() }, { minutes: 3 });
  browser.message({ type: 'DATA_DELETION_STARTED' });
  assert.equal(page.text('system-title'), 'Deleting session data...');
  assert.equal(page.get('system-retry').hidden, true);
  assert.doesNotMatch(page.document.body.textContent, /Draft the synthetic report/);
  assert.equal(page.ticks.size, 0);
  browser.write('local', { activeSession: sessionOf() });
  assert.equal(page.text('system-title'), 'Deleting session data...', 'storage events during deletion are ignored');
  browser.message({ type: 'DATA_DELETED' });
  assert.ok(page.get('intent-form'));
});
