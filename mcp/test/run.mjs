// End-to-end test: starts the server on a local port and talks real JSON-RPC over HTTP.
// Run: node mcp/test/run.mjs   (after python3 mcp/build_index.py)
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as data from '../dist/index-data.js';
import { createRecipedia } from '../src/core.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(join(here, '..', '..', JSON.parse(data.CORE).source), 'utf8')); // the data.json the index was built from
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.log('  FAIL:', msg); } };
const section = s => console.log('\n' + s);

async function serve(app) {
  const srv = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await app.handleRequest(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), { clientKey: 'test' });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(r => srv.listen(0, r));
  return { srv, url: `http://localhost:${srv.address().port}/mcp` };
}
let nid = 1;
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const rpc = async (url, method, params) => (await (await post(url, { jsonrpc: '2.0', id: nid++, method, params })).json());
const call = async (url, name, args = {}) => { const r = await rpc(url, 'tools/call', { name, arguments: args }); return r.result || r; };
const show = (label, r) => console.log(`  [${label}] ` + r.content[0].text.split('\n').slice(0, 4).join('\n    ').slice(0, 700));

const t0 = Date.now();
const app = createRecipedia(data, { rateLimit: false });
console.log(`start-up: ${Date.now() - t0} ms (index init ${app.stats.initMs} ms, with warm-up ${app.stats.startMs} ms)`);
const { srv, url } = await serve(app);

section('protocol');
let r = await rpc(url, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
ok(r.result.protocolVersion === '2025-06-18' && r.result.serverInfo.name === 'recipedia', 'initialize');
ok(/credit|original recipe/i.test(r.result.instructions) && r.result.instructions.includes('Thai'), 'instructions mention credit and list cuisines');
r = await rpc(url, 'initialize', { protocolVersion: '1999-01-01' }); ok(['2025-06-18'].includes(r.result.protocolVersion), 'unknown version falls back');
let res = await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' }); ok(res.status === 202, 'notification gets 202');
r = await rpc(url, 'ping'); ok(r.result && Object.keys(r.result).length === 0, 'ping');
r = await rpc(url, 'tools/list');
const names = r.result.tools.map(t => t.name);
ok(['search_dishes', 'get_dish', 'similar_dishes', 'surprise_me', 'todays_dish'].every(n => names.includes(n)), 'tools/list has all five: ' + names.join(','));
ok(r.result.tools.every(t => t.inputSchema.type === 'object' && t.description.length > 80 && t.annotations.readOnlyHint), 'every tool has schema, description, readOnly annotation');
console.log('  tools/list size:', JSON.stringify(r.result).length, 'bytes');
res = await fetch(url); ok(res.status === 405, 'GET /mcp is 405');
res = await fetch(url.replace('/mcp', '/health')); ok(res.status === 200 && (await res.json()).dishes === 11534, 'GET /health');
res = await fetch(url, { method: 'OPTIONS' }); ok(res.status === 204 && res.headers.get('access-control-allow-origin') === '*', 'CORS preflight');
res = await post(url, '{bad json'); ok(res.status === 400, 'bad JSON is 400');
r = await rpc(url, 'nope/nothing'); ok(r.error && r.error.code === -32601, 'unknown method -32601');
r = await (await post(url, [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }])).json(); ok(Array.isArray(r) && r.length === 2, 'batch');

section('prompt: "something new to cook, like my chili"');
let o = await call(url, 'search_dishes', { query: 'chili con carne' });
show('search', o);
ok(o.structuredContent.dishes[0].name === 'Chili con carne', 'exact name ranks first');
o = await call(url, 'similar_dishes', { dish: 'chili con carne', scope: 'other_cuisines', limit: 6 });
show('similar leap', o);
ok(o.structuredContent.dishes.length === 6 && o.structuredContent.dishes.every(d => d.cuisine !== 'American'), 'leap leaves American cuisine');
ok(o.structuredContent.dishes.every(d => d.recipes > 0), 'leap results all have recipes');
ok(o.structuredContent.dishes.slice(0, 4).some(d => /stew|braise|beef|chili|chile/i.test(d.summary + d.name)), 'leap results are chili-like stews');
const same = await call(url, 'similar_dishes', { dish: 'chili con carne', scope: 'same_cuisine', limit: 6 });
show('similar same cuisine', same);
ok(same.structuredContent.dishes.every(d => d.cuisine === 'American'), 'same_cuisine stays American');
const veg = await call(url, 'similar_dishes', { dish: 'chili con carne', vegetarian: true, limit: 5 });
ok(veg.structuredContent.dishes.length > 0 && veg.structuredContent.dishes.every(d => d.vegetarian), 'vegetarian similar filter');
o = await call(url, 'similar_dishes', { dish: 'chilli con carnee' }); ok(!o.isError && /matched from/.test(o.content[0].text), 'fuzzy dish name resolves with a note');
o = await call(url, 'similar_dishes', { dish: 'zzzzqq' }); ok(o.isError === true, 'unknown dish is a tool error');

