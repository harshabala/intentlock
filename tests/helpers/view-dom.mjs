// Loads views/<name>.html into the small fake DOM, so page modules run against their real markup.
import { readFile } from 'node:fs/promises';
import { createOverlayDocument } from './overlay-dom.mjs';

const VOID = new Set(['input', 'br', 'img', 'hr']);
const BOOLEAN = ['hidden', 'disabled', 'checked'];

function parse(html, document) {
  const top = document.createElement('div');
  const stack = [top];
  for (const [, text, close, tag, raw = '', selfClosing] of html.matchAll(/([^<]+)|<(?:\/([\w-]+)|([\w-]+)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?))>/g)) {
    const parent = stack.at(-1);
    if (text !== undefined) {
      const trimmed = text.replace(/\s+/g, ' ');
      if (trimmed.trim()) parent.append(trimmed);
    } else if (close) stack.pop();
    else {
      const el = document.createElement(tag);
      for (const [, name, value = ''] of raw.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) {
        el.setAttribute(name, value);
        if (BOOLEAN.includes(name)) el[name] = true;
        if (name === 'value' || name === 'type' || name === 'name') el[name] = value;
      }
      parent.appendChild(el);
      if (!selfClosing && !VOID.has(tag)) stack.push(el);
    }
  }
  return top.children[0];
}

export async function createViewDocument(...views) {
  const { document, matchMedia } = createOverlayDocument();
  const create = document.createElement;
  document.createElement = (tag) => {
    const el = create(tag);
    el.dataset = {};
    el.contains = (node) => { for (let n = node; n; n = n.parentNode) if (n === el) return true; return false; };
    return el;
  };
  const keydown = new Set();
  document.addEventListener = (type, handler) => { if (type === 'keydown') keydown.add(handler); };
  document.removeEventListener = (_type, handler) => { keydown.delete(handler); };
  document.pressKey = (key, extra = {}) => { for (const handler of [...keydown]) handler({ key, target: document.body, preventDefault() {}, ...extra }); };
  document.keydownCount = () => keydown.size;
  const templates = new Map();
  for (const name of views) {
    const html = await readFile(new URL(`../../views/${name}.html`, import.meta.url), 'utf8');
    const inner = html.replace(/^\s*<template id="[^"]+">/, '').replace(/<\/template>\s*$/, '');
    templates.set(`view-${name}`, { content: { firstElementChild: { cloneNode: () => parse(inner, document) } } });
  }
  const find = document.getElementById.bind(document);
  document.getElementById = (id) => templates.get(id) || find(id);
  return { document, matchMedia };
}

/** Install the globals page modules expect. Reduced motion is on, so nothing animates. */
export async function installViewGlobals(chrome, ...views) {
  const { document, matchMedia } = await createViewDocument(...views);
  Object.assign(globalThis, {
    chrome, document, matchMedia, window: globalThis, localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => fn(0), addEventListener() {}, removeEventListener() {},
  });
  return document;
}
