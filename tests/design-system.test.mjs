import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { buildDesign, iconNames } from '../scripts/build-design.mjs';

const root = new URL('../', import.meta.url);
const text = (file) => readFile(new URL(file, root), 'utf8');
const rootFiles = async (ext) => (await readdir(root)).filter((file) => file.endsWith(ext));

test('generated icon and overlay files match their sources', async () => {
  for (const [file, expected] of Object.entries(await buildDesign())) {
    assert.equal(await text(file), expected, `${file} is stale. Run npm run design:build.`);
  }
});

test('every icon the code asks for is a Phosphor file in the design system', async () => {
  const known = new Set(await iconNames());
  for (const file of [...await rootFiles('.js'), ...await rootFiles('.html')]) {
    const source = await text(file);
    const asked = [
      ...source.matchAll(/(?<![\w.])icon\(\s*['"]([a-z0-9-]+)['"]/g),
      ...source.matchAll(/\bph-([a-z0-9]+(?:-[a-z0-9]+)*)/g),
    ].map((match) => match[1]);
    for (const name of asked) assert.ok(known.has(name), `${file} asks for unknown icon "${name}"`);
  }
});

test('screens use only the two font weights', async () => {
  const sources = [...await rootFiles('.css'), 'intervention-overlay.js', 'checkin-prompt.js'];
  for (const file of sources) {
    for (const [, weight] of (await text(file)).matchAll(/font-weight:\s*([^;}]+)/g)) {
      assert.match(weight.trim(), /^(400|500|var\(--(regular|medium)\))$/, `${file}: font-weight ${weight}`);
    }
  }
});
