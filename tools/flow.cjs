// real-time run of the game loop: take off, fire, get shot down, fly again, open options
const { chromium } = require('playwright');
(async () => {
  const out = process.argv[2];
  const W = +(process.env.W || 480), H = +(process.env.H || 270);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctxOpts = process.env.MOBILE ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width: W, height: H } };
  const p = await (await b.newContext(ctxOpts)).newPage();
  const errs = [];
  p.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.includes('ReadPixels') && !t.includes('GPU stall')) { errs.push(t); console.log('[' + m.type() + ']', t.slice(0, 600)); } });
  p.on('pageerror', (e) => { errs.push(e.message); console.log('[pageerror]', e.message, (e.stack || '').slice(0, 600)); });
  await p.goto('http://localhost:5173/');
  await p.waitForFunction('window.__ready', null, { timeout: 240000 });
  await p.screenshot({ path: `${out}_intro.jpg`, type: 'jpeg', quality: 85, timeout: 180000 });
  await p.evaluate(() => document.getElementById('begin').click());
  await p.waitForTimeout(1500);
  if (!process.env.MOBILE) { await p.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyJ' }))); await p.waitForTimeout(6000); await p.evaluate(() => { dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyJ' })); dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK' })); }); await p.waitForTimeout(3000); await p.evaluate(() => dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyK' }))); }
  else { await p.tap('#bGun'); await p.tap('#bCannon'); }
  await p.waitForTimeout(1500);
  console.log('fps-ish', await p.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { if (++n < 4) requestAnimationFrame(f); else r(((performance.now() - t) / 3).toFixed(0) + ' ms/frame'); }; requestAnimationFrame(f); })));
  console.log('state', await p.evaluate(() => JSON.stringify({ wave: __combat.wave, hp: __combat.health, rounds: __combat.bullets.length, raiders: __combat.raiders.list.length })));
  await p.screenshot({ path: `${out}_fight.jpg`, type: 'jpeg', quality: 85, timeout: 180000 });
  await p.evaluate(() => __combat.damagePlayer(500, null));
  const t0 = Date.now();
  await p.waitForFunction(() => !document.getElementById('over').classList.contains('hide'), null, { timeout: 180000 }).catch(() => console.log('over not shown'));
  console.log('death took', Date.now() - t0, 'ms', await p.evaluate(() => JSON.stringify({ dead: __combat.dead, crashed: __combat.flight.crashed })));
  await p.screenshot({ path: `${out}_over.jpg`, type: 'jpeg', quality: 85, timeout: 180000 });
  await p.evaluate(() => document.getElementById('again').click());
  await p.waitForTimeout(1500);
  console.log('after again', await p.evaluate(() => JSON.stringify({ dead: __combat.dead, hp: __combat.health, wave: __combat.wave, visible: __combat.craft.root.visible })));
  await p.evaluate(() => document.getElementById('scene-toggle').click());
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}_menu.jpg`, type: 'jpeg', quality: 85, timeout: 180000 });
  console.log('errors', errs.length);
  await b.close();
})();
