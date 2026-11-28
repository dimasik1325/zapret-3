// Tune the viewmodel transform by screenshotting variants.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GAME_URL = process.env.GAME_URL || 'http://localhost:5173/';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shots') + path.sep;

const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 810 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 25000 });

await page.click('[data-action="play"]');
await new Promise((r) => setTimeout(r, 2500));

async function shot(name, fn, arg) {
  await page.evaluate(fn, arg);
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: OUT + name, clip: { x: 720, y: 300, width: 720, height: 510 } });
  console.log('shot', name);
}

// current state
await shot('gun-A-current.png', () => {});

// stop animations → rest pose
await shot('gun-B-noanim.png', () => {
  const g = window.__ds.game;
  g.gunMixer.stopAllAction();
  g.gunMixer.timeScale = 0;
});

// reset to defaults but yaw 0
await shot('gun-C-yaw0.png', () => {
  const g = window.__ds.game;
  g.gunMixer.timeScale = 1;
  g.gun.position.set(0.2, -0.5, -0.3);
  g.gun.rotation.set(0, 0, 0);
  g.gun.scale.setScalar(0.8);
  if (g.gunActions.idle) { g.gunActions.idle.stop(); }
  g.gunMixer.stopAllAction();
});

// yaw 180 (default), no anim — compare orientation
await shot('gun-D-180-noanim.png', () => {
  const g = window.__ds.game;
  g.gun.rotation.set(0, Math.PI, 0);
});

// yaw -180 with scale .6 pos centered
await shot('gun-E-small.png', () => {
  const g = window.__ds.game;
  g.gun.position.set(0.16, -0.36, -0.5);
  g.gun.scale.setScalar(0.6);
});

// original repo numbers again (pos .2,-.5,-.3 scale .8)
await shot('gun-F-orig.png', () => {
  const g = window.__ds.game;
  g.gun.position.set(0.2, -0.5, -0.3);
  g.gun.scale.setScalar(0.8);
});

await browser.close();
console.log('done');
