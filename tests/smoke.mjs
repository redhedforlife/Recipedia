// Smoke test for the UAT site: phone and desktop, light and dark.
// Usage: node tests/smoke.mjs [base-path]   (default /uat/)
// Serves docs/ itself on a free port. Supabase and PostHog are always blocked.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'docs');
const BASE = process.argv[2] || '/uat/';
const OUT = path.resolve(path.dirname(new URL(import.meta.url).pathname), 'out');
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let f = path.join(ROOT, p);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

const blocked = u => /supabase|posthog|kit\.com/.test(u.toString());
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };

const browser = await chromium.launch();
const setups = [
  ['phone-light', { ...devices['iPhone 13'], colorScheme: 'light' }],
  ['phone-dark', { ...devices['iPhone 13'], colorScheme: 'dark' }],
  ['desktop-light', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }],
  ['desktop-dark', { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' }],
];
for (const [name, opts] of setups) {
  const ctx = await browser.newContext(opts);
  await ctx.route(blocked, r => r.abort());
  // a returning visitor: skip the first-visit opener so screenshots are steady
  await ctx.addInitScript(() => { try { localStorage.setItem('recipedia.seen', '1'); } catch (e) {} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_BLOCKED|Failed to load resource/.test(m.text())) errors.push(m.text()); });

  const t0 = Date.now();
  await page.goto(ORIGIN + BASE);
  const ready = await page.waitForFunction(() => !document.getElementById('boot'), null, { timeout: 30000 }).then(() => true, () => false);
  check(ready, `${name}: plate loads (${Date.now() - t0} ms)`);
  check(!(await page.evaluate(() => document.body.classList.contains('bootfail'))), `${name}: no load failure message`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, `${name}-plate.png`) });

  if (name.endsWith('light')) {
    if (await page.isVisible('#sopen')) await page.click('#sopen'); // phone: search sits behind a button
    await page.fill('#q', 'ramen').catch(() => {});
    const hits = await page.waitForFunction(() => { const r = document.getElementById('results'); return r && !r.hidden && r.querySelectorAll('li[role=option]').length > 0; }, null, { timeout: 5000 }).then(() => true, () => false);
    check(hits, `${name}: search finds ramen`);
    await page.keyboard.press('Escape').catch(() => {});
  }

  await page.goto(ORIGIN + BASE + '#d-ramen');
  await page.waitForFunction(() => !document.getElementById('boot'), null, { timeout: 30000 }).catch(() => {});
  const panel = await page.waitForFunction(() => /Ramen/.test(document.getElementById('panel')?.textContent || ''), null, { timeout: 8000 }).then(() => true, () => false);
  check(panel, `${name}: a dish link opens its panel`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, `${name}-dish.png`) });
  check(errors.length === 0, `${name}: no script errors${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`);
  await ctx.close();
}

