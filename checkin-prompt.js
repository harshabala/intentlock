// checkin-prompt.js — small non-blocking check-in card ("Still on task?") in a closed shadow root.
// Not the lock: it never covers the page, makes nothing inert and never traps focus.
// content.js supplies the nonce-free, id-bound answer callback.

(function exposeCheckinPrompt(root) {
  const HOST_ID = 'intentlock-checkin-host';

  function buildStyles() {
    const { tokens, icons } = root.IntentLock?.design || { tokens: '', icons: '' };
    return `
    :host {
      all: initial;
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483646;
      ${tokens}
      /* Only the registered names: the host page may have its own "IBM Plex Mono". */
      --font-mono: "IntentLock Plex Mono", ui-monospace, "SF Mono", monospace;
      --font-serif: "IntentLock Source Serif", "Iowan Old Style", Palatino, Georgia, serif;
      --font-statement: "IntentLock Source Serif Display", "Iowan Old Style", Palatino, Georgia, serif;
      color: var(--fg, #fff);
      font: 400 var(--text-body, 14px) / 1.5 var(--font-mono, ui-monospace, monospace);
      -webkit-font-smoothing: antialiased;
    }
    ${icons}
    *, *::before, *::after { box-sizing: border-box; }
    .card {
      width: min(368px, calc(100vw - 32px));
      padding: 20px 20px 16px;
      background: var(--bg, #000);
      color: var(--fg, #fff);
      border-radius: var(--corner-radius, 2px);
      box-shadow: 0 0 0 1px var(--line, #3a3a3a), 0 16px 48px rgb(0 0 0 / 0.4);
      opacity: 0;
      transform: translateY(16px);
      transition: opacity var(--press, 120ms) ease-out, transform var(--hover, 160ms) ease-out;
    }
    .card.is-in {
      opacity: 1;
      transform: none;
      transition: opacity var(--hover, 160ms) ease-out, transform var(--enter, 280ms) var(--ease-out, ease-out);
    }
    h2, p { margin: 0; font-weight: 400; }
    h2 { font-size: inherit; color: var(--muted, #a8a8a8); }
    .intent {
      margin-top: 4px;
      padding-bottom: 0.14em;
      font: italic 400 24px / 1.2 var(--font-statement, Georgia, serif);
      overflow-wrap: anywhere;
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
    }
    .line { height: 3px; margin: 10px 0 12px; background: var(--fg, #fff); }
    .why { font-size: var(--text-small, 12px); color: var(--muted, #a8a8a8); }
    .actions { display: flex; flex-direction: column; margin: 10px -12px 0; }
    button {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 44px;
      padding: 0 12px;
      border: 0;
      border-radius: var(--corner-radius, 2px);
      background: transparent;
      color: var(--fg, #fff);
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition: background-color var(--hover, 160ms) ease-out, transform var(--press, 120ms) var(--ease-out, ease-out);
    }
    button:active:not(:disabled) { transform: scale(0.98); }
    @media (hover: hover) {
      button:hover:not(:disabled) { background: var(--surface, #161616); }
    }
    :focus-visible { outline: 2px solid var(--fg, #fff); outline-offset: -2px; }
    .card:focus-visible { outline-color: transparent; } /* it only holds focus; Tab moves to the answers */
    button:disabled { opacity: 0.5; cursor: default; }
    input {
      width: 100%; min-height: 44px; margin-top: 8px; padding: 0;
      border: 0; border-bottom: 1px solid var(--field-line, #8a8a8a); border-radius: 0;
      background: transparent; color: var(--fg, #fff); font: inherit; font-size: var(--text-small, 12px);
    }
    input:focus-visible { outline-color: transparent; border-color: var(--fg, #fff); box-shadow: 0 2px 0 var(--fg, #fff); }
    input::placeholder { color: var(--muted, #a8a8a8); opacity: 1; }
    .error:not(:empty) { margin-top: 10px; }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition: none !important; animation: none !important; }
    }
    `;
  }

  // shadowMode 'open' exists only so browser tests can audit the card's real styles.
  function createCheckinPrompt({ onAnswer, shadowMode = 'closed' } = {}) {
    let host = null;
    let shadow = null;
    let card = null;
    let state = null;
    let busy = false;
    let hideTimer = null;
    const els = {};

    function ensureHost() {
      if (host) return;
      host = document.createElement('div');
      host.id = HOST_ID;
      shadow = host.attachShadow({ mode: shadowMode === 'open' ? 'open' : 'closed' });
      if (globalThis.IntentLock?.interventionOverlay?.registerOverlayFonts) {
        globalThis.IntentLock.interventionOverlay.registerOverlayFonts(document);
      }
      const style = document.createElement('style');
      style.textContent = buildStyles();
      card = document.createElement('div');
      card.className = 'card';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'false');
      card.setAttribute('aria-labelledby', 'intentlock-checkin-title');
      card.setAttribute('aria-describedby', 'intentlock-checkin-why');
      card.tabIndex = -1;
      const row = (kind, icon, label) => `
          <button type="button" id="intentlock-checkin-${kind}" data-answer="${kind}"><i class="ph ph-${icon}" aria-hidden="true"></i><span>${label}</span></button>`;
      card.innerHTML = `
        <h2 id="intentlock-checkin-title">Still on task?</h2>
        <p class="intent" data-role="intent"></p>
        <div class="line"></div>
        <p class="why" id="intentlock-checkin-why" data-role="why"></p>
        <div class="actions">${row('yes', 'check', 'Yes, this is for my task')}${row('quick', 'timer', 'Just a quick check (5 minutes)')}${row('drifted', 'arrow-u-up-left', 'I drifted, go back')}${row('close', 'x', 'Close this tab')}
        </div>
        <input type="text" maxlength="200" aria-label="Optional: why this is for your task" placeholder="Optional: why it is for your task">
        <p class="error" role="alert" aria-live="polite" data-role="error"></p>`;
      els.intent = card.querySelector('[data-role="intent"]');
      els.why = card.querySelector('[data-role="why"]');
      els.error = card.querySelector('[data-role="error"]');
      els.reason = card.querySelector('input');
      els.drifted = card.querySelector('#intentlock-checkin-drifted span');
      els.buttons = Array.from(card.querySelectorAll('button'));
      for (const button of els.buttons) {
        button.addEventListener('click', () => answer(button.dataset.answer));
      }
      card.addEventListener('keydown', onKeyDown);
      els.reason.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') answer('yes');
      });
      shadow.append(style, card);
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        hide();
      }
    }

    function setBusy(value) {
      busy = value;
      for (const button of els.buttons || []) button.disabled = value;
    }

    function answer(kind) {
      if (busy || !state) return;
      setBusy(true);
      els.error.textContent = '';
      const reason = kind === 'yes' ? els.reason.value.trim().slice(0, 200) : '';
      Promise.resolve(typeof onAnswer === 'function' ? onAnswer({ id: state.id, answer: kind, reason }) : null)
        .catch((error) => {
          els.error.textContent = error?.message || 'Unable to send your answer.';
          setBusy(false);
        });
    }

    // CHECKIN_GRACE_MS in checkin-controller.js grants 5 minutes. The label names that grant.
    // history.length is 1 when this page is the only entry, so there is nowhere to go back.
    function driftedLabel() {
      const length = globalThis.history?.length;
      return length > 1 ? 'I drifted, go back' : 'I drifted, close this tab';
    }

    function pageOwnsFocus() {
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) return false;
      if (host && (active === host || host.contains(active))) return false;
      return true;
    }

    function focusCardIfPageHasNone() {
      if (pageOwnsFocus()) return;
      card.focus();
    }

    function show({ id, intent = '', why = '' } = {}) {
      ensureHost();
      state = { id };
      els.intent.textContent = intent || 'No active session intent.';
      els.why.textContent = why;
      els.drifted.textContent = driftedLabel();
      els.reason.value = '';
      els.error.textContent = '';
      setBusy(false);
      clearTimeout(hideTimer);
      if (!host.isConnected) document.documentElement.appendChild(host);
      host.style.removeProperty('display');
      card.classList.remove('is-in');
      const enter = () => card.classList.add('is-in');
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(enter));
      else enter();
      // Do not focus "Yes". Enter or Space on that button would record alignment.
      // The card itself affirms nothing; Tab still reaches the answers.
      document.addEventListener('keydown', onKeyDown);
      focusCardIfPageHasNone();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (state) focusCardIfPageHasNone();
        });
      }
    }

    function hide() {
      state = null;
      document.removeEventListener('keydown', onKeyDown);
      if (!host) return;
      const gone = () => host.style.setProperty('display', 'none', 'important');
      card.classList.remove('is-in');
      clearTimeout(hideTimer);
      if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) gone();
      else hideTimer = setTimeout(gone, 180);
    }

    function isVisible() {
      return Boolean(host && state && host.style.display !== 'none');
    }

    return { show, hide, isVisible };
  }

  if (!('IntentLock' in root)) {
    Object.defineProperty(root, 'IntentLock', { configurable: true, enumerable: true, value: {}, writable: true });
  }
  const namespace = root.IntentLock;
  if ('checkinPrompt' in namespace) throw new Error('IntentLock.checkinPrompt is already defined');
  Object.defineProperty(namespace, 'checkinPrompt', {
    configurable: false, enumerable: true, writable: false, value: { buildStyles, createCheckinPrompt },
  });
}(globalThis));
