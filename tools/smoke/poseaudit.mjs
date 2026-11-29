import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(), headless: 'shell',
  defaultViewport: { width: 960, height: 540 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { try { localStorage.setItem('dead-sector-settings-v1', JSON.stringify({ preset: 'medium' })); } catch {} });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 20000 });
await page.click('[data-action="play"]');
await new Promise(r => setTimeout(r, 3500));
for (const id of ['ak', 'pistol', 'mp5', 'awm']) {
  const r = await page.evaluate((wid) => {
    const g = window.__ds.game, T = window.__ds.THREE;
    if (g.weapons[wid]) g.weapons[wid].owned = true;
    if (g.currentId !== wid) { g.switchWeapon(wid); }
    const gun = g.gun;
    gun.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(gun);
    const corners = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const v = new T.Vector3(x, y, z).project(g.camera);
      corners.push([v.x, v.y]);
    }
    const ndcX = [Math.min(...corners.map(c => c[0])), Math.max(...corners.map(c => c[0]))];
    const ndcY = [Math.min(...corners.map(c => c[1])), Math.max(...corners.map(c => c[1]))];
    const muz = g.muzzle.getWorldPosition(new T.Vector3());
    const muzCam = muz.clone().applyMatrix4(new T.Matrix4().copy(g.camera.matrixWorld).invert());
    const muzNdc = muz.project(g.camera);
    return {
      wid: g.currentId,
      ndcX: ndcX.map(v => +v.toFixed(2)), ndcY: ndcY.map(v => +v.toFixed(2)),
      muzNdc: [+muzNdc.x.toFixed(2), +muzNdc.y.toFixed(2)],
      muzDistCam: +muzCam.length().toFixed(2),
      gunSize: box.getSize(new T.Vector3()).toArray().map(v => +v.toFixed(2)),
    };
  }, id);
  console.log(JSON.stringify(r));
}
await browser.close();
