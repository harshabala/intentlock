import './theme.js';
import { captureStorageEpoch, initializeStorageClient, sendStorageAction } from './storage-client.js';
import { clearErrorLog, formatErrorLogForExport, getErrorLog, MAX_LOG_ENTRIES } from './error-log.js';
import { redactSecrets } from './privacy-utils.js';
import { installShell } from './shell.js';
import { announce, bindDisclosure, markup, setText } from './ui.js';

const HOLD_MS = 1500;
const CONFIRM_MS = 6000;
const SAME_FAILURE_MS = 2000;
const CATEGORIES = { ai_trace: 'ai', screen_block: 'screen', user_block: 'user', api: 'api' };
const ENGINE_NAMES = { rules: 'local rules', local: 'local AI', cloud: 'cloud AI' };
const BADGE = 'inline-flex items-center gap-xs font-label text-label-sm px-sm py-xs text-light-on-surface rounded-sm whitespace-nowrap';
const BADGE_STYLES = {
  strong: `${BADGE} bg-light-surface-container-low border border-light-outline`,
  quiet: `${BADGE} bg-light-surface-container-low border border-light-outline-variant`,
  blocked: `${BADGE} bg-light-surface border-2 border-light-outline`,
  error: `${BADGE} bg-light-surface border border-signal`,
};
const HOLD_HINT = 'Press and hold Space or Enter for 1.5s to clear. Press Esc to cancel.';
let privacyRevision = 0;

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') privacyRevision++;
});

// ── One list from two logs ────────────────────────────────────────────

function hasContent(value) {
  return Boolean(value) && typeof value === 'object' && Object.keys(value).length > 0;
}

// The host is a field of its own; the design reads it as part of the sentence.
function traceMessage({ message, host }) {
  const text = message || '';
  return host && !text.includes(host) ? `${text.replace(/\.$/, '')} (${host}).` : text;
}

function fromTrace(entry) {
  const { action = null, minutes = null, ...rest } = hasContent(entry.payload) ? entry.payload : {};
  const person = entry.type === 'user_block' || entry.type === 'session';
  const source = { user_block: action, session: action, screen_block: rest.kind }[entry.type];
  return {
    key: `trace:${entry.id}`,
    at: entry.at,
    type: entry.type,
    category: CATEGORIES[entry.type] || 'runtime',
    source: entry.model || source || entry.engine || null,
    host: entry.host ?? null,
    score: Number.isFinite(entry.score) ? Math.min(1, Math.max(0, entry.score)) : null,
    verdict: entry.verdict || null,
    engine: entry.engine || null,
    ms: Number.isFinite(entry.ms) ? entry.ms : null,
    message: traceMessage(entry),
    grace: entry.type === 'user_block' && minutes > 0 ? minutes : null,
    // What a person did is said by the card itself, so an action and its minutes need no payload toggle.
    payload: hasContent(person ? rest : entry.payload) ? redactSecrets(entry.payload) : null,
    failed: entry.type === 'api' && Boolean(rest.code),
  };
}

function fromError(entry) {
  return {
    key: `error:${entry.id ?? `${entry.timestamp}:${entry.message}`}`,
    at: entry.timestamp,
    type: entry.type || 'runtime',
    category: entry.type === 'api' ? 'api' : 'runtime',
    source: entry.source || null,
    host: null,
    score: null,
    verdict: null,
    engine: null,
    ms: null,
    grace: null,
    message: entry.message || '',
    payload: hasContent(entry.details) ? redactSecrets(entry.details) : null,
    failed: true,
  };
}

// A failed provider call is written to both logs. It is one event, so the error's details join the trace card.
function mergeLogs(trace, errors) {
  const failures = (Array.isArray(errors) ? errors : []).filter((e) => Number.isFinite(e?.timestamp)).map(fromError);
  const decisions = (Array.isArray(trace) ? trace : []).filter((e) => Number.isFinite(e?.at)).map(fromTrace);
  for (const entry of decisions.filter((e) => e.failed)) {
    const twin = failures.findIndex((e) => e.category === 'api' && Math.abs(e.at - entry.at) <= SAME_FAILURE_MS);
    if (twin >= 0) entry.payload = { ...entry.payload, ...failures.splice(twin, 1)[0].payload };
  }
  return [...decisions, ...failures].sort((a, b) => b.at - a.at);
}

