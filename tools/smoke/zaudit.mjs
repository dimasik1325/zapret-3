import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(), headless: 'shell',
  defaultViewport: { width: 960, height: 540 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const page = await browser.newPage();
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 20000 });
await page.click('[data-action="play"]');
await new Promise(r => setTimeout(r, 3000));
const kinds = await page.evaluate(() => {
  const g = window.__ds.game, T = window.__ds.THREE;
  const counts = {};
  // spawn many with high wave to unlock all kinds
  g.wave = 6;
  for (let i = 0; i < 120; i++) { g.spawnZombie(); const z = g.zombies[g.zombies.length - 1]; counts[z.kind.id] = (counts[z.kind.id] || 0) + 1; }
  // project the first three zombies' body centers
  const p = g.playerObj.position;
  g.zombies.slice(0, 3).forEach((z, i) => {
    z.root.position.set(p.x - 2 + i * 2, 0, p.z - 8);
    z._scaleIn = 1; z.root.scale.setScalar(1); z.state = 'chase';
  });
  const proj = g.zombies.slice(0, 3).map(z => {
    const v = z.root.position.clone().setY(z.root.position.y + 1).project(g.camera);
    return [z.kind.id, +v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(3)];
  });
  // hitbox sanity: headHit exists + on layer1
  const hb = g.zombies.slice(0, 3).map(z => ({ head: !!z.headHit, layer: z.headHit?.layers.mask, hp: z.hp, spd: +z.speed.toFixed(1) }));
  return { counts, proj, hb, kindsLoaded: Object.keys(g.zombieKinds) };
});
console.log(JSON.stringify(kinds, null, 1));
// shop buy flow
const shop = await page.evaluate(() => {
  const g = window.__ds.game;
  g.score = 5200;
  const items = g.shopItems();
  const mp5 = items.find(i => i.id === 'mp5');
  const r1 = g.buy(mp5);
  const r2 = g.buy(items.find(i => i.id === 'ammo'));
  const r3 = g.buy(items.find(i => i.id === 'medkit'));
  return { items: items.map(i => i.id + ':' + i.price), r1, r2, r3, score: g.score, mp5Owned: g.weapons.mp5.owned, reserve: g.reserve, hp: g.hp, switchOk: (g.switchWeapon('mp5'), g.currentId) };
});
console.log(JSON.stringify(shop));
await browser.close();
