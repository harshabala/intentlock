// console.js — the agent console: one live view of the session, the last checks and the engine behind them.
// Everything drawn here comes from storage or the service worker; a value that is not known is a dash.
import { DRIFT_CONFIDENCE_THRESHOLD } from './drift.js';
import { INTENT_CATEGORIES, customRuleDecision, mergePolicyWithIntent } from './heuristic-policy.js';
import { activeElapsedMs, isSessionPaused } from './session-metrics.js';
import { focusLetter, isWaiting, lockedHost, scaleCaption } from './views/session-parts.js';
import { createBrand, createNavLinks, createPopupPill, installShell, renderHeader } from './shell.js';
import { captureStorageEpoch, guardStorageContinuation, initializeStorageClient, mutateStorage, sendStorageAction } from './storage-client.js';
import {
  announce, bindDisclosure, closeDialog, cloneTemplate, formatClock, initDither, isModalOpen, isStill, isTyping, openDialog, setDisclosure,
} from './ui.js';

const MIN = 60_000;
const ARC_LENGTH = 716.3; // 2 * PI * 114
const SCAN_REACH = 68; // how far the scan line travels from the centre
const GRID_MAX_CELLS = 30;
const TRACE_ROWS = 4;
const DOMAIN_ROWS = 4;
const MAX_INTENT = 250;
const EXCEPTION_MIN = 5;
const BUDGET_LOCK = /^time budget exceeded/i;
// The provider reports how sure it is of drift; the console shows the same line from the alignment side.
export const ALIGNMENT_THRESHOLD = 1 - DRIFT_CONFIDENCE_THRESHOLD;

// ── What the data means (pure, tested in tests/console.test.mjs) ──────

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase() || null; } catch { return null; }
}

const budgetMs = (session) => (Number.isFinite(session?.timeBudget) && session.timeBudget > 0 ? session.timeBudget * MIN : 0);
const finiteScore = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);
const isDrift = (verdict) => verdict === 'drift' || verdict === 'blocked';

