// Renders a real page with fixture data and compares it with the design's own render.
//   node design/preview/shot.mjs '/newtab.html?fx=active' --ref ActiveSession --out active
//   options: --size 1280x1024  --scroll (full page)  --hover <css>  --reduced  --dir <folder>
// Writes <out>.png and, with --ref, <out>-side.png: design | app | differing pixels in red.
// Uses the installed Chrome. Fixture names and the do= steps: design/preview/chrome-shim.js.
import { createServer } from 'node:http';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [page = '/newtab.html', ...args] = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => (flag(name) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const [width, height] = option('size', '1280x1024').split('x').map(Number);
const out = option('out', 'shot');
const dir = option('dir', join(tmpdir(), 'intentlock-shots'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };

const fixtures = (await readdir(join(root, 'design/preview/fixtures'))).filter((f) => f.endsWith('.js'));
const inject = [...fixtures.map((f) => `fixtures/${f}`), 'chrome-shim.js'].map((f) => `<script src="/design/preview/${f}"></script>`).join('');
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    const file = join(root, normalize(path));
    if (!file.startsWith(root)) throw new Error('outside');
    let body = await readFile(file);
    if (extname(file) === '.html') body = body.toString().replace('<head>', `<head>${inject}`);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome' });
let failed = false;
try {
  await mkdir(dir, { recursive: true });
  const tab = await browser.newPage({ viewport: { width, height }, reducedMotion: flag('reduced') ? 'reduce' : 'no-preference' });
  tab.on('pageerror', (e) => { failed = true; console.error(`page error: ${e.message}`); });
  tab.on('console', (m) => { if (m.type() === 'error') console.error(`console: ${m.text()}`); });
  tab.on('requestfailed', (r) => console.error(`failed: ${r.url()}`));
  tab.on('response', (r) => { if (r.status() === 404 && !r.url().endsWith('favicon.ico')) console.error(`404: ${r.url()}`); });
  await tab.goto(base + page);
  await tab.waitForFunction(() => document.documentElement.dataset.previewDone === '1', null, { timeout: 15000 });
  await tab.waitForTimeout(700);
  if (option('hover')) { await tab.hover(option('hover')); await tab.waitForTimeout(300); }
  const shot = join(dir, `${out}.png`);
  await tab.screenshot({ path: shot, fullPage: flag('scroll') || Boolean(option('ref')) });
  console.log(shot);
  if (option('ref')) {
    const ref = (await readFile(join(root, `design/stitch/ref/${option('ref')}.png`))).toString('base64');
    const app = (await readFile(shot)).toString('base64');
    const side = await browser.newPage({ viewport: { width: 1900, height: 900 } });
    await side.setContent('<body style="margin:0;background:#888"></body>');
    const percent = await side.evaluate(async ([a, b]) => {
      const load = (d) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = `data:image/png;base64,${d}`; });
      const [A, B] = [await load(a), await load(b)];
      const w = Math.max(A.width, B.width); const h = Math.max(A.height, B.height);
      const canvas = () => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
      const data = [A, B].map((i) => { const x = canvas().getContext('2d'); x.fillStyle = '#0f0'; x.fillRect(0, 0, w, h); x.drawImage(i, 0, 0); return x.getImageData(0, 0, w, h); });
      const diff = canvas(); const dx = diff.getContext('2d'); const o = dx.createImageData(w, h); let n = 0;
      for (let i = 0; i < o.data.length; i += 4) {
        const d = Math.abs(data[0].data[i] - data[1].data[i]) + Math.abs(data[0].data[i + 1] - data[1].data[i + 1]) + Math.abs(data[0].data[i + 2] - data[1].data[i + 2]);
        const on = d > 90; if (on) n += 1;
        o.data[i] = on ? 255 : 235; o.data[i + 1] = on ? 0 : 235; o.data[i + 2] = on ? 0 : 235; o.data[i + 3] = 255;
      }
      dx.putImageData(o, 0, 0);
      document.body.style.cssText += ';display:grid;grid-template-columns:repeat(3,1fr);gap:8px;align-items:start';
      for (const el of [A, B, diff]) { el.style.width = '100%'; document.body.appendChild(el); }
      return ((n / (w * h)) * 100).toFixed(2);
    }, [ref, app]);
    await side.screenshot({ path: join(dir, `${out}-side.png`), fullPage: true });
    console.log(`${join(dir, `${out}-side.png`)}  differing pixels: ${percent}%`);
  }
} finally {
  await browser.close();
  server.close();
}
if (failed) process.exitCode = 1;
