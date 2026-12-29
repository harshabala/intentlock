import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createOverlayDocument } from './overlay-dom.mjs';

const read = (file) => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const VOID = new Set(['meta', 'link', 'input', 'img', 'br', 'hr']);

// Builds popup.html's own markup in the test DOM, so the page and its script are tested together.
function build(html, document) {
  const body = html.slice(html.indexOf('<body'), html.indexOf('</body>')).replace(/<!--[\s\S]*?-->/g, '');
  const stack = [document.body];
  for (const [, close, tag, attrs, selfClose, text] of body.replace(/^<body[^>]*>/, '')
    .matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
    if (text !== undefined) {
      const value = text.trim().replace(/\s+/g, ' ');
      if (value) stack.at(-1).append(value);
    } else if (close) {
      stack.pop();
    } else {
      const el = document.createElement(tag);
      for (const [, name, value] of attrs.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) {
        el.setAttribute(name, value ?? '');
        if (name === 'hidden') el.hidden = true;
      }
      stack.at(-1).appendChild(el);
      if (!selfClose && !VOID.has(tag)) stack.push(el);
    }
  }
}

export async function loadPopup({ chrome, modules }) {
  const { document, matchMedia } = createOverlayDocument();
  build(await read('popup.html'), document);
  const listeners = {};
  document.addEventListener = (type, handler, capture) => {
    listeners[type] ??= [];
    if (capture === true) listeners[type].unshift(handler);
    else listeners[type].push(handler);
  };
  document.querySelector = (selector) => document.body.querySelector(selector);
  document.querySelectorAll = (selector) => document.body.querySelectorAll(selector);
  const window = { matchMedia, closed: 0, close() { this.closed += 1; } };
  const ticks = [];
  const context = vm.createContext({
    ...modules, document, window, chrome, URL, console, addEventListener() {},
    setInterval: (fn) => ticks.push(fn), clearInterval() {}, setTimeout: () => 1,
    requestAnimationFrame: (callback) => callback(),
    isPageDark: () => false,
    IntentLock: { dither: { isReduced: () => true, initGravityField() {} } },
  });
  for (const file of ['ui.js', 'views/session-parts.js', 'popup.js']) {
    const source = (await read(file)).replace(/^import[\s\S]*?;\n/gm, '').replace(/^export /gm, '');
    // Each file keeps its own scope, as a module does; popup.js sees what ui.js exports.
    const exported = {
      'ui.js': 'Object.assign(globalThis, { announce, formatClock, installPage, isStill, setDisclosure });',
      'views/session-parts.js': 'Object.assign(globalThis, { isWaiting, lockedHost });',
    }[file] || '';
    vm.runInContext(`(() => {${source}\n${exported}})();`, context, { filename: file });
  }
  for (const ready of listeners.DOMContentLoaded) await ready();
  const get = (id) => document.getElementById(id);
  return {
    document, window, get,
    text: (id) => get(id).textContent,
    tick: () => ticks.forEach((fn) => fn()),
    pressKey(key) {
      const event = { key, target: document.activeElement, defaultPrevented: false, stopped: false,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
      for (const handler of listeners.keydown || []) if (!event.stopped) handler(event);
      return event;
    },
  };
}
