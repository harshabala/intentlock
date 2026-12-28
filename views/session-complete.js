// The just-ended session: the seal, the numbers behind it, an optional outcome note.
import { sessionPausedMs } from '../session-metrics.js';
import { captureStorageEpoch, guardStorageContinuation, sendStorageAction } from '../storage-client.js';
import { announce, bindDisclosure, cloneTemplate, isModalOpen, isStill, restartAnimation, setText } from '../ui.js';

const SEAL_LENGTH = 339.3; // 2πr of the arc, r = 54
const SCORE_MS = 850;
const CELL_MS = 24;
const CELLS = 30;
const MIN = 60_000;
const CELL_BASE = 'h-[8px] transition-colors duration-150';
const CELL_EMPTY = 'bg-light-surface-container border border-light-outline-variant';
const CELL_STATES = { a: 'bg-light-primary', l: 'dither-25 border border-light-outline-variant', d: 'bg-signal' };
const CHIP = 'px-sm py-xs bg-light-surface-container-low text-light-on-surface border rounded-sm font-label text-label-sm';

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function minutesOf(session) {
  const raw = session?.minutes ?? session?.metrics?.minutes;
  return typeof raw === 'string' ? raw.replace(/[^ald]/g, '') : '';
}

function overBudgetMs(session) {
  if (!count(session.timeBudget) || !Number.isFinite(session.endTime)) return 0;
  return Math.max(0, session.endTime - session.startTime - sessionPausedMs(session) - session.timeBudget * MIN);
}

// Locks, overrides and stretches of drift minutes describe the same drifts, so take the largest, not the sum.
export function driftsOf(session) {
  // The budget lock is counted as an intervention too, and running late is not drifting.
  const locks = Math.max(0, count(session.interventionCount) - (session.budgetLockCount ?? (overBudgetMs(session) > 0 ? 1 : 0)));
  const stretches = (minutesOf(session).match(/d+/g) || []).length;
  return Math.max(locks, count(session.driftCount), count(session.overrideCount), stretches);
}

/** Consecutive most recent sessions with no drift, ending with `session`. */
export function cleanStreak(history, session) {
  const at = (entry) => entry.endTime ?? entry.startTime ?? 0;
  const earlier = (Array.isArray(history) ? history : [])
    .filter((entry) => entry && entry.id !== session.id && at(entry) <= at(session))
    .sort((a, b) => at(b) - at(a));
  const stored = (Array.isArray(history) ? history : []).find((entry) => entry?.id === session.id);
  const all = [{ ...session, ...stored }, ...earlier];
  const firstDrift = all.findIndex((entry) => driftsOf(entry) > 0);
  return firstDrift === -1 ? all.length : firstDrift;
}

/** At most 30 cells. In a longer session a cell covers several minutes and shows the worst of them. */
export function densityCells(minutes) {
  const total = Math.min(CELLS, minutes.length);
  return Array.from({ length: total }, (_, i) => {
    const part = minutes.slice(Math.floor((i * minutes.length) / total), Math.floor(((i + 1) * minutes.length) / total));
    if (part.includes('d')) return 'd';
    return part.includes('l') ? 'l' : 'a';
  });
}

export function summarize(session) {
  const minutes = minutesOf(session);
  const activeMs = count(session.activeMs);
  const ratio = Number.isFinite(session.onIntentRatio) ? Math.min(1, Math.max(0, session.onIntentRatio)) : null;
  // Never round up to a perfect score.
  const percent = ratio === null ? null : (ratio < 1 ? Math.min(99, Math.round(ratio * 100)) : 100);
  const drifts = driftsOf(session);
  const aligned = minutes
    ? [minutes.split('a').length - 1, minutes.length]
    : (activeMs > 0 ? [Math.round(count(session.alignedActiveMs) / MIN), Math.round(activeMs / MIN)] : null);
  const over = Math.ceil(overBudgetMs(session) / MIN);
  let budget = 'None set';
  if (count(session.timeBudget)) budget = over > 0 ? `${over} min over` : 'On time';
  return { minutes, percent, drifts, aligned, budget, perfect: drifts === 0 && percent === 100 };
}

