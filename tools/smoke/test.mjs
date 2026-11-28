// Smoke test: boot the game headless, capture console errors, take screenshots.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME_URL = process.env.GAME_URL || 'http://localhost:5173/';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shots') + path.sep;

const errors = [];
const logs = [];

const browser = await puppeteer.launch({
  args: [
    ...chromium.args,
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 810 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});

const page = await browser.newPage();
page.on('console', (msg) => {
  const t = `[${msg.type()}] ${msg.text()}`;
  logs.push(t);
  if (msg.type() === 'error') errors.push(t);
});
page.on('pageerror', (err) => errors.push('[pageerror] ' + err.message + '\n' + (err.stack || '')));
page.on('requestfailed', (req) => errors.push('[reqfail] ' + req.url() + ' ' + req.failure()?.errorText));

console.log("→ open", GAME_URL);;
await page.goto(GAME_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

// WebGL2 availability
const webgl2 = await page.evaluate(() => {
  const c = document.createElement('canvas');
  return !!c.getContext('webgl2');
});
console.log('WebGL2:', webgl2);

// wait for menu
try {
  await page.waitForSelector('#screen-menu.active', { timeout: 25000 });
  console.log('✓ menu reached');
} catch {
  errors.push('[timeout] #screen-menu.active never appeared');
}

await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: OUT + '1-menu.png' });

// open settings → graphics tab
await page.click('[data-action="settings"]');
await new Promise((r) => setTimeout(r, 700));
await page.screenshot({ path: OUT + '2-settings.png' });

// back, open controls
await page.click('#btn-settings-back');
await new Promise((r) => setTimeout(r, 400));
await page.click('[data-action="controls"]');
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: OUT + '3-controls.png' });
await page.click('[data-action="back-menu"]');
await new Promise((r) => setTimeout(r, 400));

// start the game (pointer lock will likely fail headless — game should still run)
await page.click('[data-action="play"]');
await new Promise((r) => setTimeout(r, 3500));
const hudVisible = await page.evaluate(() => !document.querySelector('#hud').classList.contains('hidden'));
console.log('HUD visible:', hudVisible);
await page.screenshot({ path: OUT + '4-game.png' });

// simulate movement + shooting a bit
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
});
await new Promise((r) => setTimeout(r, 2500));
await page.screenshot({ path: OUT + '5-game-action.png' });

const stats = await page.evaluate(() => ({
  hp: document.querySelector('#hp-num')?.textContent,
  mag: document.querySelector('#ammo-mag')?.textContent,
  wave: document.querySelector('#hud-wave')?.textContent,
  score: document.querySelector('#hud-score')?.textContent,
}));
console.log('HUD stats:', JSON.stringify(stats));

await browser.close();

console.log('\n===== LOGS (last 40) =====');
console.log(logs.slice(-40).join('\n'));
console.log('\n===== ERRORS (' + errors.length + ') =====');
console.log(errors.join('\n---\n') || '(none)');
process.exit(errors.length ? 1 : 0);
