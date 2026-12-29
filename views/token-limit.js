// Shown while the cloud provider refuses checks. The rules keep working, so nothing here blocks the session.
import { activeElapsedMs, isSessionPaused } from '../session-metrics.js';
import { cloneTemplate, formatClock, isModalOpen, setText } from '../ui.js';
import { guardStorageContinuation } from '../storage-client.js';
import { isWaiting } from './session-parts.js';

const MIN = 60_000;

export function sessionStatus(session, now = Date.now()) {
  if (!session?.isActive) return 'No session';
  const elapsed = activeElapsedMs(session, now);
  const state = isSessionPaused(session) ? 'Paused' : isWaiting(session) ? 'Waiting' : 'Active';
  if (!session.timeBudget) return `${state} · ${formatClock(elapsed)}`;
  const left = session.timeBudget * MIN - elapsed;
  return `${state} · ${formatClock(Math.abs(left))} ${left >= 0 ? 'left' : 'over'}`;
}

export function resetLabel(backoffUntil, now = Date.now()) {
  if (!Number.isFinite(backoffUntil) || backoffUntil <= 0) return 'Unknown';
  const left = backoffUntil - now;
  if (left <= 0) return 'Now';
  if (left < MIN) return `In ${Math.ceil(left / 1000)} sec`;
  const minutes = Math.ceil(left / MIN);
  if (minutes < 60) return `In ${minutes} min`;
  const rest = minutes % 60;
  return `In ${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** data: { session, engine?, onContinue? }. `engine` is a GET_ENGINE_STATUS reply; it is requested when missing. */
export function render(ctx, { session: given, engine: known, onContinue } = {}) {
  const el = cloneTemplate('view-token-limit');
  const switchLink = el.querySelector('#switch-local-btn');
  let session = given;
  let backoffUntil = null;
  let gone = false;

  function tick() {
    setText(el, '#token-session', sessionStatus(session));
    setText(el, '#token-reset', resetLabel(backoffUntil));
  }

  function showLocal(on) {
    el.querySelector('#local-switch-banner').hidden = !on;
    const badge = el.querySelector('#token-status-badge');
    badge.classList.toggle('border-signal', !on);
    badge.classList.toggle('border-light-outline', on);
    const dot = el.querySelector('#token-status-dot');
    dot.classList.toggle('bg-signal', !on);
    dot.classList.toggle('bg-light-primary', on);
    setText(el, '#token-status-text', on ? 'Local mode active' : 'AI rate limit');
    switchLink.hidden = on;
  }

  function showEngine(engine) {
    if (gone || engine?.status === 'error' || !engine) return;
    backoffUntil = engine.backoffUntil ?? null;
    if (engine.providerLabel && engine.engine !== 'local') setText(el, '#token-provider', engine.providerLabel);
    const used = engine.tokensUsed ?? session?.tokensUsed;
    el.querySelector('#token-usage-row').hidden = !(used > 0);
    el.querySelector('#token-unknown').hidden = used > 0;
    if (used > 0) setText(el, '#token-usage', used.toLocaleString('en-US'));
    showLocal(engine.engine === 'local');
    tick();
  }

  function loadEngine() {
    chrome.runtime.sendMessage({ type: 'GET_ENGINE_STATUS' }, guardStorageContinuation((reply) => {
      void chrome.runtime.lastError;
      showEngine(reply);
    }));
  }

  function onStorage(changes, area) {
    if (gone || area !== 'local') return;
    if (changes.activeSession) { session = changes.activeSession.newValue; tick(); }
    if (changes.llmProviderConfig || changes.llmBackoffUntil) loadEngine();
  }

  function onKeydown(event) {
    if (event.key?.toLowerCase() !== 'l' || event.metaKey || event.ctrlKey || event.altKey || isModalOpen()) return;
    if (event.target?.closest?.('input, textarea, select') || switchLink.hidden) return;
    switchLink.click();
  }

  function backToSession(event) {
    if (!onContinue) return; // the link itself reloads the session page
    event.preventDefault();
    onContinue();
  }

  el.querySelector('#token-continue').addEventListener('click', backToSession);
  el.querySelector('#local-open-session').addEventListener('click', backToSession);
  document.addEventListener('keydown', onKeydown);
  chrome.storage.onChanged.addListener(onStorage);
  if (known) showEngine(known);
  else loadEngine();
  tick();
  const timer = setInterval(tick, 1000);

  return {
    el,
    destroy() {
      gone = true;
      clearInterval(timer);
      document.removeEventListener('keydown', onKeydown);
      chrome.storage.onChanged.removeListener?.(onStorage);
    },
  };
}
