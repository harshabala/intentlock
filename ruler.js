// ruler.js — the line under the intent doubles as a ruler: drag it to set the minutes.
// It is a pointer shortcut for the minutes field, which stays the accessible control, so it is hidden from
// assistive technology. Arrow Up and Down in the field move by the same step.
import { createLine, drawLine } from './ui.js';

const STEP = 5;
const SPAN = 120; // one ruler length, in minutes; the field accepts up to 480
const MAX = 480;
const LIFT_RADIUS = 72; // px around the pointer in which ticks rise
const REACH = 14; // px the handle can be pulled past either end

export function minutesAt(ratio) {
  return Math.min(SPAN, Math.max(0, Math.round((ratio * SPAN) / STEP) * STEP));
}

export function stepMinutes(value, direction) {
  const current = /^[0-9]+$/.test(value) ? Number(value) : 0;
  const next = direction > 0
    ? Math.floor(current / STEP) * STEP + STEP
    : Math.ceil(current / STEP) * STEP - STEP;
  return Math.min(MAX, Math.max(0, next));
}

// Past an end the handle follows less and less, so the limit is felt rather than hit.
export function resist(overshoot) {
  return Math.sign(overshoot) * REACH * (1 - Math.exp(-Math.abs(overshoot) / 60));
}

export function createRuler(input) {
  const ruler = document.createElement('div');
  ruler.className = 'ruler';
  ruler.setAttribute('aria-hidden', 'true');

  const ticks = [];
  for (let minutes = 0; minutes <= SPAN; minutes += STEP) {
    const tick = document.createElement('span');
    tick.className = minutes % 30 === 0 ? 'tick tick-major' : 'tick';
    tick.style.setProperty('--at', String(minutes / SPAN));
    if (minutes % 30 === 0 && minutes > 0) {
      const name = document.createElement('span');
      name.className = 'tick-name';
      name.textContent = String(minutes);
      tick.appendChild(name);
    }
    ticks.push(tick);
    ruler.appendChild(tick);
  }
  const line = createLine();
  const handle = document.createElement('span');
  handle.className = 'ruler-handle';
  ruler.append(line, handle);

  function sync() {
    const raw = input.value.trim();
    const minutes = /^[0-9]+$/.test(raw) ? Number(raw) : 0;
    const at = Math.min(1, minutes / SPAN);
    drawLine(line, { fill: at });
    ruler.style.setProperty('--at', String(at));
    ruler.classList.toggle('is-set', minutes > 0);
  }

  function write(minutes) {
    const next = minutes > 0 ? String(minutes) : '';
    if (next === input.value) return;
    input.value = next;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function lift(x, width) {
    ticks.forEach((tick, index) => {
      const distance = x === null ? LIFT_RADIUS : Math.abs(x - (index / (ticks.length - 1)) * width);
      const near = Math.max(0, 1 - distance / LIFT_RADIUS);
      tick.style.setProperty('--lift', (near * near).toFixed(3));
    });
  }

  function follow(event) {
    const box = ruler.getBoundingClientRect();
    const x = event.clientX - box.left;
    lift(x, box.width);
    if (!ruler.classList.contains('is-dragging')) return;
    const overshoot = x < 0 ? x : Math.max(0, x - box.width);
    ruler.style.setProperty('--pull', `${resist(overshoot).toFixed(1)}px`);
    write(minutesAt(x / box.width));
  }

  function release() {
    ruler.classList.remove('is-dragging');
    ruler.style.setProperty('--pull', '0px');
  }

  ruler.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); // keep the caret where it is
    ruler.setPointerCapture(event.pointerId);
    ruler.classList.add('is-dragging');
    follow(event);
  });
  ruler.addEventListener('pointermove', follow);
  ruler.addEventListener('pointerup', release);
  ruler.addEventListener('pointercancel', release);
  ruler.addEventListener('pointerleave', () => lift(null, 0));

  input.addEventListener('input', sync);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    write(stepMinutes(input.value.trim(), event.key === 'ArrowUp' ? 1 : -1));
  });
  sync();
  return ruler;
}
