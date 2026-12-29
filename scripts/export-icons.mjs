// Renders images/intentlock-icon-{light,dark}.svg to the toolbar and store PNGs in icons/.
// Usage: node scripts/export-icons.mjs   (uses the installed Chrome)
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

// At 16px one pixel is 8 units, so the hairlines and ticks turn to grey haze. That size keeps the frame, the
// 270 degree countdown arc and the signal core, drawn on whole pixels.
const small = (frame, ink) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect x="4" y="4" width="120" height="120" rx="20" fill="${frame.fill}" stroke="${frame.stroke}" stroke-width="8"/>
  <path d="M64 28 A36 36 0 1 1 28 64" stroke="${ink}" stroke-width="9"/>
  <rect x="56" y="56" width="16" height="16" fill="#FF2A00"/>
</svg>`;
const SMALL = {
  light: small({ fill: '#FFFFFF', stroke: '#000000' }, '#000000'),
  dark: small({ fill: '#000000', stroke: '#333333' }, '#FFFFFF'),
};

const root = new URL('../', import.meta.url);
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const theme of ['light', 'dark']) {
    const full = await readFile(new URL(`images/intentlock-icon-${theme}.svg`, root), 'utf8');
    await mkdir(new URL(`icons/${theme}/`, root), { recursive: true });
    for (const size of [16, 32, 48, 128]) {
      const svg = Buffer.from(size === 16 ? SMALL[theme] : full).toString('base64');
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(`<style>*{margin:0}img{display:block}</style><img width="${size}" height="${size}" src="data:image/svg+xml;base64,${svg}">`);
      await page.locator('img').evaluate((img) => img.decode());
      await page.screenshot({ path: fileURLToPath(new URL(`icons/${theme}/${size}.png`, root)), omitBackground: true });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
