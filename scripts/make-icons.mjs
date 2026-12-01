// Рендерит PNG-иконки из public/icon.svg (нужен Playwright с Chromium).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const svg = fs.readFileSync('public/icon.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, pad] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-512-maskable.png', 512, 0], ['apple-touch-icon.png', 180, 0]]) {
  await page.setViewportSize({ width: size, height: size });
  // apple-touch-icon и maskable — без скругления (iOS скругляет сам)
  const body = name.startsWith('icon-5') && !name.includes('maskable') || name === 'icon-192.png' ? svg : svg.replace('rx="112"', 'rx="0"');
  await page.setContent(`<html><body style="margin:0;padding:${pad}px;background:transparent">${body.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: `public/${name}`, omitBackground: true });
}
await browser.close();
console.log('icons ok');