function pipelineTitle(entries) {
  const timed = entries.filter((e) => e.category === 'ai' && e.ms !== null);
  if (timed.length === 0) return 'Decision pipeline';
  const average = timed.reduce((sum, e) => sum + e.ms, 0) / timed.length;
  return `Decision pipeline · ${average > 0 && average < 1 ? '<1' : Math.round(average)}ms avg`;
}

function describeBadge(entry) {
  if (entry.failed) return { text: 'ERROR', style: 'error', signal: true };
  if (entry.type === 'screen_block') return { text: 'BLOCKED', style: 'blocked', signal: false };
  if (entry.grace !== null) return { text: `+${entry.grace}M GRACE`, style: 'quiet', signal: false };
  const drifted = entry.verdict === 'drift' || entry.verdict === 'blocked';
  if (entry.verdict) {
    const score = entry.score === null ? '' : ` · ${entry.score.toFixed(2)}`;
    return { text: `${entry.verdict.toUpperCase()}${score}`, style: drifted ? 'strong' : 'quiet', signal: drifted };
  }
  if (entry.type === 'api' && entry.engine === 'rules') return { text: 'LOCAL RULES', style: 'quiet', signal: true };
  return null;
}

// The redacted text log people already paste into bug reports, with the trace fields as JSON details.
function exportLog(entries) {
  return formatErrorLogForExport(entries.map((entry) => {
    const facts = { host: entry.host, score: entry.score, verdict: entry.verdict, engine: entry.engine, ms: entry.ms, graceMinutes: entry.grace, payload: entry.payload };
    return {
      timestamp: entry.at,
      type: entry.type,
      source: entry.source,
      message: entry.message,
      details: entry.key.startsWith('error:') ? entry.payload : Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== null)),
    };
  }));
}

function readTrace() {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'GET_TRACE' }, (response) => {
      const error = chrome.runtime.lastError;
      if (error || response?.status !== 'ok') reject(new Error(error?.message || response?.message || 'Unable to read the decision log.'));
      else resolve(response.entries);
    });
  });
}

async function readLogs() {
  const [trace, errors] = await Promise.all([readTrace(), getErrorLog()]);
  return mergeLogs(trace, errors);
}

// Both logs are one list on this page, so both go. The epoch is taken before either request leaves.
async function clearLogs() {
  const epoch = captureStorageEpoch();
  const results = await Promise.allSettled([sendStorageAction({ type: 'CLEAR_TRACE' }, epoch), clearErrorLog()]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

function readEngine() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_ENGINE_STATUS' }, (response) => {
      resolve(!chrome.runtime.lastError && response?.status === 'ok' && ENGINE_NAMES[response.engine] ? response.engine : null);
    });
  });
}

// ── Hold to clear ─────────────────────────────────────────────────────
// Pointer, Space and Enter all need the full hold. A click that no press led to comes from assistive
// technology, which cannot hold: it has to be given twice.

function bindHold(button, { onProgress, onCancel = () => {}, onConfirmNeeded, onDone }) {
  let frame = null;
  let input = null;
  let startedAt = null;
  let confirmTimer = null;

  function endConfirm() {
    if (confirmTimer === null) return;
    clearTimeout(confirmTimer);
    confirmTimer = null;
    onConfirmNeeded(false);
  }

  function stop() {
    cancelAnimationFrame(frame);
    input = null;
    onProgress(0);
  }

  // Let go, Escape or a lost focus before the hold was full.
  function cancel() {
    if (input === null) return;
    stop();
    onCancel();
  }

  function step(time) {
    if (input === null) return;
    startedAt ??= time;
    const progress = Math.min(1, (time - startedAt) / HOLD_MS);
    if (progress >= 1) {
      stop();
      onDone();
      return;
    }
    onProgress(progress);
    frame = requestAnimationFrame(step);
  }

  function begin(source) {
    if (input !== null || button.disabled) return;
    endConfirm();
    input = source;
    startedAt = null;
    frame = requestAnimationFrame(step);
  }

  button.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && e.isPrimary) begin(e.pointerId);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
    button.addEventListener(type, (e) => { if (input === e.pointerId) cancel(); });
  }
  button.addEventListener('contextmenu', (e) => { if (input !== null) e.preventDefault(); });
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input !== null) {
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if ((e.key !== ' ' && e.key !== 'Enter') || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    if (!e.repeat) begin(e.key);
  });
  button.addEventListener('keyup', (e) => {
    if (e.key === ' ') e.preventDefault();
    if (input === e.key) cancel();
  });
  button.addEventListener('click', (e) => {
    if (e.detail !== 0 || input !== null || button.disabled) return;
    if (confirmTimer !== null) {
      endConfirm();
      onDone();
      return;
    }
    confirmTimer = setTimeout(endConfirm, CONFIRM_MS);
    onConfirmNeeded(true);
  });
  button.addEventListener('blur', () => { cancel(); endConfirm(); });
  addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
}

