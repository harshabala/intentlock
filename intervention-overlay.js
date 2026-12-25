// intervention-overlay.js — In-page shadow-DOM intervention UI
// The host contract is INTERVENTION_TRANSITION; content.js supplies the nonce-bound sender.

(function exposeInterventionOverlay(root) {
  const DRIFT_COPY = 'You are drifting from your intent.';
  const TIME_BUDGET_COPY = 'Time budget exceeded.';
  const CONTINUE_HINT_ID = 'intentlock-continue-hint';

  // What each way out actually does, so the choice is informed.
  const DRIFT_EXPLANATION = 'Continue anyway allows this site for 5 minutes. '
    + 'Tick "related" to allow it for the rest of this session. Your time budget runs separately.';
  const BUDGET_EXPLANATION = 'Your time budget has run out. Continuing does not add time; '
    + 'end the session when you are done.';

  function lockExplanation(reason) {
    return reason === TIME_BUDGET_COPY ? BUDGET_EXPLANATION : DRIFT_EXPLANATION;
  }

  function lockHeading(reason) {
    return reason === TIME_BUDGET_COPY ? TIME_BUDGET_COPY : DRIFT_COPY;
  }

  // Chrome ignores @font-face inside shadow trees, so the packaged fonts are
  // registered on the document under IntentLock-only family names that cannot
  // clash with the host page's own fonts.
  const OVERLAY_FONTS = [
    { family: 'IntentLock Plex Mono', file: 'fonts/IBMPlexMono-Regular.woff2', style: 'normal' },
    { family: 'IntentLock Plex Mono', file: 'fonts/IBMPlexMono-Medium.woff2', style: 'normal', weight: '500' },
    { family: 'IntentLock Source Serif', file: 'fonts/SourceSerif4-Regular.woff2', style: 'normal' },
    { family: 'IntentLock Source Serif', file: 'fonts/SourceSerif4-Italic.woff2', style: 'italic' },
    { family: 'IntentLock Source Serif Display', file: 'fonts/SourceSerif4Display-Italic.woff2', style: 'italic' },
  ];
  let fontsRegistered = false;

  function registerOverlayFonts(doc = globalThis.document) {
    const FontFaceCtor = doc?.defaultView?.FontFace || globalThis.FontFace;
    if (fontsRegistered || typeof FontFaceCtor !== 'function' || !doc?.fonts?.add) return false;
    fontsRegistered = true;
    for (const font of OVERLAY_FONTS) {
      const face = new FontFaceCtor(font.family, `url("${chrome.runtime.getURL(font.file)}") format("woff2")`, {
        style: font.style, weight: font.weight || '400', display: 'swap',
      });
      doc.fonts.add(face);
      // A page CSP that blocks extension fonts leaves the system fallbacks in place.
      face.load().catch(() => {});
    }
    return true;
  }

  // overlay-design.js loads first and carries the tokens and Phosphor icons. Without it the lock still locks:
  // CSS falls back to the initial values and the buttons keep their words.
  function design() {
    return root.IntentLock?.design || { tokens: '', icons: '' };
  }

  function statementSize(text) {
    const length = String(text || '').trim().length;
    if (length <= 44) return 'l';
    return length <= 110 ? 'm' : 's';
  }

  function icon(name) {
    const el = document.createElement('i');
    el.className = `ph ph-${name}`;
    el.setAttribute('aria-hidden', 'true');
    return el;
  }

  function buttonWithIcon(label, iconName, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    const text = document.createElement('span');
    text.textContent = label;
    button.append(icon(iconName), text);
    return button;
  }

  function buildOverlayStyles() {
    return `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      ${design().tokens}
      /* Only the registered names: the host page may have its own "IBM Plex Mono". */
      --font-mono: "IntentLock Plex Mono", ui-monospace, "SF Mono", monospace;
      --font-serif: "IntentLock Source Serif", "Iowan Old Style", Palatino, Georgia, serif;
      --font-statement: "IntentLock Source Serif Display", "Iowan Old Style", Palatino, Georgia, serif;
      --seam: 42vh;
      color: var(--fg, #fff);
      font: var(--regular) var(--text-body, 14px) / 1.6 var(--font-mono);
      -webkit-font-smoothing: antialiased;
    }
    ${design().icons}
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    /* Two panels close over the page and meet at the line. */
    .shutter {
      position: absolute;
      left: 0;
      right: 0;
      background: var(--bg, #000);
      transition: transform var(--hover, 160ms) var(--ease-in-out, ease-in-out);
    }
    .shutter-top { top: 0; height: var(--seam); transform: translateY(-101%); }
    .shutter-bottom { top: var(--seam); bottom: 0; transform: translateY(101%); }
    .is-in > .shutter {
      transform: none;
      transition-duration: var(--enter, 280ms);
      transition-timing-function: var(--ease-out, ease-out);
    }

    .panel {
      position: absolute;
      inset: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      opacity: 0;
      transition: opacity var(--press, 120ms) ease-out;
    }
    .is-in > .panel {
      opacity: 1;
      transition: opacity var(--move, 220ms) ease-out 200ms;
    }
    .above, .below, .line { width: min(760px, 100% - 48px); margin: 0 auto; }
    .above {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: 14px;
      min-height: calc(var(--seam) - 3px);
      padding: 48px 0 22px;
    }
    .below { padding: 28px 0 40px; }
    .line {
      height: 3px;
      background: var(--fg, #fff);
      transform: scaleX(0);
      transition: transform var(--press, 120ms) ease-out;
    }
    .is-in .line {
      transform: none;
      transition: transform var(--morph, 420ms) var(--ease-in-out, ease-in-out) 160ms;
    }

    h1, p { margin: 0; font-weight: 400; }
    h1 { font: 400 var(--text-title, 22px) / 1.3 var(--font-serif); color: var(--fg, #fff); }
    .intent-quote {
      color: var(--fg, #fff);
      font-family: var(--font-statement);
      font-size: var(--statement-l, 56px);
      font-style: italic;
      font-synthesis: none;
      letter-spacing: -0.015em;
      line-height: 1.08;
      overflow-wrap: anywhere;
      text-wrap: balance;
    }
    .intent-quote[data-size="m"] { font-size: var(--statement-m, 40px); line-height: 1.14; }
    .intent-quote[data-size="s"] { font-size: var(--statement-s, 28px); line-height: 1.24; }
    .reason { color: var(--muted, #a8a8a8); margin-bottom: 20px; }
    .hint { max-width: 66ch; color: var(--muted, #a8a8a8); font-size: var(--text-small, 12px); margin-top: 24px; }
    label { display: block; color: var(--fg, #fff); }
    textarea {
      display: block;
      width: 100%;
      min-height: 76px;
      margin: 8px 0 4px;
      padding: 12px;
      border: 1px solid var(--field-line, #8a8a8a);
      border-radius: var(--corner-radius, 2px);
      background: var(--bg, #000);
      color: var(--fg, #fff);
      font: inherit;
      field-sizing: content;
      max-height: 30vh;
      resize: none;
    }
    textarea::placeholder { color: var(--muted, #a8a8a8); opacity: 1; }
    textarea[aria-invalid="true"] { border-color: var(--fg, #fff); }
    :focus-visible { outline: 2px solid var(--fg, #fff); outline-offset: 3px; }
    textarea:focus-visible { border-color: var(--fg, #fff); outline-offset: 1px; }

    .related-row {
      display: flex;
      align-items: center;
      gap: 12px;
      min-height: 44px;
      width: fit-content;
      cursor: pointer;
    }
    .related-row input {
      width: 18px;
      height: 18px;
      margin: 0;
      accent-color: var(--fg, #fff);
      cursor: pointer;
    }
    .error { color: var(--fg, #fff); margin-top: 4px; }
    .error:empty { display: none; }

    button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      min-height: 44px;
      padding: 0 18px;
      border: 1px solid transparent;
      border-radius: var(--corner-radius, 2px);
      background: transparent;
      color: var(--fg, #fff);
      font: var(--medium, 500) var(--text-body, 14px) / 1.2 var(--font-mono);
      cursor: pointer;
      transition: background-color var(--hover, 160ms) ease-out, border-color var(--hover, 160ms) ease-out,
        transform var(--press, 120ms) var(--ease-out, ease-out);
    }
    button:active:not(:disabled) { transform: scale(0.97); }
    button:disabled { opacity: 0.45; cursor: default; }
    .btn--primary { background: var(--fg, #fff); color: var(--bg, #000); }
    .btn--ghost { border-color: var(--field-line, #8a8a8a); }
    @media (hover: hover) {
      .btn--primary:hover:not(:disabled) { background: #dcdcdc; }
      .btn--ghost:hover:not(:disabled) { border-color: var(--fg, #fff); background: var(--surface, #161616); }
      .end-session-btn:hover { text-decoration-color: var(--fg, #fff); }
    }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; }
    .end-session-btn {
      margin-left: auto;
      padding: 0;
      font-weight: 400;
      text-decoration: underline;
      text-decoration-color: var(--field-line, #8a8a8a);
      text-underline-offset: 0.2em;
    }

    .confirm-overlay {
      position: absolute;
      inset: 0;
      z-index: 2;
      display: grid;
      place-items: center;
      padding: 24px;
      background: rgb(0 0 0 / 0.72);
      animation: overlayEnter 160ms ease-out;
    }
    .confirm-dialog {
      width: min(420px, 100%);
      padding: 28px;
      border-radius: var(--corner-radius, 2px);
      background: var(--surface, #161616);
      box-shadow: 0 0 0 1px var(--line, #3a3a3a);
      animation: dialogEnter var(--move, 220ms) var(--ease-out, ease-out);
    }
    .confirm-dialog h3 { margin: 0; font: 400 var(--text-title, 22px) / 1.3 var(--font-serif); }
    .confirm-dialog p { margin: 8px 0 24px; color: var(--muted, #a8a8a8); }
    .confirm-actions { display: flex; justify-content: flex-end; gap: 12px; }
    @keyframes overlayEnter { from { opacity: 0; } }
    @keyframes dialogEnter { from { transform: translateY(8px) scale(0.98); } }

    @media (max-width: 640px) {
      :host { --statement-l: 38px; --statement-m: 32px; --statement-s: 24px; --seam: 34vh; }
      .actions button { flex: 1 1 100%; }
      .end-session-btn { margin: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; }
    }
    `;
  }

  function createInterventionOverlay({ onOverride, onEndSession, onCloseTab } = {}) {
    let host = null;
    let shadow = null;
    let stageEl = null;
    let panelEl = null;
    let reflectionInput = null;
    let markRelatedInput = null;
    let errorText = null;
    let overrideBtn = null;
    let dismissBtn = null;
    let endBtn = null;
    let currentState = null;
    let hostObserver = null;
    let lockedVisible = false;
    let currentReason = DRIFT_COPY;
    let currentIntent = '';
    let repairing = false;
    let previousFocus = null;
    let inertNodes = [];
    let previousOverflow = '';
    let transitionInFlight = false;
    let rootVisibilitySnapshot = null;
    let hideFinishTimer = null;
    let endConfirm = null;
    let endConfirmToken = 0;

    function enforceDocumentRootVisibility() {
      const rootElement = document.documentElement;
      if (!lockedVisible || !rootElement) return;
      if (!rootVisibilitySnapshot) {
        rootVisibilitySnapshot = {
          styles: ['display', 'visibility', 'opacity', 'pointer-events'].map((property) => ({
            property,
            value: rootElement.style.getPropertyValue(property),
            priority: rootElement.style.getPropertyPriority(property),
          })),
          hidden: rootElement.hidden,
          ariaHidden: rootElement.getAttribute('aria-hidden'),
        };
      }
      rootElement.style.setProperty('display', 'block', 'important');
      rootElement.style.setProperty('visibility', 'visible', 'important');
      rootElement.style.setProperty('opacity', '1', 'important');
      rootElement.style.setProperty('pointer-events', 'auto', 'important');
      rootElement.hidden = false;
      rootElement.removeAttribute('aria-hidden');
    }

    function restoreDocumentRootVisibility() {
      const rootElement = document.documentElement;
      if (!rootElement || !rootVisibilitySnapshot) return;
      rootVisibilitySnapshot.styles.forEach(({ property, value, priority }) => {
        if (value) rootElement.style.setProperty(property, value, priority);
        else rootElement.style.removeProperty(property);
      });
      rootElement.hidden = rootVisibilitySnapshot.hidden;
      if (rootVisibilitySnapshot.ariaHidden === null) rootElement.removeAttribute('aria-hidden');
      else rootElement.setAttribute('aria-hidden', rootVisibilitySnapshot.ariaHidden);
      rootVisibilitySnapshot = null;
    }

    function prefersReducedMotion() {
      try {
        return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      } catch {
        return false;
      }
    }

    function syncContinueEnabled() {
      const hasWhy = Boolean(reflectionInput?.value.trim());
      if (overrideBtn) {
        overrideBtn.disabled = transitionInFlight;
        overrideBtn.setAttribute('aria-busy', String(transitionInFlight));
        // Do not set aria-disabled. A faded button that still runs is a lie.
        // Empty why stays clickable so the error can be shown; in-flight sets disabled.
        if (!hasWhy) {
          overrideBtn.setAttribute('aria-describedby', CONTINUE_HINT_ID);
        } else {
          overrideBtn.removeAttribute('aria-describedby');
        }
        overrideBtn.removeAttribute('aria-disabled');
      }
    }

    function setHeading(reason) {
      const title = shadow?.querySelector('#intentlock-intervention-title');
      if (title) title.textContent = lockHeading(reason);
    }

    function setReasonDisplay(reason) {
      const reasonEl = shadow?.querySelector('[data-role="reason"]');
      if (!reasonEl) return;
      const heading = lockHeading(reason);
      const text = reason && reason !== heading ? reason : '';
      reasonEl.textContent = text;
      reasonEl.hidden = !text;
      const explainEl = shadow?.querySelector('[data-role="explanation"]');
      if (explainEl) explainEl.textContent = lockExplanation(reason);
    }

    function setTransitionBusy(busy) {
      transitionInFlight = busy;
      [dismissBtn, endBtn].forEach((button) => {
        if (!button) return;
        button.disabled = busy;
        button.setAttribute('aria-busy', String(busy));
      });
      if (reflectionInput) reflectionInput.disabled = busy;
      if (markRelatedInput) markRelatedInput.disabled = busy;
      syncContinueEnabled();
    }

    function focusableElements() {
      return Array.from(shadow?.querySelectorAll('button, textarea, input, [tabindex]:not([tabindex="-1"])') || [])
        .filter((element) => !element.disabled && element.offsetParent !== null);
    }

    function onKeyDown(event) {
      if (endConfirm) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeEndConfirm();
          return;
        }
        if (event.key !== 'Tab') return;
        const focusable = Array.from(endConfirm.querySelectorAll('button')).filter((button) => !button.disabled);
        if (focusable.length === 0) return;
        const active = shadow.activeElement || document.activeElement;
        const index = focusable.indexOf(active);
        event.preventDefault();
        const next = event.shiftKey
          ? focusable[(index <= 0 ? focusable.length : index) - 1]
          : focusable[(index + 1) % focusable.length];
        next?.focus();
        return;
      }
      if (event.key !== 'Tab') return;
      const elements = focusableElements();
      if (elements.length === 0) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      const active = shadow.activeElement || document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function setPageInteractionBlocked(blocked) {
      if (!document.body) return;
      if (blocked) {
        if (!lockedVisible) {
          inertNodes = Array.from(document.body.children).filter((node) => node !== host);
          inertNodes.forEach((node) => { node.inert = true; });
          previousOverflow = document.documentElement.style.overflow;
        }
        document.documentElement.style.overflow = 'hidden';
      } else {
        inertNodes.forEach((node) => { node.inert = false; });
        inertNodes = [];
        document.documentElement.style.overflow = previousOverflow;
      }
    }

    function enforceHostVisibility() {
      if (!host || !lockedVisible) return;
      for (const [prop, value] of Object.entries({
        display: 'block',
        visibility: 'visible',
        opacity: '1',
        'pointer-events': 'auto',
      })) {
        if (host.style.getPropertyValue(prop) !== value) {
          host.style.setProperty(prop, value, 'important');
        }
      }
      host.hidden = false;
      host.removeAttribute('aria-hidden');
    }

    function repairHost() {
      if (!lockedVisible || repairing || !host) return;
      repairing = true;
      try {
        if (!host.isConnected || host.parentNode !== document.documentElement) {
          document.documentElement.appendChild(host);
        }
        enforceDocumentRootVisibility();
        enforceHostVisibility();
        setHeading(currentReason);
        setReasonDisplay(currentReason);
        const intentEl = shadow?.querySelector('[data-role="intent"]');
        if (intentEl) intentEl.textContent = currentIntent || 'No active session intent.';
      } finally {
        repairing = false;
      }
    }

    function ensureHost() {
      if (host) return;
      host = document.createElement('div');
      host.id = 'intentlock-intervention-host';
      // Keep page scripts from clearing or replacing the lock contents.
      shadow = host.attachShadow({ mode: 'closed' });

      registerOverlayFonts(document);
      const style = document.createElement('style');
      style.textContent = buildOverlayStyles();
      shadow.appendChild(style);

      stageEl = document.createElement('div');
      stageEl.className = 'stage';
      for (const side of ['top', 'bottom']) {
        const shutter = document.createElement('div');
        shutter.className = `shutter shutter-${side}`;
        stageEl.appendChild(shutter);
      }

      panelEl = document.createElement('div');
      panelEl.className = 'panel';
      panelEl.setAttribute('role', 'dialog');
      panelEl.setAttribute('aria-modal', 'true');
      panelEl.setAttribute('aria-labelledby', 'intentlock-intervention-title');
      panelEl.setAttribute('aria-describedby', 'intentlock-intervention-reason intentlock-intervention-explanation');

      const above = document.createElement('div');
      above.className = 'above';
      above.innerHTML = `
      <h1 id="intentlock-intervention-title">You are drifting from your intent.</h1>
      <p class="intent-quote" data-role="intent"></p>
      `;
      const line = document.createElement('div');
      line.className = 'line';
      const below = document.createElement('div');
      below.className = 'below';
      below.innerHTML = `
      <p class="reason" id="intentlock-intervention-reason" data-role="reason"></p>
      <label for="intentlock-reflection">Why?</label>
      `;

      reflectionInput = document.createElement('textarea');
      reflectionInput.id = 'intentlock-reflection';
      reflectionInput.placeholder = 'Enter why this page, given your intent.';
      reflectionInput.maxLength = 2000;
      reflectionInput.setAttribute('autofocus', '');
      reflectionInput.addEventListener('input', () => {
        if (errorText?.textContent) errorText.textContent = '';
        if (reflectionInput.value.trim()) {
          reflectionInput.setAttribute('aria-invalid', 'false');
        }
        syncContinueEnabled();
      });

      const relatedRow = document.createElement('label');
      relatedRow.className = 'related-row';
      relatedRow.htmlFor = 'intentlock-mark-related';
      markRelatedInput = document.createElement('input');
      markRelatedInput.type = 'checkbox';
      markRelatedInput.id = 'intentlock-mark-related';
      const relatedText = document.createElement('span');
      relatedText.textContent = 'This site is related to my intent';
      relatedRow.append(markRelatedInput, relatedText);

      errorText = document.createElement('p');
      errorText.id = 'transition-error';
      errorText.className = 'error';
      errorText.setAttribute('role', 'alert');
      errorText.setAttribute('aria-live', 'polite');

      const continueHint = document.createElement('p');
      continueHint.id = CONTINUE_HINT_ID;
      continueHint.className = 'visually-hidden';
      continueHint.hidden = true; // read out as the button's description; the field label already shows it
      continueHint.textContent = 'Write why to continue.';

      const explanation = document.createElement('p');
      explanation.className = 'hint';
      explanation.id = 'intentlock-intervention-explanation';
      explanation.setAttribute('data-role', 'explanation');

      const actions = document.createElement('div');
      actions.className = 'actions';

      dismissBtn = buttonWithIcon('Close this tab', 'x', 'close-tab-btn btn--primary');
      overrideBtn = buttonWithIcon('Continue anyway', 'arrow-right', 'override-btn btn--ghost');
      overrideBtn.setAttribute('aria-describedby', CONTINUE_HINT_ID);
      overrideBtn.addEventListener('click', () => {
        if (transitionInFlight) return;
        const reflection = reflectionInput.value.trim();
        if (!reflection) {
          reflectionInput.setAttribute('aria-invalid', 'true');
          setError('Write why, or close this tab.');
          reflectionInput.focus();
          return;
        }
        if (typeof onOverride === 'function') {
          setTransitionBusy(true);
          Promise.resolve(onOverride({
              reflection,
              markRelated: Boolean(markRelatedInput?.checked),
              state: currentState,
            }))
            .catch((error) => setError(error.message || 'Unable to continue.'))
            .finally(() => setTransitionBusy(false));
        }
      });

      actions.append(dismissBtn, overrideBtn);

      if (typeof onEndSession === 'function') {
        endBtn = document.createElement('button');
        endBtn.type = 'button';
        endBtn.className = 'end-session-btn';
        endBtn.textContent = 'End session';
        endBtn.addEventListener('click', () => {
          if (transitionInFlight || endConfirm) return;
          const token = ++endConfirmToken;
          readActiveSession().then((session) => {
            if (token !== endConfirmToken || !lockedVisible || transitionInFlight || endConfirm) return;
            openEndConfirm(session);
          });
        });
        actions.appendChild(endBtn);
      }

      dismissBtn.addEventListener('click', () => {
        if (transitionInFlight) return;
        setTransitionBusy(true);
        Promise.resolve(typeof onCloseTab === 'function' ? onCloseTab(currentState) : null)
          .catch((error) => setError(error.message || 'Unable to close this lock.'))
          .finally(() => setTransitionBusy(false));
      });

      below.append(reflectionInput, errorText, relatedRow, continueHint, actions, explanation);
      panelEl.append(above, line, below);
      stageEl.appendChild(panelEl);
      shadow.appendChild(stageEl);
      shadow.addEventListener('keydown', onKeyDown);
      document.documentElement.appendChild(host);
      if (typeof MutationObserver === 'function') {
        hostObserver = new MutationObserver(() => {
          repairHost();
        });
        hostObserver.observe(document.documentElement, {
          childList: true,
          attributes: true,
          attributeFilter: ['style', 'hidden', 'class', 'aria-hidden'],
        });
        hostObserver.observe(host, {
          attributes: true,
          attributeFilter: ['style', 'hidden', 'class', 'aria-hidden'],
        });
      }
    }

    function cancelHideAnimation() {
      if (hideFinishTimer) {
        clearTimeout(hideFinishTimer);
        hideFinishTimer = null;
      }
    }

    function finishHide() {
      cancelHideAnimation();
      if (host && !lockedVisible) host.style.setProperty('display', 'none', 'important');
      restoreDocumentRootVisibility();
      if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
      previousFocus = null;
    }

    function sessionEndCopy(session) {
      if (!session) return 'End this session?';
      const now = Date.now();
      const end = Number.isFinite(session.pausedAt) ? session.pausedAt : now;
      const pausedMs = Number.isFinite(session.pausedMs) && session.pausedMs > 0 ? session.pausedMs : 0;
      const elapsed = Number.isFinite(session.startTime)
        ? Math.max(0, Math.round((end - session.startTime - pausedMs) / 60000))
        : 0;
      const events = Array.isArray(session.events) ? session.events : [];
      const overrides = typeof session.overrideCount === 'number'
        ? session.overrideCount
        : events.filter((event) => event?.actionType === 'OVERRIDE').length;
      return `${elapsed} minutes. ${overrides} override${overrides !== 1 ? 's' : ''}. End this session?`;
    }

    function readActiveSession() {
      return new Promise((resolve) => {
        const get = globalThis.chrome?.storage?.local?.get;
        if (typeof get !== 'function') {
          resolve(null);
          return;
        }
        try {
          get.call(chrome.storage.local, ['activeSession'], (result) => resolve(result?.activeSession || null));
        } catch {
          resolve(null);
        }
      });
    }

    function closeEndConfirm(restoreFocus = true) {
      endConfirm?.remove();
      endConfirm = null;
      if (restoreFocus && endBtn && !transitionInFlight && typeof endBtn.focus === 'function') endBtn.focus();
    }

    function runEndSession() {
      if (transitionInFlight || typeof onEndSession !== 'function') return;
      setTransitionBusy(true);
      Promise.resolve(onEndSession(currentState))
        .catch((error) => setError(error.message || 'Unable to end the session.'))
        .finally(() => setTransitionBusy(false));
    }

    function openEndConfirm(session) {
      if (!shadow || endConfirm) return;
      const overlay = document.createElement('div');
      overlay.className = 'confirm-overlay';
      const dialog = document.createElement('div');
      dialog.className = 'confirm-dialog';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      const heading = document.createElement('h3');
      heading.id = 'intentlock-end-title';
      heading.textContent = 'End session?';
      dialog.setAttribute('aria-labelledby', heading.id);
      const copy = document.createElement('p');
      copy.textContent = sessionEndCopy(session);
      const actions = document.createElement('div');
      actions.className = 'confirm-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn--ghost';
      cancelBtn.textContent = 'Cancel';
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn--primary';
      confirmBtn.textContent = 'End session';
      cancelBtn.addEventListener('click', () => closeEndConfirm());
      confirmBtn.addEventListener('click', () => {
        closeEndConfirm();
        runEndSession();
      });
      actions.append(cancelBtn, confirmBtn);
      dialog.append(heading, copy, actions);
      overlay.appendChild(dialog);
      shadow.appendChild(overlay);
      endConfirm = overlay;
      cancelBtn.focus();
    }

    function show({ reason = DRIFT_COPY, intent = '', state = null } = {}) {
      ensureHost();
      cancelHideAnimation();
      currentState = state;
      currentReason = reason;
      currentIntent = intent;
      previousFocus = document.activeElement;
      setHeading(reason);
      setReasonDisplay(reason);
      const intentEl = shadow.querySelector('[data-role="intent"]');
      if (intentEl) {
        intentEl.textContent = intent || 'No active session intent.';
        intentEl.setAttribute('data-size', statementSize(intentEl.textContent));
      }
      reflectionInput.value = '';
      reflectionInput.removeAttribute('aria-invalid');
      if (markRelatedInput) markRelatedInput.checked = false;
      if (errorText) errorText.textContent = '';
      setTransitionBusy(false);
      setPageInteractionBlocked(true);
      lockedVisible = true;
      enforceDocumentRootVisibility();
      enforceHostVisibility();
      stageEl?.classList.remove('is-in');
      const enter = () => {
        if (!lockedVisible) return;
        stageEl?.classList.add('is-in');
      };
      if (prefersReducedMotion()) {
        enter();
      } else if (typeof requestAnimationFrame === 'function') {
        // Two frames, so the open shutters are painted once before they close.
        requestAnimationFrame(() => requestAnimationFrame(enter));
      } else {
        enter();
      }
      panelEl.scrollTop = 0;
      reflectionInput.focus({ preventScroll: true });
    }

    function hide() {
      endConfirmToken += 1;
      closeEndConfirm(false);
      lockedVisible = false;
      setTransitionBusy(false);
      setPageInteractionBlocked(false);
      stageEl?.classList.remove('is-in');
      if (!host) {
        restoreDocumentRootVisibility();
        previousFocus = null;
        return;
      }
      if (prefersReducedMotion() || !stageEl) {
        finishHide();
        return;
      }
      // The page is already usable; the shutters only have to clear it (--hover, plus a frame).
      hideFinishTimer = setTimeout(finishHide, 180);
    }

    function isVisible() {
      return Boolean(host && lockedVisible && host.style.display !== 'none');
    }

    function setError(message) {
      ensureHost();
      if (errorText) errorText.textContent = message || 'Unable to update the lock.';
      if (isVisible()) reflectionInput?.focus();
    }

    return { show, hide, isVisible, setError };
  }

  function getNamespace() {
    if (!('IntentLock' in root)) {
      if (!Object.isExtensible(root)) {
        throw new Error('global object must be extensible to create IntentLock');
      }
      Object.defineProperty(root, 'IntentLock', {
        configurable: true,
        enumerable: true,
        value: {},
        writable: true,
      });
    }

    if (root.IntentLock === null || typeof root.IntentLock !== 'object' || Array.isArray(root.IntentLock)) {
      throw new Error('IntentLock global must be an object');
    }
    return root.IntentLock;
  }

  function exposeApi(property, api) {
    const namespace = getNamespace();
    if (property in namespace) {
      throw new Error(`IntentLock.${property} is already defined`);
    }
    if (!Object.isExtensible(namespace)) {
      throw new Error('IntentLock global must be extensible');
    }
    Object.defineProperty(namespace, property, {
      configurable: false,
      enumerable: true,
      value: api,
      writable: false,
    });
  }

  exposeApi('interventionOverlay', {
    buildOverlayStyles,
    createInterventionOverlay,
    registerOverlayFonts,
  });
}(globalThis));
