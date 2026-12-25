import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// Page tests run a page script inside a vm context with its imports stripped.
// The DOM helpers must run in that same context, so they see its `document`.
export async function loadUi(context) {
  for (const file of ['ui.js', 'ruler.js']) {
    const source = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
    vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm, '').replace(/^export /gm, ''), context, { filename: file });
  }
  return context;
}
