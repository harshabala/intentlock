// A small DOM for testing a whole extension page: it parses the shipped HTML, clones templates,
// matches the selectors the pages use, and bubbles events. No layout.
const VOID = new Set(['area', 'br', 'hr', 'img', 'input', 'link', 'meta', 'circle', 'line', 'path', 'rect']);
const RAW = new Set(['script', 'style']);
const REFLECTED = ['id', 'title', 'type', 'name', 'href', 'src', 'htmlFor', 'placeholder', 'target', 'rel'];
const FLAGS = ['hidden', 'disabled', 'checked', 'required'];
const FOCUSABLE = new Set(['BUTTON', 'A', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', larr: '←', rarr: '→', middot: '·', mdash: '—', hellip: '…' };

function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name] ?? whole;
    return String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  });
}

class Text {
  constructor(value) { this.value = String(value); this.parentNode = null; }
  get textContent() { return this.value; }
  cloneNode() { return new Text(this.value); }
}

class Emitter {
  #handlers = [];

  addEventListener(type, handler, options) {
    const capture = options === true || options?.capture === true;
    if (this.#handlers.some((h) => h.type === type && h.handler === handler && h.capture === capture)) return;
    this.#handlers.push({ type, handler, capture, once: options?.once === true });
  }

  removeEventListener(type, handler, options) {
    const capture = options === true || options?.capture === true;
    this.#handlers = this.#handlers.filter((h) => h.type !== type || h.handler !== handler || h.capture !== capture);
  }

  listenerCount(type) { return this.#handlers.filter((h) => h.type === type).length; }

  fire(event, capture) {
    for (const h of [...this.#handlers]) {
      if (h.type !== event.type || (capture !== null && h.capture !== capture)) continue;
      if (h.once) this.removeEventListener(h.type, h.handler, h.capture);
      h.handler.call(this, event);
      if (event.halted) return;
    }
  }

  dispatchEvent(event) {
    event.target ??= this;
    event.defaultPrevented ??= false;
    event.preventDefault = () => { event.defaultPrevented = true; };
    event.stopPropagation = () => { event.stopped = true; };
    event.stopImmediatePropagation = () => { event.stopped = true; event.halted = true; };
    const path = [];
    for (let node = this.parentNode; node; node = node.parentNode) path.push(node);
    for (const node of [...path].reverse()) if (!event.stopped) node.fire(event, true);
    if (!event.stopped) this.fire(event, null);
    if (event.bubbles !== false) for (const node of path) if (!event.stopped) node.fire(event, false);
    return !event.defaultPrevented;
  }
}

class Node extends Emitter {
  constructor(document) {
    super();
    this.ownerDocument = document;
    this.childNodes = [];
    this.parentNode = null;
  }

  get children() { return this.childNodes.filter((n) => n instanceof Element); }
  get firstElementChild() { return this.children[0] ?? null; }
  get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
  get isConnected() { return this === this.ownerDocument || Boolean(this.parentNode?.isConnected); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(value) {
    this.replaceChildren(...(value === '' || value == null ? [] : [String(value)]));
  }

  append(...nodes) {
    for (const item of nodes) {
      if (item instanceof Fragment) { this.append(...item.childNodes); continue; }
      const node = typeof item === 'string' ? new Text(item) : item;
      node.parentNode?.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }

  appendChild(node) { this.append(node); return node; }
  removeChild(node) {
    const focused = this.ownerDocument.activeElement;
    if (focused !== this.ownerDocument.body && (node === focused || node.contains?.(focused))) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }

  insertBefore(node, before) {
    if (!before) return this.appendChild(node);
    node.parentNode?.removeChild(node);
    node.parentNode = this;
    this.childNodes.splice(this.childNodes.indexOf(before), 0, node);
    return node;
  }

  prepend(...nodes) { const first = this.childNodes[0]; nodes.forEach((n) => this.insertBefore(typeof n === 'string' ? new Text(n) : n, first)); }
  replaceChildren(...nodes) { [...this.childNodes].forEach((n) => this.removeChild(n)); this.append(...nodes); }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => node.children.forEach((child) => { if (child.matches(selector)) found.push(child); visit(child); });
    visit(this);
    return found;
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

class Fragment extends Node {}

class Element extends Node {
  constructor(document, tag) {
    super(document);
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.attributes = new Map();
    this.validity = { badInput: false };
    this.style = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; }, getPropertyValue(name) { return this[name] ?? ''; } };
    if (tag === 'template') this.content = new Fragment(document);
  }

  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  hasAttribute(name) { return this.attributes.has(name); }
  toggleAttribute(name, on = !this.hasAttribute(name)) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); return on; }

  get className() { return this.getAttribute('class') ?? ''; }
  set className(value) { this.setAttribute('class', value); }
  get classList() {
    const list = () => this.className.split(/\s+/).filter(Boolean);
    const write = (names) => { this.className = [...new Set(names)].join(' '); };
    return {
      contains: (name) => list().includes(name),
      add: (...names) => write([...list(), ...names]),
      remove: (...names) => write(list().filter((n) => !names.includes(n))),
      toggle: (name, on = !list().includes(name)) => { write(on ? [...list(), name] : list().filter((n) => n !== name)); return on; },
    };
  }

  get dataset() {
    const attr = (key) => `data-${String(key).replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    return new Proxy({}, {
      get: (_t, key) => this.attributes.get(attr(key)),
      set: (_t, key, value) => { this.setAttribute(attr(key), value); return true; },
      has: (_t, key) => this.hasAttribute(attr(key)),
      deleteProperty: (_t, key) => { this.removeAttribute(attr(key)); return true; },
    });
  }

  get value() { return this.typedValue ?? (this.localName === 'textarea' ? this.textContent : this.getAttribute('value') ?? ''); }
  set value(value) { this.typedValue = String(value); }
  get tabIndex() { return Number(this.getAttribute('tabindex') ?? (FOCUSABLE.has(this.tagName) ? 0 : -1)); }
  set tabIndex(value) { this.setAttribute('tabindex', value); }
  get offsetParent() { return this.closest('[hidden]') ? null : this.parentNode; }
  get offsetWidth() { return 0; }
  set innerHTML(html) { const target = this.content ?? this; target.replaceChildren(); parseInto(target, html, this.ownerDocument); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  getContext() { return null; }
  animate() { return { cancel() {}, finished: Promise.resolve() }; }
  getAnimations() { return []; }
  getTotalLength() { return 0; }
  scrollIntoView() {}
  select() {}
  setSelectionRange() {}

  cloneNode(deep = false) {
    const copy = new Element(this.ownerDocument, this.localName);
    this.attributes.forEach((value, name) => copy.attributes.set(name, value));
    if (deep) copy.append(...this.childNodes.map((n) => n.cloneNode(true)));
    return copy;
  }

  remove() { this.parentNode?.removeChild(this); }
  replaceWith(node) { const parent = this.parentNode; parent.insertBefore(node, this); this.remove(); }
  after(node) { const siblings = this.parentNode.childNodes; this.parentNode.insertBefore(node, siblings[siblings.indexOf(this) + 1]); }
  closest(selector) { for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(selector)) return n; return null; }
  matches(selector) { return split(selector, ',').some((part) => matchChain(this, part.trim())); }

  focus() {
    if (!this.isConnected || this.disabled || (this.tabIndex < 0 && !this.hasAttribute('tabindex'))) return;
    const from = this.ownerDocument.activeElement;
    if (from === this) return;
    this.ownerDocument.activeElement = this;
    if (from !== this.ownerDocument.body) from.dispatchEvent({ type: 'focusout', relatedTarget: this });
    this.dispatchEvent({ type: 'focusin', relatedTarget: from });
  }

  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }

  click(init = {}) {
    if (this.disabled) return;
    const proceed = this.dispatchEvent({ type: 'click', ...init });
    const form = proceed && this.localName === 'button' && this.type === 'submit' ? this.closest('form') : null;
    form?.requestSubmit();
  }

  requestSubmit() { this.dispatchEvent({ type: 'submit' }); }
}

for (const name of REFLECTED) {
  const attr = name === 'htmlFor' ? 'for' : name;
  Object.defineProperty(Element.prototype, name, {
    get() { return this.getAttribute(attr) ?? (name === 'type' && this.localName === 'button' ? 'submit' : ''); },
    set(value) { this.setAttribute(attr, value); },
  });
}
for (const name of FLAGS) {
  Object.defineProperty(Element.prototype, name, {
    get() { return this.hasAttribute(name); },
    set(on) { this.toggleAttribute(name, Boolean(on)); },
  });
}

// ── Selectors: compound parts, descendant and child combinators, :not() ──

function split(selector, separator) {
  const parts = [''];
  let depth = 0;
  for (const c of selector) {
    if (c === '(' || c === '[') depth += 1;
    if (c === ')' || c === ']') depth -= 1;
    if (c === separator && depth === 0) parts.push('');
    else parts[parts.length - 1] += c;
  }
  return parts;
}

function matchChain(el, chain) {
  const steps = split(chain.replace(/\s*>\s*/g, ' > '), ' ').filter(Boolean);
  const walk = (node, i) => {
    if (!(node instanceof Element) || !matchCompound(node, steps[i])) return false;
    if (i === 0) return true;
    if (steps[i - 1] === '>') return walk(node.parentNode, i - 2);
    for (let up = node.parentNode; up; up = up.parentNode) if (walk(up, i - 1)) return true;
    return false;
  };
  return walk(el, steps.length - 1);
}

const PART = /^(?:(\*|[a-zA-Z][\w-]*)|#([\w-]+)|\.((?:\\.|[\w-])+)|\[([\w-]+)(?:([\^$*~]?=)"?([^\]"]*)"?)?\]|:not\(([^)]*)\)|:(disabled|checked))/;

function matchCompound(el, compound) {
  let rest = compound;
  while (rest) {
    const m = rest.match(PART);
    if (!m) throw new Error(`page-dom does not support the selector "${compound}"`);
    const [whole, tag, id, cls, attr, op, value, not, state] = m;
    if (tag && tag !== '*' && el.localName !== tag.toLowerCase()) return false;
    if (id && el.id !== id) return false;
    if (cls && !el.classList.contains(cls.replace(/\\/g, ''))) return false;
    if (attr && !matchAttribute(el.getAttribute(attr), op, value)) return false;
    if (not !== undefined && el.matches(not)) return false;
    if (state && !el[state]) return false;
    rest = rest.slice(whole.length);
  }
  return true;
}

function matchAttribute(actual, op, value) {
  if (actual === null) return false;
  if (!op) return true;
  if (op === '=') return actual === value;
  if (op === '^=') return actual.startsWith(value);
  if (op === '$=') return actual.endsWith(value);
  if (op === '*=') return actual.includes(value);
  return actual.split(/\s+/).includes(value);
}

// ── Parsing ──

function parseInto(host, html, document) {
  const stack = [{ tag: null, node: host }];
  const token = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*(\/?)>|([^<]+)/gi;
  for (let m = token.exec(html); m; m = token.exec(html)) {
    const [, close, name, attrs, selfClosed, text] = m;
    const top = stack[stack.length - 1].node;
    if (text !== undefined) { top.append(decode(text)); continue; }
    if (!name) continue;
    const tag = name.toLowerCase();
    if (close) {
      const at = stack.findLastIndex((entry) => entry.tag === tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const el = new Element(document, tag);
    for (const [, key, double, single] of attrs.matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) el.setAttribute(key, decode(double ?? single ?? ''));
    top.append(el);
    if (selfClosed || VOID.has(tag)) continue;
    if (RAW.has(tag)) { token.lastIndex = html.toLowerCase().indexOf(`</${tag}`, token.lastIndex); continue; }
    stack.push({ tag, node: el.content ?? el });
  }
}

export function createPageDocument(html) {
  const document = new Node(null);
  document.ownerDocument = document;
  document.activeElement = null;
  parseInto(document, html, document);
  document.documentElement = document.querySelector('html');
  document.head = document.querySelector('head');
  document.body = document.querySelector('body');
  document.activeElement = document.body;
  document.readyState = 'complete';
  document.visibilityState = 'visible';
  document.createElement = (tag) => new Element(document, tag.toLowerCase());
  document.createElementNS = (_ns, tag) => new Element(document, tag);
  document.createTextNode = (value) => new Text(value);
  document.createDocumentFragment = () => new Fragment(document);
  document.getElementById = (id) => document.querySelectorAll('*').find((el) => el.id === id) ?? null;
  return document;
}
