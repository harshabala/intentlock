import { sanitizeSessionHistory } from './privacy-utils.js';
import { MAX_HISTORY_DOMAINS, summarizeWeek } from './session-metrics.js';
import { installShell } from './shell.js';
import { initializeStorageClient, mutateStorage } from './storage-client.js';
import { isPageDark } from './theme.js';
import { announce, bindDisclosure, isStill, markup, setText } from './ui.js';

const RING_LENGTH = 144.5;
const DENSITY_CELLS = 30;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const WEEK_ALL_LIMIT = 10; // more sessions than this start folded
const WEEK_FOLDED = 5;
const DOMAINS_FOLDED = 5;
const CELLS = {
  a: 'h-[8px] bg-light-primary',
  l: 'h-[8px] dither-25 safe-fill border border-light-outline',
  d: 'h-[8px] bg-signal',
};
const EMPTY_CELL = 'h-[8px] bg-light-surface-container border border-light-outline-variant';

let dataDeletionInProgress = false;
let privacyRevision = 0;

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'DATA_DELETION_STARTED') { dataDeletionInProgress = true; privacyRevision++; }
  if (message?.type === 'DATA_DELETED') { dataDeletionInProgress = false; privacyRevision++; }
});

// ── What a stored summary says ────────────────────────────────────────

function sessionKey(session) {
  return String(session.id ?? session.startTime);
}

function finishedAt(session) {
  return session.endTime || session.startTime || 0;
}

function minutes(ms) {
  return Math.round(ms / 60000);
}