// plain pages
const ctx = await browser.newContext();
await ctx.route(blocked, r => r.abort());
const page = await ctx.newPage();
for (const p of ['dish/ramen/', 'cuisine/japanese/', 'dishes/', 'play/']) {
  if (!fs.existsSync(path.join(ROOT, BASE, p))) continue;
  const r = await page.goto(ORIGIN + BASE + p);
  check(r && r.ok(), `page ${BASE}${p} loads`);
}
// v72: dish and cook pages count recipe clicks and clicks into the map (PostHog itself is replaced by a list)
if (fs.existsSync(path.join(ROOT, BASE, 'pages.js'))) {
  await ctx.route(u => !u.toString().startsWith(ORIGIN), r => r.abort()); // never open the cooks' sites
  await page.addInitScript(() => { window.sent = []; window.posthog = { __loaded: true, capture: (e, p) => window.sent.push([e, p]) }; });
  const slow = () => { Object.defineProperty(navigator, 'connection', { value: { saveData: true } }); }; // data saver: the live map waits for a tap
  const clickAndRead = async (p, sel) => {
    await page.goto(ORIGIN + BASE + p);
    await page.evaluate(() => addEventListener('click', e => e.preventDefault())); // stay on the page
    await page.click(sel);
    return (await page.evaluate(() => window.sent)).filter(x => !['$pageview', 'Live map ready'].includes(x[0]));
  };
  const has = (got, ev, props) => got.length === 1 && got[0][0] === ev && Object.entries(props).every(([k, v]) => got[0][1][k] === v);
  let got = await clickAndRead('dish/ramen/', 'main ul a[target=_blank]');
  check(has(got, 'Clicked out', { kind: 'recipe', via: 'dish page', dish: 'Ramen', cuisine: 'Japanese' }) && !!got[0][1].site, 'dish page: a recipe click sends Clicked out');
  await page.setViewportSize({ width: 390, height: 664 }); // the map card is for phones
  got = await clickAndRead('dish/ramen/', 'a.map');
  check(has(got, 'Opened map', { via: 'dish page', spot: 'card', dish: 'Ramen' }), 'dish page: the map card sends Opened map');
  check(await page.evaluate(() => document.querySelector('.map img').naturalWidth > 0), 'dish page: the map picture loads');
  for (const [name, w, h] of [['phone', 390, 664], ['desktop', 1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const id of ['ramen', 'bramborovy-salat']) {
      await page.goto(ORIGIN + BASE + 'dish/' + id + '/');
      const at = await page.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), wide = document.documentElement.scrollWidth; const on = r('.top .pl'), sheet = r('.sheet'); return { clear: sheet.left > on.right || sheet.top > on.bottom, on: on.height, h1: r('h1').bottom, cook: r('.cook').bottom, wide, dot: !!document.querySelector('.top .pl i') && document.querySelector('.top img').naturalWidth > 0 }; });
      check(at.clear && at.on > 180 && at.dot && at.h1 < h && at.cook < h && at.wide <= w, `${name}: ${id} page shows the whole plate, the dish's name and Cook it without scrolling`);
    }
  }
  // v74: search engines lay pages out in a very tall window; the text must still start near the top
  await page.setViewportSize({ width: 412, height: 12000 });
  await page.goto(ORIGIN + BASE + 'dish/ramen/');
  check(await page.evaluate(() => document.querySelector('h1').getBoundingClientRect().top < 560), 'dish page: the text starts near the top in a very tall window');
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto(ORIGIN + BASE + 'dish/ramen/');
  // v75: the live map loads by itself behind the sheet
  const isLive = p => p.waitForFunction(() => document.documentElement.classList.contains('islive'), null, { timeout: 20000 }).then(() => true, () => false);
  const state = p => p.evaluate(() => { const w = document.querySelector('.live').contentWindow; return { url: location.pathname + location.hash, sheet: getComputedStyle(document.querySelector('.sheet')).display !== 'none', k: w.document.getElementById('map').__zoom.k, panel: w.document.getElementById('panel').textContent }; });
  for (const [name, w, h] of [['phone', 390, 664], ['desktop', 1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.evaluate(() => sessionStorage.clear()); // a new visit: the hint shows once per visit
    await page.goto(ORIGIN + BASE + 'dish/ramen/');
    check(await isLive(page), `${name}: the live map loads by itself on a dish page`);
    // v76: the hint that shows the map can be pinched or scrolled
    const hint = () => page.evaluate(() => { const c = document.querySelector('.live').contentWindow.document.getElementById('coach'), s = document.querySelector('.sheet').getBoundingClientRect(), r = c.getBoundingClientRect(); return !c.hidden && getComputedStyle(c).visibility === 'visible' && r.top >= 0 && (r.bottom <= s.top || r.right <= s.left || r.left >= s.right); });
    // v80: the map starts as the whole plate and flies down to the dish
    const zoomK = () => page.evaluate(() => document.querySelector('.live').contentWindow.document.getElementById('map').__zoom.k), k0 = await zoomK();
    let hinted = false; for (let i = 0; i < 40 && !hinted; i++) { await page.waitForTimeout(150); hinted = await hint(); }
    check(hinted, `${name}: the pinch or scroll hint shows on a dish page's map, clear of the sheet`);
    check((await zoomK()) > k0 * 5, `${name}: the map flies from the whole plate to the dish`);
    const a = await state(page);
    await page.mouse.move(200, 200);
    for (let k = 0; k < 4; k++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(60); }
    await page.waitForTimeout(900);
    const b = await state(page);
    check(b.k < a.k / 2 && b.sheet && b.url === BASE + 'dish/ramen/' && await page.evaluate(() => document.querySelector('h1').textContent === 'Ramen'), `${name}: zooming the live map keeps the page's sheet open`);
    await page.evaluate(() => document.querySelector('.live').dishPage.go('udon'));
    await page.waitForTimeout(900);
    const c = await state(page);
    check(!c.sheet && c.url === BASE + '#d-udon' && /Udon/.test(c.panel), `${name}: picking another dish hands over to the map's own sheet`);
    check((await page.evaluate(() => window.sent)).filter(x => x[0] === 'Opened map').length === 1, `${name}: handing over sends Opened map once`);
    await page.goto(ORIGIN + BASE + 'dish/ramen/'); await isLive(page);
    await page.click('.bar .x'); await page.waitForTimeout(500);
    const d = await state(page);
    check(!d.sheet && d.url === BASE + '#d-ramen', `${name}: the sheet's X leaves the map alone on screen`);
  }
  // v80: a cook page is the live map too, with their dishes lit
  for (const [name, w, h] of [['phone', 390, 664], ['desktop', 1280, 720]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(ORIGIN + BASE + 'cook/namiko-chen/?utm_source=test');
    check(await isLive(page), `${name}: the live map loads by itself on a cook page`);
    await page.waitForTimeout(3600);
    const s = await page.evaluate(() => { const f = document.querySelector('.live').contentWindow; return { hash: f.location.hash, url: location.search, h1: document.querySelector('h1').getBoundingClientRect().bottom, sheet: getComputedStyle(document.querySelector('.sheet')).display }; });
    check(s.hash === '#a-namiko-chen' && s.url === '?utm_source=test' && s.h1 < h && s.sheet !== 'none', `${name}: a cook page shows that cook's dishes on the map and keeps its address`);
  }
  { // v81: Chrome's first guess at the speed is often 3g; the map must not wait for a tap then
    const p3 = await ctx.newPage(); await p3.addInitScript(() => { Object.defineProperty(navigator, 'connection', { value: { effectiveType: '3g', saveData: false } }); });
    await p3.goto(ORIGIN + BASE + 'dish/ramen/');
    check(await isLive(p3), 'a connection the browser calls 3g: the live map still loads by itself'); await p3.close();
  }
  {
    const p2 = await ctx.newPage(); await p2.addInitScript(slow); await p2.setViewportSize({ width: 390, height: 664 });
    await p2.goto(ORIGIN + BASE + 'dish/ramen/'); await p2.waitForTimeout(1800);
    check(!(await p2.$('.live')), 'data saver: the live map waits for a tap');
    await p2.waitForTimeout(1800); await p2.click('.top .go'); await isLive(p2);
    check((await state(p2)).url === BASE + 'dish/ramen/', 'data saver: a tap on the picture loads the live map');
    await p2.close();
  }
  await page.goto(ORIGIN + BASE + 'dish/ramen/?utm_source=x&s=1&utm_medium=social');
  await page.waitForURL(u => u.hash === '#d-ramen', { timeout: 10000 }).catch(() => {});
  check(page.url() === ORIGIN + BASE + '?utm_source=x&utm_medium=social#d-ramen', 'a shared dish link opens the plate at the dish and keeps its tags');
  got = await clickAndRead('dish/ramen/', 'main ul a[href*="/cook/"]');
  check(got.length === 0, "dish page: a link to a cook's page is not counted as a click out");
  got = await clickAndRead('cook/rick-bayless/', 'main ul a[target=_blank]');
  check(has(got, 'Clicked out', { kind: 'recipe', via: 'cook page' }) && !!got[0][1].dish, 'cook page: a recipe click sends Clicked out');
}
await browser.close();
server.close();
console.log(fails.length ? `\n${fails.length} check(s) failed. Screenshots in tests/out/` : '\nAll checks passed. Screenshots in tests/out/');
process.exit(fails.length ? 1 : 0);
