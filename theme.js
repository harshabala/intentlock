// theme.js — applies the stored workspace theme and photosensitive safe mode before the page is shown.
import './dither-engine.js';

const media = window.matchMedia('(prefers-color-scheme: dark)');
let current = 'light';

function isDark(theme) {
  return theme === 'dark' || (theme === 'auto' && media.matches);
}

export function applyTheme(theme = 'light', root = document.documentElement) {
  current = theme;
  // Pages that are always dark carry .dark themselves.
  if (!root.classList.contains('dark')) root.classList.toggle('workspace-dark', isDark(theme));
  root.classList.add('theme-ready');
}

export function applyReduceDither(reduced, root = document.documentElement) {
  globalThis.IntentLock.dither.setSafeMode(reduced);
  root.setAttribute('data-reduce-dither', globalThis.IntentLock.dither.isReduced() ? 'true' : 'false');
}

export function isPageDark(root = document.documentElement) {
  return root.classList.contains('dark') || root.classList.contains('workspace-dark');
}

chrome.storage.local.get(['theme', 'reduceDither'], (result) => {
  applyReduceDither(result?.reduceDither === true);
  applyTheme(result?.theme || 'light');
});

media.addEventListener('change', () => { if (current === 'auto') applyTheme('auto'); });

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.theme) applyTheme(changes.theme.newValue || 'light');
  if (changes.reduceDither) applyReduceDither(changes.reduceDither.newValue === true);
});

// The toolbar icon follows the browser's colours. Only a page can read them, so it tells the worker.
function reportIconTheme() {
  chrome.runtime.sendMessage({ type: 'ICON_THEME', dark: media.matches }, () => { void chrome.runtime.lastError; });
}
reportIconTheme();
media.addEventListener('change', reportIconTheme);
