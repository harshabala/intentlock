// ui.js — small helpers shared by the extension pages. Behaviour follows design/stitch/dither-field.js.
import { isPageDark } from './theme.js';

const EXIT_MS = 150;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function isStill() {
  return globalThis.IntentLock.dither.isReduced();
}

export function icon(name, className = 'text-[16px]') {
  const el = document.createElement('i');
  el.className = `ph ph-${name} ${className}`.trim();
  el.setAttribute('aria-hidden', 'true');
  return el;
}

// Clone a <template> and return its first element. Every id inside is unique per clone.
export function cloneTemplate(id) {
  return document.getElementById(id).content.firstElementChild.cloneNode(true);
}

// Parse markup written in the source. Never pass user, page or provider text to it.
export function markup(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

export function setText(root, selector, text) {
  const el = root.querySelector(selector);
  if (el) el.textContent = text;
  return el;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const pad = (n) => String(n).padStart(2, '0');
  const tail = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return h > 0 ? `${h}:${tail}` : tail;
}

export function restartAnimation(el, className) {
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}

// ── Polite announcer ──────────────────────────────────────────────────

let announcer = null;

export function announce(message) {
  if (!message) return;
  if (!announcer?.isConnected) {
    announcer = document.createElement('div');
    announcer.id = 'il-sr-announcer';
    announcer.className = 'sr-only';
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    document.body.appendChild(announcer);
  }
  announcer.textContent = '';
  requestAnimationFrame(() => { announcer.textContent = String(message); });
}

// ── Leaving the screen: .surface-exit, then gone ──────────────────────

export function exitSurface(el, done) {
  el.classList.remove('modal-enter', 'disclosure-enter', 'spring-enter');
  if (isStill()) { done?.(); return; }
  el.classList.add('surface-exit');
  setTimeout(() => {
    if (!el.classList.contains('surface-exit')) return; // reopened meanwhile
    el.classList.remove('surface-exit');
    done?.();
  }, EXIT_MS);
}

// ── Dialogs ───────────────────────────────────────────────────────────
// Markup: an outer backdrop with `hidden`, holding the panel. Escape, a click on the backdrop and any
// [data-modal-close] close it; focus is trapped inside and goes back to the opener.

let openModal = null;

export function isModalOpen() {
  return openModal !== null;
}

export function openDialog(modal, { onClose } = {}) {
  if (openModal?.modal === modal) return;
  if (openModal) closeDialog(openModal.modal, { instant: true });
  openModal = { modal, onClose, returnTo: document.activeElement };
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.classList.remove('surface-exit');
  modal.hidden = false;
  if (!isStill()) modal.classList.add('modal-enter');
  if (!modal.dataset.dialogReady) {
    modal.dataset.dialogReady = '1';
    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.closest?.('[data-modal-close]')) closeDialog(modal);
    });
  }
  (modal.querySelector('[data-autofocus]') || modal.querySelector(FOCUSABLE))?.focus();
}

export function closeDialog(modal, { instant = false } = {}) {
  if (openModal?.modal !== modal) return;
  const { onClose, returnTo } = openModal;
  openModal = null;
  const finish = () => { modal.hidden = true; };
  if (instant) finish();
  else exitSurface(modal, finish);
  if (returnTo?.isConnected) returnTo.focus?.();
  onClose?.();
}