function isExcepted(host, cooldowns, now) {
  return (Array.isArray(cooldowns) ? cooldowns : []).some(([domain, until] = []) => (
    typeof domain === 'string' && now < until && (host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`))
  ));
}

// The user has already dealt with this result: allowed the site, called it related, or left it.
const isAnswered = (check, trace) => (trace || []).some((entry) => (
  entry.type === 'user_block' && entry.host === check.host && entry.at >= check.at && entry.payload?.answer !== 'drifted'
));

// The site the session is drifting to: a lock still waiting for an answer, or a last check that failed.
export function findDrift({ session, locks = {}, cooldowns = [], trace = [], trackingEnabled = true, now = Date.now() }) {
  if (!session?.isActive || trackingEnabled === false) return null;
  const check = session.lastCheck;
  const pending = Object.values(locks || {})
    .filter((lock) => lock && lock.sessionId === session.id && lock.kind !== 'budget' && !BUDGET_LOCK.test(lock.reason || ''))
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  for (const lock of pending) {
    const host = hostOf(lock.originalUrl);
    if (host && isExcepted(host, cooldowns, now)) continue;
    const sameHost = Boolean(host) && check?.host === host;
    return { host, score: sameHost ? finiteScore(check.score) : null, verdict: sameHost ? check.verdict : null, locked: true };
  }
  if (check?.host && isDrift(check.verdict) && !isExcepted(check.host, cooldowns, now) && !isAnswered(check, trace)) {
    return { host: check.host, score: finiteScore(check.score), verdict: check.verdict, locked: false };
  }
  return null;
}

export function deriveState(input) {
  const { session, now = Date.now() } = input;
  if (!session?.isActive) return 'standby';
  if (isSessionPaused(session)) return 'hold';
  const budget = budgetMs(session);
  if (budget && activeElapsedMs(session, now) >= budget) return 'expired';
  return findDrift(input) ? 'intercept' : 'active';
}

const VERB = '(?:please|can|could|you|i|we|me|need|want|would|like|get|give|grant|allow|request|add|take|have|make|it|to|a|an|the|my|for|on|of|by|this|that|just|another|extra|more|longer|time|session|timer|budget|site|page|tab|exception|extension|extend|with)';
const COMMAND = new RegExp(`^(?:${VERB}\\s+|\\+?\\s*\\d+\\s*(?:minutes?|mins?|m)?\\s+|[a-z0-9-]+(?:\\.[a-z0-9-]+)+\\s+)+$`);
const CONTROL_WORDS = new Set(['pause', 'resume', 'unpause', 'end', 'stop', 'quit', 'cancel', 'start', 'finish', 'exit', 'close', 'lock', 'unlock',
  'help', 'status', 'yes', 'no', 'ok', 'okay', 'thanks', 'undo', 'clear', 'reset', 'execute', 'the', 'my', 'this', 'session', 'timer', 'it', 'please', 'now']);

// Reads one line from the command bar. Only a request made entirely of request words becomes an action, so an
// intent such as "Write a 5 minute talk" stays an intent, and anything doubtful comes back with a hint.
//   -> { type: 'empty' } | { type: 'unclear', hint } | { type: 'refine', intent }
//    | { type: 'exception', host, minutes } | { type: 'extend', minutes }
export function parseCommand(input, { state = 'active', driftHost = null, intent = '', hasBudget = false } = {}) {
  const text = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return { type: 'empty' };
  if (state === 'standby') return { type: 'unclear', hint: 'No session is running. Start one first, then refine it here.' };
  const line = text.toLowerCase().replace(/[.!?,]+$/, '').trim()
    .replace(/(\d+)\s+(more|extra|additional)\s+(minutes?|mins?|m)\b/, 'more $1 $3');
  const minuteMatch = line.match(/(?:^|[\s+])(\d+)\s*(?:minutes?|mins?|m)(?=\s|$)/);
  const asks = /\b(?:exception|extension|extend|more|extra|longer|another)\b/.test(line);
  const bare = /^\+?\s*\d+\s*(?:minutes?|mins?|m)$/.test(line);
  const isRequest = COMMAND.test(`${line} `) && (asks || bare || (minuteMatch && /\b(?:allow|give|grant|add|need|get)\b/.test(line)))
    && (minuteMatch || /\b(?:exception|extension|extend)\b/.test(line) || /\bmore time\b/.test(line));
  if (isRequest) {
    const minutes = minuteMatch ? Number(minuteMatch[1]) : EXCEPTION_MIN;
    const named = line.match(/(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,})(?=\s|$)/)?.[1]?.replace(/^www\./, '') || null;
    const wantsBudget = /\b(?:extend|extension|session|timer|budget|longer)\b/.test(line) && !/\bexception\b/.test(line) && !named;
    const host = named || (wantsBudget ? null : driftHost);
    if (state !== 'expired' ? host : named) {
      if (minutes !== EXCEPTION_MIN) return { type: 'unclear', hint: `An exception lasts ${EXCEPTION_MIN} minutes. Type "5m exception" to allow ${host} for that long.` };
      return { type: 'exception', host, minutes };
    }
    if (state === 'expired' || wantsBudget) {
      if (!hasBudget) return { type: 'unclear', hint: 'This session has no time budget, so there is nothing to extend.' };
      if (minutes !== 5 && minutes !== 10) return { type: 'unclear', hint: 'The budget grows by 5 or 10 minutes at a time. Try "extend 5m" or "extend 10m".' };
      return { type: 'extend', minutes };
    }
    return { type: 'unclear', hint: hasBudget
      ? 'I don\'t see a drift right now, so there is nothing to allow. To lengthen the budget, type "extend 5m".'
      : 'I don\'t see a drift right now, so there is nothing to allow. Name one: "5m exception for example.com".' };
  }
  const words = line.split(' ');
  if (words.every((word) => CONTROL_WORDS.has(word))) {
    return { type: 'unclear', hint: 'Nothing changed. Use the buttons below to pause, try the lock or end the session.' };
  }
  if (/\bexception\b/.test(line) && minuteMatch) {
    return { type: 'unclear', hint: 'Nothing changed. For an exception, type just "5m exception". For a new intent, describe the task without it.' };
  }
  if (text.length > MAX_INTENT) return { type: 'unclear', hint: `An intent can be up to ${MAX_INTENT} characters.` };
  if (/\?$/.test(text)) return { type: 'unclear', hint: 'Nothing changed. To refine your intent, write it as a statement, not a question.' };
  if (words.length < 2 || !/\p{L}{2}/u.test(text)) {
    return { type: 'unclear', hint: 'Nothing changed. Describe your refined intent in a few words, or type "5m exception".' };
  }
  if (text.toLowerCase() === String(intent).trim().toLowerCase()) return { type: 'unclear', hint: 'That is already your intent.' };
  return { type: 'refine', intent: text };
}

// The start of the session's own id. "0x" only when it really is hexadecimal.
export function sessionTag(id) {
  const start = String(id ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase();
  if (!start) return '—';
  return /^[0-9A-F]{4}$/.test(start) ? `0x${start}` : start;
}

const VERDICT_TAG = { aligned: 'ALIGNED', uncertain: 'LOW', drift: 'INTERCEPT', blocked: 'INTERCEPT' };

export function domainRows({ session, trace = [], policy = null }) {
  if (!session) return [];
  const rows = new Map(Object.entries(session.metrics?.domains || {}).map(([host, time]) => [host, { host, activeMs: time?.activeMs || 0, alignedMs: time?.alignedMs || 0 }]));
  const recent = trace.filter((entry) => entry.host && entry.at >= session.startTime);
  for (const { host } of recent) if (!rows.has(host)) rows.set(host, { host, activeMs: 0, alignedMs: 0 });
  const check = session.lastCheck;
  if (check?.host && !rows.has(check.host)) rows.set(check.host, { host: check.host, activeMs: 0, alignedMs: 0 });
  return [...rows.values()].map((row) => {
    const seen = recent.filter((entry) => entry.host === row.host);
    const latest = seen.find((entry) => entry.verdict) || (check?.host === row.host ? check : null);
    const score = finiteScore(seen.find((entry) => Number.isFinite(entry.score))?.score ?? (check?.host === row.host ? check.score : null));
    const ruled = customRuleDecision(row.host, policy) === 'block';
    let tag = VERDICT_TAG[latest?.verdict] || null;
    if (ruled) tag = 'LOCKED';
    else if (!tag && row.activeMs > 0) tag = row.alignedMs >= row.activeMs / 2 ? 'ALIGNED' : 'LOW';
    const facts = [`${String(Math.floor(row.activeMs / MIN)).padStart(2, '0')}m`];
    if (ruled) facts.push('rule');
    else if (score !== null) facts.push(`sim ${score.toFixed(2)}`);
    return { ...row, score, tag, facts: facts.join(' · ') };
  }).sort((a, b) => b.activeMs - a.activeMs);
}

const CELL_NAMES = { a: 'Aligned', l: 'Unsure', d: 'Drift' };

// One cell is a minute. Past 30 minutes the 30 cells share the budget, or the time recorded.
export function densityCells({ minutes = '', budget = null, state = 'standby' }) {
  const recorded = state === 'standby' ? '' : String(minutes || '').replace(/[^ald]/g, '');
  const total = budget || Math.max(1, Math.ceil((recorded.length + 1) / GRID_MAX_CELLS)) * GRID_MAX_CELLS;
  const perCell = Math.max(1, total / GRID_MAX_CELLS);
  const count = Math.min(GRID_MAX_CELLS, Math.ceil(total));
  const filled = Math.min(count, Math.floor(recorded.length / perCell));
  const cells = [];
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i * perCell) + 1;
    const to = Math.max(from, Math.floor((i + 1) * perCell));
    const span = to === from ? `Min ${from}` : `Min ${from}–${to}`;
    if (i < filled) {
      const kind = focusLetter(recorded, i * perCell, (i + 1) * perCell);
      cells.push({ kind, title: `${span}: ${CELL_NAMES[kind]}` });
    } else if (i === filled && ['active', 'intercept', 'hold'].includes(state)) cells.push({ kind: 'now', title: `${span}: Current` });
    else cells.push({ kind: 'pending', title: `${span}: Pending` });
  }
  const label = state === 'expired' ? 'OVERRUN' : `${recorded.length}${budget ? `/${budget}` : ''}M`;
  const tally = (k) => recorded.split(k).length - 1;
  const summary = `${recorded.length} active minutes recorded${budget ? ` of a ${budget} minute budget` : ''}: ${tally('a')} aligned, ${tally('l')} unsure, ${tally('d')} drift.`;
  return { cells, perCell, label, summary };
}

const providerName = (engine) => String(engine?.providerLabel || (engine?.engine === 'local' ? 'The local model' : 'The cloud provider')).replace(/\s*\(local\)$/i, '');

export function checkedBy(check, engine) {
  if (!check?.engine) return '';
  const name = { rules: 'RULES', local: 'LOCAL', cloud: 'CLOUD' }[check.engine] || '';
  const ms = Number.isFinite(check.ms) ? ` · ${check.ms < 1 ? '<1' : Math.round(check.ms)}ms` : '';
  return `${check.engine === 'cloud' && engine?.engine === 'cloud' && engine.providerLabel ? engine.providerLabel.toUpperCase() : name}${ms}`;
}

export function footerLines({ session, state, engine, trackingEnabled }) {
  if (trackingEnabled === false) return { guard: 'LOCAL GUARD: OFF', cloud: 'TRACKING IS OFF · PAGES ARE NOT CHECKED' };
  const guard = `LOCAL GUARD: ${!session?.isActive ? 'READY' : state === 'hold' ? 'BLOCKED SITES ONLY' : 'ACTIVE'}`;
  if (!engine) return { guard, cloud: 'ENGINE STATUS UNKNOWN' };
  const name = providerName(engine).toUpperCase();
  if (engine.engine === 'cloud' && engine.state !== 'unconfigured') {
    if (engine.state === 'rate_limited') return { guard, cloud: `${name} RATE LIMITED · BUILT-IN RULES ONLY` };
    if (engine.state === 'model_gone') return { guard, cloud: `${name} MODEL GONE · BUILT-IN RULES ONLY` };
    if (engine.state === 'slow') return { guard, cloud: `${name} TOO SLOW · BUILT-IN RULES ONLY` };
    if (engine.state === 'unreachable') return { guard, cloud: `${name} UNREACHABLE · BUILT-IN RULES ONLY` };
    return { guard, cloud: `CLOUD CHECKS BY ${name} · RULES RUN ON-DEVICE` };
  }
  return { guard, cloud: 'ZERO CLOUD TELEMETRY · ON-DEVICE ONLY' };
}

export function agentMessage({ state, session, drift, trackingEnabled, returnHost, waitingHost = null }) {
  const budget = budgetMs(session);
  const check = session?.lastCheck;
  if (state === 'standby') return "I'm ready. Start a session and the rings will begin to move.";
  if (state === 'hold') return "I'm holding your timer. Sites you block stay locked, and I won't ask you anything until you resume.";
  if (waitingHost) return `${budget ? 'Your time budget' : 'Your timer'} is waiting while ${waitingHost} is locked in front. It carries on when you leave that tab.`;
  if (state === 'expired') return `You've used the ${formatClock(budget)} you gave yourself. I'm counting the extra time until you end the session.`;
  if (trackingEnabled === false) return "Tracking is off, so I'm not checking any pages. Your timer keeps running. Turn tracking on in Settings.";
  if (state === 'intercept') {
    const site = drift?.host || 'a page';
    const back = returnHost ? `, or go back to ${returnHost}` : '';
    if (drift?.verdict === 'blocked') return `I locked ${site} because one of your site rules blocks it${returnHost ? `. You can go back to ${returnHost}` : ''}.`;
    return `${site} feels like a drift from your goal${drift?.score != null ? ` (match ${drift.score.toFixed(2)})` : ''}. Tell me on the page why you need it${back}.`;
  }
  const time = budget ? `The ring fills as you use your ${formatClock(budget)}.` : 'You set no time limit for this session.';
  if (!check?.host) return `I haven't checked a page yet. ${time}`;
  if (check.verdict === 'uncertain') return `I can't tell if ${check.host} fits your goal${finiteScore(check.score) === null ? '' : ` (match ${finiteScore(check.score).toFixed(2)})`}. I may ask you about it.`;
  if (isDrift(check.verdict)) return `I've noted your answer for ${check.host}. ${time}`;
  return `${check.host} feels right for your goal. ${time}`;
}

const EVENT_TAGS = {
  start: 'LOCK_INIT', end: 'LOCK_END', pause: 'PAUSE', resume: 'RESUME', extend: 'EXTEND', refine: 'INTENT_SET',
  exception: 'EXCEPTION', override: 'EXCEPTION', 'mark-related': 'RELATED', check_in_answer: 'CHECK_IN', 'close-tab': 'TAB_CLOSED', 'return-to-session': 'RETURN',
};

export function traceTag(entry) {
  if (entry.type === 'screen_block') return { text: entry.payload?.kind === 'budget' ? 'BUDGET' : 'INTERCEPT', signal: true };
  if (entry.type === 'api') return { text: 'API', signal: false };
  if (entry.type === 'user_block') return { text: EVENT_TAGS[entry.payload?.action] || 'ANSWER', signal: false };
  if (entry.type === 'session') return { text: EVENT_TAGS[entry.payload?.action] || 'SESSION', quiet: true };
  const score = finiteScore(entry.score);
  return { text: score === null ? 'EVAL' : `EVAL · ${score.toFixed(2)}`, signal: false };
}

function clockTime(at, hundredths = false) {
  const d = new Date(at);
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}${hundredths ? `.${two(Math.floor(d.getMilliseconds() / 10))}` : ''}`;
}

// The worker reports a bare host such as "127.0.0.1:11434".
export function endpointHost(endpoint) {
  if (!endpoint) return '';
  try { return new URL(endpoint.includes('://') ? endpoint : `http://${endpoint}`).host; } catch { return ''; }
}

// The site to go back to: the latest one that matched the intent, else the one with the most aligned time.
export function lastAlignedHost({ session, trace = [], except = null }) {
  if (!session) return null;
  const seen = trace.find((entry) => entry.host && entry.host !== except && entry.verdict === 'aligned' && entry.at >= session.startTime);
  if (seen) return seen.host;
  const [best] = Object.entries(session.metrics?.domains || {})
    .filter(([host, time]) => host !== except && (time?.alignedMs || 0) > 0).sort((a, b) => b[1].alignedMs - a[1].alignedMs);
  return best?.[0] || null;
}

// What holds the session back, as three facts: a lock in front, a pause, or a chosen AI that is not deciding.
export function statusCard({ state, session, engine = null, chosen = null, waitingHost = null, clock = '' }) {
  if (waitingHost) {
    return {
      kicker: 'Console // Orbital Core', pill: `INTERCEPT · ${budgetMs(session) ? 'BUDGET' : 'TIMER'} WAITING`, signal: true,
      facts: [['Clock', `${clock} · Lock hold`], ['Front tab', waitingHost], ['User pause', 'No (Auto-wait)']],
    };
  }
  if (state === 'hold') {
    return {
      kicker: 'Console // Session Hold', pill: 'PAUSED · BLOCKLIST ACTIVE', signal: false,
      facts: [['Timer', `${clock} (On hold)`], ['AI checks', 'Suspended'], ['Blocked sites', 'Stay locked']],
    };
  }
  const limited = engine?.state === 'rate_limited';
  const down = engine?.state === 'unreachable';
  const gone = engine?.state === 'model_gone';
  const noKey = engine?.state === 'unconfigured' && Boolean(chosen);
  if (!limited && !down && !gone && !noKey) return null;
  const local = noKey ? /ollama|lmstudio|local/i.test(chosen) : engine.engine === 'local';
  let reason = 'Not set up';
  if (limited) reason = 'AI limit reached';
  else if (down) reason = 'Unreachable';
  else if (gone) reason = 'Model no longer offered';
  else if (!local) reason = 'No key saved';
  return {
    kicker: 'Console // Engine Status', pill: 'FALLBACK: RULES', signal: true,
    facts: [['Chosen', local ? 'Local AI' : 'Cloud AI'], ['In use', 'Built-in rules'], ['Reason', reason]],
  };
}

// ── The page ──────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);
const BADGES = { standby: 'STANDBY', active: 'LOCKED IN', intercept: 'DRIFT INTERCEPT', expired: 'BUDGET EXCEEDED', hold: 'PAUSED // HOLD' };
const STATE_WORDS = { standby: 'Standby, no session', active: 'Active', intercept: 'Drift intercept', expired: 'Budget exceeded', hold: 'Paused, on hold' };
const TRACE_WORDS = { standby: 'IDLE', active: 'LIVE', intercept: 'LIVE', expired: 'ALERT', hold: 'ON HOLD' };
const PAUSE_WORDS = { standby: 'Start session', active: 'Pause lock', intercept: 'Pause lock', expired: 'Extend +5m', hold: 'Resume lock' };
const STORED = ['activeSession', 'interventionStates', 'overrideCooldowns', 'trackingEnabled', 'heuristicPolicy', 'llmProviderConfig'];

const data = { session: null, locks: {}, cooldowns: [], trackingEnabled: true, policy: null, chosen: null, trace: null, engine: null };
let revision = 0; // raised whenever stored data is deleted, so late replies are dropped
let deleting = false;
let blocked = null; // why the page cannot act, if it cannot
let busy = false;
let notice = null; // the outcome of the last command, until the next check or state change
let view = null;
let shown = {};
let timer = null;
let rulesOnly = false; // the user chose to go on without the unreachable engine

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function text(id, value) {
  const node = $(id);
  if (node && node.textContent !== value) node.textContent = value;
}

function ask(message) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => resolve(chrome.runtime.lastError ? null : response ?? null));
    } catch { resolve(null); }
  });
}

