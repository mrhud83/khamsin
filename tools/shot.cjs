// usage: node tools/shot.cjs out.jpg '{"pos":[..],...}' ['{...}' ...]
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [out, ...views] = process.argv.slice(2);
  const W = +(process.env.W || 1120), H = +(process.env.H || 630);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: W, height: H } });
  p.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.includes('ReadPixels')) console.log('[' + m.type() + ']', t.slice(0, 1500)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message, (e.stack || '').slice(0, 600)));
  await p.addInitScript(() => { window.__hold = true; });
  await p.goto((process.env.URL || 'http://localhost:5173/') + '#debug');
  await p.waitForFunction('window.__ready', null, { timeout: 240000 });
  let i = 0;
  for (const v of views) {
    const t0 = Date.now();
    const url = await p.evaluate(`window.__shot(${v})`);
    const f = views.length > 1 ? out.replace('.jpg', `_${i}.jpg`) : out;
    fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
    console.log(f, Date.now() - t0, 'ms'); i++;
  }
  await b.close();
})();