function plural(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function describeBudget(session, duration) {
  if (!(session.timeBudget > 0) || duration === null) return { text: 'No budget', over: false };
  const over = duration - session.timeBudget;
  return over > 0 ? { text: `+${over} min over`, over: true } : { text: 'Under budget', over: false };
}

function describeSession(session) {
  const timed = Number.isFinite(session.startTime) && Number.isFinite(session.endTime);
  // Entries saved before pauses were recorded have no pausedMs; their duration includes any pause.
  const duration = timed ? Math.max(0, minutes(session.endTime - session.startTime - (session.pausedMs || 0))) : null;
  const ratio = Number.isFinite(session.onIntentRatio) ? Math.min(1, Math.max(0, session.onIntentRatio)) : null;
  const score = ratio === null ? null : Math.round(ratio * 100);
  let sub = '';
  if (score === null) sub = 'No score recorded';
  else if (session.activeMs > 0) sub = `${minutes(session.alignedActiveMs || 0)} of ${minutes(session.activeMs)} min on-intent`;
  return {
    intent: session.intent || 'No intent recorded',
    score,
    scoreText: score === null ? '—' : `${score}%`,
    sub,
    unscored: score !== null ? '' : session.activeMs > 0
      ? 'An alignment score was not calculated for this session.'
      : 'No pages were evaluated during this session, so an alignment score was not calculated.',
    duration: duration === null ? '—' : `${duration} min`,
    // Running over budget locks too, but it is not a drift.
    interventions: Math.max(0, (session.interventionCount ?? session.driftCount ?? 0) - (session.budgetLockCount || 0)),
    overrides: session.overrideCount ?? session.overrides?.length ?? 0,
    budget: describeBudget(session, duration),
  };
}

function dayLabel(time) {
  return new Date(time).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// "Dec 28, 2026 · 14:20 – 15:22"; a session that ran past midnight names both days.
function sessionSpan({ startTime, endTime }) {
  if (!Number.isFinite(startTime)) return Number.isFinite(endTime) ? dayLabel(endTime) : '';
  const clock = (time) => new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const from = `${dayLabel(startTime)} · ${clock(startTime)}`;
  if (!Number.isFinite(endTime)) return from;
  return `${from} – ${dayLabel(endTime) === dayLabel(startTime) ? '' : `${dayLabel(endTime)} · `}${clock(endTime)}`;
}

function cardMeta(session) {
  const facts = describeSession(session);
  const parts = [dayLabel(finishedAt(session)), facts.duration, plural(facts.interventions, 'drift')];
  if (session.timeBudget > 0) parts.push(facts.budget.text);
  return parts.join(' · ');
}

// The last 30 recorded minutes, or null when the entry predates minute tracking.
function densityWindow(value) {
  const recorded = typeof value === 'string' ? value.replace(/[^ald]/g, '') : '';
  return recorded ? recorded.slice(-DENSITY_CELLS) : null;
}

function describeDensity(recorded) {
  const count = (mark) => recorded.split(mark).length - 1;
  return `Last ${plural(recorded.length, 'active minute')}: ${count('a')} aligned, ${count('l')} uncertain, ${count('d')} drift.`;
}

// summarizeWeek weighs every session equally; only sessions with a score belong in "across N sessions".
function describeWeek(sessions, now = Date.now()) {
  const recent = sessions.filter((s) => finishedAt(s) >= now - WEEK_MS);
  const week = summarizeWeek(recent.filter((s) => Number.isFinite(s.onIntentRatio)), now);
  const score = week.avgOnIntentRatio === null ? null : Math.round(week.avgOnIntentRatio * 100);
  const count = plural(recent.length, 'session');
  if (!recent.length) return { sessions: recent, score, meta: '', badge: '7-day avg: — (0 sessions)' };
  if (score === null) return { sessions: recent, score, meta: `${count} this week, none with a score yet`, badge: `7-day avg: unscored (${count})` };
  const scored = plural(week.sessionCount, 'session');
  return { sessions: recent, score, meta: `on intent, across ${scored}`, badge: `7-day avg: ${score}% across ${scored}` };
}

function matchesFilters(session, { filter, query }, now = new Date()) {
  const daysBack = { today: 0, '7d': 7 }[filter];
  if (daysBack !== undefined
    && session.startTime < new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack).getTime()) return false;
  return !query || String(session.intent || '').toLowerCase().includes(query);
}

// Sanitized for display; pruning here is in-memory only.
function loadSessionHistory() {
  const revision = privacyRevision;
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['sessionHistory', 'privacyMutationState'], (result) => {
      const error = chrome.runtime.lastError;
      if (dataDeletionInProgress || revision !== privacyRevision || result?.privacyMutationState?.deleting) { resolve([]); return; }
      if (error) { reject(new Error(error.message)); return; }
      const rawHistory = Array.isArray(result.sessionHistory) ? result.sessionHistory : [];
      resolve(sanitizeSessionHistory(rawHistory).sort((a, b) => finishedAt(b) - finishedAt(a)));
    });
  });
}

// ── The page ──────────────────────────────────────────────────────────