function currentInput() {
  return { ...data, now: Date.now() };
}

// ── Drawing ──

function drawState(state) {
  const core = $('fui-core');
  core.dataset.fuiState = state;
  document.querySelectorAll('[data-fui-mode]').forEach((cell) => {
    const on = cell.dataset.fuiMode === (state === 'hold' ? 'active' : state);
    cell.classList.toggle('bg-light-primary', on);
    cell.classList.toggle('text-light-on-primary', on);
    cell.classList.toggle('bg-light-surface', !on);
    cell.classList.toggle('text-light-on-surface-variant', !on);
    if (cell.dataset.fuiMode === 'active') cell.textContent = state === 'hold' ? 'HOLD' : 'ACTIVE';
  });
  text('fui-state-text', `Session state: ${STATE_WORDS[state]}`);
  text('fui-core-badge', BADGES[state]);
  $('fui-hold-bars').hidden = state !== 'hold';
  $('fui-core-dot').hidden = state === 'hold';
  const over = state === 'expired';
  $('fui-progress-arc').setAttribute('stroke', over || state === 'intercept' ? '#FF2A00' : '#000000');
  $('fui-progress-track').setAttribute('stroke', over ? 'url(#fui-arc-dither-signal)' : 'url(#fui-arc-dither)');
  $('fui-hold-tick').setAttribute('visibility', state === 'hold' ? 'visible' : 'hidden');
  text('fui-trace-status', data.trace === null ? 'UNAVAILABLE' : TRACE_WORDS[state]);

  const end = $('fui-btn-end');
  end.classList.toggle('bg-signal', over);
  end.classList.toggle('text-on-signal', over);
  end.classList.toggle('bg-light-surface', !over);
  end.classList.toggle('text-light-on-surface', !over);
  end.firstElementChild.hidden = over; // a red dot on red says nothing

  const pause = $('fui-btn-pause');
  pause.textContent = PAUSE_WORDS[state];
  const lead = state === 'standby';
  for (const name of ['fui-keycap-primary', 'bg-light-primary', 'text-light-on-primary']) pause.classList.toggle(name, lead);
  for (const name of ['bg-light-surface', 'text-light-on-surface']) pause.classList.toggle(name, !lead);
  if (end.getAttribute('aria-expanded') === 'true') setDisclosure(end, false);
  if (state !== 'active' && state !== 'intercept') closeDialog($('pause-modal'));
}

