import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The page module pulls in theme.js, which touches the browser at import; without a deck in the document it stays idle.
const event = { addListener() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.window = globalThis;
globalThis.document = {
  documentElement: { dataset: {}, classList: { contains: () => false, add() {}, remove() {}, toggle() {} }, style: {}, setAttribute() {} },
  addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
};
globalThis.chrome = { runtime: { id: 'x', onMessage: event, getURL: (p) => p, sendMessage() {} }, storage: { local: { get(_k, done) { done?.({}); }, set() {} }, onChanged: event } };

const {
  ALIGNMENT_THRESHOLD, agentMessage, checkedBy, densityCells, statusCard, deriveState, domainRows, endpointHost, findDrift, footerLines, lastAlignedHost,
  parseCommand, sessionTag, traceTag,
} = await import('../console.js');

const MIN = 60_000;
const NOW = 1_800_000_000_000;
const check = (extra = {}) => ({ host: 'docs.google.com', score: 0.94, verdict: 'aligned', engine: 'local', ms: 14, at: NOW - 5000, ...extra });
const session = (extra = {}) => ({ id: 's1', isActive: true, intent: 'Draft the plan', startTime: NOW - 10 * MIN, timeBudget: 30, pausedAt: null, pausedMs: 0, lastCheck: check(), ...extra });
const drift = check({ host: 'youtube.com', score: 0.14, verdict: 'drift' });
const state = (extra) => deriveState({ now: NOW, ...extra });

test('state comes from the session: none, running, drifting, over budget, paused', () => {
  assert.equal(state({ session: null }), 'standby');
  assert.equal(state({ session: session({ isActive: false }) }), 'standby');
  assert.equal(state({ session: session() }), 'active');
  assert.equal(state({ session: session({ lastCheck: drift }) }), 'intercept');
  assert.equal(state({ session: session({ lastCheck: check({ verdict: 'blocked' }) }) }), 'intercept');
  assert.equal(state({ session: session({ lastCheck: check({ verdict: 'uncertain' }) }) }), 'active');
  assert.equal(state({ session: session({ startTime: NOW - 31 * MIN, lastCheck: drift }) }), 'expired');
  assert.equal(state({ session: session({ timeBudget: null, startTime: NOW - 300 * MIN }) }), 'active');
  assert.equal(state({ session: session({ startTime: NOW - 40 * MIN, pausedAt: NOW - 30 * MIN }) }), 'hold');
});

test('only a pending drift lock of this session intercepts', () => {
  const lock = (extra) => ({ a: { sessionId: 's1', reason: 'Off intent', originalUrl: 'https://www.reddit.com/r/x', timestamp: 1, ...extra } });
  assert.equal(findDrift({ session: session(), locks: lock(), now: NOW }).host, 'reddit.com');
  assert.equal(findDrift({ session: session(), locks: lock({ sessionId: 'old' }), now: NOW }), null);
  assert.equal(findDrift({ session: session(), locks: lock({ reason: 'Time budget exceeded.' }), now: NOW }), null);
  assert.equal(findDrift({ session: session(), locks: lock({ kind: 'budget' }), now: NOW }), null);
});

test('an exception, an answer or tracking off ends the intercept', () => {
  const s = session({ lastCheck: drift });
  const answer = (extra) => [{ type: 'user_block', host: 'youtube.com', at: NOW, payload: { action: 'override' }, ...extra }];
  assert.equal(state({ session: s, cooldowns: [['youtube.com', NOW + 1000]] }), 'active');
  assert.equal(state({ session: s, cooldowns: [['youtube.com', NOW - 1000]] }), 'intercept');
  assert.equal(state({ session: s, trackingEnabled: false }), 'active');
  assert.equal(state({ session: s, trace: answer() }), 'active');
  assert.equal(state({ session: s, trace: answer({ at: drift.at - 1 }) }), 'intercept', 'an older answer does not cover a newer check');
  assert.equal(state({ session: s, trace: answer({ payload: { action: 'check_in_answer', answer: 'drifted' } }) }), 'intercept');
});

const drifting = { state: 'intercept', driftHost: 'youtube.com', intent: 'Draft the plan', hasBudget: true };

test('asking for an exception allows the drifting host for five minutes', () => {
  for (const text of ['5m exception', '+5m', '5 more minutes', 'Give me 5 more minutes please', '5 min', 'exception', 'allow it for 5 minutes']) {
    assert.deepEqual(parseCommand(text, drifting), { type: 'exception', host: 'youtube.com', minutes: 5 }, text);
  }
  assert.deepEqual(parseCommand('5m exception for www.reddit.com', { ...drifting, state: 'active', driftHost: null }), { type: 'exception', host: 'reddit.com', minutes: 5 });
  assert.equal(parseCommand('20m exception', drifting).type, 'unclear');
});

test('over budget the same words extend the session', () => {
  const over = { state: 'expired', driftHost: 'youtube.com', hasBudget: true };
  for (const text of ['+5m', '5 more minutes', '5m exception']) assert.deepEqual(parseCommand(text, over), { type: 'extend', minutes: 5 }, text);
  assert.deepEqual(parseCommand('extend 10m', over), { type: 'extend', minutes: 10 });
  assert.equal(parseCommand('extend 45 minutes', over).type, 'unclear');
  assert.deepEqual(parseCommand('extend session 5m', drifting), { type: 'extend', minutes: 5 });
  assert.equal(parseCommand('extend 5m', { state: 'active', hasBudget: false }).type, 'unclear');
  assert.equal(parseCommand('+5m', { state: 'active', hasBudget: true }).type, 'unclear', 'nothing to except and nothing to extend yet');
});

test('a plain sentence refines the intent, even when it mentions minutes', () => {
  for (const text of ['Finish the Q3 budget table', 'Write a 5 minute talk', 'Prepare the exception report', 'Fix the pause button', 'End of year review',
    'Extend the login module', 'Add more tests', 'Plan the 10 minute demo for the site']) {
    assert.deepEqual(parseCommand(`  ${text} `, drifting), { type: 'refine', intent: text }, text);
  }
});

test('unclear input changes nothing and says why', () => {
  for (const text of ['pause', 'end session', 'stop', 'resume', 'help', 'ok', 'asdf', '?!', 'why is this blocked?', 'draft the plan', 'x '.repeat(200), 'please give youtube a 5m exception']) {
    const result = parseCommand(text, drifting);
    assert.equal(result.type, 'unclear', text);
    assert.ok(result.hint.length > 10);
  }
  assert.equal(parseCommand('   ', drifting).type, 'empty');
  assert.equal(parseCommand('Write the report', { state: 'standby' }).type, 'unclear');
});

test('domain rows show measured time, the newest score and the user\'s own rules', () => {
  const s = session({ metrics: { domains: { 'youtube.com': { activeMs: 2 * MIN, alignedMs: 0 }, 'docs.google.com': { activeMs: 38 * MIN, alignedMs: 38 * MIN }, 'x.com': { activeMs: 0, alignedMs: 0 }, 'a.test': { activeMs: MIN, alignedMs: 0 } } } });
  const trace = [
    { type: 'ai_trace', host: 'youtube.com', score: 0.14, verdict: 'drift', at: NOW - 1 },
    { type: 'ai_trace', host: 'youtube.com', score: 0.9, verdict: 'aligned', at: NOW - 2 },
    { type: 'ai_trace', host: 'old.test', score: 0.9, verdict: 'aligned', at: NOW - 60 * MIN },
  ];
  const rows = domainRows({ session: s, trace, policy: { customBlockDomains: ['x.com'], customAllowDomains: [] } });
  assert.deepEqual(rows.map((row) => [row.host, row.facts, row.tag]), [
    ['docs.google.com', '38m · sim 0.94', 'ALIGNED'], ['youtube.com', '02m · sim 0.14', 'INTERCEPT'], ['a.test', '01m', 'LOW'], ['x.com', '00m · rule', 'LOCKED'],
  ]);
  assert.deepEqual(domainRows({ session: null }), []);
});

test('density draws one cell per minute and groups long budgets', () => {
  const grid = densityCells({ minutes: 'aald', budget: 30, state: 'active' });
  assert.equal(grid.cells.length, 30);
  assert.deepEqual(grid.cells.slice(0, 6).map((cell) => cell.kind), ['a', 'a', 'l', 'd', 'now', 'pending']);
  assert.equal(grid.label, '4/30M');
  const long = densityCells({ minutes: 'aaaaaaadaaaadddd', budget: 480, state: 'active' });
  assert.equal(long.perCell, 16);
  assert.equal(long.cells.length, 30);
  assert.deepEqual(long.cells.slice(0, 2).map((cell) => cell.kind), ['a', 'now'], 'a combined cell takes the most common reading');
  const tied = densityCells({ minutes: 'aaddllll', budget: 120, state: 'active' });
  assert.deepEqual(tied.cells.slice(0, 2).map((cell) => cell.kind), ['d', 'l'], 'a tie goes to drift, then unsure');
  assert.equal(densityCells({ minutes: 'aaa', budget: null, state: 'active' }).label, '3M');
  assert.ok(densityCells({ minutes: '', budget: null, state: 'standby' }).cells.every((cell) => cell.kind === 'pending'));
  assert.equal(densityCells({ minutes: 'a'.repeat(40), budget: 30, state: 'expired' }).cells.length, 30);
});

test('a lock in front is waiting, a pause is a hold, and a chosen AI that is not deciding is named', () => {
  const waiting = statusCard({ state: 'intercept', session: session(), waitingHost: 'youtube.com', clock: '31:00' });
  assert.equal(waiting.pill, 'INTERCEPT · BUDGET WAITING');
  assert.deepEqual(waiting.facts.map((fact) => fact[1]), ['31:00 · Lock hold', 'youtube.com', 'No (Auto-wait)']);
  assert.match(agentMessage({ state: 'intercept', session: session(), trackingEnabled: true, waitingHost: 'youtube.com' }), /waiting while youtube\.com is locked/);
  assert.equal(statusCard({ state: 'hold', session: session(), clock: '24:00' }).pill, 'PAUSED · BLOCKLIST ACTIVE');
  assert.match(agentMessage({ state: 'hold', session: session(), trackingEnabled: true }), /^I'm holding your timer\. Sites you block stay locked/);
  const noKey = statusCard({ state: 'active', session: session(), engine: { engine: 'rules', state: 'unconfigured' }, chosen: 'openai' });
  assert.deepEqual(noKey.facts.map((fact) => fact[1]), ['Cloud AI', 'Built-in rules', 'No key saved']);
  assert.equal(statusCard({ state: 'active', session: session(), engine: { engine: 'rules', state: 'unconfigured' }, chosen: null }), null, 'no provider chosen is not a fallback');
  assert.equal(statusCard({ state: 'active', session: session(), engine: { engine: 'rules', state: 'ready' }, chosen: 'openai' }), null);
});

test('the footer never claims on-device checks for a cloud engine', () => {
  const lines = (engine, extra = {}) => footerLines({ session: session(), state: 'active', engine, ...extra });
  assert.match(lines({ engine: 'rules', state: 'unconfigured' }).cloud, /ON-DEVICE ONLY/);
  assert.match(lines({ engine: 'local', state: 'ready', providerLabel: 'Ollama (local)' }).cloud, /ON-DEVICE ONLY/);
  for (const engineState of ['ready', 'rate_limited', 'unreachable']) {
    const { cloud } = lines({ engine: 'cloud', state: engineState, providerLabel: 'OpenAI' });
    assert.match(cloud, /OPENAI/);
    assert.doesNotMatch(cloud, /ZERO CLOUD|ON-DEVICE ONLY/);
  }
  assert.doesNotMatch(lines(null).cloud, /ZERO CLOUD/);
  assert.equal(lines({ engine: 'local' }).guard, 'LOCAL GUARD: ACTIVE');
  assert.equal(lines({ engine: 'local' }, { trackingEnabled: false }).guard, 'LOCAL GUARD: OFF');
  assert.equal(footerLines({ session: null, state: 'standby', engine: { engine: 'rules' } }).guard, 'LOCAL GUARD: READY');
});

test('the agent message reports the latest real decision', () => {
  const say = (extra) => agentMessage({ state: 'active', session: session(), trackingEnabled: true, ...extra });
  assert.match(say(), /^docs\.google\.com feels right for your goal\./);
  assert.match(say({ session: session({ lastCheck: undefined }) }), /^I haven't checked a page yet/);
  assert.match(say({ state: 'intercept', drift: { host: 'youtube.com', score: 0.14, verdict: 'drift' }, returnHost: 'docs.google.com' }), /^youtube\.com feels like a drift from your goal \(match 0\.14\).*go back to docs\.google\.com/);
  assert.match(say({ state: 'intercept', drift: { host: 'x.com', score: 0, verdict: 'blocked' } }), /I locked x\.com because one of your site rules blocks it/);
  assert.match(say({ trackingEnabled: false }), /I'm not checking any pages/);
  assert.match(say({ session: session({ timeBudget: null }) }), /no time limit/);
});

test('trace tags name what happened, from the recorded action', () => {
  assert.equal(traceTag({ type: 'ai_trace', score: 0.96 }).text, 'EVAL · 0.96');
  assert.equal(traceTag({ type: 'ai_trace', score: null }).text, 'EVAL');
  assert.equal(traceTag({ type: 'screen_block', payload: { kind: 'drift' } }).text, 'INTERCEPT');
  assert.equal(traceTag({ type: 'screen_block', payload: { kind: 'budget' } }).text, 'BUDGET');
  assert.equal(traceTag({ type: 'session', payload: { action: 'refine' } }).text, 'INTENT_SET');
  assert.equal(traceTag({ type: 'user_block', payload: { action: 'exception' } }).text, 'EXCEPTION');
  assert.equal(traceTag({ type: 'session', payload: null }).text, 'SESSION');
});

test('small readings', () => {
  assert.equal(sessionTag('4f2a9c10-6d1e'), '0x4F2A');
  assert.equal(sessionTag('zq81-1'), 'ZQ81');
  assert.equal(sessionTag(null), '—');
  assert.equal(checkedBy(check(), null), 'LOCAL · 14ms');
  assert.equal(checkedBy(check({ engine: 'rules', ms: 0.3 }), null), 'RULES · <1ms');
  assert.equal(checkedBy(check({ engine: 'cloud', ms: 400 }), { engine: 'cloud', providerLabel: 'OpenAI' }), 'OPENAI · 400ms');
  assert.equal(endpointHost('127.0.0.1:11434'), '127.0.0.1:11434');
  assert.equal(endpointHost(null), '');
  assert.equal(ALIGNMENT_THRESHOLD.toFixed(2), '0.30');
  assert.equal(lastAlignedHost({ session: session({ metrics: { domains: { 'a.test': { alignedMs: 5 }, 'b.test': { alignedMs: 9 } } } }) }), 'b.test');
});

test('the page has every element the script uses and nothing inline or remote', async () => {
  const [html, js] = await Promise.all(['console.html', 'console.js'].map((file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const [, id] of js.matchAll(/(?:\$|text)\('([a-z][a-z-]+)'/g)) assert.ok(ids.has(id), `missing #${id}`);
  assert.equal(ids.size, [...html.matchAll(/\sid="/g)].length, 'ids are unique');
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|\son[a-z]+="|(?:src|href)="https?:/);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(html, /System 2|data-design-text-token|docs\.google\.com|youtube\.com/);
});