function trapTab(e) {
  const items = [...openModal.modal.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = openModal.modal.contains(document.activeElement);
  if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
}

// ── Disclosures: a trigger with aria-expanded and aria-controls ───────

export function setDisclosure(trigger, open) {
  const panel = document.getElementById(trigger.getAttribute('aria-controls'));
  trigger.setAttribute('aria-expanded', String(open));
  trigger.querySelector('.ph-caret-down')?.classList.toggle('rotate-180', open);
  if (!panel) return;
  if (open) {
    panel.classList.remove('surface-exit');
    panel.hidden = false;
    if (!isStill()) panel.classList.add('disclosure-enter');
  } else if (!panel.hidden) {
    exitSurface(panel, () => { panel.hidden = true; });
  }
}

export function bindDisclosure(trigger, onToggle) {
  trigger.addEventListener('click', () => {
    const open = trigger.getAttribute('aria-expanded') !== 'true';
    setDisclosure(trigger, open);
    onToggle?.(open);
  });
}

// ── Info tooltips: one portal, clamped to the window, for every .info-tip-wrap ──

let tip = null;
let tipButton = null;

function placeTip() {
  const rect = tipButton.getBoundingClientRect();
  const box = tip.getBoundingClientRect();
  const margin = 12;
  const gap = 8;
  const left = Math.max(margin, Math.min(rect.left + rect.width / 2 - box.width / 2, innerWidth - box.width - margin));
  let top = rect.bottom + gap;
  if (top + box.height > innerHeight - margin && rect.top - gap - box.height >= margin) top = rect.top - gap - box.height;
  else top = Math.max(margin, Math.min(top, innerHeight - box.height - margin));
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function hideTip() {
  if (!tipButton) return false;
  tipButton.removeAttribute('aria-describedby');
  tipButton = null;
  tip.removeAttribute('data-open');
  tip.hidden = true;
  return true;
}

function showTip(wrap) {
  const button = wrap.querySelector('.info-tip-btn') || wrap.querySelector('button');
  const text = wrap.querySelector('.info-tip-panel')?.textContent.trim().replace(/\s+/g, ' ');
  if (!button || !text || button === tipButton) return;
  hideTip();
  tipButton = button;
  tip.textContent = text;
  if (isPageDark() || button.closest('.bg-dark-surface, .dark')) tip.setAttribute('data-tip-dark', '1');
  else tip.removeAttribute('data-tip-dark');
  tip.hidden = false;
  tip.setAttribute('data-open', 'true');
  button.setAttribute('aria-describedby', tip.id);
  placeTip();
}

function installTooltips() {
  tip = document.createElement('div');
  tip.id = 'il-tooltip-portal';
  tip.className = 'il-tooltip-portal';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.appendChild(tip);
  document.body.setAttribute('data-tip-portal', '1');
  const wrapOf = (target) => target?.closest?.('.info-tip-wrap');
  document.addEventListener('mouseover', (e) => { const wrap = wrapOf(e.target); if (wrap) showTip(wrap); });
  document.addEventListener('mouseout', (e) => { const wrap = wrapOf(e.target); if (wrap && !wrap.contains(e.relatedTarget)) hideTip(); });
  // A re-render can remove the button under the pointer, and then no mouseout ever comes.
  document.addEventListener('mousemove', () => { if (tipButton && !tipButton.isConnected) hideTip(); });
  document.addEventListener('focusin', (e) => { const wrap = wrapOf(e.target); if (wrap) showTip(wrap); });
  document.addEventListener('focusout', (e) => { const wrap = wrapOf(e.target); if (wrap && !wrap.contains(e.relatedTarget)) hideTip(); });
  addEventListener('scroll', hideTip, true);
  addEventListener('resize', hideTip);
}

// ── Page set-up ───────────────────────────────────────────────────────

// Start the dither fields inside `root`. Call again after rendering a new view.
export function initDither(root = document) {
  root.querySelectorAll('.dither-gravity').forEach((host) => {
    globalThis.IntentLock.dither.initGravityField(host, { isDark: isPageDark });
  });
}

function onKeydown(e) {
  if (e.key === 'Tab' && openModal) { trapTab(e); return; }
  if (e.key === 'Escape') {
    if (hideTip()) return;
    if (openModal) { e.preventDefault(); closeDialog(openModal.modal); return; }
    const trigger = document.querySelector('[aria-expanded="true"]');
    if (trigger) { trigger.click(); trigger.focus(); }
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && e.target.matches?.('input, textarea, form *')) {
    const scope = e.target.closest('form') || e.target.closest('main') || document;
    const submit = scope.querySelector('button[type="submit"]:not(:disabled), [data-component-variant="primary"]:not(:disabled)');
    if (submit) { e.preventDefault(); submit.click(); }
  }
}

let installed = false;

export function installPage() {
  if (installed) return;
  installed = true;
  installTooltips();
  document.addEventListener('keydown', onKeydown);
  initDither();
}

// True when a single-key shortcut should be left to the control that has focus.
export function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, button, a, summary, [contenteditable="true"]'));
}
