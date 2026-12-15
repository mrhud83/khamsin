const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.includes('ReadPixels') && !t.includes('toNonIndexed')) console.log('[' + m.type() + ']', t.slice(0, 800)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message, (e.stack || '').slice(0, 500)));
  await p.goto('http://localhost:5180/');
  await p.waitForFunction('window.__ready', null, { timeout: 240000 });
  await p.waitForTimeout(4000);
  await p.click('#begin');
  await p.keyboard.down('KeyW'); await p.waitForTimeout(5000); await p.keyboard.up('KeyW');
  await p.keyboard.press('KeyC'); await p.keyboard.down('KeyD'); await p.keyboard.down('ShiftLeft'); await p.waitForTimeout(5000);
  console.log('intro gone:', await p.evaluate(() => document.getElementById('intro').classList.contains('gone')));
  await b.close(); console.log('done');
})();
