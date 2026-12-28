import { webcrypto as crypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createPageDocument } from './page-dom.mjs';

const root = new URL('../../', import.meta.url);

// Turns a module's imports and exports into calls, so its files run in one vm context without a flag.
function toFunction(source, name) {
  const exported = [];
  const body = source
    .replace(/^import\s+'([^']+)';$/gm, "__import('$1');")
    .replace(/^import\s+\{([^}]*)\}\s+from\s+'([^']+)';$/gm, (_all, list, from) => `const {${list.replace(/ as /g, ': ')}} = __import('${from}');`)
    .replace(/^export \{([^}]*)\};$/gm, (_all, list) => { exported.push(...list.split(',').map((name) => name.trim())); return ''; })
    .replace(/^export (async function|function|const|let|class) (\w+)/gm, (_all, kind, name) => { exported.push(name); return `${kind} ${name}`; });
  const left = body.match(/^(import|export) .*$/m);
  if (left) throw new Error(`session-page cannot load "${left[0]}" in ${name}`);
  return `(function (__import, __exports) { 'use strict'; ${body}\nObject.assign(__exports, { ${exported.join(', ')} }); })`;
}

async function loadModule(url, context, cache, shared) {
  if (cache.has(url.href)) return;
  const name = url.href.slice(root.href.length);
  if (shared[name]) { cache.set(url.href, { exports: shared[name] }); return; }
  const source = await readFile(url, 'utf8');
  const record = { exports: {}, source };
  cache.set(url.href, record);
  for (const [, from] of source.matchAll(/^(?:import|\})[^;]*?'(\.[^']+)';$/gm)) await loadModule(new URL(from, url), context, cache, shared);
}

function run(url, context, cache) {
  const record = cache.get(url.href);
  if (record.source === undefined || record.started) return record.exports;
  record.started = true;
  const factory = vm.runInContext(toFunction(record.source, url.pathname), context, { filename: url.pathname });
  factory((from) => run(new URL(from, url), context, cache), record.exports);
  return record.exports;
}

// Opens the shipped newtab.html with its real modules. `shared` replaces a module by file name.
export async function openSessionPage({ chrome, search = '', shared = {}, now = null } = {}) {
  const document = createPageDocument(await readFile(new URL('newtab.html', root), 'utf8'));
  const location = { search, href: `chrome-extension://privacy-test/newtab.html${search}` };
  const ticks = new Map();
  const later = [];
  let nextId = 1;
  const media = { matches: true, addEventListener() {}, removeEventListener() {} };
  const clock = now === null ? Date : class extends Date {
    constructor(...args) { super(...(args.length > 0 ? args : [now.ms])); }
    static now() { return now.ms; }
  };
  const context = vm.createContext({
    document, chrome, location, URL, URLSearchParams, crypto, console, Date: clock, structuredClone, queueMicrotask,
    performance: { now: () => 0 }, navigator: { platform: 'MacIntel', userAgent: '' }, innerWidth: 1280, innerHeight: 800,
    matchMedia: () => media, addEventListener() {}, removeEventListener() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: (callback) => { later.push(callback); return later.length; }, cancelAnimationFrame() {},
    setTimeout: (callback) => { later.push(callback); return later.length; }, clearTimeout() {},
    setInterval: (callback) => { ticks.set(nextId, callback); return nextId++; }, clearInterval: (id) => ticks.delete(id),
    ResizeObserver: class { observe() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  });
  vm.runInContext('globalThis.window = globalThis;', context);
  const cache = new Map();
  const entry = new URL('newtab.js', root);
  await loadModule(entry, context, cache, shared);
  run(entry, context, cache);
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      later.splice(0).forEach((callback) => callback(0));
    }
  };
  await settle();
  const view = document.getElementById('view');
  return {
    document, view, location, settle, ticks,
    get: (id) => document.getElementById(id),
    text: (id) => document.getElementById(id).textContent.trim().replace(/\s+/g, ' '),
    tick: () => [...ticks.values()].forEach((callback) => callback()),
    press: (key, target = document.activeElement) => {
      const event = { type: 'keydown', key };
      target.dispatchEvent(event);
      return event;
    },
  };
}