// The rings run on CSS; this only sets where the second hand stands and how fast the alignment ring turns.
function syncRings(state, elapsed, score, entered) {
  const [cadence] = $('fui-core').querySelector('.fui-ring-cw').getAnimations?.() || [];
  if (cadence) {
    const second = state === 'standby' || state === 'expired' ? 0 : elapsed % MIN;
    const off = Math.abs(((Number(cadence.currentTime) || 0) % MIN) - second);
    if (state === 'intercept' ? entered : Math.min(off, MIN - off) > 400) cadence.currentTime = second;
  }
  const [alignment] = $('fui-core').querySelector('.fui-ring-ccw').getAnimations?.() || [];
  if (alignment) {
    // 32 s a turn on a full match, down to the intercept's 8 s as the score falls.
    const rate = state === 'active' && score !== null ? 32 / (8 + 24 * score) : 1;
    if (Math.abs(alignment.playbackRate - rate) > 0.01) alignment.updatePlaybackRate(rate);
  }
}

function drawTime(state, session, entered) {
  const budget = budgetMs(session);
  const elapsed = session ? activeElapsedMs(session) : 0;
  const ratio = budget ? Math.min(1, elapsed / budget) : 0;
  const percent = Math.round(ratio * 100);
  const over = Boolean(budget) && elapsed >= budget;
  let time = '00:00';
  let line = 'NO SESSION · STANDBY';
  if (session) {
    time = !budget ? formatClock(elapsed) : over ? `+${formatClock(elapsed - budget)}` : formatClock(budget - elapsed);
    if (!budget) line = state === 'hold' ? 'NO BUDGET · HELD' : view.waitingHost ? 'NO BUDGET · WAITING' : 'ELAPSED · NO BUDGET';
    else if (over) line = `${formatClock(budget)} BUDGET · OVERRUN`;
    else if (view.waitingHost) line = `${formatClock(budget)} BUDGET · WAITING`;
    else line = `${formatClock(budget)} BUDGET · ${state === 'hold' ? `HELD AT ${percent}%` : `${percent}% ELAPSED`}`;
  }
  text('fui-timer', time);
  text('fui-timer-sub', line);
  $('fui-progress-arc').setAttribute('stroke-dashoffset', (ARC_LENGTH * (1 - ratio)).toFixed(1));
  if (state === 'hold') $('fui-hold-tick').setAttribute('transform', `rotate(${(ratio * 360).toFixed(1)} 150 150)`);
  syncRings(state, elapsed, view.score, entered);
}