section('prompt: "a vegetarian dish from West Africa"');
o = await call(url, 'search_dishes', { query: 'vegetarian', cuisine: 'West Africa' });
show('search', o);
const idx = new Map(raw.D.map((d, i) => [d[0], i]));
const prof = new Map(raw.P.map(p => [p[0], p]));
const MEATLESS = ['veg', 'egg', 'cheese', 'legume', 'tofu'];
ok(o.structuredContent.dishes.length >= 5, 'got results');
ok(o.structuredContent.dishes.every(d => ['Nigerian', 'West African'].includes(d.cuisine)), 'all from Nigerian / West African cuisines');
ok(o.structuredContent.dishes.every(d => prof.get(idx.get(d.id))[3].every(p => MEATLESS.includes(p))), 'every result is meatless in the raw data');
o = await call(url, 'search_dishes', { cuisine: 'Narnia' }); ok(o.isError && /Valid cuisines/.test(o.content[0].text), 'bad cuisine lists valid ones');
o = await call(url, 'search_dishes', { query: 'peanut stew' }); show('peanut stew', o); ok(o.structuredContent.dishes.some(d => /peanut|groundnut|maafe|mafe/i.test(d.name + d.summary)), 'peanut stew finds peanut dishes');
o = await call(url, 'search_dishes', { query: 'quick vegetarian noodles' }); show('quick vegetarian noodles', o);
ok(o.structuredContent.dishes.length > 0 && o.structuredContent.dishes.every(d => d.vegetarian && d.effort === 'Weeknight'), 'query words quick and vegetarian act as filters');
o = await call(url, 'search_dishes', { query: 'sushi', limit: 3 }); ok(o.structuredContent.dishes.length === 3, 'limit respected');
o = await call(url, 'search_dishes', { query: 'ramen', max_heat: 'mild', course: 'soups' }); ok(!o.isError, 'course + heat filters accepted');

