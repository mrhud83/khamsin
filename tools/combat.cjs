// usage: node tools/combat.cjs out_prefix script.js   (script runs in page; call shot(name, opts) to save frames)
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [prefix, scriptFile] = process.argv.slice(2);
  const W = +(process.env.W || 960), H = +(process.env.H || 540);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await (await b.newContext(process.env.MOBILE ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width: W, height: H } })).newPage();
  p.on('console', (m) => { const t = m.text(); if (!t.includes('ReadPixels') && !t.includes('GPU stall')) console.log('[' + m.type() + ']', t.slice(0, 1500)); });
  p.on('pageerror', (e) => console.log('[pageerror]', e.message, (e.stack || '').slice(0, 600)));
  await p.addInitScript(() => { window.__hold = true; });
  await p.goto((process.env.URL || 'http://localhost:5173/') + '#debug');
  await p.waitForFunction('window.__ready', null, { timeout: 240000 });
  await p.exposeFunction('saveShot', (name, url) => { const f = `${prefix}_${name}.jpg`; fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64')); console.log('saved', f); });
  await p.exposeFunction('saveHud', async (name) => { await p.screenshot({ path: `${prefix}_${name}_page.jpg`, quality: 85, type: 'jpeg' }); console.log('page', name); });
  const src = fs.readFileSync(scriptFile, 'utf8');
  const t0 = Date.now();
  await p.evaluate(`(async () => { const shot = async (name, o) => { const u = window.__shot(o); await window.saveShot(name, u); }; ${src} })()`);
  console.log('total', Date.now() - t0, 'ms');
  await b.close();
})();
