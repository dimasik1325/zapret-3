// Compare FOV variants for the viewmodel.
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
// headless pointer-lock is flaky — auto-resume if it paused
for (let i = 0; i < 10; i++) {
  await new Promise((r) => setTimeout(r, 700));
  const m = await page.evaluate(() => window.__ds.mode);
  if (m === 'pause') {
    console.log('resuming from pause…');
    await page.evaluate(() => document.querySelector('[data-action="resume"]').click());
  } else if (m === 'game') break;
}
await new Promise((r) => setTimeout(r, 2000));

// skip the draw animation (headless runs in slow-motion) and let idle settle
await page.evaluate(() => {
  const g = window.__ds.game;
  g._drawT = 0;
  if (g.gunActions.draw) { g.gunActions.draw.stop(); g.gunActions.draw.setEffectiveWeight(0); }
});
await new Promise((r) => setTimeout(r, 12000)); // ≈1.5 s of game time

const dbg = await page.evaluate(() => {
  const g = window.__ds.game;
  return {
    camRot: [g.camera.rotation.x, g.camera.rotation.y, g.camera.rotation.z].map((v) => +v.toFixed(3)),
    camFov: g.camera.fov,
    gunRot: [g.gun.rotation.x, g.gun.rotation.y, g.gun.rotation.z].map((v) => +v.toFixed(3)),
    gunPos: [g.gun.position.x, g.gun.position.y, g.gun.position.z].map((v) => +v.toFixed(3)),
    mountPos: [g.gunMount.position.x, g.gunMount.position.y, g.gunMount.position.z].map((v) => +v.toFixed(3)),
    yaw: +g.yaw.toFixed(3), pitch: +g.pitch.toFixed(3),
    shotAnimT: g.shotAnimT, drawT: g._drawT,
  };
});
console.log(JSON.stringify(dbg, null, 1));

async function shot(name, fov) {
  await page.evaluate((f) => {
    const g = window.__ds.game;
    g.settings.fov = f;
    g.camera.fov = f;
    g.camera.updateProjectionMatrix();
    g.yaw = 0; g.pitch = 0; // synthetic clicks disturb look angles
    g.recoilPitch = 0; g.recoilVel = 0;
  }, fov);
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: OUT + name });
  console.log('shot', name, 'fov', fov);
}

await shot('fov-75.png', 75);
await shot('fov-55.png', 55);
await shot('fov-65.png', 65);

await browser.close();
