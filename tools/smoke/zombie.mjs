// Zombie rendering + combat check.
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
const errors = [];
page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message.split('\n')[0]));
page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text().slice(0, 300)); });

await page.goto(GAME_URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 25000 });
await page.click('[data-action="play"]');

// resume if paused; force wave to start immediately
for (let i = 0; i < 8; i++) {
  await new Promise((r) => setTimeout(r, 700));
  const s = await page.evaluate(() => window.__ds.stats());
  if (s.mode === 'pause') await page.evaluate(() => document.querySelector('[data-action="resume"]').click());
  if (s.mode === 'game') break;
}
await page.evaluate(() => {
  const g = window.__ds.game;
  g._drawT = 0;
  if (g.gunActions.draw) { g.gunActions.draw.stop(); g.gunActions.draw.setEffectiveWeight(0); }
  g.intermission = 0.01; // start wave 1 right away
});
// wait until zombies exist (headless ≈ 0.1× speed)
let info = { zombies: 0 };
for (let i = 0; i < 30; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  info = await page.evaluate(() => {
    const g = window.__ds.game;
    g.yaw = 0; g.pitch = 0;
    return { zombies: g.zombies.length, wave: g.wave, queue: g.spawnQueue, alive: g.alive, mode: window.__ds.mode };
  });
  if (info.zombies >= 3) break;
}
console.log('spawn info:', JSON.stringify(info));

// turn to face the nearest zombie and take a shot at it
await page.evaluate(() => {
  const g = window.__ds.game;
  if (!g.zombies.length) return;
  let best = g.zombies[0], bd = 1e9;
  for (const z of g.zombies) {
    const dx = z.root.position.x - g.playerObj.position.x;
    const dz = z.root.position.z - g.playerObj.position.z;
    const d = Math.hypot(dx, dz);
    if (d < bd && z.state !== 'dead') { bd = d; best = z; }
  }
  const dx = best.root.position.x - g.playerObj.position.x;
  const dz = best.root.position.z - g.playerObj.position.z;
  g.yaw = Math.atan2(-dx, -dz) + Math.PI; // camera forward = (-sin yaw, -cos yaw)
  // solve: forward_x = -sin(yaw) = dx/d ; forward_z = -cos(yaw) = dz/d
  const d = Math.hypot(dx, dz) || 1;
  g.yaw = Math.atan2(-dx / d, -dz / d);
  const dy = 1.35 - 1.68; // torso of ~1.9 m zombie minus eye height
  g.pitch = Math.atan2(dy, d);
  console.log('aim', g.yaw, g.pitch, d);
});
await new Promise((r) => setTimeout(r, 1500));

await page.screenshot({ path: OUT + '6-zombie.png' });

// fire a burst
await page.evaluate(() => window.dispatchEvent(new MouseEvent('mousedown', { button: 0 })));
await new Promise((r) => setTimeout(r, 4000));
await page.evaluate(() => window.dispatchEvent(new MouseEvent('mouseup', { button: 0 })));
await new Promise((r) => setTimeout(r, 500));

const after = await page.evaluate(() => {
  const g = window.__ds.game;
  return { score: g.score, kills: g.kills, mag: g.mag, hp: Math.round(g.hp), zombies: g.zombies.length, mode: window.__ds.mode };
});
console.log('after shooting:', JSON.stringify(after));
await page.screenshot({ path: OUT + '7-after-shoot.png' });

await browser.close();
console.log('ERRORS (' + errors.length + '):');
console.log(errors.join('\n') || '(none)');
process.exit(errors.length ? 1 : 0);
