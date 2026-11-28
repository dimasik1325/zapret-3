import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 25000 });
await page.click('[data-action="play"]');
for (let i = 0; i < 8; i++) {
  await new Promise(r => setTimeout(r, 700));
  const s = await page.evaluate(() => window.__ds.stats());
  if (s.mode === 'pause') await page.evaluate(() => document.querySelector('[data-action="resume"]').click());
  if (s.mode === 'game') break;
}
await page.evaluate(() => {
  const g = window.__ds.game;
  g._drawT = 0;
  if (g.gunActions.draw) { g.gunActions.draw.stop(); g.gunActions.draw.setEffectiveWeight(0); }
  g.intermission = 0.01;
});
// wait for at least one zombie
for (let i = 0; i < 30; i++) {
  await new Promise(r => setTimeout(r, 1500));
  const n = await page.evaluate(() => window.__ds.game.zombies.length);
  if (n >= 1) break;
}
// place zombie directly in front of the player, freeze its AI by keeping it there
await page.evaluate(() => {
  const g = window.__ds.game;
  const z = g.zombies[0];
  const yaw = 0; // facing -z
  const px = g.playerObj.position.x, pz = g.playerObj.position.z;
  z.root.position.set(px + Math.sin(-yaw) * -7, 0, pz + Math.cos(yaw) * -7); // 7 m ahead (yaw0 → -z)
  z.root.position.set(px, 0, pz - 7);
  g.yaw = 0; g.pitch = -0.06;
  window.__z = z;
});
await new Promise(r => setTimeout(r, 6000));
const info = await page.evaluate(() => {
  const z = window.__z;
  return { pos: [z.root.position.x.toFixed(1), z.root.position.z.toFixed(1)], hp: z.hp, state: z.state,
           scale: z.root.scale.x.toFixed(2), mats: z.materials.length,
           eyes: !!z.eyeMat, headBone: !!z.headBone };
});
console.log('zombie info:', JSON.stringify(info));
await page.screenshot({ path: OUT + '8-zombie-close.png' });

// aim precisely at its head and shoot until dead
for (let shot = 0; shot < 6; shot++) {
  await page.evaluate(() => {
    const g = window.__ds.game;
    const z = window.__z;
    const dx = z.root.position.x - g.playerObj.position.x;
    const dz = z.root.position.z - g.playerObj.position.z;
    const d = Math.hypot(dx, dz) || 1;
    g.yaw = Math.atan2(-dx / d, -dz / d);
    const dy = 1.62 - 1.68; // head height
    g.pitch = Math.atan2(dy, d);
    g.mouseDown = true;
    g.fireCd = 0;
  });
  await new Promise(r => setTimeout(r, 1200));
  const st = await page.evaluate(() => ({ hp: window.__z.hp, dead: window.__z.state === 'dead', score: window.__ds.game.score }));
  if (st.dead) { console.log('killed on shot', shot + 1, JSON.stringify(st)); break; }
  if (shot === 5) console.log('survived:', JSON.stringify(st));
}
await page.evaluate(() => { window.__ds.game.mouseDown = false; });
await new Promise(r => setTimeout(r, 2500));
await page.screenshot({ path: OUT + '9-zombie-dead.png' });
const fin = await page.evaluate(() => ({ score: window.__ds.game.score, kills: window.__ds.game.kills, mag: window.__ds.game.mag }));
console.log('final:', JSON.stringify(fin));
await browser.close();
console.log('ERRORS:', errors.length, errors.join(' | ') || '(none)');