function drawDirective(session) {
  text('fui-session-id', `ID: ${session ? sessionTag(session.id) : '—'}`);
  const title = $('fui-intent-title');
  text('fui-intent-title', session?.intent || 'No active session');
  if (session?.intent) title.title = session.intent; else title.removeAttribute('title');
  const policy = session ? session.heuristicPolicy || data.policy || mergePolicyWithIntent(session.intent) : data.policy;
  const mode = INTENT_CATEGORIES.find((category) => category.id === policy?.intentCategoryId)?.label || 'General';
  text('fui-mode', `MODE: ${session ? mode.toUpperCase() : '—'}`);
  text('fui-strictness', (policy?.strictness || 'balanced').toUpperCase());
}

function drawAlignment(state, session) {
  const { score } = view;
  const percent = score === null ? null : (score * 100).toFixed(1);
  text('fui-confidence', percent === null ? '—' : `${percent}%`);
  $('fui-confidence-bar').style.width = `${percent ?? 0}%`;
  const meter = $('fui-confidence-meter');
  if (percent === null) { meter.removeAttribute('aria-valuenow'); meter.setAttribute('aria-valuetext', 'No page checked yet'); }
  else { meter.setAttribute('aria-valuenow', percent); meter.setAttribute('aria-valuetext', `${percent}% for ${session.lastCheck.host}`); }
  text('fui-vec-score', `VEC: ${state === 'expired' ? 'OVERRUN' : score === null ? '—' : `+${score.toFixed(2)}`}`);
  $('fui-core').dataset.fuiScored = String(score !== null && data.trackingEnabled !== false);
  const lock = state === 'intercept' ? view.drift?.score ?? 0 : 0;
  $('fui-core').style.setProperty('--fui-lock-y', `${(SCAN_REACH - lock * SCAN_REACH * 2).toFixed(1)}px`);
}

function drawDomains(state, session) {
  const policy = session?.heuristicPolicy || data.policy;
  const rows = domainRows({ session, trace: data.trace || [], policy });
  const drifting = rows.filter((row) => row.host === view.drift?.host);
  const top = [...drifting, ...rows.filter((row) => !drifting.includes(row))].slice(0, DOMAIN_ROWS).sort((a, b) => b.activeMs - a.activeMs);
  const counts = { standby: data.trackingEnabled === false ? 'OFF' : 'ARMED', expired: 'OVERRUN', intercept: '1 INTERCEPT', hold: 'ON HOLD' };
  text('fui-domain-count', counts[state] || `${rows.length} ACTIVE`);
  const list = $('fui-domain-list');
  list.replaceChildren(...top.map((row) => {
    const hot = state === 'intercept' && row.host === view.drift?.host;
    const item = el('li', `py-sm flex items-center justify-between gap-sm transition-colors duration-150${hot ? ' bg-light-surface-container-low px-xs' : ''}`);
    const about = el('div', 'flex flex-col min-w-0');
    const host = el('span', 'font-body text-body-md text-light-on-surface truncate', row.host);
    host.title = row.host;
    about.append(host, el('span', 'font-label text-label-sm text-light-on-surface-variant tabular-nums', row.facts));
    item.append(about);
    const tag = hot ? 'INTERCEPT' : row.tag;
    if (tag === 'INTERCEPT') {
      const mark = el('span', 'fui-signal-text shrink-0 inline-flex items-center gap-1 px-xs py-0.5 border border-signal font-label text-label-sm text-light-on-surface');
      const dot = el('span', 'w-1.5 h-1.5 rounded-full bg-signal');
      dot.setAttribute('aria-hidden', 'true');
      mark.append(dot, el('span', '', tag));
      item.append(mark);
    } else if (tag === 'LOCKED') {
      item.append(el('span', 'shrink-0 px-xs py-0.5 bg-light-surface-container border border-light-outline-variant font-label text-label-sm text-light-on-surface-variant', tag));
    } else if (tag) item.append(el('span', 'shrink-0 px-xs py-0.5 border border-light-outline-variant font-label text-label-sm text-light-on-surface', tag));
    return item;
  }));
  if (top.length === 0) list.append(el('li', 'py-sm font-body text-body-md text-light-on-surface-variant', session ? 'No sites visited yet.' : 'Sites appear here once a session runs.'));
}

