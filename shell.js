// shell.js — the header every full-page view shares, and the keyboard shortcuts dialog behind "?".
import './theme.js';
import { announce, icon, installPage, isTyping, markup, openDialog } from './ui.js';

const VIEWS = [
  ['session', 'Session', 'newtab.html'],
  ['console', 'Console', 'console.html'],
  ['history', 'History', 'history.html'],
  ['settings', 'Settings', 'options.html'],
];
const LINK = 'h-full inline-flex items-center font-label text-label-lg border-b-2 whitespace-nowrap';
const CURRENT = 'text-light-on-surface border-light-outline';
const OTHER = 'text-light-on-surface-variant hover:text-light-on-surface border-transparent transition-colors duration-state-change';
export const POPUP_PILL = 'inline-flex items-center gap-xs h-[28px] px-xs sm:px-sm min-w-0 bg-light-surface-container-low text-light-on-surface-variant border border-light-outline-variant rounded-sm font-label text-label-sm hover:border-light-outline hover:text-light-on-surface transition-colors duration-state-change whitespace-nowrap';

export function createNavLink([id, label, href], current) {
  const link = document.createElement('a');
  link.href = href;
  link.className = `${LINK} ${id === current ? CURRENT : OTHER}`;
  if (id === current) link.setAttribute('aria-current', 'page');
  const text = document.createElement('span');
  text.textContent = label;
  link.appendChild(text);
  return link;
}

export function createNavLinks(current) {
  return VIEWS.map((view) => createNavLink(view, current));
}

// Back to the toolbar popup. Chrome can refuse (no focused window, older versions), so say what to do instead.
export async function openPopup() {
  try {
    await chrome.action.openPopup();
  } catch {
    announce('Click the IntentLock icon in the toolbar to open the popup.');
  }
}

export function createPopupPill() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = POPUP_PILL;
  button.dataset.componentVariant = 'icon';
  button.setAttribute('aria-label', 'Return to compact toolbar popup view');
  button.title = 'Return to compact toolbar popup view';
  const text = document.createElement('span');
  text.className = 'hidden sm:inline';
  text.textContent = 'Popup';
  button.append(icon('arrows-in-simple', 'text-[14px]'), text);
  button.addEventListener('click', openPopup);
  return button;
}

export function createBrand() {
  return markup(`
    <a href="newtab.html" class="inline-flex items-center gap-sm font-headline text-headline-md text-light-on-surface tracking-tight">
      <span class="il-mark w-6 h-6 shrink-0" aria-hidden="true"></span>
      <span>IntentLock</span>
    </a>`);
}

// `badge`: an optional status label beside the brand, as on Budget Exceeded ("Overrun").
export function renderHeader(current, { badge = null } = {}) {
  const header = markup(`
    <header class="border-b border-light-outline-variant bg-light-surface sticky top-0 z-20">
      <div class="max-w-2xl mx-auto px-lg min-h-[56px] flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-md">
        <div data-brand class="h-[48px] sm:h-[56px] flex items-center gap-sm"></div>
        <nav aria-label="Primary" class="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-sm h-[44px] sm:h-[56px] border-t sm:border-t-0 border-light-outline-variant"></nav>
      </div>
    </header>`);
  const brand = header.querySelector('[data-brand]');
  brand.appendChild(createBrand());
  if (badge) {
    const el = markup(`
      <span role="status" class="inline-flex items-center gap-sm px-sm py-xs bg-light-surface-container-low text-light-on-surface border border-light-outline rounded-sm font-label text-label-sm whitespace-nowrap">
        <span class="signal-pulse inline-block w-sm h-sm bg-signal rounded-full" aria-hidden="true"></span>
        <span data-badge></span>
      </span>`);
    el.querySelector('[data-badge]').textContent = badge;
    brand.appendChild(el);
  }
  const nav = header.querySelector('nav');
  if (!badge) nav.classList.add('sm:gap-lg');
  nav.append(...createNavLinks(current), createPopupPill());
  const host = document.getElementById('app-header');
  host.replaceChildren(header);
  return header;
}

const SHORTCUTS = [
  ['Lock in from the intent form', 'Enter'],
  ['Pause or resume timer', 'Space'],
  ['Answer a check-in', '1 / 2 / 3'],
  ['Open shortcuts', '?'],
  ['Close dialog', 'Esc'],
];

export function showShortcuts() {
  let modal = document.getElementById('shortcuts-modal');
  if (!modal) {
    modal = markup(`
      <div id="shortcuts-modal" hidden aria-labelledby="shortcuts-title" class="fixed inset-0 z-30 bg-light-primary/40 flex items-center justify-center p-lg">
        <article class="w-full max-w-[380px] bg-light-surface border border-light-outline rounded-sm p-lg flex flex-col gap-md">
          <header class="flex items-center justify-between border-b border-light-outline-variant pb-sm">
            <h2 id="shortcuts-title" class="font-title text-title-md text-light-on-surface">Keyboard shortcuts</h2>
            <button type="button" data-modal-close data-component-variant="icon" aria-label="Close" class="w-[32px] h-[32px] inline-flex items-center justify-center bg-light-surface text-light-on-surface border border-light-outline-variant rounded-sm hover:border-light-outline">
              <i class="ph ph-x text-[16px]" aria-hidden="true"></i>
            </button>
          </header>
          <dl class="flex flex-col gap-sm text-body-md"></dl>
        </article>
      </div>`);
    const list = modal.querySelector('dl');
    for (const [what, key] of SHORTCUTS) {
      const row = markup(`
        <div class="flex items-center justify-between">
          <dt class="text-light-on-surface-variant"></dt>
          <dd class="font-label text-label-sm px-sm py-xs border border-light-outline-variant rounded-sm"></dd>
        </div>`);
      row.querySelector('dt').textContent = what;
      row.querySelector('dd').textContent = key;
      list.appendChild(row);
    }
    document.body.appendChild(modal);
  }
  openDialog(modal);
}

// Call once per full page.
export function installShell(current, options) {
  installPage();
  renderHeader(current, options);
  document.addEventListener('keydown', (e) => {
    if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.target.closest?.('input, textarea, select')) {
      e.preventDefault();
      showShortcuts();
    }
  });
}

export { isTyping };
