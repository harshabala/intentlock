// dither-engine.js — the interactive gravity-warp dither field from design/stitch/dither-field.js.
// A classic script, so the content-script overlays and the extension pages share one engine.

(function exposeDither(root) {
  const RADIUS = 135;
  const STRENGTH = 24;
  const SIGNAL = 'rgba(255, 42, 0, 0.75)';
  let safeMode = false;
  const fields = new Set();

  function isReduced() {
    return safeMode || root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // Photosensitive safe mode: no animated dither anywhere.
  function setSafeMode(next) {
    safeMode = Boolean(next);
    fields.forEach((field) => field.refresh());
  }

  // `host` is an absolutely positioned layer; the pointer is followed across its parent.
  function initGravityField(host, { isDark = () => false } = {}) {
    if (!host || host.dataset.gravityInit === '1') return null;
    host.dataset.gravityInit = '1';

    const canvas = document.createElement('canvas');
    canvas.className = 'dither-gravity-canvas absolute inset-0 w-full h-full pointer-events-none';
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return null;

    const spacing = Number.parseInt(host.dataset.ditherSpacing || '16', 10);
    const mouse = { x: -9999, y: -9999, active: false };
    let width = 0;
    let height = 0;
    let dots = [];
    let frame = null;

    const ink = (alpha) => (isDark() ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`);
    const restAlpha = () => (isDark() ? 0.28 : 0.22);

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

    function drawStatic() {
      ctx.clearRect(0, 0, width, height);
      if (isReduced()) return;
      ctx.fillStyle = ink(restAlpha());
      for (const d of dots) ctx.fillRect(d.x, d.y, d.size, d.size);
    }

    function resize() {
      const rect = host.getBoundingClientRect();
      if (rect.width === width && rect.height === height) return;
      width = rect.width;
      height = rect.height;
      if (width === 0 || height === 0) return;
      const dpr = Math.min(root.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildDots();
      drawStatic();
    }

    function tick() {
      frame = null;
      if (isReduced() || !host.isConnected) return;
      ctx.clearRect(0, 0, width, height);
      const rest = restAlpha();
      let moving = false;
      for (const d of dots) {
        let tx = d.ox;
        let ty = d.oy;
        let warp = 0;
        if (mouse.active) {
          const dx = d.ox - mouse.x;
          const dy = d.oy - mouse.y;
          const dist = Math.hypot(dx, dy);
          if (dist < RADIUS && dist > 0.5) {
            warp = (1 - dist / RADIUS) ** 1.75;
            // Pushed away from the pointer, with a slight downward pull.
            tx += (dx / dist) * warp * STRENGTH;
            ty += (dy / dist) * warp * STRENGTH + warp * 7;
          }
        }
        d.vx = (d.vx + (tx - d.x) * 0.18) * 0.72;
        d.vy = (d.vy + (ty - d.y) * 0.18) * 0.72;
        d.x += d.vx;
        d.y += d.vy;
        if (Math.abs(d.vx) > 0.03 || Math.abs(d.vy) > 0.03) moving = true;
        ctx.fillStyle = warp > 0.55 ? SIGNAL : ink(rest + warp * 0.35);
        const s = d.size + warp * 1.1;
        ctx.fillRect(d.x - s * 0.5, d.y - s * 0.5, s, s);
      }
      // Stop when everything has settled, even under a resting pointer; the next move starts it again.
      if (moving) start();
    }

    function start() {
      if (!frame && !isReduced()) frame = root.requestAnimationFrame(tick);
    }

    const scope = host.parentElement || document;
    const onMove = (e) => {
      if (isReduced()) return;
      const rect = host.getBoundingClientRect();
      mouse.x = e.clientX - rect.left;
      mouse.y = e.clientY - rect.top;
      mouse.active = mouse.x >= -RADIUS && mouse.x <= width + RADIUS && mouse.y >= -RADIUS && mouse.y <= height + RADIUS;
      if (mouse.active) start();
    };
    const onLeave = () => { mouse.active = false; start(); };
    scope.addEventListener('pointermove', onMove);
    scope.addEventListener('pointerleave', onLeave);
    const observer = new root.ResizeObserver(resize);
    observer.observe(host);

    const field = {
      refresh() { canvas.style.display = isReduced() ? 'none' : 'block'; drawStatic(); },
      destroy() {
        if (frame) root.cancelAnimationFrame(frame);
        observer.disconnect();
        scope.removeEventListener('pointermove', onMove);
        scope.removeEventListener('pointerleave', onLeave);
        fields.delete(field);
        canvas.remove();
        delete host.dataset.gravityInit;
      },
    };
    fields.add(field);
    resize();
    field.refresh();
    return field;
  }

  root.IntentLock ??= {};
  Object.defineProperty(root.IntentLock, 'dither', {
    configurable: false, enumerable: true, writable: false,
    value: Object.freeze({ initGravityField, isReduced, setSafeMode }),
  });
}(globalThis));