function drawTrace() {
  const list = $('fui-trace-list');
  const entries = (data.trace || []).slice(0, TRACE_ROWS);
  list.replaceChildren(...entries.map((entry) => {
    const tag = traceTag(entry);
    const tone = tag.quiet ? 'text-light-on-surface-variant' : 'text-light-on-surface';
    const item = el('li', 'py-sm flex flex-col gap-1');
    const row = el('div', 'flex items-center justify-between');
    const time = el('span', 'text-light-on-surface-variant tabular-nums', clockTime(entry.at, true));
    const mark = el('span', tag.signal ? 'fui-signal-text inline-flex items-center gap-1 text-light-on-surface' : tone);
    if (tag.signal) {
      const dot = el('span', 'fui-light-dot w-1.5 h-1.5 rounded-full bg-signal');
      dot.setAttribute('aria-hidden', 'true');
      mark.append(dot, el('span', '', tag.text));
    } else mark.textContent = tag.text;
    row.append(time, mark);
    item.append(row, el('p', `font-body text-body-md break-words ${tone}`, entry.message || entry.host || ''));
    return item;
  }));
  if (entries.length === 0) {
    list.append(el('li', 'py-sm font-body text-body-md text-light-on-surface-variant', data.trace === null ? 'The trace log could not be read.' : 'No decisions logged yet.'));
  }
}

const CELL_LOOKS = {
  a: 'h-3 bg-light-primary',
  l: 'h-3 cell-unsure border border-light-outline-variant',
  d: 'h-3 bg-signal',
  pending: 'h-3 fui-dither-fine border border-light-outline-variant',
};
const NOW_LOOKS = {
  active: 'h-3 border border-light-outline bg-light-surface-container signal-pulse',
  intercept: 'h-3 border border-signal fui-dither-signal signal-pulse',
  hold: 'h-3 border border-light-outline bg-light-surface-container fui-hold-blink',
};

function drawDensity(state, session) {
  const grid = densityCells({ minutes: session?.metrics?.minutes, budget: budgetMs(session) / MIN || null, state });
  text('fui-grid-label', grid.label);
  const map = $('fui-heatmap');
  map.setAttribute('aria-label', grid.summary);
  map.replaceChildren(...grid.cells.map((cell) => {
    const node = el('div', cell.kind === 'now' ? NOW_LOOKS[state] : CELL_LOOKS[cell.kind]);
    node.title = cell.title;
    return node;
  }));
  text('fui-grid-scale', scaleCaption(grid.cells.length, grid.perCell));
}

function drawAgent(state, session) {
  text('fui-agent-latency', checkedBy(session?.lastCheck, data.engine));
  text('fui-agent-msg', blocked || notice?.text || agentMessage({ state, session, drift: view.drift, trackingEnabled: data.trackingEnabled, returnHost: view.returnHost, waitingHost: view.waitingHost }));
  const lines = footerLines({ session, state, engine: data.engine, trackingEnabled: data.trackingEnabled });
  text('fui-guard', lines.guard);
  text('fui-cloud', lines.cloud);
}

function drawStatus(state, session) {
  let badge = BADGES[state];
  if (view.waitingHost) badge = 'WAITING · PAGE LOCKED';
  else if (data.trackingEnabled === false && session && state !== 'hold') badge = 'TRACKING OFF';
  text('fui-core-badge', badge);
  const card = statusCard({ state, session, engine: data.engine, chosen: data.chosen, waitingHost: view.waitingHost, clock: $('fui-timer').textContent });
  $('fui-status-card').hidden = !card;
  if (!card) return;
  text('fui-status-kicker', card.kicker);
  text('fui-status-label', card.pill);
  $('fui-status-mark').hidden = !card.signal;
  $('fui-status-pill').classList.toggle('border-signal', card.signal);
  $('fui-status-pill').classList.toggle('border-light-outline', !card.signal);
  card.facts.forEach(([key, value], index) => {
    text(`fui-status-key-${index + 1}`, key);
    text(`fui-status-value-${index + 1}`, value);
  });
}

function drawActions(state, session) {
  const intercept = state === 'intercept';
  $('fui-intercept-actions').hidden = !intercept;
  if (intercept) {
    const { drift, returnHost } = view;
    $('fui-btn-exception').hidden = !drift.host;
    $('fui-btn-exception').title = drift.host ? `Allow ${drift.host} for 5 minutes` : '';
    $('fui-btn-return').hidden = !returnHost;
    $('fui-intercept-actions').hidden = !drift.host && !returnHost;
    text('fui-btn-return', `Return to ${returnHost}`);
    $('fui-btn-return').title = `Return to ${returnHost}`;
  }
  const frozen = busy || Boolean(blocked);
  for (const id of ['fui-btn-exception', 'fui-btn-return', 'fui-btn-end-confirm', 'fui-cmd-submit', 'confirm-pause']) $(id).disabled = frozen;
  $('fui-btn-pause').disabled = frozen && Boolean(session);
  $('fui-btn-try').disabled = frozen || !session;
  $('fui-btn-end').disabled = frozen || !session;
}

function showOffline(engine) {
  const name = providerName(engine);
  const local = engine.engine === 'local';
  const where = endpointHost(engine.endpoint);
  text('offline-kicker', local ? 'Local engine unreachable' : 'Cloud engine unreachable');
  text('offline-endpoint', where);
  text('offline-title', local ? 'Local AI runtime did not respond' : `${name} did not respond`);
  const guard = data.session && data.trackingEnabled !== false
    ? 'Your focus lock is still active using built-in site rules'
    : 'A focus lock uses built-in site rules';
  text('offline-body', `IntentLock could not reach ${name}${where ? ` on ${where}` : ''}. ${guard} until ${local ? 'the local model' : 'it'} reconnects.`);
}

function drawHeader(wide) {
  if (shown.wide === wide) return;
  shown.wide = wide;
  if (!wide) { renderHeader('console'); return; }
  const header = cloneTemplate('console-header');
  header.querySelector('[data-brand]').prepend(createBrand());
  const nav = header.querySelector('nav');
  nav.prepend(...createNavLinks('console'));
  const pill = createPopupPill();
  pill.classList.replace('h-[28px]', 'h-8');
  nav.append(pill);
  $('app-header').replaceChildren(header);
  $('fui-dither-toggle').addEventListener('click', toggleDither);
  drawDither();
  text('fui-clock', clockTime(Date.now()));
}

function drawDither() {
  const safe = isStill();
  text('fui-dither-label', safe ? 'DITHER: SAFE' : 'DITHER: ON');
  $('fui-dither-toggle')?.setAttribute('aria-pressed', String(safe));
}