function copyFor({ percent, drifts, perfect }) {
  if (perfect) {
    return { badge: 'Intent completed', label: 'Locked', heading: 'Goal achieved with zero drift.', lead: 'You stayed aligned for the entire session:' };
  }
  const heading = drifts === 0 && percent !== null ? 'Session complete with zero drift.' : 'Session complete.';
  if (percent === null) return { badge: 'Session complete', label: 'No score', heading, lead: 'There was not enough activity to score' };
  return { badge: 'Session complete', label: 'On intent', heading, lead: `${percent}% of your active time matched` };
}

function domainRow(domain, share, first) {
  const row = document.createElement('li');
  row.className = 'flex flex-col gap-xs';
  const line = document.createElement('div');
  line.className = 'flex items-center justify-between gap-md';
  const host = document.createElement('span');
  host.className = 'font-body text-body-md text-light-on-surface min-w-0 break-all';
  host.textContent = domain.hostname;
  const facts = document.createElement('div');
  facts.className = 'flex items-center gap-sm shrink-0';
  const time = document.createElement('span');
  time.className = 'font-body text-body-md text-light-on-surface-variant tabular-nums';
  const mins = Math.round(domain.activeMs / MIN);
  time.textContent = mins > 0 ? `${mins}m` : '<1m';
  const chip = document.createElement('span');
  chip.className = `${CHIP} ${domain.aligned ? 'border-light-outline' : 'border-signal'}`;
  chip.textContent = domain.aligned ? 'Aligned' : 'Drift';
  facts.append(time, chip);
  line.append(host, facts);
  const track = document.createElement('div');
  track.className = 'h-sm w-full border border-light-outline-variant bg-light-surface overflow-hidden';
  const bar = document.createElement('div');
  bar.className = `h-full ${domain.aligned ? (first ? 'bg-light-primary' : 'dither-25') : 'bg-signal'}`;
  bar.style.width = `${Math.round(share * 100)}%`;
  track.appendChild(bar);
  row.append(line, track);
  return row;
}

function renderDomains(el, session) {
  const domains = (Array.isArray(session.topDomains) ? session.topDomains : []).filter((d) => d?.hostname && d.activeMs > 0);
  if (domains.length === 0) { el.querySelector('#domains-block').hidden = true; return; }
  const aligned = domains.filter((d) => d.aligned).length;
  setText(el, '#domains-label', aligned === domains.length
    ? `Domain breakdown · ${plural(aligned, 'aligned site')}`
    : `Domain breakdown · ${aligned} of ${plural(domains.length, 'site')} aligned`);
  const total = domains.reduce((sum, d) => sum + d.activeMs, 0);
  const list = el.querySelector('#domains-breakdown');
  domains.forEach((d, i) => list.appendChild(domainRow(d, d.activeMs / total, i === 0)));
  bindDisclosure(el.querySelector('#domains-toggle-btn'), (open) => setText(el, '#domains-toggle-label', open ? 'Hide' : 'Inspect'));
}

function bindNote(el, session) {
  const input = el.querySelector('#completion-note');
  const button = el.querySelector('#save-note-btn');
  const saved = el.querySelector('#note-saved-msg');
  const failed = el.querySelector('#note-error-msg');
  if (typeof session.outcome === 'string') input.value = session.outcome;
  input.addEventListener('input', () => { saved.hidden = true; failed.hidden = true; });
  el.querySelector('#completion-note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const outcome = input.value.trim();
    if (button.disabled) return;
    if (!outcome) { input.focus(); return; }
    const epoch = captureStorageEpoch();
    const settle = () => { button.disabled = false; setText(el, '#save-note-label', 'Save note'); };
    saved.hidden = true;
    failed.hidden = true;
    button.disabled = true;
    setText(el, '#save-note-label', 'Saving…');
    sendStorageAction({ type: 'SAVE_OUTCOME', sessionId: session.id, outcome }, epoch)
      .then(guardStorageContinuation(() => { settle(); saved.hidden = false; }))
      .catch((error) => { settle(); failed.textContent = error.message; failed.hidden = false; });
  });
}

