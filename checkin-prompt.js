// checkin-prompt.js — small non-blocking check-in card ("Still on task?") in a closed shadow root.
// Not the lock: it never covers the page, makes nothing inert and never traps focus.
// content.js supplies the nonce-free, id-bound answer callback.

(function exposeCheckinPrompt(root) {
  const HOST_ID = 'intentlock-checkin-host';
  const RESOLVED_MS = 2400;
  const EXIT_MS = 150;
  const KEYS = { 1: 'yes', 2: 'quick', 3: 'drifted' };
  // LOCK_WARNING_MS in worker/constants.js; a content script cannot import it.
  const WARNING_MS = 30_000;
  const URGENT_MS = 5000;

  // images/intentlock-icon-dark.svg, inline so that no web page can load (and detect) an extension image.
  const MARK = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" class="w-5 h-5 shrink-0" aria-hidden="true" viewBox="0 0 128 128" fill="none"><rect x="4" y="4" width="120" height="120" rx="22" fill="#000000" stroke="#333333" stroke-width="3"/><g stroke="#525252" stroke-width="2" stroke-linecap="square"><path d="M16 24V16H24"/><path d="M104 16H112V24"/><path d="M16 104V112H24"/><path d="M104 112H112V104"/></g><circle cx="64" cy="64" r="46" stroke="#333333" stroke-width="2"/><g stroke="#A3A3A3" stroke-width="2.5" stroke-linecap="square"><line x1="64" y1="12" x2="64" y2="18"/><line x1="64" y1="110" x2="64" y2="116"/><line x1="12" y1="64" x2="18" y2="64"/><line x1="110" y1="64" x2="116" y2="64"/></g><g stroke="#525252" stroke-width="2" stroke-linecap="square"><line x1="27" y1="27" x2="31" y2="31"/><line x1="101" y1="101" x2="97" y2="97"/><line x1="101" y1="27" x2="97" y2="31"/><line x1="27" y1="101" x2="31" y2="97"/></g><circle cx="64" cy="64" r="37" stroke="#737373" stroke-width="2" stroke-dasharray="20 8 5 8" stroke-linecap="butt"/><circle cx="90" cy="38" r="3.5" fill="#FFFFFF"/><circle cx="64" cy="64" r="27" stroke="#333333" stroke-width="5" stroke-dasharray="2 4"/><path d="M64 37 A27 27 0 1 1 37 64" stroke="#FFFFFF" stroke-width="5.5" stroke-linecap="butt"/><circle cx="64" cy="64" r="16" stroke="#525252" stroke-width="1.5" stroke-dasharray="3 4"/><line x1="44" y1="64" x2="84" y2="64" stroke="#525252" stroke-width="1.5"/><path d="M64 42L68.5 50H59.5L64 42Z" fill="#FF2A00"/><circle cx="64" cy="64" r="6.5" fill="#FF2A00"/><circle cx="64" cy="64" r="2.2" fill="#FFFFFF"/></svg>';

  const overlayApi = () => root.IntentLock?.interventionOverlay;

  function buildStyles() {
    return overlayApi()?.buildShadowStyles(`
      display: block !important;
      position: fixed !important;
      right: 16px !important;
      bottom: 16px !important;
      z-index: 2147483646 !important;`) || '';
  }

  const triage = (kind, key, icon, label, look, hint) => `
          <button id="intentlock-checkin-${kind}" data-answer="${kind}" data-component-type="button" data-component-variant="${key === 1 ? 'primary' : 'secondary'}" type="button" aria-keyshortcuts="${key}" class="w-full min-h-[44px] px-md py-sm ${look}">
            <span class="inline-flex items-center gap-xs"><i class="ph ${icon} text-[16px]" aria-hidden="true"></i><span data-role="label-${kind}">${label}</span></span>
            <span class="font-label text-label-sm ${hint}" aria-hidden="true">${key}</span>
          </button>`;

  const CARD = `
    <div class="h-sm w-full dither-dark-25 dither-drift border-b border-dark-outline-variant rounded-t-sm overflow-hidden shrink-0" aria-hidden="true"></div>
    <div class="p-lg flex flex-col gap-md min-h-0 overflow-y-auto">
      <div data-role="strip" class="flex items-center justify-between gap-sm pb-sm border-b border-dark-outline-variant" hidden>
        <div class="flex items-center gap-xs">${MARK}<span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Balanced</span></div>
        <div data-role="session" class="inline-flex items-center gap-xs px-sm py-xs bg-dark-surface-container-low border border-dark-outline-variant rounded-sm">
          <i class="ph ph-hourglass text-[12px] text-dark-on-surface-variant" aria-hidden="true"></i>
          <span data-role="session-text" class="font-label text-label-sm text-dark-on-surface-variant tabular-nums"></span>
        </div>
      </div>
      <div data-role="countdown" class="p-sm bg-dark-surface-container-low border border-dark-outline rounded-sm flex flex-col gap-xs" hidden>
        <div class="flex items-center justify-between gap-sm">
          <div class="inline-flex items-center gap-xs">
            <span class="signal-pulse inline-block w-2 h-2 bg-signal shrink-0" aria-hidden="true"></span>
            <span data-role="countdown-label" class="font-label text-label-sm text-dark-on-surface uppercase">Page locks in</span>
          </div>
          <span data-role="countdown-value" class="font-headline text-headline-md text-dark-on-surface tabular-nums"></span>
        </div>
        <div class="h-[4px] w-full bg-dark-surface border border-dark-outline-variant overflow-hidden" aria-hidden="true">
          <div data-role="countdown-bar" class="h-full bg-signal transition-all duration-state-change"></div>
        </div>
      </div>
      <header class="flex flex-col gap-xs">
        <div data-role="check-row" class="flex items-center justify-between">
          <div class="flex items-center gap-xs">${MARK}<span data-role="status" class="font-label text-label-sm text-dark-on-surface-variant uppercase">Check-in</span></div>
          <span data-role="timer" class="font-label text-label-sm text-dark-on-surface-variant tabular-nums"></span>
        </div>
        <h2 id="intentlock-checkin-title" class="font-headline text-headline-md text-dark-on-surface">Still on task?</h2>
        <p data-role="intent" class="intent font-headline text-body-md text-dark-on-surface break-words line-clamp-3"></p>
        <p id="intentlock-checkin-why" data-role="why" class="font-label text-label-sm text-dark-on-surface-variant break-words"></p>
        <p id="intentlock-checkin-warn" data-role="warn-sub" class="font-label text-label-sm text-dark-on-surface-variant" hidden>Answer me or leave the page and I won't lock it. Reloading doesn't restart the timer.</p>
      </header>
      <div data-role="warn-error" role="alert" class="p-sm bg-dark-surface border-2 border-signal rounded-sm flex items-center justify-between gap-sm" hidden>
        <div class="flex items-center gap-xs min-w-0">
          <span class="inline-block w-2 h-2 bg-signal shrink-0" aria-hidden="true"></span>
          <span class="font-label text-label-sm text-dark-on-surface">I couldn't save your answer.</span>
        </div>
        <button id="intentlock-checkin-retry" type="button" class="px-sm py-xs bg-dark-surface text-dark-on-surface border border-dark-outline rounded-sm font-label text-label-sm shrink-0 hover:bg-dark-surface-container-low">Retry</button>
      </div>
      <div data-role="saving" role="status" class="p-sm bg-dark-surface-container-low border border-dark-outline-variant rounded-sm flex items-center gap-xs" hidden>
        <i class="ph ph-spinner text-[14px] text-dark-on-surface shrink-0" aria-hidden="true"></i>
        <span class="font-label text-label-sm text-dark-on-surface">Saving answer...</span>
      </div>
      <div data-role="body" class="flex flex-col gap-md">
        <input id="intentlock-checkin-reason" type="text" maxlength="200" autocomplete="off" aria-label="Optional: why is this for your task?" placeholder="Optional: why is this for your task?" class="min-h-[40px] w-full px-sm py-xs bg-dark-surface-container-low text-dark-on-surface placeholder:text-dark-on-surface-variant border border-dark-outline-variant rounded-sm font-body text-body-md focus:outline-none focus-visible:ring-2 focus-visible:ring-dark-outline focus:border-dark-outline">
        <div class="flex flex-col gap-xs">${
  triage('yes', 1, 'ph-check', 'Yes, this is for my task', 'bg-dark-primary text-dark-on-primary border border-dark-outline rounded-sm font-label text-label-lg text-left flex items-center justify-between transition-opacity duration-state-change hover:opacity-85 disabled:opacity-40', 'opacity-70')
}${
  triage('quick', 2, 'ph-clock', 'Just a quick check (5 min)', 'bg-dark-surface text-dark-on-surface border border-dark-outline rounded-sm font-label text-label-lg text-left flex items-center justify-between transition-colors duration-state-change hover:bg-dark-surface-container-low disabled:opacity-40', 'text-dark-on-surface-variant')
}${
  triage('drifted', 3, 'ph-arrow-u-up-left', 'I drifted, go back', 'bg-dark-surface text-dark-on-surface border border-dark-outline-variant rounded-sm font-label text-label-lg text-left flex items-center justify-between transition-colors duration-state-change hover:border-dark-outline hover:bg-dark-surface-container-low disabled:opacity-40', 'text-dark-on-surface-variant')
}
        </div>
        <p data-role="error" role="alert" class="error font-label text-label-sm text-signal break-words empty:hidden"></p>
        <footer class="pt-xs flex items-center justify-between">
          <button id="intentlock-checkin-close" data-answer="close" type="button" class="inline-flex items-center gap-xs font-label text-label-sm text-dark-on-surface-variant underline underline-offset-4 hover:text-dark-on-surface"><i class="ph ph-x text-[14px]" aria-hidden="true"></i><span>Close this tab</span></button>
          <span data-role="still" class="font-label text-label-sm text-dark-on-surface-variant uppercase" hidden>Still mode</span>
        </footer>
      </div>
      <div data-role="resolved" role="status" class="flex flex-col gap-sm pt-sm border-t border-dark-outline-variant" hidden>
        <p data-role="resolved-text" class="font-body text-body-md text-dark-on-surface break-words"></p>
      </div>
    </div>`;

  // What each answer did. "close" has no text: its tab is gone.
  const RESOLVED = {
    yes: { status: 'Aligned', title: 'Intent confirmed', why: "I won't ask about it again this session.", text: 'Check-in logged' },
    quick: { status: 'Grace 05:00', title: 'Take your five minutes', why: "I'll stay quiet until then.", text: "I'll check back after 5 minutes" },
    drifted: { status: 'Redirected', title: 'Back to your goal', why: "Good catch. Let's pick it up again.", text: 'Drift logged' },
  };

  // shadowMode 'open' exists only so browser tests can audit the card's real styles.
  function createCheckinPrompt({ onAnswer, shadowMode = 'closed' } = {}) {
    let host = null;
    let card = null;
    let state = null;
    let busy = false;
    let resolved = false;
    let hideTimer = null;
    let ticker = null;
    let lastAnswer = null;
    const els = {};

    function ensureHost() {
      if (host) return;
      host = document.createElement('div');
      host.id = HOST_ID;
      const shadow = host.attachShadow({ mode: shadowMode === 'open' ? 'open' : 'closed' });
      overlayApi()?.registerOverlayFonts(document);
      const style = document.createElement('style');
      style.textContent = buildStyles();
      const frame = document.createElement('div');
      // Without .dark, as in the design: the buttons' lip stays black on this card.
      frame.className = 'il-root font-body antialiased';
      els.frame = frame;
      card = document.createElement('div');
      card.id = 'intentlock-checkin-card';
      card.className = 'card spring-enter w-[360px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-32px)] bg-dark-surface text-dark-on-surface border border-dark-outline rounded-sm flex flex-col shadow-xl';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'false');
      card.setAttribute('aria-labelledby', 'intentlock-checkin-title');
      card.setAttribute('aria-describedby', 'intentlock-checkin-why intentlock-checkin-warn');
      card.tabIndex = -1;
      card.innerHTML = CARD;
      for (const name of ['status', 'timer', 'intent', 'why', 'body', 'error', 'resolved', 'resolved-text',
        'strip', 'session', 'session-text', 'countdown', 'countdown-label', 'countdown-value', 'countdown-bar',
        'check-row', 'warn-sub', 'warn-error', 'saving', 'still']) {
        els[name] = card.querySelector(`[data-role="${name}"]`);
      }
      els.title = card.querySelector('#intentlock-checkin-title');
      els.drifted = card.querySelector('[data-role="label-drifted"]');
      els.reason = card.querySelector('#intentlock-checkin-reason');
      els.buttons = Array.from(card.querySelectorAll('button'));
      for (const button of card.querySelectorAll('[data-answer]')) {
        button.addEventListener('click', () => answer(button.getAttribute('data-answer')));
      }
      card.querySelector('#intentlock-checkin-retry').addEventListener('click', () => {
        if (lastAnswer) answer(lastAnswer.kind, lastAnswer.reason);
      });
      els.reason.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) answer('yes');
      });
      // What is typed here must not reach the page's own shortcuts.
      for (const type of ['keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'change', 'paste']) {
        els.reason.addEventListener(type, (event) => {
          if (event.key !== 'Escape') event.stopPropagation();
        });
      }
      frame.appendChild(card);
      shadow.append(style, frame);
    }

    function isTypingTarget(node) {
      if (!node?.tagName) return false;
      // A custom element can hide a text field in a closed shadow root, so leave its keys alone.
      return node.tagName.includes('-') || node.isContentEditable
        || Boolean(node.closest?.('input, textarea, select, iframe, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]'));
    }

    // The page keeps its keyboard: a digit answers only when nobody is typing and no one else used the key.
    function onKeyDown(event) {
      if (!state || resolved) return;
      if (event.key === 'Escape') {
        // A warning stays until it is answered: hiding it would make the lock a surprise.
        if (state.lockAt) return;
        const inside = event.target === host;
        if (!inside && isTypingTarget(event.composedPath?.()[0] || event.target)) return;
        if (inside) event.preventDefault();
        hide();
        return;
      }
      const kind = KEYS[event.key];
      // Page scripts can dispatch key events; only a real key press may answer.
      if (!kind || event.isTrusted === false || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || document.designMode === 'on') return;
      if (event.target !== host && (isTypingTarget(event.composedPath?.()[0] || event.target) || isTypingTarget(document.activeElement))) return;
      event.preventDefault();
      answer(kind);
    }

    function setBusy(value) {
      busy = value;
      for (const button of els.buttons || []) button.disabled = value;
      if (els.reason) els.reason.disabled = value;
      card?.setAttribute('aria-busy', String(value));
      if (els.saving) els.saving.hidden = !(value && state?.lockAt);
    }

    function answer(kind, again) {
      if (busy || resolved || !state) return;
      const { id } = state;
      setBusy(true);
      els.error.textContent = '';
      els['warn-error'].hidden = true;
      const reason = again ?? (kind === 'yes' ? els.reason.value.trim().slice(0, 200) : '');
      lastAnswer = { kind, reason };
      Promise.resolve(typeof onAnswer === 'function' ? onAnswer({ id, answer: kind, reason }) : null)
        .then(() => {
          if (state?.id === id) resolve(kind, reason);
        })
        .catch((error) => {
          if (state?.id !== id) return;
          setBusy(false);
          if (state.lockAt) els['warn-error'].hidden = false;
          else els.error.textContent = error?.message || 'Unable to send your answer.';
        });
    }

    function resolve(kind, reason) {
      const text = RESOLVED[kind];
      if (!text) { hide(); return; }
      resolved = true;
      els.status.textContent = text.status;
      els.title.textContent = text.title;
      els.why.textContent = text.why;
      els.body.hidden = true;
      for (const name of ['countdown', 'session', 'warn-sub', 'saving']) els[name].hidden = true;
      els.resolved.hidden = false;
      els.resolved.classList.add('disclosure-enter');
      els['resolved-text'].textContent = `${text.text}${reason ? ` (“${reason}”)` : ''}.`;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, RESOLVED_MS);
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
      if (pageOwnsFocus() || document.activeElement === host) return;
      card.focus({ preventScroll: true });
    }

    // Nothing here is a live region: a screen reader is not told every second.
    function tickCountdown() {
      const remaining = Math.max(0, state.lockAt - Date.now());
      const urgent = remaining <= URGENT_MS;
      els['countdown-label'].textContent = urgent ? 'Locking in' : 'Page locks in';
      els['countdown-value'].textContent = overlayApi()?.formatClock(Math.ceil(remaining / 1000) * 1000) || '';
      els['countdown-bar'].style.width = `${Math.min(100, Math.round((remaining / WARNING_MS) * 100))}%`;
      for (const name of ['border', 'border-dark-outline']) els.countdown.classList.toggle(name, !urgent);
      for (const name of ['border-2', 'border-signal']) els.countdown.classList.toggle(name, urgent);
    }

    function tick() {
      if (!state) return;
      const left = overlayApi()?.budgetLeftMs(state.session) ?? null;
      const clock = left === null ? '' : overlayApi().formatClock(left);
      els.timer.hidden = left === null;
      els.timer.textContent = left === null ? '' : `${left < 0 ? '+' : ''}${clock}`;
      if (!state.lockAt || resolved) return;
      els.session.hidden = left === null;
      els['session-text'].textContent = left === null ? '' : `Session ${clock} ${left < 0 ? 'over' : 'left'}`;
      tickCountdown();
    }

    function syncStill() {
      if (!els.frame) return;
      overlayApi()?.syncSafeMode(els.frame);
      els.still.hidden = !(state?.lockAt && els.frame.getAttribute('data-reduce-dither') === 'true');
    }

    function setSession(session) {
      if (!state) return;
      state.session = session;
      tick();
    }

    function show({ id, intent = '', why = '', session = null, lockAt = null } = {}) {
      ensureHost();
      state = { id, session, lockAt: Number.isFinite(lockAt) ? lockAt : null };
      resolved = false;
      els.status.textContent = 'Check-in';
      els.title.textContent = 'Still on task?';
      els.intent.textContent = intent ? `“${intent}”` : 'No active session intent.';
      els.why.textContent = why;
      const warning = Boolean(state.lockAt);
      for (const name of ['strip', 'countdown', 'warn-sub']) els[name].hidden = !warning;
      els['check-row'].hidden = warning;
      els['warn-error'].hidden = true;
      lastAnswer = null;
      els.drifted.textContent = driftedLabel();
      els.reason.value = '';
      els.error.textContent = '';
      els.body.hidden = false;
      els.resolved.hidden = true;
      card.classList.remove('surface-exit');
      setBusy(false);
      tick();
      clearInterval(ticker);
      ticker = setInterval(tick, warning ? 250 : 1000);
      clearTimeout(hideTimer);
      syncStill();
      host.style.removeProperty('display');
      if (!host.isConnected) document.documentElement.appendChild(host);
      document.addEventListener('keydown', onKeyDown);
      // Do not focus "Yes". Enter or Space on that button would record alignment.
      // The card itself affirms nothing; Tab still reaches the answers.
      focusCardIfPageHasNone();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (state) focusCardIfPageHasNone();
        });
      }
    }

    function hide() {
      if (!state) return;
      state = null;
      clearInterval(ticker);
      document.removeEventListener('keydown', onKeyDown);
      clearTimeout(hideTimer);
      const gone = () => { if (!state) host.remove(); };
      if (els.frame.getAttribute('data-reduce-dither') === 'true' || !overlayApi()
        || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        gone();
        return;
      }
      card.classList.add('surface-exit');
      hideTimer = setTimeout(gone, EXIT_MS);
    }

    function isVisible() {
      return Boolean(host?.isConnected && state);
    }

    return { show, hide, isVisible, setSession, syncSafeMode: syncStill };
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
