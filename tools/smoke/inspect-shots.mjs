// node inspect-shots.mjs → ../shots/inspect-*.png  (dev server must run on :5173)
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1400, height: 850 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const page = await browser.newPage();
page.on('console', m => { const t = `[${m.type()}] ${m.text().slice(0, 400)}`; if (m.type() === 'error' || m.text().includes('BBOX') || m.text().includes('size')) console.log(t); });
page.on('pageerror', e => console.log('[pageerror]', e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
for (const url of ['scene=actors']) {
  const name = url.replace(/[^a-z=&]/gi, '');
  await page.goto(`http://localhost:5173/inspect.html?${url}`, { waitUntil: 'load', timeout: 30000 });
  await sleep(url.includes('forest') ? 35000 : 15000);
  await page.screenshot({ path: `../shots/inspect-${name}.png` });
  console.log('saved inspect-' + name + '.png');
}
await browser.close();