/** data: { session, history? }. `history` is read from storage when the caller has not already done so. */
export function render(ctx, { session, history } = {}) {
  const el = cloneTemplate('view-session-complete');
  const facts = summarize(session);
  const { minutes, percent, aligned } = facts;
  const copy = copyFor(facts);
  const cells = densityCells(minutes);
  const arc = el.querySelector('#seal-progress-arc');
  const score = el.querySelector('#seal-score-value');
  const density = el.querySelector('#complete-density');
  let frame = null;
  let cascade = [];

  setText(el, '#complete-badge', copy.badge);
  setText(el, '#seal-label', copy.label);
  setText(el, '#complete-heading', copy.heading);
  setText(el, '#complete-lead', copy.lead);
  setText(el, '#complete-intent', `“${session.intent || 'Untitled session'}”`);
  setText(el, '#stat-aligned', aligned ? `${aligned[0]}/${aligned[1]} min` : '–');
  setText(el, '#stat-budget', facts.budget);
  setText(el, '#stat-drifts', String(facts.drifts));
  setText(el, '#drift-tip', facts.drifts === 0
    ? 'Zero off-intent tabs or override requests were recorded during this session.'
    : 'Times you left your intent during this session: screen locks, overrides and stretches of off-intent minutes.');
  if (session.id) el.querySelector('#view-report-link').setAttribute('href', `history.html?session=${encodeURIComponent(session.id)}`);
  arc.style.setProperty('--seal-gap', String(SEAL_LENGTH * (1 - (percent ?? 0) / 100)));

  const showStreak = (entries) => setText(el, '#stat-streak', plural(cleanStreak(entries, session), 'session'));
  if (Array.isArray(history)) showStreak(history);
  else chrome.storage.local.get(['sessionHistory'], guardStorageContinuation((data) => { if (data) showStreak(data.sessionHistory); }));

  if (minutes) {
    setText(el, '#density-label', `Focus density · ${minutes.length}m window`);
    setText(el, '#density-status', `${aligned[0]}/${aligned[1]} ${facts.perfect ? 'locked' : 'aligned'}`);
  } else el.querySelector('#density-block').hidden = true;

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = null;
    cascade.forEach(clearTimeout);
    cascade = [];
  }

  function countUp() {
    const final = percent === null ? '–' : `${percent}%`;
    if (percent === null || isStill()) { score.textContent = final; return; }
    const start = performance.now();
    const step = (now) => {
      const t = Math.min((now - start) / SCORE_MS, 1);
      score.textContent = t < 1 ? `${Math.round((1 - (1 - t) ** 3) * percent)}%` : final;
      frame = t < 1 ? requestAnimationFrame(step) : null;
    };
    score.textContent = '0%';
    frame = requestAnimationFrame(step);
  }

  function fillDensity() {
    const still = isStill();
    density.textContent = '';
    cells.forEach((state, i) => {
      const cell = document.createElement('span');
      const done = `${CELL_BASE} ${CELL_STATES[state]}`;
      cell.className = still ? done : `${CELL_BASE} ${CELL_EMPTY}`;
      if (!still) cascade.push(setTimeout(() => { cell.className = done; }, i * CELL_MS));
      density.appendChild(cell);
    });
  }

  function play() {
    stop();
    countUp();
    fillDensity();
  }

  function replay() {
    if (!isStill()) {
      for (const [id, name] of [['#seal-progress-arc', 'seal-arc-animate'], ['#seal-wave-ring', 'seal-wave'],
        ['#seal-wave-ring-2', 'seal-wave-dither'], ['#seal-chevron', 'seal-chevron-snap']]) restartAnimation(el.querySelector(id), name);
    }
    play();
  }

  function onKeydown(event) {
    if (event.key?.toLowerCase() !== 'r' || event.metaKey || event.ctrlKey || event.altKey || isModalOpen()) return;
    if (event.target?.closest?.('input, textarea, select')) return;
    replay();
  }

  el.querySelector('#replay-seal-btn').addEventListener('click', replay);
  document.addEventListener('keydown', onKeydown);
  renderDomains(el, session);
  bindNote(el, session);
  play();
  announce(`${copy.heading}${percent === null ? '' : ` ${percent}% on intent.`}`);

  if (session.id) {
    chrome.runtime.sendMessage({ type: 'REPORT_VIEWED', sessionId: session.id }, () => { void chrome.runtime.lastError; });
  }
  return { el, destroy() { stop(); document.removeEventListener('keydown', onKeydown); } };
}
