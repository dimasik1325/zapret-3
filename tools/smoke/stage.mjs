// One test stage = one browser session (SwiftShader dies/hangs after ~2-3 canvas
// readbacks, so every screenshot gets a fresh process). Driven by test.mjs.
// Usage: node stage.mjs <stage>
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shots') + path.sep;
const URL = process.env.GAME_URL || 'http://localhost:5173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stage = process.argv[2];
if (!stage) { console.error('no stage'); process.exit(2); }

const errors = [];
const shot = async (page) => {
  log('grab…');
  const d = await page.evaluate(() => window.__ds.grab());
  fs.writeFileSync(OUT + stage + '.png', Buffer.from(d.split(',')[1], 'base64'));
};

const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 960, height: 540 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const log = (m) => process.stderr.write(`[${stage}] ${m}\n`);
try {
  log('launch ok');
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('dead-sector-settings-v1', JSON.stringify({ preset: 'medium' })); } catch {} });
  page.on('console', (m) => { if (m.type() === 'error') errors.push('[console] ' + m.text()); });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('requestfailed', (req) => errors.push('[reqfail] ' + req.url() + ' ' + req.failure()?.errorText));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
  log('goto ok');

  const menu = async () => { await page.waitForSelector('#screen-menu.active', { timeout: 20000 }); };
  const play = async () => { await menu(); await page.click('[data-action="play"]'); };
  const lightTrim = () => page.evaluate(() => {
    const e = window.__ds.env;
    if (e) { e.lamps.forEach((l) => { l.light.visible = false; }); if (e.dust) e.dust.visible = false; }
  });

  switch (stage) {
    case '1-menu':
      await menu(); await sleep(800); await shot(page); break;
    case '2-settings':
      await menu(); await page.click('[data-action="settings"]'); await sleep(900); await shot(page); break;
    case '3-controls':
      await menu(); await page.click('[data-action="controls"]'); await sleep(700); await shot(page); break;
    case '4-game':
      await play(); await sleep(4000);
      if (await page.evaluate(() => document.querySelector('#hud').classList.contains('hidden'))) errors.push('HUD hidden');
      await lightTrim(); await sleep(300);
      const diag = await page.evaluate(() => {
        const g = window.__ds.game, e = window.__ds.env;
        const c = g.camera.getWorldPosition(new (Object.getPrototypeOf(g.camera.position).constructor)());
        return {
          mode: window.__ds.mode, cam: [c.x.toFixed(1), c.y.toFixed(1), c.z.toFixed(1)],
          feet: g.feetY?.toFixed(2), gh: e.groundHeight(0, 14)?.toFixed(2),
          fl: g.flashlight.intensity, gunVis: g.gunMount.visible,
          forest: !!e.forest, bounds: [e.boundsX, e.boundsZ],
          zombies: g.zombies.length, hp: g.hp, mag: g.mag,
        };
      });
      console.error('[diag] ' + JSON.stringify(diag));
      await shot(page); break;
    case '5-shoot':
      await play(); await sleep(3500); await lightTrim();
      await page.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
      });
      await sleep(1400);
      await page.evaluate(() => { window.__ds.game.fire(); });
      await sleep(50);
      await shot(page); break;
    case '6-flash':
      await play(); await sleep(3500); await lightTrim();
      await page.evaluate(() => {
        const g = window.__ds.game;
        g.yaw = 0.4; g.pitch = -0.05;
        g.fire();
      });
      await sleep(30);
      await shot(page); break;
    case '7-pistol':
      await play(); await sleep(3000); await lightTrim();
      await page.evaluate(() => window.__ds.game.switchWeapon('pistol'));
      await sleep(900); await shot(page); break;
    case '8-mp5':
      await play(); await sleep(3000); await lightTrim();
      await page.evaluate(() => window.__ds.game.switchWeapon('mp5'));
      await sleep(900); await shot(page); break;
    case '9-awm':
      await play(); await sleep(3000); await lightTrim();
      await page.evaluate(() => window.__ds.game.switchWeapon('awm'));
      await sleep(900); await shot(page); break;
    case '10-shop':
      await play(); await sleep(2500); await lightTrim();
      await page.evaluate(() => { window.__ds.game.score = 5200; window.__ds.shopOpen(false); });
      await sleep(700);
      if (await page.evaluate(() => !document.querySelector('#screen-shop').classList.contains('active'))) errors.push('shop not active');
      await shot(page); break;
    case '11-zombies':
      await play(); await sleep(3200); await lightTrim();
      await page.evaluate(() => {
        const g = window.__ds.game;
        for (let i = 0; i < 3; i++) g.spawnZombie();
        const p = g.playerObj.position;
        g.zombies.forEach((z, i) => {
          const a = -0.55 + i * 0.55;
          z.root.position.set(p.x + Math.sin(a) * 7, 0, p.z - Math.cos(a) * 7);
          z._scaleIn = 1; z.root.scale.setScalar(1); z.state = 'chase';
        });
        g.yaw = 0; g.pitch = -0.05;
      });
      await sleep(2600); await shot(page); break;
    case '12-wave':
      await play(); await sleep(5000); await lightTrim();
      await shot(page); break;
    default:
      console.error('unknown stage', stage); process.exit(2);
  }
} catch (e) {
  errors.push('[fatal] ' + e.message);
  log('FATAL ' + e.message);
} finally {
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  log('done');
}
console.log(JSON.stringify({ stage, errors }));
process.exit(errors.length ? 1 : 0);