function render() {
  const input = currentInput();
  const session = data.session?.isActive ? data.session : null;
  const state = deriveState(input);
  const drift = findDrift(input);
  const key = `${state}|${session?.id}|${session?.lastCheck?.at}`;
  if (notice && notice.key === null) notice.key = key;
  else if (notice && notice.key !== key) notice = null;
  view = {
    state, drift, score: session ? finiteScore(session.lastCheck?.score) : null,
    waitingHost: isWaiting(session) ? lockedHost(data.locks, session.id) || 'a page' : null,
    returnHost: lastAlignedHost({ session, trace: data.trace || [], except: drift?.host }),
  };
  const offline = data.engine?.state === 'unreachable' && !rulesOnly && !blocked;
  drawHeader(!offline);
  if (offline) showOffline(data.engine);
  $('console-offline').hidden = !offline;
  $('console-deck').hidden = offline;
  $('console-footer').hidden = offline;
  const entered = shown.state !== state;
  if (entered) { drawState(state); shown.state = state; }
  text('fui-trace-status', data.trace === null ? 'UNAVAILABLE' : TRACE_WORDS[state]);
  drawDirective(session);
  drawAlignment(state, session);
  drawTime(state, session, entered);
  drawDomains(state, session);
  drawTrace();
  drawDensity(state, session);
  drawAgent(state, session);
  drawStatus(state, session);
  drawActions(state, session);
}

// ── Time: one tick a second, on the second, and none while the page is hidden ──

function tick() {
  text('fui-clock', clockTime(Date.now()));
  // The budget or an exception can run out between two storage events.
  if (deriveState(currentInput()) !== view.state) render();
  else if (view.state !== 'standby' && view.state !== 'hold') drawTime(view.state, data.session, false);
}

function startClock() {
  clearTimeout(timer);
  timer = null;
  if (document.hidden) return;
  timer = setTimeout(() => { tick(); startClock(); }, 1000 - (Date.now() % 1000));
}

// ── Data ──

function readStored() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORED, (result) => resolve(chrome.runtime.lastError ? null : result || {}));
  });
}

function applyStored(values) {
  if ('activeSession' in values) data.session = values.activeSession || null;
  if ('interventionStates' in values) data.locks = values.interventionStates || {};
  if ('overrideCooldowns' in values) data.cooldowns = values.overrideCooldowns || [];
  if ('trackingEnabled' in values) data.trackingEnabled = values.trackingEnabled !== false;
  if ('heuristicPolicy' in values) data.policy = values.heuristicPolicy || null;
  if ('llmProviderConfig' in values) data.chosen = values.llmProviderConfig?.providerId || null;
}

async function loadReports() {
  const started = revision;
  const [trace, engine] = await Promise.all([ask({ type: 'GET_TRACE' }), ask({ type: 'GET_ENGINE_STATUS' })]);
  if (started !== revision || deleting) return;
  data.trace = Array.isArray(trace?.entries) ? trace.entries.filter((entry) => entry && Number.isFinite(entry.at)) : null;
  data.engine = engine?.status === 'ok' && engine.engine ? engine : null;
  if (data.engine && data.engine.state !== 'unreachable') rulesOnly = false;
}

async function load() {
  const started = revision;
  const [stored] = await Promise.all([readStored(), loadReports()]);
  if (started !== revision || deleting) return;
  if (stored) applyStored(Object.fromEntries(STORED.map((name) => [name, stored[name]])));
  render();
  startClock();
}

function onStored(changes, area) {
  if (area !== 'local' || deleting) return;
  if (changes.reduceDither) drawDither();
  const mine = STORED.filter((name) => changes[name]);
  if (mine.length > 0) applyStored(Object.fromEntries(mine.map((name) => [name, changes[name].newValue])));
  if (mine.length > 0 && view) render();
  if (['decisionTrace', 'llmProviderConfig', 'llmBackoffUntil'].some((name) => changes[name])) loadReports().then(() => { if (view && !deleting) render(); });
}

function onDeletion(message, sender) {
  if (sender?.tab || (sender?.id && sender.id !== chrome.runtime.id)) return;
  if (message?.type !== 'DATA_DELETION_STARTED' && message?.type !== 'DATA_DELETED') return;
  revision += 1;
  deleting = message.type === 'DATA_DELETION_STARTED';
  Object.assign(data, { session: null, locks: {}, cooldowns: [], policy: null, trace: deleting ? [] : data.trace });
  busy = false;
  notice = null;
  blocked = deleting ? 'Your data is being deleted. The console returns when that is done.' : null;
  closeDialog($('pause-modal'), { instant: true });
  $('fui-cmd-input').value = '';
  render();
  if (!deleting) load();
}

// ── Actions ──

function report(message) {
  notice = { text: message, key: null };
  render();
  announce(message);
}

// Sends one change to the worker. The epoch is captured now, before anything asynchronous.
function act(message, done) {
  if (busy || deleting || blocked || !data.session) return;
  busy = true;
  render();
  sendStorageAction({ ...message, sessionId: data.session.id }, captureStorageEpoch())
    .then(guardStorageContinuation((response) => {
      busy = false;
      if (response.session) data.session = response.session.isActive ? response.session : null;
      report(done(response));
    }))
    .catch((error) => {
      busy = false;
      if (!deleting) report(error.message);
    });
}

const extend = (minutes) => act({ type: 'EXTEND_SESSION', minutes }, ({ session }) => `Extended by ${minutes} minutes. The budget is now ${formatClock(budgetMs(session))}.`);

function grant(host) {
  const locked = view.drift?.locked && view.drift.host === host;
  act({ type: 'GRANT_EXCEPTION', host, minutes: EXCEPTION_MIN }, () => {
    data.cooldowns = [...data.cooldowns, [host, Date.now() + EXCEPTION_MIN * MIN]];
    return `${EXCEPTION_MIN}m exception armed for ${host}.${locked ? ' The lock already on that page still needs your answer.' : ''}`;
  });
}

function setPaused(paused) {
  act({ type: 'PAUSE_SESSION', paused }, () => (paused ? 'Session on hold. Press "Resume lock" when you are ready.' : 'Session resumed. The timer is running.'));
}

function pressPause() {
  const { state } = view;
  if (state === 'standby') location.href = 'newtab.html';
  else if (state === 'hold') setPaused(false);
  else if (state === 'expired') extend(EXCEPTION_MIN);
  else confirmPause();
}

