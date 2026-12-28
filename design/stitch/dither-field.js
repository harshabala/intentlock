/* IntentLock 2.0 — Interactive Gravity-Warp Dither Field, Safe-Mode & Button Contrast Engine */
(function () {
  const REDUCE_KEY = 'intentlock_reduce_dither';
  const AI_STATE_KEY = 'intentlock_ai_state';
  const THEME_KEY = 'intentlock_workspace_dark';

  function isReduced() {
    return (
      localStorage.getItem(REDUCE_KEY) === 'true' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function applyWorkspaceTheme() {
    if (document.documentElement.classList.contains('dark')) return;
    const isDark = localStorage.getItem(THEME_KEY) === 'true';
    document.documentElement.classList.toggle('workspace-dark', isDark);
  }

  function applyReduceState() {
    const reduced = isReduced();
    document.documentElement.setAttribute('data-reduce-dither', reduced ? 'true' : 'false');
    document.querySelectorAll('.dither-gravity-canvas').forEach((c) => {
      c.style.display = reduced ? 'none' : 'block';
    });
  }

  applyWorkspaceTheme();
  applyReduceState();

  window.addEventListener('intentlock:dither-toggle', (e) => {
    const next = Boolean(e.detail && e.detail.reduced);
    localStorage.setItem(REDUCE_KEY, next ? 'true' : 'false');
    applyReduceState();
  });

  window.addEventListener('intentlock:theme-toggle', (e) => {
    const next = Boolean(e.detail && e.detail.dark);
    localStorage.setItem(THEME_KEY, next ? 'true' : 'false');
    applyWorkspaceTheme();
  });

  // 1. Gravity / Warp Ordered Dither Canvas Engine
  function initGravityField(host) {
    if (!host || host.dataset.gravityInit === '1') return;
    host.dataset.gravityInit = '1';

    const canvas = document.createElement('canvas');
    canvas.className = 'dither-gravity-canvas absolute inset-0 w-full h-full pointer-events-none';
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    const isDark = () =>
      document.documentElement.classList.contains('dark') ||
      document.documentElement.classList.contains('workspace-dark');
    const spacing = parseInt(host.dataset.ditherSpacing || '16', 10);
    const radius = 135;
    const strength = 24;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let mouse = { x: -9999, y: -9999, active: false };
    let dots = [];
    let rafId = null;

    function buildDots() {
      dots = [];
      const cols = Math.ceil(width / spacing) + 1;
      const rows = Math.ceil(height / spacing) + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const ox = c * spacing + (r % 2 === 0 ? 0 : spacing * 0.5);
          const oy = r * spacing;
          dots.push({ ox, oy, x: ox, y: oy, vx: 0, vy: 0, size: (r + c) % 3 === 0 ? 1.35 : 0.9 });
        }
      }
    }

    function resize() {
      const rect = host.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      if (width === 0 || height === 0) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildDots();
      drawStatic();
    }

    function drawStatic() {
      if (!ctx || isReduced()) return;
      ctx.clearRect(0, 0, width, height);
      const dark = isDark();
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.22)';
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        ctx.fillRect(d.x, d.y, d.size, d.size);
      }
    }

    function tick() {
      if (isReduced()) {
        rafId = null;
        return;
      }
      ctx.clearRect(0, 0, width, height);
      const dark = isDark();
      let moving = false;

      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        let tx = d.ox;
        let ty = d.oy;
        let distRatio = 0;

        if (mouse.active) {
          const dx = d.ox - mouse.x;
          const dy = d.oy - mouse.y;
          const dist = Math.hypot(dx, dy);
          if (dist < radius && dist > 0.5) {
            const force = Math.pow(1 - dist / radius, 1.75);
            distRatio = force;
            // Push away + slight downward gravity warp
            tx += (dx / dist) * force * strength;
            ty += (dy / dist) * force * strength + force * 7;
          }
        }

        // Spring physics back to target
        d.vx = (d.vx + (tx - d.x) * 0.18) * 0.72;
        d.vy = (d.vy + (ty - d.y) * 0.18) * 0.72;
        d.x += d.vx;
        d.y += d.vy;

        if (Math.abs(d.vx) > 0.03 || Math.abs(d.vy) > 0.03 || distRatio > 0.01) {
          moving = true;
        }

        // System 2 Samaritan rim highlight on high-warp boundary
        if (distRatio > 0.55) {
          ctx.fillStyle = 'rgba(255, 42, 0, 0.75)';
        } else {
          const alpha = (dark ? 0.28 : 0.22) + distRatio * 0.35;
          ctx.fillStyle = dark ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
        }
        const s = d.size + distRatio * 1.1;
        ctx.fillRect(d.x - s * 0.5, d.y - s * 0.5, s, s);
      }

      if (moving || mouse.active) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    }

    function startLoop() {
      if (!rafId && !isReduced()) {
        rafId = requestAnimationFrame(tick);
      }
    }

    const parentScope = host.parentElement || document;
    parentScope.addEventListener('pointermove', (e) => {
      if (isReduced()) return;
      const rect = host.getBoundingClientRect();
      mouse.x = e.clientX - rect.left;
      mouse.y = e.clientY - rect.top;
      mouse.active = mouse.x >= -radius && mouse.x <= width + radius && mouse.y >= -radius && mouse.y <= height + radius;
      if (mouse.active) startLoop();
    });

    parentScope.addEventListener('pointerleave', () => {
      mouse.active = false;
      startLoop();
    });

    window.addEventListener('resize', resize);
    window.addEventListener('intentlock:dither-toggle', () => {
      if (!isReduced()) {
        resize();
        startLoop();
      }
    });

    resize();
  }

  document.addEventListener('DOMContentLoaded', () => {
    applyReduceState();
    document.querySelectorAll('.dither-gravity').forEach(initGravityField);

    // 3. Global AI Status / Fallback Heuristic Banner Cycling
    const aiBanner = document.getElementById('ai-status-banner');
    if (aiBanner) {
      const states = [
        {
          id: 'unconfigured',
          badge: 'Local · Heuristics',
          title: 'Local AI not configured — default heuristics active',
          detail: 'Domain rules & keyword matching are guarding this session. Configure Ollama or WebGPU in Settings.',
          signal: true,
        },
        {
          id: 'unreachable',
          badge: 'Local AI · Error',
          title: 'Local AI endpoint unreachable (127.0.0.1:11434) — fallback active',
          detail: 'Could not reach local model daemon. IntentLock fell back to deterministic heuristic rules.',
          signal: true,
        },
        {
          id: 'timeout',
          badge: 'Local AI · Timeout',
          title: 'Model inference timed out (>1200ms) — heuristic guard active',
          detail: 'On-device model overloaded. Using fast local pattern rules until next check-in.',
          signal: true,
        },
        {
          id: 'local_online',
          badge: 'Local AI · Ready',
          title: 'Local AI active (Llama-3.2-3B · On-device)',
          detail: 'Semantic intent classification running locally with zero external network calls.',
          signal: false,
        },
      ];

      function renderAiState(stateId) {
        const st = states.find((s) => s.id === stateId) || states[0];
        localStorage.setItem(AI_STATE_KEY, st.id);
        const titleEl = aiBanner.querySelector('[data-ai-title]');
        const detailEl = aiBanner.querySelector('[data-ai-detail]');
        const dotEl = aiBanner.querySelector('[data-ai-dot]');
        if (titleEl) titleEl.textContent = st.title;
        if (detailEl) detailEl.textContent = st.detail;
        if (dotEl) {
          dotEl.className = st.signal
            ? 'w-[8px] h-[8px] rounded-full bg-signal shrink-0'
            : 'w-[8px] h-[8px] rounded-full bg-light-primary dark:bg-dark-primary shrink-0';
        }
        const headerBadge = document.querySelector('[data-component-id="badge-numeric"] [data-design-text-token="label-sm"]');
        if (headerBadge) headerBadge.textContent = st.badge;
      }

      const saved = localStorage.getItem(AI_STATE_KEY) || 'unconfigured';
      renderAiState(saved);

      const cycleBtn = aiBanner.querySelector('[data-ai-cycle]');
      if (cycleBtn) {
        cycleBtn.addEventListener('click', () => {
          const cur = localStorage.getItem(AI_STATE_KEY) || 'unconfigured';
          const idx = states.findIndex((s) => s.id === cur);
          const next = states[(idx + 1) % states.length];
          renderAiState(next.id);
          aiBanner.classList.remove('spring-pop');
          void aiBanner.offsetWidth;
          aiBanner.classList.add('spring-pop');
        });
      }
    }

    // 4. Global Viewport-Aware Tooltip Portal (prevents clipping inside overflow-hidden cards & popups)
    const wraps = document.querySelectorAll('.info-tip-wrap');
    if (wraps.length > 0) {
      document.body.setAttribute('data-tip-portal', '1');
      const portal = document.createElement('div');
      portal.id = 'il-tooltip-portal';
      portal.setAttribute('role', 'tooltip');
      portal.className = 'il-tooltip-portal';
      portal.hidden = true;
      document.body.appendChild(portal);

      let activeBtn = null;

      function positionPortal(btn) {
        const rect = btn.getBoundingClientRect();
        const tipRect = portal.getBoundingClientRect();
        const margin = 12;
        const gap = 8;

        let left = rect.left + rect.width / 2 - tipRect.width / 2;
        left = Math.max(margin, Math.min(left, window.innerWidth - tipRect.width - margin));

        let top = rect.bottom + gap;
        if (top + tipRect.height > window.innerHeight - margin && rect.top - gap - tipRect.height >= margin) {
          top = rect.top - gap - tipRect.height;
        } else {
          top = Math.max(margin, Math.min(top, window.innerHeight - tipRect.height - margin));
        }

        portal.style.left = Math.round(left) + 'px';
        portal.style.top = Math.round(top) + 'px';
      }

      function showTip(btn, panel) {
        const text = (panel.textContent || '').trim();
        if (!text) return;
        activeBtn = btn;
        portal.textContent = text;
        if (btn.closest('.bg-dark-surface, .dark')) {
          portal.setAttribute('data-tip-dark', '1');
        } else {
          portal.removeAttribute('data-tip-dark');
        }
        portal.hidden = false;
        portal.setAttribute('data-open', 'true');
        btn.setAttribute('aria-describedby', 'il-tooltip-portal');
        positionPortal(btn);
      }

      function hideTip(btn) {
        if (btn && activeBtn !== btn) return;
        if (activeBtn) activeBtn.removeAttribute('aria-describedby');
        activeBtn = null;
        portal.removeAttribute('data-open');
        portal.hidden = true;
      }

      wraps.forEach((wrap) => {
        const btn = wrap.querySelector('.info-tip-btn') || wrap.querySelector('button');
        const panel = wrap.querySelector('.info-tip-panel');
        if (!btn || !panel) return;

        wrap.addEventListener('mouseenter', () => showTip(btn, panel));
        wrap.addEventListener('mouseleave', () => hideTip(btn));
        wrap.addEventListener('focusin', () => showTip(btn, panel));
        wrap.addEventListener('focusout', (e) => {
          if (!wrap.contains(e.relatedTarget)) hideTip(btn);
        });
      });

      window.addEventListener('scroll', () => hideTip(), true);
      window.addEventListener('resize', () => {
        if (activeBtn && !portal.hidden) positionPortal(activeBtn);
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') hideTip();
      });
    }

    // 5. Global Keyboard Ergonomics, Modal Focus Trap & Live Status Announcer
    const announcer = document.createElement('div');
    announcer.id = 'il-sr-announcer';
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    announcer.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;';
    document.body.appendChild(announcer);

    window.ilAnnounce = (msg) => {
      if (!msg) return;
      announcer.textContent = '';
      requestAnimationFrame(() => { announcer.textContent = String(msg); });
    };

    const FOCUSABLE_SEL = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    let lastFocusedBeforeModal = null;

    function getVisibleModal() {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      for (const d of dialogs) {
        if (!d.hidden && !d.classList.contains('hidden') && d.getAttribute('aria-hidden') !== 'true' && d.offsetParent !== null) {
          return d;
        }
      }
      return null;
    }

    // Observe dialogs opening/closing to auto-focus first control & restore focus on close
    document.querySelectorAll('[role="dialog"]').forEach((dialog) => {
      let wasOpen = !dialog.classList.contains('hidden') && !dialog.hidden && dialog.getAttribute('aria-hidden') !== 'true';
      const obs = new MutationObserver(() => {
        const isOpen = !dialog.classList.contains('hidden') && !dialog.hidden && dialog.getAttribute('aria-hidden') !== 'true';
        if (isOpen && !wasOpen) {
          lastFocusedBeforeModal = document.activeElement;
          const focusables = dialog.querySelectorAll(FOCUSABLE_SEL);
          if (focusables.length > 0) {
            const preferred = dialog.querySelector('[data-autofocus]') || focusables[0];
            requestAnimationFrame(() => preferred.focus());
          }
        } else if (!isOpen && wasOpen) {
          if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
            lastFocusedBeforeModal.focus();
            lastFocusedBeforeModal = null;
          }
        }
        wasOpen = isOpen;
      });
      obs.observe(dialog, { attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'style'] });
    });

    document.addEventListener('keydown', (e) => {
      const activeModal = getVisibleModal();

      // Trap Tab inside open modal
      if (e.key === 'Tab' && activeModal) {
        const focusables = Array.from(activeModal.querySelectorAll(FOCUSABLE_SEL)).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
        return;
      }

      // Esc closes open modal or collapses open inline disclosure
      if (e.key === 'Escape') {
        if (activeModal) {
          const closeBtn = activeModal.querySelector('[data-modal-close], #cancel-end-btn, #end-cancel-btn, #cancel-clear-btn, button[aria-label*="Close" i], button[aria-label*="Cancel" i]');
          if (closeBtn) {
            closeBtn.click();
          } else {
            activeModal.classList.add('hidden');
            activeModal.setAttribute('aria-hidden', 'true');
          }
          return;
        }
        const openDisclosure = document.querySelector('[aria-expanded="true"]');
        if (openDisclosure) {
          openDisclosure.click();
        }
        return;
      }

      // Cmd/Ctrl + Enter triggers primary submit from inputs/textareas/forms
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        const target = e.target;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.closest('form'))) {
          const scope = target.closest('form') || target.closest('main') || document;
          const submitBtn = scope.querySelector('button[type="submit"]:not(:disabled), [data-component-variant="primary"]:not(:disabled)');
          if (submitBtn) {
            e.preventDefault();
            submitBtn.click();
          }
        }
      }
    });
  });
})();
