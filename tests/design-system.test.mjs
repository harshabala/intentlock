import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { buildDesign, iconNames } from '../scripts/build-design.mjs';
import { RUNTIME_FILES } from '../scripts/package-release.mjs';

const root = new URL('../', import.meta.url);
const text = (file) => readFile(new URL(file, root), 'utf8');
const list = async (folder, ext) => (await readdir(new URL(folder, root))).filter((file) => file.endsWith(ext)).map((file) => `${folder}${file}`);
const shipped = (ext) => RUNTIME_FILES.filter((file) => file.endsWith(ext));

const sources = async () => [...new Set([...shipped('.html'), ...shipped('.js'), ...await list('views/', '.html')])]
  .filter((file) => file !== 'overlay-design.js');
const cssSources = async () => ['design/css/base.css', 'design/css/shared.css', ...await list('design/css/pages/', '.css'),
  ...(await list('design/css/', '.css')).filter((file) => file.endsWith('overlay.css'))];

test('generated files match their sources', async () => {
  for (const [file, expected] of Object.entries(await buildDesign())) {
    assert.ok(await text(file) === expected, `${file} is stale. Run npm run design:build.`);
  }
});

test('every icon is a regular-weight Phosphor icon in the design system', async () => {
  const known = new Set(await iconNames());
  for (const file of await sources()) {
    const source = await text(file);
    const asked = [
      ...source.matchAll(/(?<![\w.])icon\(\s*['"]([a-z0-9-]+)['"]/g),
      ...source.matchAll(/\bph-([a-z0-9]+(?:-[a-z0-9]+)*)/g),
    ].map((match) => match[1]);
    for (const name of asked) assert.ok(known.has(name), `${file} asks for unknown icon "${name}"`);
  }
  for (const name of known) {
    const phosphor = await text(`node_modules/@phosphor-icons/core/assets/regular/${name}.svg`);
    const paths = (svg) => [...svg.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(paths(await text(`design/icons/${name}.svg`)), paths(phosphor), `${name} is not the Phosphor drawing`);
  }
});

test('IBM Plex Mono is the only typeface, in weights 400, 500 and 600', async () => {
  // The system stacks come from Tailwind's reset; every page's body sets the design's face over them.
  const GENERIC = /^(monospace|sans-serif|inherit|system-ui|ui-(?:monospace|sans-serif)|SFMono-Regular|Menlo|Monaco|Consolas|Liberation Mono|Courier New|.* Emoji|Segoe UI Symbol)$/;
  for (const page of shipped('.html')) assert.match(await text(page), /<body[^>]*\bfont-body\b/, `${page} must set the typeface`);
  for (const file of ['styles.css', 'overlay-design.js']) {
    const css = (await text(file)).replace(/\\n/g, '\n').replace(/\\"/g, '"');
    for (const [, value] of css.matchAll(/font-family:\s*([^;}]+)/g)) {
      const families = value.replace(/!important/, '').split(',').map((name) => name.trim().replace(/["']/g, ''));
      assert.ok(families.includes('IBM Plex Mono') || families.every((name) => GENERIC.test(name)), `${file}: font-family ${value}`);
    }
    for (const [, weight] of css.matchAll(/font-weight:\s*([^;}]+)/g)) {
      assert.match(weight.trim(), /^(400|500|600|inherit|bolder)$/, `${file}: font-weight ${weight}`);
    }
  }
  assert.ok(shipped('.woff2').every((file) => /^fonts\/IBMPlexMono-/.test(file)));
  for (const file of await sources()) {
    assert.doesNotMatch(await text(file), /\bfont-(?:thin|extralight|light|bold|extrabold|black|serif|sans)\b(?!-)/, file);
  }
});

test('shipped pages load nothing remote and run no inline script', async () => {
  for (const file of [...shipped('.html'), ...await list('views/', '.html')]) {
    const html = await text(file);
    assert.doesNotMatch(html, /(?:src|href|action)=["'](?:https?:)?\/\//i, `${file} loads a remote resource`);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${file} has an inline script`);
    assert.doesNotMatch(html, /<[^>]+\son[a-z]+\s*=/i, `${file} has an inline event handler`);
    assert.doesNotMatch(html, /javascript:/i, file);
  }
  for (const file of ['styles.css', ...await cssSources()]) {
    const css = await text(file);
    assert.doesNotMatch(css, /@import/, file);
    assert.doesNotMatch(css, /url\(\s*["']?(?:https?:)?\/\//i, `${file} loads a remote resource`);
  }
});

test('shipped sources use only the colours of the design', async () => {
  createRequire(import.meta.url)('../design/stitch/tailwind.config.js');
  const hex = (source) => [...source.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi)].map(([value]) => value.toUpperCase());
  const palette = new Set([
    ...Object.values(globalThis.tailwind.config.theme.extend.colors).map((value) => value.toUpperCase()),
    ...hex(await text('design/stitch/motion.css')),
    ...hex(await text('images/intentlock-icon-light.svg')),
    ...hex(await text('images/intentlock-icon-dark.svg')),
  ]);
  for (const file of [...await cssSources(), ...shipped('.html'), ...await list('views/', '.html')]) {
    const source = (await text(file)).replace(/(?:href|for|aria-[a-z]+)="[^"]*"|url\(#[^)]*\)/g, '');
    for (const value of hex(source)) assert.ok(palette.has(value), `${file} uses ${value}, which is not a design colour`);
    for (const [, r, g, b] of source.matchAll(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/g)) {
      const value = `#${[r, g, b].map((n) => Number(n).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
      assert.ok(palette.has(value), `${file} uses rgb ${r} ${g} ${b}, which is not a design colour`);
    }
  }
});