section('prompt: "what is today\'s dish"');
function expectedToday(y, m, d) { // independent port of docs/uat/index.html TODAY
  const hasRec = new Set(raw.Rc.map(x => x[0]));
  const sides = raw.K.findIndex(k => k[0] === 'sides');
  const pool = raw.D.map((x, i) => [x, i]).filter(([x, i]) => hasRec.has(i) && x[3] >= 60 && raw.KC[raw.G[x[2]][0]][1] !== sides).map(([x]) => x[0]).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const day = Math.round(Date.UTC(y, m - 1, d) / 864e5);
  const gcd = (a, b) => b ? gcd(b, a % b) : a; let step = 7919; while (gcd(step, pool.length) !== 1) step += 2;
  return pool[(day * step) % pool.length];
}
o = await call(url, 'todays_dish', { date: '2026-12-10' });
show('today', o);
ok(o.structuredContent.dish.id === expectedToday(2026, 12, 10), `matches the site algorithm (${o.structuredContent.dish.id})`);
for (const [y, m, d] of [[2026, 12, 11], [2027, 1, 1], [2026, 2, 28]]) { o = await call(url, 'todays_dish', { date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` }); ok(o.structuredContent.dish.id === expectedToday(y, m, d), `site algorithm on ${y}-${m}-${d}`); }
o = await call(url, 'todays_dish', { timezone: 'America/Chicago' }); ok(/^\d{4}-\d\d-\d\d$/.test(o.structuredContent.dish.date), 'timezone accepted');
ok(o.structuredContent.dish.recipe_links.length > 0 && o.structuredContent.dish.recipe_links.every(x => x.url.startsWith('http')), 'today has recipe links');
o = await call(url, 'todays_dish', { timezone: 'Mars/Base' }); ok(o.isError, 'bad timezone is a tool error');

section('prompt: "surprise me with a spicy weeknight Thai dish"');
o = await call(url, 'surprise_me', { cuisine: 'Thai', min_heat: 'hot', max_effort: 'weeknight' });
show('surprise', o);
const sd = o.structuredContent.dish; ok(sd && sd.cuisine === 'Thai' && ['Hot', 'Fiery'].includes(sd.heat) && sd.effort === 'Weeknight' && sd.recipe_links.length > 0, 'filters honored and recipes attached');
let seen = new Set(), bad = 0;
for (let k = 0; k < 40; k++) { const d = (await call(url, 'surprise_me', { vegetarian: true, course: 'mains', cuisine: 'Southeast Asia' })).structuredContent.dish; seen.add(d.id); if (!d.vegetarian || d.course !== 'Mains' || d.region !== 'Southeast Asia' || !d.recipes) bad++; }
ok(bad === 0 && seen.size > 10, `40 random draws: all valid, ${seen.size} distinct`);
const first = (await call(url, 'surprise_me', { cuisine: 'Thai' })).structuredContent.dish.id;
let again = new Set(); for (let k = 0; k < 15; k++) again.add((await call(url, 'surprise_me', { cuisine: 'Thai', exclude: [first] })).structuredContent.dish.id); ok(!again.has(first), 'exclude works');
o = await call(url, 'surprise_me', { cuisine: 'Thai', course: 'sweets', max_heat: 'mild', vegetarian: true, max_effort: 'weeknight', exclude: ['x'] }); ok(!o.isError, 'tight filters do not error');

section('get_dish');
o = await call(url, 'get_dish', { dish: 'ramen' }); show('ramen', o);
const g = o.structuredContent;
ok(g.recipe_links.length > 0 && g.related.length > 0 && g.profile && g.url.includes('source=mcp'), 'ramen has recipes, related, profile, tagged link');
const rcUrls = new Set(raw.Rc.map(x => x[4]));
ok(g.recipe_links.every(x => rcUrls.has(x.url) && x.cook && x.site), 'every recipe url exists in data.json with cook and site');
ok(/credit/i.test(g.credit), 'credit reminder present');
if ((raw.H || []).length) { const hid = raw.D[raw.H[0][0]][0]; o = await call(url, 'get_dish', { dish: hid }); ok(o.structuredContent.history && o.structuredContent.history.story, `history shown for ${hid}`); } else console.log('  (no histories in this data.json, skipped)');
o = await call(url, 'get_dish', { dish: 'jollof rice', max_recipes: 1 }); ok(o.structuredContent.recipe_links.length === 1, 'max_recipes');

section('every dish link is tagged');
const all = [];
for (const d of ['search_dishes', 'similar_dishes', 'surprise_me', 'todays_dish', 'get_dish']) { const a = d === 'search_dishes' ? { query: 'rice' } : d === 'similar_dishes' || d === 'get_dish' ? { dish: 'ramen' } : {}; all.push(JSON.stringify((await call(url, d, a)).structuredContent)); }
const links = all.join('').match(/https:\/\/tryrecipedia\.com\/[^"]+/g) || [];
ok(links.length > 20 && links.every(l => l.startsWith('https://tryrecipedia.com/?source=mcp#d-')), `${links.length} tryrecipedia links, all ?source=mcp#d-<id>`);
ok(links.every(l => idx.has(l.split('#d-')[1])), 'every link points at a real dish id');

section('rate limit');
const small = createRecipedia(data, { rateLimit: { max: 3, windowMs: 60000 }, warm: false });
const s2 = await serve(small);
const codes = []; for (let k = 0; k < 5; k++) codes.push((await post(s2.url, { jsonrpc: '2.0', id: 1, method: 'ping' })).status);
ok(codes.join() === '200,200,200,429,429', 'in-memory limiter: ' + codes.join());
s2.srv.close();

section('timings (warm, in-process)');
const timeIt = async (name, args) => { const t = performance.now(); for (let k = 0; k < 20; k++) await app.rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }); return ((performance.now() - t) / 20).toFixed(2); };
for (const [n, a] of [['search_dishes', { query: 'chicken stew' }], ['similar_dishes', { dish: 'chili con carne' }], ['surprise_me', {}], ['get_dish', { dish: 'ramen' }], ['todays_dish', {}]]) console.log(`  ${n}: ${await timeIt(n, a)} ms avg`);

srv.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