function start() {
  const $ = (id) => document.getElementById(id);
  const list = $('history-list');
  const search = $('history-search');
  const filterButtons = [...document.querySelectorAll('.history-filter-btn')];
  const reported = new Set();
  let sessions = [];
  let fingerprint = null;
  let openKey = null;
  let filter = 'all';
  let cards = new Map();
  let announceTimer = null;
  let showAllWeek = false;
  let showAllDomains = false;

  installShell('history');
  // Reading history works without it; only the theme button needs it, and it reports the failure itself.
  initializeStorageClient().catch(() => {});
  bindDisclosure($('domains-toggle-btn'), (open) => { $('domains-toggle-label').textContent = open ? 'Hide' : 'Inspect'; });

  function showView(name) {
    $('report-view').hidden = name !== 'report';
    $('empty-view').hidden = name === 'report';
    $('panel-empty').hidden = name !== 'empty';
    $('panel-error').hidden = name !== 'error';
    $('panel-expired').hidden = name !== 'expired';
  }

  function requestedKey() {
    return new URLSearchParams(location.search).get('session');
  }

  function renderDensity(session) {
    const recorded = densityWindow(session.minutes);
    $('report-density-row').hidden = recorded === null;
    if (recorded === null) return;
    $('report-density').replaceChildren(...Array.from({ length: DENSITY_CELLS }, (_, i) => {
      const cell = document.createElement('span');
      cell.className = CELLS[recorded[i]] || EMPTY_CELL;
      return cell;
    }));
    $('report-density-text').textContent = describeDensity(recorded);
  }

  function renderDomains(session) {
    const domains = (session.topDomains || []).filter((d) => d.hostname && d.activeMs > 0);
    $('report-domains-row').hidden = domains.length === 0;
    const count = plural(domains.length, 'site');
    $('domains-title').textContent = `Domain breakdown · ${domains.length === MAX_HISTORY_DOMAINS ? `top ${count}` : count}`;
    const folds = domains.length > DOMAINS_FOLDED;
    $('domains-all-btn').hidden = !folds;
    $('domains-all-btn').setAttribute('aria-expanded', String(folds && showAllDomains));
    $('domains-all-btn').textContent = showAllDomains ? `Show top ${DOMAINS_FOLDED}` : `Show all (${domains.length})`;
    const total = Math.max(session.activeMs || 0, domains.reduce((sum, d) => sum + d.activeMs, 0));
    let solidUsed = false;
    $('domains-list').replaceChildren(...domains.slice(0, showAllDomains ? domains.length : DOMAINS_FOLDED).map((domain) => {
      const row = markup(`
        <li class="flex flex-col gap-xs">
          <div class="flex items-center justify-between gap-md">
            <span data-host class="font-body text-body-md text-light-on-surface min-w-0 truncate"></span>
            <div class="flex items-center gap-sm shrink-0">
              <span data-time class="font-body text-body-md text-light-on-surface-variant tabular-nums"></span>
            </div>
          </div>
          <div class="h-sm w-full border border-light-outline-variant bg-light-surface overflow-hidden" aria-hidden="true">
            <div data-bar></div>
          </div>
        </li>`);
      setText(row, '[data-host]', domain.hostname).title = domain.hostname;
      const time = setText(row, '[data-time]', minutes(domain.activeMs) > 0 ? `${minutes(domain.activeMs)}m` : '<1m');
      time.after(domain.aligned
        ? markup('<span class="px-sm py-xs bg-light-surface-container-low text-light-on-surface border border-light-outline rounded-sm font-label text-label-sm">Aligned</span>')
        : markup(`
          <span class="inline-flex items-center gap-xs px-sm py-xs bg-light-surface text-light-on-surface border-2 border-signal rounded-sm font-label text-label-sm">
            <span class="signal-pulse inline-block w-2 h-2 bg-signal" aria-hidden="true"></span>
            Drift
          </span>`));
      const bar = row.querySelector('[data-bar]');
      if (!domain.aligned) bar.className = 'h-full dither-25 dither-drift safe-fill';
      else if (solidUsed) bar.className = 'h-full dither-50 dither-drift safe-fill';
      else { bar.className = 'h-full bg-light-primary dither-bar-live'; solidUsed = true; }
      bar.style.width = `${Math.round((domain.activeMs / total) * 100)}%`;
      return row;
    }));
  }

  function createWeekRow(session) {
    const { intent, score } = describeSession(session);
    const open = sessionKey(session) === openKey;
    const row = markup(`
      <li>
        <button type="button" class="week-row-btn card-interactive w-full text-left border rounded-sm p-md flex flex-col gap-sm hover:border-light-outline hover:bg-light-surface-container-low transition-colors duration-state-change">
          <span class="flex items-start justify-between gap-md">
            <span data-intent class="font-body text-body-md text-light-on-surface min-w-0 [overflow-wrap:anywhere]"></span>
            <span data-score></span>
          </span>
          <span data-bar class="h-sm w-full border border-light-outline-variant bg-light-surface overflow-hidden flex" aria-hidden="true">
            <span data-aligned class="h-full bg-light-primary dither-bar-live"></span>
            <span data-rest class="h-full dither-25 dither-drift"></span>
          </span>
        </button>
      </li>`);
    const button = row.querySelector('button');
    button.classList.add(...(open ? ['border-light-outline', 'bg-light-surface-container-low'] : ['border-light-outline-variant', 'bg-light-surface']));
    if (open) button.setAttribute('aria-current', 'true');
    setText(row, '[data-intent]', intent);
    setText(row, '[data-score]', score === null ? 'Unscored' : `${score}%`).className = score === null
      ? 'px-sm py-xs bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant rounded-sm font-label text-label-sm shrink-0'
      : 'font-title text-title-md text-light-on-surface tabular-nums shrink-0';
    row.querySelector('[data-bar]').hidden = score === null;
    row.querySelector('[data-aligned]').style.width = `${score ?? 0}%`;
    row.querySelector('[data-rest]').style.width = `${100 - (score ?? 0)}%`;
    button.addEventListener('click', () => {
      openSession(session);
      $('week-rows').querySelector('[aria-current]')?.focus({ preventScroll: true });
    });
    return row;
  }

  function renderWeek() {
    const week = describeWeek(sessions);
    const total = week.sessions.length;
    const folds = total > WEEK_ALL_LIMIT;
    $('week-average').textContent = week.badge;
    $('week-summary-head').hidden = total === 0;
    $('week-rows').hidden = total === 0;
    $('week-empty-state').hidden = total !== 0;
    $('week-avg-pct').textContent = week.score === null ? '—' : `${week.score}%`;
    $('week-avg-meta').textContent = week.meta;
    $('week-avg-bar-wrap').hidden = week.score === null;
    $('week-avg-aligned').style.width = `${week.score ?? 0}%`;
    $('week-avg-drift').style.width = `${100 - (week.score ?? 0)}%`;
    $('week-rows').replaceChildren(...week.sessions.slice(0, folds && !showAllWeek ? WEEK_FOLDED : total).map(createWeekRow));
    $('week-more-wrap').hidden = !folds;
    $('week-more-count').textContent = showAllWeek ? `Showing all ${total} sessions` : `Showing ${WEEK_FOLDED} of ${total} sessions`;
    $('week-more-btn').setAttribute('aria-expanded', String(showAllWeek));
    $('week-more-btn').querySelector('span').textContent = showAllWeek ? 'Show fewer' : `Show all ${total}`;
  }

  function renderTheme() {
    const dark = isPageDark();
    $('workspace-theme-label').textContent = `Theme: ${dark ? 'Dark' : 'Light'}`;
    $('workspace-theme-toggle').setAttribute('aria-pressed', String(dark));
    $('workspace-theme-icon').className = `ph ${dark ? 'ph-sun' : 'ph-moon'} text-[14px]`;
  }

  function revealReport() {
    const { top, bottom } = $('report-heading').getBoundingClientRect();
    if (top >= 0 && bottom <= innerHeight / 2) return;
    $('report-section').scrollIntoView({ block: 'start', behavior: isStill() ? 'auto' : 'smooth' });
  }

  function sendReportViewed(session) {
    if (!session.id || reported.has(session.id) || dataDeletionInProgress) return;
    reported.add(session.id);
    chrome.runtime.sendMessage({ type: 'REPORT_VIEWED', sessionId: session.id }, () => { void chrome.runtime.lastError; });
  }

  function renderReport(session) {
    const facts = describeSession(session);
    if (openKey !== sessionKey(session)) showAllDomains = false;
    openKey = sessionKey(session);
    $('report-date').textContent = sessionSpan(session);
    $('report-unscored').hidden = !facts.unscored;
    $('report-unscored').textContent = facts.unscored;
    $('report-ring').classList.toggle('hidden', facts.score === null);
    $('report-intent').textContent = facts.intent;
    $('report-score').textContent = facts.scoreText;
    $('report-sub').textContent = facts.sub;
    $('report-arc').setAttribute('stroke-dashoffset', (RING_LENGTH * (1 - (facts.score ?? 0) / 100)).toFixed(1));
    $('report-duration').textContent = facts.duration;
    $('report-interventions').textContent = facts.interventions;
    $('report-overrides').textContent = facts.overrides;
    $('report-budget').textContent = facts.budget.text;
    for (const name of ['underline', 'decoration-signal', 'decoration-2', 'underline-offset-4']) {
      $('report-budget').classList.toggle(name, facts.budget.over);
    }
    const outcome = typeof session.outcome === 'string' ? session.outcome.trim() : '';
    $('report-outcome-row').hidden = !outcome;
    $('report-outcome').textContent = outcome;
    renderDensity(session);
    renderDomains(session);
    sendReportViewed(session);
  }

  function createCard(session, index) {
    const facts = describeSession(session);
    const card = markup(`
      <button type="button" data-component-type="card" data-component-variant="interactive" class="history-card preset-btn card-interactive spring-enter w-full text-left bg-light-surface border border-light-outline-variant rounded-sm p-md flex items-center justify-between gap-md hover:border-light-outline hover:bg-light-surface-container-low">
        <div class="flex flex-col gap-xs min-w-0">
          <h3 class="font-title text-title-md text-light-on-surface line-clamp-2 [overflow-wrap:anywhere]"></h3>
          <p class="font-label text-label-sm text-light-on-surface-variant tabular-nums"></p>
        </div>
        <div class="flex items-center gap-sm shrink-0">
          <div class="w-[48px] h-sm border border-light-outline bg-light-surface overflow-hidden flex" aria-hidden="true">
            <div data-aligned class="h-full bg-light-primary dither-bar-live"></div>
            <div data-rest class="h-full dither-25 dither-drift"></div>
          </div>
          <span data-score class="font-title text-title-md text-light-on-surface tabular-nums"></span>
        </div>
      </button>`);
    card.style.setProperty('--stagger', Math.min(index, 8));
    setText(card, 'h3', facts.intent);
    setText(card, 'p', cardMeta(session));
    setText(card, '[data-score]', facts.scoreText).className = facts.score === null
      ? 'font-label text-label-sm text-light-on-surface-variant'
      : 'font-title text-title-md text-light-on-surface tabular-nums';
    if (facts.score === null) card.querySelector('[data-aligned]').parentNode.className = 'w-[48px] h-sm border border-light-outline-variant flex';
    card.querySelector('[data-aligned]').style.width = `${facts.score ?? 0}%`;
    card.querySelector('[data-rest]').style.width = facts.score === null ? '0%' : `${100 - facts.score}%`;
    card.addEventListener('click', () => openSession(session));
    return card;
  }

  function applyFilters() {
    const query = search.value.trim().toLowerCase();
    // The report above already shows the latest session, so the untouched list starts with the one before it.
    const skip = filter === 'all' && !query && openKey === sessionKey(sessions[0]) ? openKey : null;
    let shown = 0;
    for (const session of sessions) {
      const key = sessionKey(session);
      const card = cards.get(key);
      const open = key === openKey;
      card.hidden = key === skip || !matchesFilters(session, { filter, query });
      if (open) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
      card.classList.toggle('border-light-outline', open);
      card.classList.toggle('border-light-outline-variant', !open);
      if (!card.hidden) shown++;
    }
    const nothing = shown === 0 && skip === null;
    $('recent-sessions').hidden = shown === 0 && skip !== null;
    list.hidden = nothing;
    $('history-empty').hidden = !nothing || Boolean(query);
    $('history-nomatch').hidden = !nothing || !query;
    if (nothing && query) $('nomatch-title').textContent = `No sessions match "${search.value.trim()}"`;
    return shown;
  }

  function filterAndAnnounce() {
    const shown = applyFilters();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => announce(shown ? `${plural(shown, 'session')} shown.` : 'No matching sessions.'), 400);
  }

  function setFilter(next) {
    filter = next;
    for (const button of filterButtons) {
      const active = button.dataset.filter === next;
      button.setAttribute('aria-pressed', String(active));
      for (const name of ['bg-light-primary', 'text-light-on-primary', 'border-light-outline']) button.classList.toggle(name, active);
      for (const name of ['bg-light-surface', 'text-light-on-surface-variant', 'border-light-outline-variant']) button.classList.toggle(name, !active);
    }
  }

  function openSession(session) {
    const url = new URL(location.href);
    url.searchParams.set('session', sessionKey(session));
    if (sessionKey(session) !== openKey) history.pushState(null, '', url);
    renderReport(session);
    applyFilters();
    renderWeek();
    revealReport();
    const { intent, score, scoreText } = describeSession(session);
    announce(`Report for ${intent}, ${score === null ? 'no score' : scoreText}.`);
  }

  function showRequested() {
    const wanted = requestedKey();
    const found = sessions.find((s) => sessionKey(s) === wanted);
    // A link that leads nowhere says so instead of standing in another session's report.
    if (wanted && !found) {
      openKey = null;
      showView('expired');
      return;
    }
    renderReport(found || sessions[0]);
    renderWeek();
    applyFilters();
    showView('report');
  }

  function render(next, { deleted = false } = {}) {
    // Marking a report as viewed writes the history back; that alone must not redraw the page.
    const nextFingerprint = JSON.stringify(next, (key, value) => (key === 'reportViewed' ? undefined : value));
    if (nextFingerprint === fingerprint) return;
    const first = fingerprint === null;
    fingerprint = nextFingerprint;
    sessions = next;
    if (sessions.length === 0) {
      cards = new Map();
      list.replaceChildren();
      openKey = null;
      showView(!deleted && requestedKey() ? 'expired' : 'empty');
      return;
    }
    cards = new Map(sessions.map((session, i) => {
      const card = createCard(session, i);
      if (!first) card.classList.remove('spring-enter');
      return [sessionKey(session), card];
    }));
    list.replaceChildren(...cards.values());
    showRequested();
    // A link to one session leads to its report, which now sits below the week.
    if (first && requestedKey() && openKey !== null) revealReport();
  }

  async function refresh() {
    const revision = privacyRevision;
    try {
      const next = await loadSessionHistory();
      if (revision === privacyRevision) render(next);
    } catch {
      if (revision !== privacyRevision) return;
      fingerprint = null;
      showView('error');
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') render([], { deleted: true });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.sessionHistory) refresh();
  });

  filterButtons.forEach((button) => button.addEventListener('click', () => {
    setFilter(button.dataset.filter);
    filterAndAnnounce();
  }));
  search.addEventListener('input', filterAndAnnounce);
  $('clear-search-btn').addEventListener('click', () => {
    search.value = '';
    setFilter('all');
    filterAndAnnounce();
    search.focus();
  });
  $('domains-all-btn').addEventListener('click', () => {
    showAllDomains = !showAllDomains;
    renderDomains(sessions.find((s) => sessionKey(s) === openKey));
  });
  $('week-more-btn').addEventListener('click', () => { showAllWeek = !showAllWeek; renderWeek(); });
  $('workspace-theme-toggle').addEventListener('click', () => {
    mutateStorage('theme', { theme: isPageDark() ? 'light' : 'dark' })
      .catch((error) => announce(error.message));
  });
  new MutationObserver(renderTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  renderTheme();
  $('reload-history-btn').addEventListener('click', refresh);
  addEventListener('popstate', () => { if (sessions.length) showRequested(); });

  refresh();
}

document.addEventListener('DOMContentLoaded', start);