// ── The page ──────────────────────────────────────────────────────────

async function start() {
  const $ = (id) => document.getElementById(id);
  const list = $('trace-list');
  const copyBtn = $('copy-log-btn');
  const clearBtn = $('clear-log-btn');
  const filterButtons = [...document.querySelectorAll('.trace-filter-btn')];
  const cards = new Map();
  let entries = [];
  let activeFilter = 'all';
  let cleared = false;
  let readNumber = 0;
  let payloads = 0;
  let copiedTimer = null;

  installShell('settings');
  bindDisclosure($('pipeline-toggle-btn'), (open) => { $('pipeline-toggle-label').textContent = open ? 'Hide' : 'Inspect'; });

  function showView(name) {
    $('log-view').hidden = name !== 'log';
    $('empty-view').hidden = name === 'log';
    $('panel-empty').hidden = name !== 'empty';
    $('panel-error').hidden = name !== 'error';
  }

  // The line under the buttons: how to clear, or what just happened.
  function showStatus(text, { say = true } = {}) {
    $('log-status').textContent = text || HOLD_HINT;
    if (text && say) announce(text);
  }

  function showHold(label, width) {
    $('clear-log-label').textContent = label;
    $('clear-progress').style.width = width;
  }

  function visibleEntries() {
    return activeFilter === 'all' ? entries : entries.filter((entry) => entry.category === activeFilter);
  }

  function createCard(entry, index) {
    const badge = describeBadge(entry);
    const card = markup(`
      <article class="trace-entry spring-enter card-interactive border rounded-sm bg-light-surface p-md flex flex-col gap-sm">
        <div data-head class="flex items-center justify-between gap-sm">
          <span data-meta class="font-label text-label-sm text-light-on-surface-variant tabular-nums min-w-0 [overflow-wrap:anywhere]"></span>
        </div>
        <p data-message class="font-body text-body-md text-light-on-surface [overflow-wrap:anywhere]"></p>
      </article>`);
    card.classList.add(badge?.style === 'strong' ? 'border-light-outline' : 'border-light-outline-variant');
    card.style.setProperty('--stagger', Math.min(index + 1, 8));
    setText(card, '[data-meta]', [new Date(entry.at).toLocaleString(), entry.type, entry.source].filter(Boolean).join(' · '));
    setText(card, '[data-message]', entry.message);

    if (badge) {
      const group = markup('<div class="inline-flex items-center gap-xs shrink-0"><span data-badge><span data-text></span></span></div>');
      const label = group.querySelector('[data-badge]');
      label.className = BADGE_STYLES[badge.style];
      setText(group, '[data-text]', badge.text);
      if (badge.signal) label.prepend(markup('<span class="w-2 h-2 rounded-full bg-signal" aria-hidden="true"></span>'));
      if (entry.score !== null) {
        group.append(markup(`
          <span class="info-tip-wrap">
            <button type="button" data-component-variant="icon" class="info-tip-btn" aria-label="About alignment score">
              <i class="ph ph-info text-[14px]" aria-hidden="true"></i>
            </button>
            <span role="tooltip" class="info-tip-panel tip-right">Alignment score from 0.00 (off-intent) to 1.00 (on-intent). Scores below threshold trigger an intervention.</span>
          </span>`));
      }
      card.querySelector('[data-head]').append(group);
    }

    const percent = entry.score === null ? null : Math.round(entry.score * 100);
    const facts = [percent === null ? null : `Alignment score: ${percent}%`, entry.ms === null ? null : `${Math.round(entry.ms)}ms`].filter(Boolean);
    if (facts.length === 0 && !entry.payload) return card;
    const detail = markup('<div class="flex flex-col gap-xs"><div data-row class="flex items-center justify-between"><span data-facts class="font-label text-label-sm text-light-on-surface-variant tabular-nums"></span></div></div>');
    setText(detail, '[data-facts]', facts.join(' · '));
    if (percent !== null) {
      const bar = markup(`
        <div class="h-sm w-full border border-light-outline-variant bg-light-surface flex overflow-hidden" aria-hidden="true">
          <div class="h-full bg-light-primary dither-bar-live"></div>
          <div class="h-full dither-25 dither-drift"></div>
        </div>`);
      bar.children[0].style.width = `${percent}%`;
      bar.children[1].style.width = `${100 - percent}%`;
      detail.prepend(bar);
    }
    card.append(detail);
    if (entry.payload) {
      const id = `trace-payload-${++payloads}`;
      const toggle = markup(`
        <button type="button" aria-expanded="false" class="inline-flex items-center gap-xs font-label text-label-sm text-light-on-surface hover:underline underline-offset-4">
          <i class="ph ph-code text-[14px]" aria-hidden="true"></i>
          <span>Payload</span>
        </button>`);
      toggle.setAttribute('aria-controls', id);
      const payload = markup('<pre hidden tabindex="0" aria-label="Payload" class="p-sm bg-light-surface-container-low border border-light-outline-variant rounded-sm font-body text-body-md text-light-on-surface overflow-x-auto"></pre>');
      payload.id = id;
      payload.textContent = JSON.stringify(entry.payload, null, 2);
      detail.querySelector('[data-row]').append(toggle);
      card.append(payload);
      bindDisclosure(toggle);
    }
    return card;
  }

  // Cards that stay keep their node, so a live update never closes an open payload or replays an entrance.
  function syncCards() {
    const keys = new Set(entries.map((entry) => entry.key));
    for (const [key, card] of cards) if (!keys.has(key)) { card.remove(); cards.delete(key); }
    let created = 0;
    entries.forEach((entry, i) => {
      if (!cards.has(entry.key)) cards.set(entry.key, createCard(entry, created++));
      const card = cards.get(entry.key);
      if (list.children[i] !== card) list.insertBefore(card, list.children[i] || null);
    });
  }

  function render() {
    if (entries.length > 0 && cleared) {
      cleared = false;
      showHold('Hold to clear', '0%');
      showStatus('');
    }
    if (entries.length === 0 && !cleared) {
      syncCards();
      showView('empty');
      return;
    }
    const runtime = filterButtons.find((button) => button.dataset.filter === 'runtime');
    runtime.hidden = !entries.some((entry) => entry.category === 'runtime');
    if (runtime.hidden && activeFilter === 'runtime') selectFilter('all');
    $('runtime-badge').hidden = !entries.some((entry) => entry.category === 'runtime' && entry.failed);
    syncCards();
    const shown = visibleEntries();
    entries.forEach((entry) => { cards.get(entry.key).hidden = !shown.includes(entry); });
    list.hidden = shown.length === 0;
    $('trace-empty').hidden = !cleared;
    $('trace-nomatch').hidden = cleared || shown.length > 0;
    if (!cleared && shown.length === 0) {
      const name = filterButtons.find((button) => button.dataset.filter === activeFilter).querySelector('span').textContent;
      $('nomatch-title').textContent = `No events match “${name}”.`;
      $('nomatch-text').textContent = `Try another filter or clear the active filter to view all ${entries.length} local event${entries.length === 1 ? '' : 's'}.`;
    }
    $('event-count').textContent = `${shown.length} local event${shown.length === 1 ? '' : 's'}`;
    $('pipeline-title').textContent = pipelineTitle(entries);
    copyBtn.disabled = shown.length === 0;
    clearBtn.disabled = entries.length === 0;
    showView('log');
  }

  function selectFilter(next) {
    activeFilter = next;
    for (const button of filterButtons) {
      const active = button.dataset.filter === next;
      button.setAttribute('aria-pressed', String(active));
      for (const name of ['bg-light-primary', 'text-light-on-primary', 'border-light-outline']) button.classList.toggle(name, active);
      for (const name of ['bg-light-surface', 'text-light-on-surface-variant', 'border-light-outline-variant']) button.classList.toggle(name, !active);
    }
  }

  async function refresh() {
    const revision = privacyRevision;
    const read = ++readNumber;
    try {
      const next = await readLogs();
      if (revision !== privacyRevision || read !== readNumber) return;
      entries = next;
      render();
    } catch {
      if (revision === privacyRevision && read === readNumber) showView('error');
    }
  }

  async function clearLog() {
    const count = entries.length;
    clearBtn.disabled = true;
    showStatus('');
    try {
      await clearLogs();
      readNumber++;
      entries = [];
      cleared = true;
      render();
      showHold('Cleared', '100%');
      showStatus(count === 1 ? '1 local diagnostic event cleared.' : `All ${count} local diagnostic events cleared.`);
      $('trace-empty').focus();
    } catch (error) {
      await refresh();
      clearBtn.disabled = false;
      showStatus(`Could not clear logs. ${error.message}`);
    }
  }

  function showEngine(engine) {
    $('pipeline-engine').textContent = { local: 'LOCAL AI', cloud: 'CLOUD AI', rules: 'AI OFF' }[engine] || 'AI CHECK';
    $('pipeline-text').textContent = engine === 'local' || engine === 'cloud'
      ? `Local rules check a page first, then ${ENGINE_NAMES[engine]}, then IntentLock decides.`
      : 'Local rules check a page, then IntentLock decides.';
    // With a cloud provider, checks do leave the device; only the log itself is sure to stay.
    if (engine === 'rules' || engine === 'local') $('empty-privacy').textContent = 'Nothing is sent off your device.';
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'DATA_DELETION_STARTED' || message?.type === 'DATA_DELETED') {
      entries = [];
      cleared = false;
      render();
    }
  });

  filterButtons.forEach((button) => button.addEventListener('click', () => {
    selectFilter(button.dataset.filter);
    render();
  }));

  copyBtn.addEventListener('click', async () => {
    const shown = visibleEntries();
    const text = exportLog(shown);
    const limited = shown.length > MAX_LOG_ENTRIES ? ` The newest ${MAX_LOG_ENTRIES} events are included.` : '';
    try {
      await navigator.clipboard.writeText(text);
      $('copy-log-label').textContent = 'Copied to clipboard';
      announce('Copied to clipboard');
      showStatus(limited.trim(), { say: false });
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => { $('copy-log-label').textContent = 'Copy log'; }, 1500);
    } catch {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `intentlock-diagnostics-${Date.now()}.txt`;
      link.click();
      URL.revokeObjectURL(url);
      showStatus(`Log downloaded as text file.${limited}`);
    }
  });

  let holding = false;
  bindHold(clearBtn, {
    onProgress: (progress) => {
      if (progress === 0) {
        holding = false;
        showHold('Hold to clear', '0%');
        return;
      }
      const percent = Math.round(progress * 100);
      showHold(`Holding… (${percent}%)`, `${percent}%`);
      const left = ((HOLD_MS * (1 - progress)) / 1000).toFixed(1);
      showStatus(`Clearing logs in ${left}s. Release or press Esc to cancel.`, { say: !holding });
      holding = true;
    },
    onCancel: () => showStatus('Clear cancelled. Local events were kept.'),
    onConfirmNeeded: (needed) => {
      showHold(needed ? 'Activate again to clear' : 'Hold to clear', '0%');
      showStatus(needed ? 'Activate again to clear the log.' : '');
    },
    onDone: clearLog,
  });
  $('show-all-events-btn').addEventListener('click', () => {
    selectFilter('all');
    render();
    filterButtons[0].focus();
  });

  try {
    await initializeStorageClient();
  } catch {
    showView('error');
    return;
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    // Reading the error log prunes and rewrites it, so a write that changes nothing must not cause another read.
    const changed = ['decisionTrace', 'errorLog'].some((key) => changes[key]
      && JSON.stringify(changes[key].oldValue) !== JSON.stringify(changes[key].newValue));
    if (changed) refresh();
  });
  readEngine().then(showEngine);
  refresh();
}

document.addEventListener('DOMContentLoaded', start);