function confirmPause() {
  if (busy || blocked || !data.session) return;
  const budget = budgetMs(data.session);
  const left = budget ? `${formatClock(budget - activeElapsedMs(data.session))} remaining will freeze. Time-based checks` : 'Your timer will freeze. Time-based checks';
  text('pause-summary', `${left} and check-ins wait until you resume.`);
  openDialog($('pause-modal'));
}

function endSession() {
  const end = $('fui-btn-end');
  act({ type: 'END_ACTIVE_SESSION' }, () => {
    data.session = null;
    setDisclosure(end, false);
    $('fui-btn-pause').focus();
    return 'Session closed. Its report is in History.';
  });
}

async function tryLock() {
  if (busy || blocked) return;
  const started = revision;
  const response = await ask({ type: 'TEST_INTERVENTION' });
  if (started !== revision) return;
  if (response?.ok) { report('Lock test sent to the page in front.'); return; }
  const why = {
    ERR_TAB_RESTRICTED: 'The lock cannot run on this page. Open a website in front, then use the toolbar popup or the session page to try it.',
    ERR_NO_SESSION: 'No session is running, so there is no lock to try.',
    ERR_TRACKING_OFF: 'Tracking is off, so the lock cannot run. Turn it on in Settings.',
  }[response?.code];
  report(why || response?.error || 'The lock test did not get an answer. Reload the extension and try again.');
}

// Go to an open tab on that site; open it only when there is none.
async function returnTo(host) {
  if (!host) return;
  try {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.filter((candidate) => hostOf(candidate.url) === host).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (tab) {
      await chrome.tabs.update(tab.id, { active: true });
      if (Number.isInteger(tab.windowId)) await chrome.windows?.update(tab.windowId, { focused: true });
    } else await chrome.tabs.create({ url: `https://${host}/` });
  } catch {
    report(`${host} could not be opened. Switch to its tab yourself.`);
  }
}

function execute(event) {
  event.preventDefault();
  if (busy || blocked) return;
  const field = $('fui-cmd-input');
  const session = data.session?.isActive ? data.session : null;
  const { state, drift } = view;
  const command = parseCommand(field.value, {
    state: state === 'hold' && budgetMs(session) && activeElapsedMs(session) >= budgetMs(session) ? 'expired' : state,
    driftHost: drift?.host, intent: session?.intent, hasBudget: budgetMs(session) > 0,
  });
  if (command.type === 'empty') { field.focus(); return; }
  if (command.type === 'unclear') { report(command.hint); return; } // keep the text, so it can be corrected
  field.value = '';
  if (command.type === 'exception') grant(command.host);
  else if (command.type === 'extend') extend(command.minutes);
  else act({ type: 'REFINE_INTENT', intent: command.intent }, () => `Intent updated to "${command.intent}". It was "${session.intent}".`);
}

function toggleDither() {
  const reduce = !isStill();
  mutateStorage('reduceDither', { enabled: reduce }).then(() => {
    if (!reduce && matchMedia('(prefers-reduced-motion: reduce)').matches) announce('Your system asks for reduced motion, so dithering stays still.');
  }).catch((error) => report(error.message));
}

async function reconnect() {
  const button = $('retry-engine-btn');
  const status = $('reconnect-status');
  if (button.disabled) return;
  const started = revision;
  const where = endpointHost(data.engine?.endpoint) || providerName(data.engine);
  button.disabled = true;
  status.hidden = false;
  status.textContent = `Pinging ${where}...`;
  const result = await ask({ type: 'TEST_ENGINE' });
  button.disabled = false;
  if (started !== revision) return;
  if (!result?.ok) {
    const name = providerName(data.engine);
    status.textContent = result?.message || `No response from ${where}.${data.engine?.engine === 'local' ? ` Make sure ${name} is running locally.` : ''}`;
    return;
  }
  await loadReports();
  if (started !== revision) return;
  rulesOnly = data.engine?.state === 'unreachable'; // it answered; the stored status catches up on the next check
  status.hidden = true;
  report(`Engine reconnected${Number.isFinite(result.ms) ? ` in ${Math.round(result.ms)}ms` : ''}.`);
}

function onKeydown(event) {
  if (event.key !== ' ' || event.repeat || isModalOpen() || isTyping(event.target) || !view || $('console-deck').hidden) return;
  // Space pauses and resumes, as the shortcuts list says. It never starts, extends or ends anything.
  if (!['active', 'intercept', 'hold'].includes(view.state)) return;
  event.preventDefault();
  pressPause();
}

async function init() {
  installShell('console');
  initDither();
  text('fui-threshold', `DRIFT THRESHOLD: ${ALIGNMENT_THRESHOLD.toFixed(2)}`);
  text('fui-alignment-tip', `How closely the last page checked matches your intent. When the AI scores a page at ${ALIGNMENT_THRESHOLD.toFixed(2)} or lower, IntentLock asks you about it. Site rules can lock a page at once.`);

  $('fui-cmd-form').addEventListener('submit', execute);
  $('fui-btn-exception').addEventListener('click', () => grant(view.drift?.host));
  $('fui-btn-return').addEventListener('click', () => returnTo(view.returnHost));
  $('fui-btn-pause').addEventListener('click', pressPause);
  $('confirm-pause').addEventListener('click', () => { closeDialog($('pause-modal')); setPaused(true); });
  $('fui-btn-try').addEventListener('click', tryLock);
  const end = $('fui-btn-end');
  bindDisclosure(end, (open) => { (open ? $('fui-btn-end-cancel') : end).focus(); });
  $('fui-btn-end-cancel').addEventListener('click', () => { setDisclosure(end, false); end.focus(); });
  $('fui-btn-end-confirm').addEventListener('click', endSession);
  $('retry-engine-btn').addEventListener('click', reconnect);
  $('continue-rules-btn').addEventListener('click', () => { rulesOnly = true; render(); $('fui-cmd-input').focus(); });
  document.addEventListener('keydown', onKeydown);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) startClock(); // stops it
    else if (!deleting && !blocked) load();
  });
  chrome.runtime.onMessage.addListener(onDeletion);
  chrome.storage.onChanged.addListener(onStored);

  try {
    await initializeStorageClient();
  } catch (error) {
    blocked = error.message;
    render();
    startClock();
    return;
  }
  await load();
}

if (typeof document !== 'undefined' && document.getElementById('console-deck')) init();
