import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  args: [...chromium.args, '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(),
  headless: 'shell', defaultViewport: { width: 1440, height: 810 },
  env: { ...process.env, LD_LIBRARY_PATH: '/tmp/chr-libs/lib' },
});
const page = await browser.newPage();
await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#screen-menu.active', { timeout: 25000 });
const m = await page.evaluate(() => {
  const el = document.querySelector('.hp-label');
  const box = document.querySelector('.hud-bottom-left');
  const cs = getComputedStyle(el);
  return { text: el.textContent, rect: el.getBoundingClientRect().toJSON(),
           parent: box.getBoundingClientRect().toJSON(), ls: cs.letterSpacing, fs: cs.fontSize };
});
console.log(JSON.stringify(m, null, 1));
await browser.close();
