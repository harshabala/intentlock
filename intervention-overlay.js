// intervention-overlay.js — the lock: its card, and the in-page overlay that holds it.
// intervention.html shows the same card when a page cannot host the overlay.
// The host contract is INTERVENTION_TRANSITION; content.js supplies the nonce-bound sender.

(function exposeInterventionOverlay(root) {
  const TIME_BUDGET_COPY = 'Time budget exceeded.';
  const TEXT = {
    drift: {
      badge: 'Drift detected',
      heading: 'This feels like a drift from your goal.',
      hint: "I'll give you 5 minutes here. Tick the box below if you need it all session.",
      tip: "Give me a short reason and I'll open this site for 5 minutes. Tick the box below and I'll leave it open for the rest of the session.",
      tipLabel: 'About grace override',
      action: 'Continue 5 min',
    },
    budget: {
      badge: 'Budget exceeded',
      heading: TIME_BUDGET_COPY,
      reason: "You've used the time you gave yourself. End the session when you are done.",
      hint: 'Continuing does not add time to your budget.',
      tip: 'Continuing does not add time to your budget. It records your reason and stops this lock until you extend the budget or end the session.',
      tipLabel: 'About budget override',
      action: 'Continue anyway',
    },
  };
  const EXIT_MS = 150;

  // Chrome ignores @font-face inside shadow trees, so the packaged fonts are
  // registered on the document under an IntentLock-only family name that cannot
  // clash with the host page's own fonts.
  const FONT_FAMILY = 'IntentLock Plex Mono';
  const OVERLAY_FONTS = [['400', 'Regular'], ['500', 'Medium'], ['600', 'SemiBold']];
  let fontsRegistered = false;

  function registerOverlayFonts(doc = globalThis.document) {
    const FontFaceCtor = doc?.defaultView?.FontFace || globalThis.FontFace;
    if (fontsRegistered || typeof FontFaceCtor !== 'function' || !doc?.fonts?.add) return false;
    fontsRegistered = true;
    for (const [weight, name] of OVERLAY_FONTS) {
      const url = chrome.runtime.getURL(`fonts/IBMPlexMono-${name}.woff2`);
      const face = new FontFaceCtor(FONT_FAMILY, `url("${url}") format("woff2")`, { style: 'normal', weight, display: 'swap' });
      doc.fonts.add(face);
      // A page CSP that blocks extension fonts leaves the system monospace in place.
      face.load().catch(() => {});
    }
    return true;
  }

  // overlay-design.js loads first and carries the compiled design. Without it the lock still locks, unstyled.
  function designCss() {
    return (root.IntentLock?.design?.css || '')
      .replace(/"IBM Plex Mono"(?:,\s*(?:sans-serif|monospace))?/g, `"${FONT_FAMILY}", ui-monospace, monospace`);
  }

  // Shared by the lock and the check-in. Important rules in :host win over anything the page sets on the host.
  function buildShadowStyles(hostRules) {
    return `
    ${designCss()}
    :host { all: initial !important; direction: ltr !important; ${hostRules} }
    [hidden] { display: none !important; }
    .il-root {
      color-scheme: dark;
      font-size: 16px;
      line-height: 1.5;
      text-align: left;
      -webkit-text-size-adjust: 100%;
    }
    `;
  }

  function buildOverlayStyles() {
    return `${buildShadowStyles(`
      display: block !important;
      position: fixed !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      z-index: 2147483647 !important;`)}
    .il-root { position: absolute; inset: 0; overflow-y: auto; overscroll-behavior: contain; background: #000; color: #fff; }
    `;
  }

  function isStill() {
    const dither = root.IntentLock?.dither;
    try {
      return dither ? dither.isReduced() : Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    } catch {
      return false;
    }
  }

  // Photosensitive safe mode reaches the shadow tree as an attribute, as it does on <html> in the pages.
  function syncSafeMode(el) {
    el?.setAttribute('data-reduce-dither', String(isStill()));
  }

  // ── Session clock ─────────────────────────────────────────────────────

  // Milliseconds left in the budget (negative once it is over), or null without a budget.
  // Paused and locked time does not count; same rule as session-metrics.js.
  function budgetLeftMs(session, now = Date.now()) {
    if (!Number.isFinite(session?.startTime) || !(session.timeBudget > 0)) return null;
    const stops = [session.pausedAt, session.lockedAt].filter(Number.isFinite);
    const end = stops.length ? Math.min(...stops) : now;
    const pausedMs = session.pausedMs > 0 ? session.pausedMs : 0;
    return session.timeBudget * 60_000 - Math.max(0, end - session.startTime - pausedMs);
  }

  function formatClock(ms) {
    const total = Math.floor(Math.abs(ms) / 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const hours = Math.floor(total / 3600);
    const tail = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
    return hours > 0 ? `${hours}:${tail}` : tail;
  }

  // ── Card markup: constants only. Intent, reason, host and rule are set with textContent. ──

  const PRIMARY = 'inline-flex items-center justify-center gap-xs min-h-[44px] px-md py-sm bg-dark-primary text-dark-on-primary border border-dark-outline rounded-sm font-label text-label-lg transition-opacity duration-state-change hover:opacity-85 disabled:opacity-40 disabled:cursor-not-allowed';
  const SECONDARY = 'inline-flex items-center justify-center gap-xs min-h-[44px] px-md py-sm bg-dark-surface text-dark-on-surface border border-dark-outline rounded-sm font-label text-label-lg transition-colors duration-state-change hover:bg-dark-surface-container-low disabled:opacity-40 disabled:cursor-not-allowed';

  const HEADER = `
      <header class="flex flex-col gap-sm">
        <div class="flex flex-wrap items-center justify-between gap-sm">
          <span data-component-type="badge" data-component-variant="status" role="status" class="inline-flex items-center gap-xs px-sm py-xs bg-dark-surface-container text-dark-on-surface border border-dark-outline rounded-sm font-label text-label-sm uppercase whitespace-nowrap shrink-0">
            <span data-role="dot" class="w-2 h-2 rounded-full bg-signal signal-pulse" aria-hidden="true"></span>
            <span data-role="badge"></span>
          </span>
          <span data-role="timer" class="font-label text-label-sm text-dark-on-surface-variant tabular-nums min-w-0 truncate" hidden></span>
          <span data-role="waiting" class="inline-flex items-center gap-xs px-sm py-xs bg-dark-surface-container-low border border-signal rounded-sm font-label text-label-sm text-dark-on-surface tabular-nums" hidden>
            <span class="inline-block w-2 h-2 bg-signal" aria-hidden="true"></span>
            <span data-role="waiting-text"></span>
          </span>
        </div>
        <h1 id="intentlock-intervention-title" class="font-headline text-headline-lg text-dark-on-surface text-balance break-words [overflow-wrap:anywhere]"></h1>
        <p id="intentlock-intervention-reason" data-role="reason" class="reason font-body text-body-md text-dark-on-surface-variant break-words"></p>
      </header>`;

  const svg = (shapes, height = 'h-[56px]', box = '0 0 400 56') => `
        <svg class="w-full ${height} overflow-visible" viewBox="${box}" fill="none" aria-hidden="true">${shapes}</svg>`;
  const DIAGRAM = {
    drift: svg(`
          <circle cx="12" cy="18" r="3" fill="#FFFFFF"></circle>
          <line x1="15" y1="18" x2="360" y2="18" stroke="#FFFFFF" stroke-width="1"></line>
          <text x="366" y="21" fill="#FFFFFF" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">INTENT</text>
          <path class="vv-flow-dash" d="M 12 18 Q 160 18 290 44" stroke="#FF2A00" stroke-width="1.25" stroke-dasharray="3 3"></path>
          <circle class="vv-pulse-node" cx="290" cy="44" r="3.5" fill="#000000" stroke="#FF2A00" stroke-width="1.5"></circle>
          <text x="300" y="47" fill="#FF2A00" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">DRIFT</text>`),
    policy: svg(`
          <text x="0" y="12" fill="#A3A3A3" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">INTENT</text>
          <text x="316" y="12" fill="#FF2A00" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">BLOCKED</text>
          <circle cx="6" cy="30" r="3" fill="#FFFFFF"></circle>
          <line x1="9" y1="30" x2="280" y2="30" stroke="#FFFFFF" stroke-width="1.25"></line>
          <line x1="286" y1="18" x2="286" y2="42" stroke="#FF2A00" stroke-width="1.5"></line>
          <line x1="292" y1="30" x2="394" y2="30" stroke="#333333" stroke-width="1" stroke-dasharray="3 3"></line>`, 'h-[48px]', '0 0 400 48'),
    budget: svg(`
          <text x="0" y="12" fill="#A3A3A3" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">BUDGET</text>
          <text x="316" y="12" fill="#FF2A00" font-family="IntentLock Plex Mono, monospace" font-size="10" letter-spacing="0.06em">OVERRUN</text>
          <circle cx="6" cy="30" r="3" fill="#FFFFFF"></circle>
          <line x1="9" y1="30" x2="296" y2="30" stroke="#FFFFFF" stroke-width="1.25"></line>
          <line x1="300" y1="18" x2="300" y2="42" stroke="#FF2A00" stroke-width="1.5"></line>
          <line class="vv-flow-dash" x1="304" y1="30" x2="394" y2="30" stroke="#FF2A00" stroke-width="1.5" stroke-dasharray="4 4"></line>`, 'h-[48px]', '0 0 400 48'),
  };

  const ERROR = `
      <div data-role="error-row" role="alert" class="px-md py-sm bg-dark-surface-container-low border border-signal rounded-sm flex items-center gap-sm" hidden>
        <span class="w-2 h-2 rounded-full bg-signal shrink-0" aria-hidden="true"></span>
        <p id="transition-error" class="font-label text-label-sm text-dark-on-surface break-words min-w-0"></p>
      </div>`;

  const reflectionCard = (kind) => `${HEADER}
      <div class="border-y border-dark-outline-variant py-md flex flex-col gap-md">${DIAGRAM[kind]}
        <div class="flex flex-col gap-xs">
          <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Your intent</span>
          <p data-role="intent" class="font-headline text-headline-md text-dark-on-surface break-words"></p>
        </div>
      </div>
      <form id="lock-form" class="flex flex-col gap-md">
        <div data-component-type="input-field" data-component-variant="text" class="flex flex-col gap-xs">
          <div class="inline-flex items-center gap-xs">
            <label for="intentlock-reflection" class="font-label text-label-sm text-dark-on-surface-variant uppercase">How does this help your goal?</label>
            <span class="info-tip-wrap">
              <button type="button" data-component-variant="icon" class="info-tip-btn" aria-label="${TEXT[kind].tipLabel}" aria-describedby="intentlock-tip"><i class="ph ph-info text-[14px]" aria-hidden="true"></i></button>
              <span id="intentlock-tip" role="tooltip" class="info-tip-panel tip-center" data-role="tip">${TEXT[kind].tip}</span>
            </span>
          </div>
          <textarea id="intentlock-reflection" rows="3" maxlength="2000" aria-describedby="intentlock-continue-hint" placeholder="Tell me how this page helps..." class="w-full px-md py-sm bg-dark-surface-container-low text-dark-on-surface placeholder:text-dark-on-surface-variant border border-dark-outline rounded-sm font-body text-body-md resize-none focus:outline-none focus:border-dark-outline focus:ring-2 focus:ring-dark-outline focus:ring-offset-1 focus:ring-offset-dark-surface"></textarea>
          <span id="intentlock-continue-hint" data-role="explanation" class="font-label text-label-sm text-dark-on-surface-variant">${TEXT[kind].hint}</span>
        </div>
        <label for="intentlock-mark-related" class="inline-flex items-center gap-sm min-h-[44px] -my-[12px] cursor-pointer select-none">
          <input id="intentlock-mark-related" type="checkbox" class="w-md h-md rounded-sm border-dark-outline bg-dark-surface text-dark-primary focus:ring-dark-outline">
          <span class="font-body text-body-md text-dark-on-surface">This site is related to my intent</span>
        </label>
        <footer class="pt-md border-t border-dark-outline-variant flex flex-col gap-sm">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-sm">
            <button type="button" data-component-type="button" data-component-variant="primary" class="close-tab-btn ${PRIMARY}"><i class="ph ph-x-circle text-[16px]" aria-hidden="true"></i><span>Close this tab</span></button>
            <button type="submit" data-component-type="button" data-component-variant="secondary" aria-describedby="intentlock-continue-hint" disabled class="override-btn ${SECONDARY}"><i class="ph ${kind === 'budget' ? 'ph-arrow-clockwise' : 'ph-clock-clockwise'} text-[16px]" aria-hidden="true"></i><span data-role="continue-label">${TEXT[kind].action}</span></button>
          </div>
          <div class="flex items-center justify-center gap-sm" data-role="end-row">
            <button type="button" data-component-type="button" data-component-variant="tertiary" class="end-session-btn min-h-[36px] px-md rounded-sm text-dark-on-surface-variant underline underline-offset-4 font-label text-label-sm hover:text-dark-on-surface transition-colors duration-state-change"><span data-role="end-label">End session</span></button>
            <button type="button" hidden class="cancel-end-btn min-h-[36px] px-sm rounded-sm text-dark-on-surface-variant font-label text-label-sm hover:text-dark-on-surface">Cancel</button>
          </div>
        </footer>
      </form>
      ${ERROR}`;

  const POLICY_CARD = `${HEADER}
      <div class="border-y border-dark-outline-variant py-md flex flex-col gap-md">${DIAGRAM.policy}
        <div class="flex items-start justify-between gap-md">
          <div class="flex flex-col gap-xs min-w-0">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase">Active intent</span>
            <p data-role="intent" class="font-headline text-headline-md text-dark-on-surface break-words"></p>
          </div>
          <button type="button" aria-expanded="false" aria-controls="intentlock-policy-details" class="policy-toggle-btn shrink-0 inline-flex items-center gap-xs font-label text-label-sm text-dark-on-surface-variant underline underline-offset-4 hover:text-dark-on-surface"><span data-role="policy-label">Inspect rule</span><i data-role="policy-caret" class="ph ph-caret-down text-[14px] transition-transform duration-state-change" aria-hidden="true"></i></button>
        </div>
        <div id="intentlock-policy-details" hidden class="border border-dark-outline-variant bg-dark-surface-container-low rounded-sm p-md flex flex-col gap-xs">
          <div class="flex items-center justify-between gap-sm">
            <span class="font-label text-label-sm text-dark-on-surface-variant uppercase shrink-0">Matched policy</span>
            <span data-role="rule-name" class="font-label text-label-sm text-dark-on-surface tabular-nums uppercase text-right min-w-0 break-words"></span>
          </div>
          <p data-role="rule-detail" class="font-label text-label-sm text-dark-on-surface-variant break-words"></p>
        </div>
      </div>
      <footer class="flex flex-col gap-sm">
        <button type="button" data-component-type="button" data-component-variant="primary" class="return-btn w-full ${PRIMARY}"><i class="ph ph-arrow-left text-[16px]" aria-hidden="true"></i><span>Return to session</span></button>
        <button type="button" data-component-type="button" data-component-variant="secondary" class="edit-policies-btn w-full ${SECONDARY}"><i class="ph ph-sliders-horizontal text-[16px]" aria-hidden="true"></i><span>Edit site policies</span></button>
      </footer>
      ${ERROR}`;

  const MESSAGE_CARD = `${HEADER}
      <footer data-role="actions" class="pt-md border-t border-dark-outline-variant flex flex-col gap-sm"></footer>
      ${ERROR}`;

  const ARTICLE_CLASS = 'spring-enter relative z-10 w-full max-w-[480px] bg-dark-surface border border-dark-outline rounded-sm p-lg sm:p-xl flex flex-col gap-lg';

  function lockKind(state, reason) {
    if (state?.kind === 'policy') return 'policy';
    return state?.kind === 'budget' || reason === TIME_BUDGET_COPY ? 'budget' : 'drift';
  }

  function hostOf(state) {
    try {
      return new URL(state.originalUrl).hostname.replace(/^www\./, '');
    } catch {
      return state?.rule?.pattern || 'This site';
    }
  }

  function policyText(state) {
    const host = hostOf(state);
    const rule = state?.rule && typeof state.rule === 'object' ? state.rule : {};
    const category = state?.category || '';
    return {
      badge: category ? 'Screen block · User policy' : 'Site blocked · Your list',
      heading: `I keep ${host} closed while you work.`,
      reason: category
        ? `Your rule for ${category} tells me to block it while you work.`
        : 'You put it on your block list yourself.',
      ruleName: `Rule // ${category || 'Custom block'}`,
      ruleDetail: `Pattern: ${rule.pattern || host} · Action: Block`,
    };
  }

  // ── The card and its behaviour. The caller puts `el` in a shadow root with the overlay styles. ──
  // Handlers return a promise; a rejection is shown on the card, which stays usable.

  function createLockView({ onOverride, onCloseTab, onEndSession, onReturn, onEditPolicies } = {}) {
    const el = document.createElement('div');
    el.className = 'il-root dark bg-dark-surface text-dark-on-surface font-body antialiased';
    const stage = document.createElement('div');
    stage.className = 'min-h-screen relative flex items-center justify-center p-md sm:p-lg';
    const field = document.createElement('div');
    field.className = 'dither-gravity absolute inset-0 pointer-events-none';
    field.setAttribute('aria-hidden', 'true');
    stage.appendChild(field);
    el.appendChild(stage);

    let article = null;
    let dither = null;
    let ticker = null;
    let busy = false;
    let endArmed = false;
    let current = {};

    const find = (selector) => article?.querySelector(selector) || null;
    const role = (name) => find(`[data-role="${name}"]`);
    const setText = (name, text) => { const node = role(name); if (node) node.textContent = text; };
    const on = (selector, type, handler) => find(selector)?.addEventListener(type, handler);

    function render(markup, spacing) {
      article?.remove?.();
      article = document.createElement('article');
      article.className = ARTICLE_CLASS;
      article.setAttribute('data-component-type', 'card');
      article.setAttribute('data-component-variant', 'action');
      article.setAttribute('role', 'dialog');
      article.setAttribute('aria-modal', 'true');
      article.tabIndex = -1;
      article.setAttribute('aria-labelledby', 'intentlock-intervention-title');
      article.setAttribute('aria-describedby', 'intentlock-intervention-reason');
      article.innerHTML = markup;
      stage.appendChild(article);
      field.setAttribute('data-dither-spacing', spacing);
      busy = false;
      endArmed = false;
      syncSafeMode(el);
    }

    function setHeader({ badge, heading, reason }) {
      setText('badge', badge);
      find('#intentlock-intervention-title').textContent = heading;
      const reasonEl = role('reason');
      reasonEl.textContent = reason || '';
      reasonEl.hidden = !reason;
    }

    // Call once `el` is in the document: the field needs its size.
    function startMotion() {
      dither?.destroy();
      dither = field.isConnected ? root.IntentLock?.dither?.initGravityField(field, { isDark: () => true }) : null;
    }

    // The budget stops while this lock is on screen (worker/lock-clock.js), unless it is the budget lock itself.
    function tick() {
      const timer = role('timer');
      if (!timer) return;
      const { session, state, reason } = current;
      const kind = lockKind(state, reason);
      let left = budgetLeftMs(session);
      if (left === null && !session && Number.isFinite(state?.timeLeftMs)) left = state.timeLeftMs;

      const open = Number.isFinite(session?.startTime) && !(session.timeBudget > 0);
      const waiting = kind !== 'budget' && left > 0 && !Number.isFinite(session?.pausedAt);
      let text = '';
      if (left !== null) text = `${formatClock(left)} ${left < 0 ? 'over' : 'left'}`;
      else if (kind === 'policy') text = 'Locked at once';
      else if (open) {
        const stops = [session.pausedAt, session.lockedAt].filter(Number.isFinite);
        const end = stops.length ? Math.min(...stops) : Date.now();
        text = `${formatClock(Math.max(0, end - session.startTime - (session.pausedMs > 0 ? session.pausedMs : 0)))} elapsed`;
      }
      timer.hidden = waiting || !text;
      timer.textContent = waiting ? '' : text;
      role('waiting').hidden = !waiting;
      setText('waiting-text', waiting ? `Budget waiting · ${text}` : '');
    }

    function stopClock() {
      clearInterval(ticker);
      ticker = null;
    }

    function setSession(session) {
      current.session = session;
      tick();
    }

    const reflection = () => find('#intentlock-reflection');

    function syncContinueEnabled() {
      const button = find('.override-btn');
      if (!button) return;
      button.disabled = busy || !reflection().value.trim();
      const text = TEXT[lockKind(current.state, current.reason)];
      const allow = find('#intentlock-mark-related').checked && lockKind(current.state, current.reason) !== 'budget';
      setText('continue-label', allow ? 'Allow for session' : text.action);
    }

    function setBusy(value) {
      busy = value;
      if (!article) return;
      article.setAttribute('aria-busy', String(value));
      article.querySelectorAll('button, textarea, input').forEach((control) => {
        // The tooltip and the rule stay readable while the lock is busy.
        if (!control.classList.contains('info-tip-btn') && !control.classList.contains('policy-toggle-btn')) control.disabled = value;
      });
      syncContinueEnabled();
    }

    function showError(text) {
      const error = find('#transition-error');
      if (!error) return;
      role('error-row').hidden = !text;
      error.textContent = text;
    }

    const setError = (message) => showError(message || 'Unable to update the lock.');

    function run(handler, fallback, arg) {
      if (busy || typeof handler !== 'function') return;
      showError('');
      const card = article;
      const active = el.getRootNode?.().activeElement;
      setBusy(true);
      let result;
      try {
        result = Promise.resolve(handler(arg));
      } catch (thrown) {
        result = Promise.reject(thrown);
      }
      result.catch((thrown) => { if (card === article) setError(thrown?.message || fallback); return 'failed'; })
        .then((outcome) => {
          if (card !== article) return;
          setBusy(false);
          // Disabling the control dropped focus; give it back so the keyboard stays in the lock.
          if (outcome === 'failed') (active && !active.disabled ? active : reflection() || find('.return-btn'))?.focus?.();
        });
    }

    function submit() {
      const text = reflection()?.value.trim();
      if (!text) return;
      run(onOverride, 'Unable to continue.', {
        reflection: text, markRelated: Boolean(find('#intentlock-mark-related').checked), state: current.state,
      });
    }

    function armEnd(armed) {
      endArmed = armed;
      const button = find('.end-session-btn');
      setText('end-label', armed ? 'Confirm end session' : 'End session');
      button.classList.toggle('text-dark-on-surface-variant', !armed);
      button.classList.toggle('text-dark-on-surface', armed);
      find('.cancel-end-btn').hidden = !armed;
      if (!armed) button.focus();
    }

    function bindReflection() {
      reflection().addEventListener('input', () => {
        showError('');
        syncContinueEnabled();
      });
      on('#intentlock-mark-related', 'change', syncContinueEnabled);
      on('#lock-form', 'submit', (event) => { event.preventDefault(); submit(); });
      on('.close-tab-btn', 'click', () => run(onCloseTab, 'Unable to close this tab.', current.state));
      if (typeof onEndSession !== 'function') role('end-row').hidden = true;
      on('.cancel-end-btn', 'click', () => armEnd(false));
      on('.end-session-btn', 'click', () => {
        if (busy) return;
        if (!endArmed) { armEnd(true); return; }
        armEnd(false);
        run(onEndSession, 'Unable to end the session.', current.state);
      });
    }

    function bindPolicy() {
      const toggle = find('.policy-toggle-btn');
      const details = find('#intentlock-policy-details');
      toggle.addEventListener('click', () => {
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        toggle.setAttribute('aria-expanded', String(open));
        setText('policy-label', open ? 'Hide rule' : 'Inspect rule');
        role('policy-caret').classList.toggle('rotate-180', open);
        details.classList.toggle('disclosure-enter', open);
        if (open || isStill()) {
          details.classList.remove('surface-exit');
          details.hidden = !open;
          return;
        }
        details.classList.add('surface-exit');
        setTimeout(() => {
          if (toggle.getAttribute('aria-expanded') !== 'false') return;
          details.hidden = true;
          details.classList.remove('surface-exit');
        }, EXIT_MS);
      });
      on('.return-btn', 'click', () => run(onReturn, 'Unable to return to your session.', current.state));
      on('.edit-policies-btn', 'click', () => run(onEditPolicies, 'Unable to open your site policies.', current.state));
    }

    function show({ reason = TEXT.drift.heading, intent = '', state = null, session = null } = {}) {
      stopClock();
      current = { reason, state, session };
      const kind = lockKind(state, reason);
      if (kind === 'policy') {
        const text = policyText(state);
        render(POLICY_CARD, '14');
        setHeader(text);
        setText('rule-name', text.ruleName);
        setText('rule-detail', text.ruleDetail);
        bindPolicy();
      } else {
        const text = TEXT[kind];
        render(reflectionCard(kind), '16');
        // The heading already says it feels like a drift, so the line below it says something else.
        const repeats = reason === text.heading || reason === 'This page feels like a drift from your goal.';
        const why = text.reason || (repeats ? "I can't see how this page helps with what you set out to do." : reason);
        const open = kind === 'drift' && Number.isFinite(session?.startTime) && !(session.timeBudget > 0);
        setHeader({
          ...text,
          badge: open ? `${text.badge} · No budget` : text.badge,
          reason: open ? `Open session with no time limit. ${why}` : why,
        });
        bindReflection();
        syncContinueEnabled();
      }
      setText('intent', intent || 'No active session intent.');
      tick();
      ticker = setInterval(tick, 1000);
      el.scrollTop = 0;
    }

    // End-of-lock states: a badge, a sentence and what can be done next. The first action is the primary one.
    function showMessage({ badge, heading, body, meta = '', alert = false, actions = [] }) {
      stopClock();
      current = {};
      render(MESSAGE_CARD, '16');
      setHeader({ badge, heading, reason: body });
      role('timer').hidden = !meta;
      setText('timer', meta);
      if (!alert) {
        role('dot').classList.remove('bg-signal', 'signal-pulse');
        role('dot').classList.add('bg-dark-primary');
      }
      const row = role('actions');
      row.hidden = actions.length === 0;
      actions.forEach(({ label, onClick }, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('data-component-type', 'button');
        button.setAttribute('data-component-variant', index === 0 ? 'primary' : 'secondary');
        button.className = `w-full ${index === 0 ? PRIMARY : SECONDARY}`;
        button.textContent = label;
        button.addEventListener('click', () => run(onClick, 'That did not work. Try again.'));
        row.appendChild(button);
      });
      focus();
    }

    function focus() {
      // A block has nothing to type, so the card takes focus: a stray Enter must not press a button.
      const target = reflection() || role('actions')?.querySelector('button') || article;
      if (target) target.focus({ preventScroll: true });
    }

    function onKeyDown(event) {
      if (event.key === 'Escape' && endArmed) {
        event.preventDefault();
        armEnd(false);
        return;
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && reflection()) {
        event.preventDefault();
        submit();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(article?.querySelectorAll('button, textarea, input') || [])
        .filter((item) => !item.disabled && item.offsetParent !== null);
      event.preventDefault();
      if (items.length === 0) return;
      const index = items.indexOf(el.getRootNode().activeElement);
      const next = event.shiftKey ? (index <= 0 ? items.length : index) - 1 : (index + 1) % items.length;
      items[next].focus();
    }

    function stop() {
      stopClock();
      dither?.destroy();
      dither = null;
    }

    function leave() {
      article?.classList.remove('spring-enter');
      article?.classList.add('surface-exit');
    }

    el.addEventListener('keydown', onKeyDown);
    return {
      el, show, showMessage, setError, setSession, focus, startMotion, stop, leave, syncSafeMode: () => syncSafeMode(el),
    };
  }

  // ── The in-page overlay ───────────────────────────────────────────────

  const KEY_EVENTS = ['keydown', 'keypress', 'keyup'];
  const RAISE_EVENTS = ['toggle', 'fullscreenchange'];
  // What happens inside the lock is not the page's business: these never reach its listeners.
  const PRIVATE_EVENTS = [...KEY_EVENTS, 'beforeinput', 'input', 'change', 'paste', 'copy', 'cut', 'click', 'dblclick',
    'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'wheel', 'submit', 'contextmenu'];

  function createInterventionOverlay(handlers = {}) {
    let host = null;
    let modal = null;
    let view = null;
    let hostObserver = null;
    let dialogObserver = null;
    let lockedVisible = false;
    let currentNonce = null;
    let repairing = false;
    let previousFocus = null;
    let inertNodes = [];
    let previousOverflow = null;
    let rootVisibilitySnapshot = null;
    let hideTimer = null;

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

    function setPageInteractionBlocked(blocked) {
      const style = document.documentElement.style;
      if (blocked) {
        if (!lockedVisible) {
          inertNodes = Array.from(document.body?.children || []).filter((node) => node !== host && !node.inert);
          inertNodes.forEach((node) => { node.inert = true; });
          previousOverflow = [style.getPropertyValue('overflow'), style.getPropertyPriority('overflow')];
          KEY_EVENTS.forEach((type) => globalThis.addEventListener?.(type, blockPageKey, true));
          RAISE_EVENTS.forEach((type) => globalThis.addEventListener?.(type, raiseOverPage, true));
        }
        style.setProperty('overflow', 'hidden', 'important');
        return;
      }
      KEY_EVENTS.forEach((type) => globalThis.removeEventListener?.(type, blockPageKey, true));
      RAISE_EVENTS.forEach((type) => globalThis.removeEventListener?.(type, raiseOverPage, true));
      inertNodes.forEach((node) => { node.inert = false; });
      inertNodes = [];
      if (previousOverflow?.[0]) style.setProperty('overflow', ...previousOverflow);
      else if (previousOverflow) style.removeProperty('overflow');
      previousOverflow = null;
    }

    // Keys that would land in the page go to the lock instead. Browser shortcuts still work.
    function blockPageKey(event) {
      if (!lockedVisible || event.target === host) return;
      event.stopImmediatePropagation();
      if (!event.metaKey && !event.ctrlKey) event.preventDefault();
      if (event.type === 'keydown') view.focus();
    }

    // A modal dialog sits above full-screen video and the page's own dialogs. Only the newest one
    // takes input, so it is opened again when the page opens something after it.
    function raise({ again = false } = {}) {
      try {
        if (again) modal.close?.();
        if (!modal.open) modal.showModal?.();
      } catch { /* z-index still applies */ }
    }

    function raiseOverPage(event) {
      if (!lockedVisible || (event.type === 'toggle' && event.newState !== 'open')) return;
      raise({ again: true });
      view.focus();
    }

    function repairHost() {
      if (!lockedVisible || repairing || !host) return;
      repairing = true;
      try {
        enforceDocumentRootVisibility();
        document.documentElement.style.setProperty('overflow', 'hidden', 'important');
        // The styles in the shadow root outrank the page's, so only attributes can switch the host off.
        for (const name of ['hidden', 'inert', 'aria-hidden']) if (host.getAttribute(name) !== null) host.removeAttribute(name);
        if (!host.isConnected || host.parentNode !== document.documentElement) {
          document.documentElement.appendChild(host);
          view.focus();
        }
        raise();
      } finally {
        repairing = false;
        hostObserver?.takeRecords?.();
      }
    }

    function ensureHost() {
      if (!host) {
        host = document.createElement('div');
        host.id = 'intentlock-intervention-host';
        // Keep page scripts from clearing or replacing the lock contents.
        const shadow = host.attachShadow({ mode: 'closed' });
        registerOverlayFonts(document);
        const style = document.createElement('style');
        style.textContent = buildOverlayStyles();
        view = createLockView(handlers);
        modal = document.createElement('dialog');
        modal.className = 'il-modal';
        modal.setAttribute('aria-labelledby', 'intentlock-intervention-title');
        modal.addEventListener('cancel', (event) => event.preventDefault());
        modal.appendChild(view.el);
        shadow.append(style, modal);
        PRIVATE_EVENTS.forEach((type) => shadow.addEventListener(type, (event) => event.stopPropagation()));
      }
      if (!host.isConnected) document.documentElement.appendChild(host);
      raise();
    }

    function observeHost() {
      if (typeof MutationObserver !== 'function' || hostObserver) return;
      hostObserver = new MutationObserver(repairHost);
      const attributes = { attributes: true, attributeFilter: ['style', 'hidden', 'class', 'aria-hidden', 'inert'] };
      hostObserver.observe(document.documentElement, { childList: true, ...attributes });
      hostObserver.observe(host, attributes);
      // Before Chrome 132 a dialog that opens fires no toggle event.
      dialogObserver = new MutationObserver((records) => {
        if (records.some(({ target }) => target.localName === 'dialog' && target.open)) raiseOverPage({ type: 'open' });
      });
      dialogObserver.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
    }

    function finishHide() {
      clearTimeout(hideTimer);
      hideTimer = null;
      if (lockedVisible) return;
      view?.stop();
      host?.remove?.();
      restoreDocumentRootVisibility();
      if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus();
      previousFocus = null;
    }

    function show({ reason, intent = '', state = null, session = null } = {}) {
      // The worker may present the same lock again; keep what the user has typed.
      if (isVisible() && state?.nonce && state.nonce === currentNonce) {
        view.setSession(session);
        return;
      }
      clearTimeout(hideTimer);
      hideTimer = null;
      if (!lockedVisible) previousFocus = document.activeElement;
      currentNonce = state?.nonce || null;
      ensureHost();
      setPageInteractionBlocked(true);
      lockedVisible = true;
      enforceDocumentRootVisibility();
      view.show({ reason, intent, state, session });
      view.startMotion();
      view.focus();
      observeHost();
    }

    function hide() {
      const wasVisible = lockedVisible;
      lockedVisible = false;
      currentNonce = null;
      hostObserver?.disconnect();
      hostObserver = null;
      dialogObserver?.disconnect();
      dialogObserver = null;
      if (!wasVisible) return;
      setPageInteractionBlocked(false);
      if (isStill()) {
        finishHide();
        return;
      }
      // The page is already usable; the card only has to leave.
      view.leave();
      view.el.classList.add('il-leaving');
      hideTimer = setTimeout(() => { view.el.classList.remove('il-leaving'); finishHide(); }, EXIT_MS);
    }

    function isVisible() {
      return Boolean(host && lockedVisible);
    }

    return {
      show,
      hide,
      isVisible,
      setError: (message) => view?.setError(message),
      setSession: (session) => { if (isVisible()) view.setSession(session); },
      syncSafeMode: () => view?.syncSafeMode(),
    };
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
    buildShadowStyles,
    createInterventionOverlay,
    createLockView,
    registerOverlayFonts,
    budgetLeftMs,
    formatClock,
    syncSafeMode,
  });
}(globalThis));
