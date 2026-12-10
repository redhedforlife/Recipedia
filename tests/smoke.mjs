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
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain' };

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
await browser.close();
server.close();
console.log(fails.length ? `\n${fails.length} check(s) failed. Screenshots in tests/out/` : '\nAll checks passed. Screenshots in tests/out/');
process.exit(fails.length ? 1 : 0);
