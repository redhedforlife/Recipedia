(async () => {
'use strict';
// the data rides inline in the offline file; the published page fetches it next to itself, so the page itself stays small
async function loadJSON(id, url) {
  const el = document.getElementById(id), t = el ? el.textContent.trim() : '';
  if (t && t[0] === '{') return JSON.parse(t);
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  return r.json();
}
// v55: the plate needs data-core.json; recipe titles and notes, comparisons and Worth it come in data-more.json,
// fetched at the same time and filled in when it lands (see moreLanded). The offline file still carries everything inline.
const inlined = (document.getElementById('data') || {}).textContent || '';
const RAW = await loadJSON('data', 'data-core.json');
// v71: data-more.json is asked for once the plate's own data is in, so on a slow phone connection the two no longer share the line
// v75: behind a dish page it waits for the first touch, since the page has its own text; many visitors never need it
const getMore = () => fetch('data-more.json').then(r => r.ok ? r.json() : null).catch(() => null);
const MORE_P = inlined.trim()[0] === '{' ? Promise.resolve(null) : PAGE ? new Promise(r => { for (const ev of ['pointerdown', 'wheel', 'keydown', 'dishpageleft']) addEventListener(ev, () => r(getMore()), { capture: true, once: true, passive: true }); }) : getMore();
const HEAT = window.HEAT_MODE ? await fetch('heat.json').then(r => r.ok ? r.json() : null).catch(() => null) : null; // the private heatmap copy only
const R = 1000, TOP = 5;
const NUM = new Intl.NumberFormat(); // v71: one formatter; toLocaleString() builds a new one every call, which cost ~0.2s at boot
const TEST = document.documentElement.hasAttribute('data-test'); // the test build exposes a little state for scripted checks
const SHORT = { mains: 'Mains', street: 'Street food', starch: 'Noodles & rice', soups: 'Soups', sides: 'Sides', bakery: 'Breads', sweets: 'Desserts' };
const ICON = {
  ext: '<svg class="i" viewBox="0 0 16 16"><path d="M5.5 10.5l5-5M6.5 5.5h4v4"/></svg>',
  back: '<svg class="i" viewBox="0 0 16 16"><path d="M13 8H3.5M7 4.5L3.5 8 7 11.5"/></svg>',
  fwd: '<svg class="i" viewBox="0 0 16 16"><path d="M3 8h9.5M9 4.5L12.5 8 9 11.5"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5L10.5 8 6 12.5"/></svg>',
  up: '<svg class="i" viewBox="0 0 16 16"><path d="M4.5 10L8 6.5l3.5 3.5"/></svg>',
};
const KIND = { cousin: 'Cousins in other cuisines', origin: 'Where it comes from', variant: 'Versions', version: 'Versions', sibling: 'Sister dishes', pairs: 'Eaten with', shares: 'Shares a technique', cook: 'Same cook' };
const KIND_ORDER = ['origin', 'cousin', 'sibling', 'pairs', 'version', 'variant', 'shares'];

/* ---------------- model ---------------- */
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const unflat = a => { const p = []; let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; p.push([x / 10, y / 10]); } return p; }; // polygons are delta-encoded
const bboxOf = p => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
const path = p => { const P = new Path2D(); p.forEach(([x, y], i) => i ? P.lineTo(x, y) : P.moveTo(x, y)); P.closePath(); return P; };
const cell = (o, [poly, lx, ly, lr]) => { o.poly = unflat(poly); o.bb = bboxOf(o.poly); o.path = path(o.poly); o.lx = lx / 10; o.ly = ly / 10; o.lr = lr / 10; return o; };

const regions = RAW.R.map(([id, name], i) => cell({ i, id, name, cuisines: [] }, RAW.Rg[i]));
const courses = RAW.K.map(([id, name], i) => ({ i, id, name }));
const families = RAW.F.map(([id, name, ki, subNames], i) => ({ i, id, name, course: courses[ki], subNames, dishes: [], groups: [] }));
const cuisines = RAW.C.map(([id, name, ri, tags, c], i) => cell({ i, id, name, region: regions[ri], tagNames: tags, kcs: [], groups: [], dishes: [], books: [] }, c));
cuisines.forEach(c => c.region.cuisines.push(c));
const kcs = RAW.KC.map(([ci, ki, c], i) => cell({ i, cuisine: cuisines[ci], course: courses[ki], groups: [], dishes: [] }, c));
kcs.forEach(k => k.cuisine.kcs.push(k));
const subs = []; // sub-groups: a big family split by main ingredient or style (Corn, Potatoes, Greens...)
const groups = RAW.G.map(([kci, fi, c, more, sg], i) => {
  const kc = kcs[kci];
  const g = cell({ i, kc, cuisine: kc.cuisine, course: kc.course, family: families[fi], dishes: [] }, c);
  g.more = more ? cell({ g, isMore: true }, more) : null;
  g.subs = (sg || []).map(([ni, sc]) => { const s = cell({ i: subs.length, g, kc, cuisine: kc.cuisine, course: kc.course, family: g.family, key: g.family.subNames[ni], name: g.family.subNames[ni], dishes: [] }, sc); s.slug = slug(s.name); subs.push(s); return s; });
  kc.groups.push(g); kc.cuisine.groups.push(g); g.family.groups.push(g);
  return g;
});
const dishW = s => 2 + Math.pow(s / 10, 2);
const dishes = RAW.D.map(([id, name, gi, score, gloss, also, tag, c, comp, si, sv], i) => {
  const g = groups[gi];
  const d = cell({ i, id, name, group: g, kc: g.kc, cuisine: g.cuisine, course: g.course, family: g.family, score, gloss, tag, also: also.map(x => cuisines[x]), recipes: [], related: [], books: [] }, c);
  d.compact = comp ? cell({ d }, comp) : null;
  d.sub = si >= 0 && g.subs[si] ? g.subs[si] : null; if (d.sub) d.sub.dishes.push(d);
  d.sv = sv;
  g.dishes.push(d); g.kc.dishes.push(d); g.cuisine.dishes.push(d); g.family.dishes.push(d);
  return d;
});
const COLL = new Intl.Collator('en'), byScore = (a, b) => b.score - a.score || COLL.compare(a.name, b.name); // one collator: far quicker than localeCompare over 11,000 dishes
for (const g of groups) { g.dishes.sort(byScore); g.weight = g.dishes.reduce((s, d) => s + dishW(d.score), 0); g.dishes.forEach((d, k) => d.rankG = k + 1); }
for (const s of subs) { s.dishes.sort(byScore); s.weight = s.dishes.reduce((a, d) => a + dishW(d.score), 0); }
// the same sub-group across cuisines ("Corn" in every cuisine's vegetable dishes) can be lit as a lens
const subLens = new Map();
for (const f of families) f.subNames.forEach(n => { if (n === 'Other') return; const k = f.id + '.' + slug(n); subLens.set(k, { id: k, family: f, name: n, slug: slug(n), dishes: [] }); });
for (const d of dishes) { const n = d.family.subNames[d.sv]; const l = n && subLens.get(d.family.id + '.' + slug(n)); if (l) l.dishes.push(d); }
for (const [k, l] of [...subLens]) if (l.dishes.length < 2) subLens.delete(k);
for (const s of subs) s.lens = subLens.get(s.family.id + '.' + s.slug) || null;
for (const l of subLens.values()) l.dishes.sort(byScore);
for (const k of kcs) { k.groups.sort((a, b) => b.weight - a.weight); k.groups.forEach((g, n) => g.rankK = n + 1); k.dishes.sort(byScore); k.weight = k.groups.reduce((s, g) => s + g.weight, 0); }
for (const c of cuisines) {
  c.kcs.sort((a, b) => a.course.i - b.course.i);
  c.dishes.sort(byScore); c.dishes.forEach((d, k) => d.rankC = k + 1);
  c.weight = c.kcs.reduce((s, k) => s + k.weight, 0);
  c.tags = c.tagNames.map(t => ({ name: t, cuisine: c, dishes: c.dishes.filter(d => d.tag === t) })).filter(t => t.dishes.length);
}
const cuisineRank = [...cuisines].sort((a, b) => b.weight - a.weight); cuisineRank.forEach((c, k) => c.rank = k + 1);
for (const f of families) f.dishes.sort(byScore);
const dishRank = [...dishes].sort(byScore); dishRank.forEach((d, k) => d.rankW = k + 1);
for (const [a, b, why, kind] of RAW.L) { dishes[a].related.push({ dish: dishes[b], why, kind: kind || 'shares' }); dishes[b].related.push({ dish: dishes[a], why, kind: kind || 'shares' }); }
for (const d of dishes) d.related.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || y.dish.score - x.dish.score);
// --- recipes you add yourself by pasting a link: read by code from the link alone, kept on this device
let MINE = []; try { MINE = JSON.parse(localStorage.getItem('recipedia.mine') || '[]'); } catch (e) {}
const MINE0 = RAW.Rc.length;
const HOST_RE = /^https?:\/\/([A-Za-z0-9.-]+)(?=[:\/?#]|$)/; // v71: plain hosts are read straight off the link; new URL() for 13,000 links cost ~0.1s at boot
const hostOf = u => { const m = HOST_RE.exec(u); if (m) return m[1].toLowerCase().replace(/^(www|m|amp|app)\./, ''); try { return new URL(u).hostname.replace(/^(www|m|amp|app)\./, '').toLowerCase(); } catch (e) { return ''; } };
let SITES_ = null; // v71: worked out the first time someone pastes a link, not at boot
const knownSites = () => SITES_ || (SITES_ = (() => { // what Recipedia already knows about each recipe site: its name, and its cook when one person writes it
  const m = new Map();
  for (const r of RAW.Rc) { const h = hostOf(r[4]); if (!h) continue; let o = m.get(h); if (!o) m.set(h, o = { n: 0, src: new Map(), who: new Map() }); o.n++; o.src.set(r[3], (o.src.get(r[3]) || 0) + 1); o.who.set(r[2], (o.who.get(r[2]) || 0) + 1); }
  const top = mp => [...mp].sort((a, b) => b[1] - a[1])[0];
  for (const [h, o] of m) { const w = top(o.who); m.set(h, { source: top(o.src)[0], author: o.n >= 2 && w[1] / o.n >= 0.7 ? w[0] : '' }); }
  return m;
})());
const SITE_NAMES = { 'nytimes.com': 'NYT Cooking', 'bbcgoodfood.com': 'BBC Good Food', 'bbc.co.uk': 'BBC Food', 'seriouseats.com': 'Serious Eats', 'bonappetit.com': 'Bon Appétit', 'epicurious.com': 'Epicurious', 'allrecipes.com': 'Allrecipes', 'delish.com': 'Delish', 'thekitchn.com': 'The Kitchn', 'simplyrecipes.com': 'Simply Recipes', 'tasteofhome.com': 'Taste of Home', 'marthastewart.com': 'Martha Stewart', 'foodandwine.com': 'Food & Wine', 'washingtonpost.com': 'The Washington Post', 'theguardian.com': 'The Guardian', 'budgetbytes.com': 'Budget Bytes', 'cookieandkate.com': 'Cookie and Kate', 'minimalistbaker.com': 'Minimalist Baker', 'halfbakedharvest.com': 'Half Baked Harvest', 'pinchofyum.com': 'Pinch of Yum', 'damndelicious.net': 'Damn Delicious', 'natashaskitchen.com': "Natasha's Kitchen", 'tasty.co': 'Tasty', 'eatingwell.com': 'EatingWell', 'southernliving.com': 'Southern Living', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'instagram.com': 'Instagram', 'tiktok.com': 'TikTok' };
function guessRecipe(u) { // title, cook and site worked out from the link itself; nothing is fetched
  let url; try { url = new URL(String(u).trim()); } catch (e) { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = hostOf(url.href), known = knownSites().get(host);
  const skip = /^(recipes?|recipe-view|view|food|cooking|wprm_print|amp|print|blog|en|us|uk|article|articles|a|r|index)$/i;
  const segs = url.pathname.split('/').filter(Boolean).map(x => { try { x = decodeURIComponent(x); } catch (e) {} return x.replace(/\.(html?|php|aspx?)$/i, ''); });
  let seg = segs.filter(x => /[a-z]{3}/i.test(x) && !skip.test(x)).pop() || '';
  seg = seg.replace(/[-_+]+/g, ' ').replace(/\b[a-z]*\d{3,}[a-z\d]*\b/gi, ' ').replace(/\brecipe\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const parts = host.split('.'), base = parts.length > 2 && /^(co|com|org|net)$/.test(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2] || host;
  const dom = parts.slice(parts.length > 2 && /^(co|com|org|net)$/.test(parts[parts.length - 2]) ? -3 : -2).join('.');
  const source = known ? known.source : SITE_NAMES[host] || SITE_NAMES[dom] || base.replace(/[-_]+/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
  return { url: url.href, title: seg.replace(/\b[a-z]/g, c => c.toUpperCase()), source, author: known && known.author ? known.author : source, known: !!known };
}
{ const at = new Map(dishes.map((d, i) => [d.id, i])), have = new Set(RAW.Rc.map(r => r[4]));
  MINE = MINE.filter(m => m && at.has(m.d) && m.u && !have.has(m.u) && have.add(m.u));
  for (const m of MINE) RAW.Rc.push([at.get(m.d), m.t || '', m.a || m.s || '', m.s || '', m.u, m.n || '']); }
const saveMine = () => { try { localStorage.setItem('recipedia.mine', JSON.stringify(MINE)); return true; } catch (e) { return false; } };
const authors = new Map();
const recipes = RAW.Rc.map(([di, title, author, source, url, note], i) => {
  const r = { i, dish: dishes[di], title, author, source, url, note, mine: i >= MINE0 };
  r.dish.recipes.push(r);
  const k = slug(author); if (!authors.has(k)) authors.set(k, { id: k, name: author, recipes: [] });
  r.who = authors.get(k); r.who.recipes.push(r);
  return r;
});
for (const a of authors.values()) a.recipes.sort((x, y) => byScore(x.dish, y.dish));
const sites = new Map(); // one entry per website, keyed by its host, named by the name most of its recipes use
for (const r of recipes) { const h = hostOf(r.url); if (!h) continue; let w = sites.get(h); if (!w) sites.set(h, w = { id: h, host: h, names: new Map(), recipes: [] }); w.recipes.push(r); w.names.set(r.source, (w.names.get(r.source) || 0) + 1); r.site = w; }
for (const w of sites.values()) { w.name = [...w.names].sort((a, b) => b[1] - a[1])[0][0]; w.recipes.sort((x, y) => byScore(x.dish, y.dish)); w.cuisines = new Set(w.recipes.map(r => r.dish.cuisine)); }
const siteRank = [...sites.values()].sort((a, b) => b.recipes.length - a.recipes.length);
const books = RAW.B.map(([title, author, year, why, cs, fs, ds, tag], i) => {
  const b = { i, title, author, year, why, tag: tag || '', cuisines: cs.filter(x => x >= 0).map(x => cuisines[x]), general: cs.includes(-1), families: fs.map(x => families[x]), dishes: ds.map(x => dishes[x]) };
  b.cuisines.forEach(c => c.books.push(b)); b.dishes.forEach(d => d.books.push(b));
  return b;
});
const generalBooks = books.filter(b => b.general);
const CMP = Object.assign({}, RAW.X); // v55: filled from data-more.json when it lands
function cmpHtml(r) { // the choices this recipe makes, where the dish's recipes differ, then who it suits
  const c = CMP[r.dish.id], v = c && c.r[r.url]; if (!v) return '';
  const n = c.a.length, mins = v[n], serves = v[n + 1], pick = v[n + 2];
  const facts = c.a.map((ax, i) => (v[i] && v[i] !== 'not stated' ? `<span class="fx"><i>${esc(ax)}</i>${esc(v[i])}</span>` : '')).join('');
  const meta = [mins ? `${mins >= 360 ? Math.round(mins / 60) + ' hr' : mins >= 90 ? Math.round(mins / 6) / 10 + ' hr' : mins + ' min'}` : '', serves ? `serves ${serves}` : ''].filter(Boolean).join(' · ');
  return (facts ? `<span class="cmp">${facts}</span>` : '') + (pick || meta ? `<span class="pick">${pick ? `<b>${esc(pick.charAt(0).toUpperCase() + pick.slice(1))}</b>` : ''}${pick && meta ? ' · ' : ''}${meta}</span>` : '');
}
const cmpTime = m => (m ? (m >= 360 ? Math.round(m / 60) + ' hr' : m >= 90 ? Math.round(m / 6) / 10 + ' hr' : m + ' min') : '');
function cmpTable(d) { // wide screens: the same facts as one table, a row per recipe and a column per choice
  const c = CMP[d.id]; if (!c) return '';
  const rows = d.recipes.filter(r => c.r[r.url]); if (rows.length < 2) return '';
  const n = c.a.length, cell = v => (v && v !== 'not stated' ? esc(v) : '<span class="na">not said</span>');
  return `<table class="cmpt"><thead><tr><th scope="col">Cook</th>${c.a.map(a => `<th scope="col">${esc(a)}</th>`).join('')}<th scope="col" class="t">Time</th></tr></thead><tbody>${rows.map(r => { const v = c.r[r.url]; return `<tr><th scope="row"><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.author)}</a></th>${c.a.map((a, i) => `<td>${cell(v[i])}</td>`).join('')}<td class="t">${cmpTime(v[n]) || ''}</td></tr>`; }).join('')}</tbody></table>`;
}
const withRecipes = new Set(dishes.filter(d => d.recipes.length));
/* v43: today's dish. One a day, the same for everyone on a calendar day, walked through the well-known dishes that have a
   recipe in a fixed shuffled order (a step that shares no factor with the pool's size visits every dish before any comes
   back). It opens a first visit, sits under the wordmark after that, and is marked in its own panel. Surprise me stays the
   random one, as many times as you like. */
const TODAY = (() => {
  const pool = dishes.filter(d => d.recipes.length && d.score >= 60 && d.course.id !== 'sides').sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  if (!pool.length) return null;
  const t = new Date(), day = Math.round(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / 864e5);
  const gcd = (a, b) => b ? gcd(b, a % b) : a; let step = 7919; while (gcd(step, pool.length) !== 1) step += 2;
  return pool[(day * step) % pool.length];
})();
var INTRO = null, introRan = false, QUIZ = null, TASTE_PICKS = null; // var: read by functions that can run before their own blocks
/* v44 (Dec 5 2026) switched off Your kitchen (the Start view, its toolbar button, "I cook this", the kitchen coloring and its
   count line) and the taste type quiz; v46 (Dec 6 2026) switched them back on. Set either to false to hide it again; with the
   kitchen off, dishes someone saved before stay in their browser untouched, they just are not read. */
const KITCHEN_ON = true, QUIZ_ON = false; // Dec 18 2026: the taste quiz is sunset again (SUNSET.md)
/* Dec 18 2026: sunset so the first users stay on the map. The code stays; SUNSET.md in the repo root says what each one did,
   where its code is and how to bring it back. Set a flag to true to switch that feature on again.
   Night sky (galaxy view), the daily game (menu item, line under the wordmark; play/ itself is archived), the phone's bottom
   bar (v62), guided tours (v49) and Your week (v67). Then Spin the plate (v51) and the opener's flight to today's dish (v43,
   with the v58 "New here?" line that rode on it). INTRO_EVERY: the plate sets itself on every visit, not only the first.
   Share my plate (v65) waits for real users. */
const NIGHTSKY_ON = false, GAME_ON = false, TABBAR_ON = false, TOURS_ON = false, WEEK_ON = false, SPIN_ON = false, INTRO_FLY_ON = false, INTRO_EVERY = true, SHAREPLATE_ON = false;
if (!NIGHTSKY_ON) document.querySelector('#vmenu [data-v="galaxy"]').hidden = true;
if (!GAME_ON) document.querySelector('#vmenu [data-play]').hidden = true;
if (!TABBAR_ON) { const t = document.getElementById('tabbar'); if (t) t.hidden = true; }
/* v45: dish histories (RAW.H): roughly when a dish appeared, how sure that is (0 high, 1 medium, 2 low), the dishes it came
   from (the first is the main one) and one line on how. Written by cheaper models for six families as a pilot, then read. */
// v71: on the published page the histories come in data-more.json (see MORE_P below); the offline file has them inline
function applyHist(Hs) {
  for (const d of dishes) d.kids = [];
  for (const [i, year, when, conf, ps, story] of Hs || []) { const d = dishes[i]; if (d) d.hist = { year, when, conf, parents: ps.map(p => dishes[p]).filter(Boolean), story }; }
  for (const d of dishes) if (d.hist) for (const p of d.hist.parents) if (p.hist) p.kids.push(d);
}
applyHist(RAW.H);
let histIn = !!RAW.H, treeWant = null; // treeWant: a family tree link that arrived before the histories did
const hasTree = d => !!(d && d.hist && (d.hist.parents.length || d.kids.length));
var treeOn = null, treeAsk = null; // the dish whose family tree is open; one a link asked for
if (!KITCHEN_ON) document.body.classList.add('nokitchen');
let litGroups = new Set();                       // families forced to full layout because a lit dish lives in their long tail
const autoFull = new Set();                      // families big enough on screen to show every dish
// a family shows every dish when it is big enough on screen, when it holds the selected dish, or when a lit dish lives in its long tail
const isFull = g => !g.more || autoFull.has(g) || litGroups.has(g) || (S.dish && S.dish.group === g) || (S.sub && S.sub.g === g);
const geom = d => (isFull(d.group) ? d : d.compact);

/* tile glyphs: every row in the panel carries its real cell shape, sized by popularity */
function glyph(o, size, color, box = 26) {
  const p = o.poly, [x0, y0, x1, y1] = o.bb, w = x1 - x0, h = y1 - y0, s = size / Math.max(w, h), ox = (box - w * s) / 2, oy = (box - h * s) / 2;
  let d = '';
  for (let i = 0; i < p.length; i++) d += (i ? 'L' : 'M') + (ox + (p[i][0] - x0) * s).toFixed(1) + ' ' + (oy + (p[i][1] - y0) * s).toFixed(1);
  return `<svg width="${box}" height="${box}" viewBox="0 0 ${box} ${box}" aria-hidden="true"><path d="${d}Z" fill="${color}" fill-opacity=".55" stroke="${color}" stroke-width="1" stroke-linejoin="round"/></svg>`;
}
const gsize = (v, max) => 9 + 15 * Math.sqrt(Math.max(0, Math.min(1, v / max)));

/* recipes are the last level: zoom into a dish with 2+ recipes and it splits into one equal tile per recipe */
const RMIN = 62; // dish label radius in px at which its recipe tiles appear
function clipConvex(subj, clip) { // Sutherland-Hodgman against a convex clip polygon
  let area = 0; for (let i = 0; i < clip.length; i++) { const a = clip[i], b = clip[(i + 1) % clip.length]; area += a[0] * b[1] - b[0] * a[1]; }
  const sg = area > 0 ? 1 : -1; let out = subj;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length], ux = b[0] - a[0], uy = b[1] - a[1], inp = out; out = [];
    const inside = p => sg * (ux * (p[1] - a[1]) - uy * (p[0] - a[0])) >= 0;
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length], pin = inside(p);
      if (pin) out.push(p);
      if (pin !== inside(q)) { const t = (ux * (a[1] - p[1]) - uy * (a[0] - p[0])) / (ux * (q[1] - p[1]) - uy * (q[0] - p[0])); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
    }
  }
  return out;
}
function recipeTiles(d) {
  const gd = geom(d); if (!gd) return [];
  if (gd.rt) return gd.rt;
  const n = d.recipes.length, [x0, y0, x1, y1] = gd.bb;
  let seeds = d.recipes.map((_, i) => { const a = -Math.PI / 2 + (i / n) * 2 * Math.PI; return [gd.lx + Math.cos(a) * gd.lr * 0.5, gd.ly + Math.sin(a) * gd.lr * 0.5]; });
  let cells = [];
  for (let it = 0; it < 16; it++) { // Lloyd relaxation evens out the tile areas
    const v = d3.Delaunay.from(seeds).voronoi([x0 - 1, y0 - 1, x1 + 1, y1 + 1]);
    cells = seeds.map((_, i) => { const c = v.cellPolygon(i); return c ? clipConvex(c.slice(0, -1), gd.poly) : []; });
    seeds = cells.map((c, i) => (c.length > 2 ? d3.polygonCentroid(c) : seeds[i]));
  }
  gd.rt = cells.map((c, i) => {
    const poly = c.length > 2 ? c : gd.poly, [lx, ly] = d3.polygonCentroid(poly);
    return { r: d.recipes[i], poly, path: path(poly), bb: bboxOf(poly), lx, ly, lr: Math.sqrt(Math.abs(d3.polygonArea(poly)) / Math.PI) * 0.74 };
  });
  return gd.rt;
}
const tileOf = r => recipeTiles(r.dish).find(t => t.r === r);
const showsRecipes = d => { if (d.recipes.length < 2) return false; const gd = geom(d); return !!gd && gd.lr * T.k >= (d === S.dish ? 28 : RMIN); };
// cooks' names appear in the tiles for the selected dish, or once a dish fills most of the view; until then no seams are drawn
const namesRecipes = d => showsRecipes(d) && (d === S.dish || geom(d).lr * T.k >= 170);
function rowSpan(poly, y) { let x0 = Infinity, x1 = -Infinity; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue; const x = a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); } return x1 > x0 ? [x0, x1] : null; }

/* ---------------- theme ---------------- */
const C = {};
const rgbaCache = new Map(), hatchCache = new Map();
function readTokens() { const cs = getComputedStyle(document.documentElement); for (const k of ['paper', 'plate', 'card', 'ink', 'graphite', 'faint', 'rule', 'hover', 'wash', 'unrated', ...regions.map(r => r.id), ...[0, 1, 2, 3].flatMap(i => ['heat' + i, 'rich' + i]), 'eff1', 'eff2', 'eff3']) C[k] = cs.getPropertyValue('--' + k).trim(); C.wash = parseFloat(C.wash) || 0.2; rgbaCache.clear(); hatchCache.clear(); if (typeof cmCache !== 'undefined') cmCache.clear(); }
function rgba(hex, a) { const key = hex + a.toFixed(3); let v = rgbaCache.get(key); if (!v) { const n = parseInt(hex.slice(1), 16); v = `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`; rgbaCache.set(key, v); } return v; }
function hatch(hex) { // fine diagonal lines: the visual sign for "more dishes live here"
  let p = hatchCache.get(hex); if (p) return p;
  const s = 7 * Math.min(2, devicePixelRatio || 1), cv = document.createElement('canvas'); cv.width = cv.height = s;
  const x = cv.getContext('2d'); x.strokeStyle = rgba(hex, 0.55); x.lineWidth = Math.max(1, s / 7);
  x.beginPath(); x.moveTo(0, s); x.lineTo(s, 0); x.moveTo(-s / 2, s / 2); x.lineTo(s / 2, -s / 2); x.moveTo(s / 2, s * 1.5); x.lineTo(s * 1.5, s / 2); x.stroke();
  p = ctx.createPattern(cv, 'repeat'); hatchCache.set(hex, p); return p;
}
function hatchAt(hex, k) { const pat = hatch(hex); pat.setTransform(new DOMMatrix([1 / (k * DPR), 0, 0, 1 / (k * DPR), 0, 0])); return pat; }
const regionColor = o => C[o.cuisine ? o.cuisine.region.id : o.region ? o.region.id : o.id];
const rcVar = o => `var(--${o.cuisine ? o.cuisine.region.id : o.region.id})`;

/* v42: a glyph per dish family (single-line drawings on a 48 x 48 box, stroke only). Drawn above family names at course zoom,
   and on the dish's tile in the dish panel's header. v52: taco, sausage, cone, skewer, pie and pancakes redrawn to read at 20-30 px. */
const GLYPHS = {"g":{"noodles":["M7 25H41","M7 25C7 34 14 39.5 24 39.5S41 34 41 25","M19 42H29","M29 6L21 21","M35 7.5L24.5 21","M20.5 18c-2 2.4 2 4.6 0 7","M24 19c-2 2.2 2 4.2 0 6"],"dumpling":["M6 32C10 37 38 37 42 32","M6 32C7 24 12 18 16 16.5q2-2.5 4-0.5q2-2.5 4-0.5q2-2.5 4-0.5q2-2.5 4 0.5C36 18 41 24 42 32","M18.5 17.5l1.2 5","M24 16.5v5.5","M29.5 17.5l-1.2 5"],"taco":["M39.82 17.17 L40.16 18.92 L40.31 20.69 L40.28 22.47 L40.06 24.24 L39.66 25.97 L39.08 27.65 L38.33 29.26 L37.42 30.79 L36.35 32.21 L35.13 33.51 L33.79 34.68 L32.33 35.7 L30.77 36.56 L29.14 37.26 L27.44 37.78 L25.69 38.12 L23.92 38.27 L22.14 38.24 L20.37 38.02 L18.64 37.62 L16.95 37.05 L15.34 36.29 L13.82 35.38 L12.4 34.31 L11.09 33.09 L9.93 31.75 L8.91 30.29 L8.04 28.74 L7.35 27.1 L6.83 25.4","M39.82 17.17 L39.92 18.17 L39.73 19.23 L39.27 20.32 L38.53 21.43 L37.54 22.54 L36.3 23.62 L34.83 24.67 L33.17 25.66 L31.34 26.57 L29.38 27.39 L27.31 28.11 L25.17 28.71 L23 29.18 L20.84 29.52 L18.72 29.71 L16.68 29.77 L14.75 29.68 L12.97 29.44 L11.36 29.06 L9.96 28.56 L8.79 27.92 L7.87 27.18 L7.21 26.33 L6.83 25.4","M6.83 25.4 L6.72 24.28 L6.95 23.19 L7.48 22.23 L8.28 21.51 L9.26 21.08 L10.32 21 L11.36 21.26 L12.28 21.85 L13 22.71 L13.43 23.75 L13.32 22.63 L13.54 21.54 L14.08 20.59 L14.88 19.86 L15.85 19.44 L16.92 19.35 L17.96 19.62 L18.88 20.21 L19.59 21.07 L20.02 22.11 L19.92 20.99 L20.14 19.9 L20.68 18.94 L21.47 18.22 L22.45 17.79 L23.51 17.71 L24.56 17.97 L25.48 18.56 L26.19 19.42 L26.62 20.46 L26.51 19.34 L26.74 18.25 L27.28 17.3 L28.07 16.57 L29.05 16.15 L30.11 16.06 L31.16 16.33 L32.08 16.92 L32.79 17.78 L33.22 18.82 L33.11 17.7 L33.34 16.61 L33.87 15.65 L34.67 14.93 L35.65 14.5 L36.71 14.42 L37.75 14.68 L38.68 15.27 L39.39 16.13 L39.82 17.17"],"burger":["M9 21C9 11 39 11 39 21Z","M8 25q2-2 4 0t4 0t4 0t4 0t4 0t4 0t4 0t4 0","M9 29.5H39","M9 33.5H39c0 3.5-1.8 4.5-4.5 4.5H13.5C10.8 38 9 37 9 33.5Z"],"pizza":["M9 12.5L24 42L39 12.5","M8 12.5Q24 5 40 12.5","M11 16.5Q24 10.5 37 16.5","M17.8 22a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0","M26.3 24a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0","M21.5 32a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"],"pie":["M6.5 21A17.5 7.5 0 1 0 41.5 21A17.5 7.5 0 1 0 6.5 21","M6.5 21L10.0 29A14.0 6.5 0 0 0 38.0 29L41.5 21","M8.45 17.56 L34.59 26.97","M8.45 24.44 L34.59 15.03","M13.41 15.03 L39.55 24.44","M13.41 26.97 L39.55 17.56"],"ricebowl":["M7 27H41","M7 27C7 35 14 40 24 40S41 35 41 27","M19 42.5H29","M10.5 27C12 16 36 16 37.5 27","M19 21.5l1.6-1","M25.5 20l1.8 0.6","M22 24.5l1.8-0.4","M29.5 24l1.4 1"],"pot":["M7 23H41","M10 23V35c0 3 2 5 5 5H33c3 0 5-2 5-5V23","M10 27H6.5","M38 27H41.5","M19 18c-2-2 2-4 0-6s2-4 0-6","M27 18c-2-2 2-4 0-6s2-4 0-6"],"skewer":["M10.71 28.81L15.23 24.28A2 2 0 0 1 18.06 24.28L23.72 29.94A2 2 0 0 1 23.72 32.77L19.19 37.29A2 2 0 0 1 16.36 37.29L10.71 31.64A2 2 0 0 1 10.71 28.81Z","M20.4 24a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0 -7.2 0","M24.28 15.23L28.81 10.71A2 2 0 0 1 31.64 10.71L37.29 16.36A2 2 0 0 1 37.29 19.19L32.77 23.72A2 2 0 0 1 29.94 23.72L24.28 18.06A2 2 0 0 1 24.28 15.23Z","M5.62 42.38 L13.53 34.47","M34.47 13.53 L42.38 5.62","M20.89 27.11 L21.45 26.55","M26.55 21.45 L27.11 20.89"],"drumstick":["M24.5 30.5C17.5 35 7 30 7 19.5C7 12 12 7 19.5 7C30 7 35 17.5 30.5 24.5","M24.5 30.5L30.5 36.5","M30.5 24.5L36.5 30.5","M30.5 36.5C29.5 40.5 33.5 43 35.5 40C37.5 41.5 41.5 37.5 40 35.5C43 33.5 40.5 29.5 36.5 30.5"],"wok":["M5 25H34","M5 25C5 32 12 36 19.5 36S34 32 34 25","M33.5 27.5L43 23.5","M14 19q1-2 3-2","M20 15q2-1 3.5 0","M24 19.5q1.5-1.5 3-1"],"sausage":["M42.47 21.5 L41.66 22.7 L40.79 23.86 L39.88 24.99 L38.92 26.07 L37.91 27.12 L36.86 28.12 L35.77 29.08 L34.64 29.99 L33.48 30.85 L32.28 31.67 L31.04 32.43 L29.77 33.13 L28.48 33.79 L27.16 34.39 L25.81 34.93 L24.44 35.41 L23.06 35.84 L21.65 36.21 L20.24 36.52 L18.81 36.77 L17.37 36.96 L15.92 37.08 L14.47 37.15 L13.02 37.16 L11.37 36.91 L9.84 36.24 L8.53 35.2 L7.54 33.86 L6.93 32.3 L6.74 30.64 L6.98 28.99 L7.65 27.46 L8.69 26.15 L10.03 25.16 L11.59 24.55 L13.25 24.36 L14.16 24.35 L15.07 24.31 L15.98 24.23 L16.88 24.11 L17.78 23.96 L18.67 23.76 L19.55 23.53 L20.42 23.26 L21.28 22.96 L22.12 22.62 L22.95 22.24 L23.76 21.83 L24.56 21.39 L25.34 20.91 L26.09 20.4 L26.82 19.86 L27.53 19.29 L28.22 18.69 L28.88 18.06 L29.51 17.4 L30.11 16.72 L30.68 16.01 L31.23 15.28 L31.74 14.52 L32.82 13.25 L34.2 12.31 L35.78 11.75 L37.44 11.62 L39.08 11.92 L40.59 12.64 L41.86 13.73 L42.81 15.1 L43.37 16.68 L43.5 18.35 L43.19 19.99Z","M25.97 23.97 L33.4 27.43","M20.48 26.32 L26.84 31.48","M40.7 12.48 L42.01 10.46","M6.54 30.64 L4.14 30.6"],"fish":["M7 24C13 14 28 13 35 24C28 35 13 34 7 24Z","M35 24L42 17.5V30.5Z","M12.3 22.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0","M19 18.5q-3 5.5 0 11"],"sushi":["M7 27C7 21 15 19 25 19C35 19 41 21 41 26C41 29 38 29.5 35 29H10C8 29 7 28.5 7 27Z","M10 29V34C10 36.5 12 37.5 14 37.5H34C36 37.5 38 36.5 38 34V29","M19 20Q21.5 24 20 28.5","M28 19.5Q30.5 24 29 28.5"],"egg":["M24 8C32 8 34 13 38 16C43 20 42 30 36 35C31 40 21 41 15 37C8 33 5 26 8 19C10 13 16 8 24 8Z","M16 24a6 6 0 1 0 12 0a6 6 0 1 0 -12 0","M18.8 22.5q0.8-2.4 3.2-3"],"pod":["M7 39C10 26 22 14 39 11C37 26 24 37 7 39Z","M39 11q2-2.5 0-5","M13 31a3 3 0 1 0 6 0a3 3 0 1 0 -6 0","M19.5 25a3 3 0 1 0 6 0a3 3 0 1 0 -6 0","M26 19a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"],"salad":["M6 26H42","M6 26C6 34 13 39.5 24 39.5S42 34 42 26","M19 42H29","M12 26C10 20 12 15 17 12C19 17 18 22 15 26","M22 26C21 19 25 14 31 12C31 18 29 23 26 26","M30.7 22a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0 -6.6 0"],"jar":["M15 7.5H33a1.5 1.5 0 0 1 1.5 1.5V12H13.5V9A1.5 1.5 0 0 1 15 7.5Z","M15 12V15C11 16 10 18 10 21V37C10 39.5 12 41 14.5 41H33.5C36 41 38 39.5 38 37V21C38 18 37 16 33 15V12","M10 23q3.5-2 7 0t7 0t7 0t7 0","M19 37C17 33 18 29 22 27C24 31 23 35 19 37Z"],"cone":["M12 21L24 43L36 21","M11 20.5Q24 25.5 37 20.5","M16 21.5L13.5 9","M20 22.5L19 6","M24.5 22.8L25.5 7.5","M29 22.3L31.5 6.5","M33 21.2L36 10.5"],"plate":["M13 24a11 11 0 1 0 22 0a11 11 0 1 0 -22 0","M17 24a7 7 0 1 0 14 0a7 7 0 1 0 -14 0","M6.5 8V14c0 2.3 1.1 3.3 2.5 3.3s2.5-1 2.5-3.3V8","M9 8V12.5","M9 17.3V40","M39 40V8c2.6 3.3 2.8 8.5 2.8 12.5H39"],"loaf":["M8 36C6 34 6 27 9 22C12 17 18 15 24 15C30 15 36 17 39 22C42 27 42 34 40 36Z","M15 25q3-4 7-5","M22 27q3-4 7-5","M29 28q3-3.5 6.5-4.5"],"pancakes":["M7 17.5A17 5 0 1 0 41 17.5A17 5 0 1 0 7 17.5","M7 17.5v5A17 5 0 0 0 41 22.5v-5","M7 22.5v5A17 5 0 0 0 41 27.5v-5","M7 27.5v5A17 5 0 0 0 41 32.5v-5","M20 17.1L24 15.3L28 17.1L24 18.9Z","M30.5 22.2V27.5a1.5 1.5 0 0 0 3 0V21.5"],"cake":["M8 25L38 15L41 27Z","M8 25V36L41 38V27","M38 15V18","M8 30.5L41 32.5","M30.8 17.5a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0"],"cookie":["M39.04 18.53A16 16 0 1 1 32 10.14","M32 10.14A4 4 0 0 0 35.52 14.34A4 4 0 0 0 39.04 18.53","M15.7 19a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0","M23.7 31a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0","M15.4 29a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0","M27.9 22a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0"],"coupe":["M8 25H40","M8 25C8 32 15 35 24 35S40 32 40 25","M24 35V41","M17 42H31","M12 25C12 14 36 14 36 25","M21.4 11.6a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0","M25.3 9.2q1-2 3-3"],"doughnut":["M7 25A17 12 0 1 0 41 25A17 12 0 1 0 7 25","M16.5 22.5A7.5 3.8 0 0 0 31.5 22.5","M18.5 23.9A6 3 0 0 1 29.5 23.9","M7.34 24.5 L7.36 24.87 L7.4 25.26 L7.48 25.65 L7.59 26.07 L7.73 26.49 L7.91 26.91 L8.11 27.31 L8.34 27.69 L8.61 28.03 L8.9 28.34 L9.22 28.61 L9.57 28.86 L9.95 29.12 L10.35 29.39 L10.78 29.7 L11.24 30.04 L11.72 30.42 L12.22 30.82 L12.74 31.22 L13.29 31.59 L13.86 31.91 L14.44 32.16 L15.05 32.33 L15.67 32.42 L16.31 32.46 L16.96 32.47 L17.62 32.49 L18.3 32.53 L18.99 32.63 L19.69 32.78 L20.39 32.99 L21.11 33.23 L21.83 33.47 L22.55 33.67 L23.27 33.81 L24 33.86 L24.73 33.81 L25.45 33.67 L26.17 33.47 L26.89 33.23 L27.61 32.99 L28.31 32.78 L29.01 32.63 L29.7 32.53 L30.38 32.49 L31.04 32.47 L31.69 32.46 L32.33 32.42 L32.95 32.33 L33.56 32.16 L34.14 31.91 L34.71 31.59 L35.26 31.22 L35.78 30.82 L36.28 30.42 L36.76 30.04 L37.22 29.7 L37.65 29.39 L38.05 29.12 L38.43 28.86 L38.78 28.61 L39.1 28.34 L39.39 28.03 L39.66 27.69 L39.89 27.31 L40.09 26.91 L40.27 26.49 L40.41 26.07 L40.52 25.65 L40.6 25.26 L40.64 24.87 L40.66 24.5","M11.5 22.5l1.2 1.3","M34 26.5l1.7-0.4","M28 16.2l1.6 0.6"]},"f":{"tacos":"taco","masa":"taco","sandwich":"burger","pizza":"pizza","pasta":"noodles","noodle":"noodles","dumpling":"dumpling","bun":"dumpling","pie":"pie","pastry":"pie","rice":"ricebowl","grain":"ricebowl","soup":"pot","stew":"pot","curry":"pot","bbq":"skewer","skewer":"skewer","roast":"drumstick","fried":"drumstick","stirfry":"wok","meatball":"sausage","sausage":"sausage","seafood":"fish","raw":"sushi","sushi":"sushi","egg":"egg","veg":"pod","beans":"pod","salad":"salad","dip":"jar","sauce":"jar","pickle":"jar","snack":"cone","plate":"plate","bread":"loaf","pancake":"pancakes","cake":"cake","cookie":"cookie","confection":"cookie","custard":"coupe","frozen":"coupe","frieddough":"doughnut"}};
const glyphKey = fam => GLYPHS.f[fam.id] || null, glyphPaths = new Map();
const glyphPath = k => { let p = glyphPaths.get(k); if (!p) { p = GLYPHS.g[k].map(d => new Path2D(d)); glyphPaths.set(k, p); } return p; };
let glyphSeen = false;
/* v40: color the plate by. Region is the default (the wash rule). Heat, Richness and Effort fill every tile from the dishes'
   flavor profiles (RAW.P) on one ordered ramp each, a tile too small to show its dishes takes their popularity-weighted mean,
   and a dish with no profile yet stays pale. v41: Your kitchen deepens each cuisine with how many of its dishes you cook. */
const LENSES = {
  region: { name: 'Region' },
  heat: { name: 'Heat', key: 'heat', lo: 0, steps: ['Mild', 'Warm', 'Hot', 'Fiery'], tok: i => 'heat' + i },
  rich: { name: 'Richness', key: 'rich', lo: 0, steps: ['Light', 'Some', 'Rich', 'Heavy'], tok: i => 'rich' + i },
  effort: { name: 'Effort', key: 'effort', lo: 1, steps: ['Weeknight', 'Some time', 'A project'], tok: i => 'eff' + (i + 1) },
  kitchen: { name: 'What you cook' }, // Dec 18 2026: Your kitchen is renamed What to cook next; the lens names what it shows
};
const LENS_ORDER = ['region', 'heat', 'rich', 'effort', ...(KITCHEN_ON ? ['kitchen'] : [])];
let COLOR = 'region'; // which lens colors the plate; kept in the hash (#...~by-heat) and on this device
const cmCache = new Map(); // value -> fill, per lens and theme
const colorOn = () => COLOR !== 'region' && VIEW === 'plate';
const rampOn = () => colorOn() && COLOR !== 'kitchen';
function rampAt(v) { // a value on the lens's scale to a color, between its steps
  const L = LENSES[COLOR], key = COLOR + (Math.round(v * 40) / 40); let c = cmCache.get(key); if (c) return c;
  const n = L.steps.length, t = Math.max(0, Math.min(n - 1, v - L.lo)), i = Math.min(n - 2, Math.floor(t));
  c = d3.interpolateLab(C[L.tok(i)], C[L.tok(i + 1)])(t - i); c = d3.color(c).formatHex(); cmCache.set(key, c); return c;
}
const profVal = d => d.prof && d.prof[LENSES[COLOR].key] != null ? d.prof[LENSES[COLOR].key] : null;
let aggFor = null, aggMemo = new Map(); // tile -> popularity-weighted mean of its rated dishes (null: none rated)
function aggOf(o, list) {
  if (aggFor !== COLOR) { aggFor = COLOR; aggMemo = new Map(); }
  if (aggMemo.has(o)) return aggMemo.get(o);
  let s = 0, w = 0; for (const d of list || o.dishes) { const v = profVal(d); if (v == null) continue; const x = dishW(d.score); s += v * x; w += x; }
  const v = w ? s / w : null; aggMemo.set(o, v); return v;
}
const moreDishes = g => g.mlist || (g.mlist = g.dishes.filter(d => !d.compact));
const dishFill = d => { const v = profVal(d); return v == null ? C.unrated : C[LENSES[COLOR].tok(v - LENSES[COLOR].lo)]; };
const tileFill = (o, list) => { const v = aggOf(o, list); return v == null ? C.unrated : rampAt(v); };
let anyUnrated = null; const hasUnrated = () => anyUnrated ?? (anyUnrated = dishes.some(d => !d.prof));
// Your kitchen: none 5.5%, one dish 26%, rising to 76% at eight or more; dishes you cook are 95% tiles
const kitchenA = n => !n ? 0.055 : 0.26 + 0.5 * (Math.min(n, 8) - 1) / 7;
let kitCountV = -1, kitCount = new Map();
function kitN(c) { if (kitCountV !== kitV) { kitCountV = kitV; kitCount = new Map(); for (const d of KITCHEN) kitCount.set(d.cuisine, (kitCount.get(d.cuisine) || 0) + 1); } return kitCount.get(c) || 0; }
const dimHex = (hex, t) => { if (!t) return hex; const key = hex + '/' + t; let c = cmCache.get(key); if (!c) { c = hexMix(hex, C.plate, t); cmCache.set(key, c); } return c; }; // a tile stepping back, toward the plate
// the color a label actually sits on, for the lettering rule (null: the plate's own wash, where the theme ink always reads)
function labelBg(o, level) {
  if (!colorOn() || !o) return null;
  if (COLOR === 'kitchen') {
    if (level === 'R') return null;
    const cu = o.cuisine || (o.g && o.g.cuisine) || (o.kcs ? o : null); if (!cu) return null;
    const mine = (level === 'd' || level === 'h' || level === 'H') && KITCHEN.has(o);
    return hexMix(C.plate, regionColor(cu), mine ? 0.95 : kitchenA(kitN(cu)));
  }
  if (level === 'R') return null;
  if (level === 'd' || level === 'h' || level === 'H') return dishFill(o);
  if (o.isMore) return tileFill(o, moreDishes(o.g));
  if (o.dishes) return tileFill(o);
  return null;
}
let labInk = null; // set while a label on a colored tile is drawn: { ink, halo, bg }
function pickInk(bg, need = 3) { // keep the theme's ink unless the other one reads clearly better on this tile
  if (!bg) return null;
  const Lb = lum(bg), cr = x => { const L = lum(x); return (Math.max(L, Lb) + 0.05) / (Math.min(L, Lb) + 0.05); };
  const alt = lum(C.ink) < 0.2 ? C.plate : C.paper;
  if (cr(C.ink) >= need || cr(C.ink) >= cr(alt)) return null;
  return { ink: alt, halo: rgba(bg, 0.7), bg };
}

/* ---------------- canvas + camera ---------------- */
const stage = document.getElementById('stage');
const canvas = document.getElementById('map');
const ctx = canvas.getContext('2d');
readTokens();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readTokens(); draw(); });
new MutationObserver(() => { readTokens(); draw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
let W = 0, H = 0, DPR = 1, T = d3.zoomIdentity, k0 = 1, TH = 1, insetTop = 56, insetBottom = 0;
let VIEW = 'plate', ZOOMV = false, GALAXY = false, HOME = false, HT = d3.zoomIdentity; // which of the five views shows; HT is the start view's own camera (VIEW3D, in the globe code, means the tiled globe)
/* infinite zoom re-roots the camera inside a dish: ZF maps the plate you are in now onto the plate d3.zoom is moving, so a dive never interrupts a gesture */
let ZF = d3.zoomIdentity, portalDepth = 0, portAvoid = [], CLIP = null, PORTAL = null, diving = false, lastK = 1;
const dives = [], trail = []; // the windows you came through (to zoom back out of), and recent ones a window should not lead back to
const compose = (a, b) => new d3.ZoomTransform(a.k * b.k, a.x + a.k * b.x, a.y + a.k * b.y), invT = m => new d3.ZoomTransform(1 / m.k, -m.x / m.k, -m.y / m.k);
const isId = m => m.k === 1 && m.x === 0 && m.y === 0;
const mobile = () => matchMedia('(max-width:760px)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPIN = { on: false, rot: 0, raf: 0, dish: null, landing: false, ring: 0 }; /* v51: Spin the plate: the state lives here so paint() and setState() can see it */
const now = () => performance.now();
const easeOut = t => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 4); // the same family as cubic-bezier(.16,1,.3,1)
const easeEmph = (() => { // cubic-bezier(.16,1,.3,1) for camera flights
  const bx = t => 3 * .16 * t * (1 - t) ** 2 + 3 * .3 * t * t * (1 - t) + t ** 3, by = t => 3 * t * (1 - t) ** 2 + 3 * t * t * (1 - t) + t ** 3;
  return x => { let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (bx(m) < x) lo = m; else hi = m; } return by((lo + hi) / 2); };
})();

let userZoom = false, settleTimer = 0, drag = [], inertiaRaf = 0;
const zoom = d3.zoom().clickDistance(5)
  .constrain(t => { // on the flat plate the view can't be dragged away from the plate, but every rim dish can still be brought into view
    if (VIEW3D || GALAXY || HOME || !W) return t;
    // zoomed out, the middle of the view stays within 85% of the plate; zoomed in, that loosens until the rim can pass the middle by 30% of the visible half, so edge dishes sit well inside the view even with the phone sheet up
    const vis = H - insetTop - insetBottom, vh = Math.max(40, Math.min(W, vis) / 2), s = Math.min(1, k0 / t.k);
    const cx = W / 2, cy = insetTop + vis / 2, wx = (cx - t.x) / t.k, wy = (cy - t.y) / t.k, d = Math.hypot(wx, wy), lim = R - 0.15 * R * s + 0.3 * vh / t.k * (1 - s);
    if (d <= lim) return t;
    const f = lim / d; return d3.zoomIdentity.translate(cx - wx * f * t.k, cy - wy * f * t.k).scale(t.k);
  })
  .on('start', e => { if (e.sourceEvent) { userZoom = true; stopInertia(); clearTimeout(settleTimer); drag = []; } })
  .on('zoom', e => {
    if (VIEW3D) return globeGesture(e);
    const se = e.sourceEvent, t = e.transform;
    if (se && (se.type === 'mousemove' || se.type === 'touchmove' || se.type === 'pointermove') && Math.abs(t.k - lastK) < 1e-9) { drag.push([t.x, t.y, now()]); if (drag.length > 8) drag.shift(); }
    lastK = t.k;
    if (GALAXY) GT = t;
    else if (HOME) HT = t;
    else { const pk = T.k; T = isId(ZF) ? t : compose(t, ZF); if (ZOOMV) zoomFrames(pk); }
    if (se) hideHint(); hideTip(); draw();
  })
  .on('end', e => {
    if (!VIEW3D && !GALAXY && !HOME) { if (ZOOMV) framesRest(); renormZF(); }
    if (!userZoom) return; userZoom = false;
    const v = VIEW3D ? null : flingVelocity();
    if (v) startInertia(v); else settleTimer = setTimeout(settle, 200);
  });
const sel = d3.select(canvas).call(zoom).on('dblclick.zoom', null);
/* v71: a mouse wheel notch zooms 1.45x, eased over 180 ms, so getting from the whole plate to a dish takes about ten
   notches instead of thirty. Notches that come quickly add up into one glide. Trackpads and pinch keep d3's own handling,
   which follows the fingers; the globe keeps its own too. */
const WHEEL_STEP = 1.45, WHEEL_MS = 180;
let wz = null;
canvas.addEventListener('wheel', e => {
  if (VIEW3D || e.ctrlKey || e.deltaY === 0) return;
  const notch = e.deltaMode === 1 || (e.deltaMode === 0 && e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
  if (!notch) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const steps = -e.deltaY / (e.deltaMode === 1 ? 3 : 100), p = d3.pointer(e, canvas), k = d3.zoomTransform(canvas).k, [lo, hi] = zoom.scaleExtent();
  if (!wz) { stopInertia(); sel.interrupt(); renormZF(); wz = { to: k, raf: 0 }; hideHint(); }
  clearTimeout(settleTimer);
  wz.p = p; wz.from = k; wz.to = Math.max(lo, Math.min(hi, wz.to * Math.pow(WHEEL_STEP, steps))); wz.t0 = now();
  if (reduceMotion) { sel.call(zoom.scaleTo, wz.to, p); wz = null; clearTimeout(settleTimer); settleTimer = setTimeout(settle, 200); return; }
  if (!wz.raf) wz.raf = requestAnimationFrame(wheelStep);
}, { passive: false, capture: true }); // capture: runs before d3's own wheel listener on the canvas, which it then stops
function wheelStep() {
  const u = Math.min(1, (now() - wz.t0) / WHEEL_MS), k = wz.from * Math.pow(wz.to / wz.from, easeOut(u));
  sel.call(zoom.scaleTo, k, wz.p);
  if (u < 1) { wz.raf = requestAnimationFrame(wheelStep); return; }
  wz = null; clearTimeout(settleTimer); settleTimer = setTimeout(settle, 200); // then open the level the view landed on, as after any gesture
}
function flingVelocity() {
  if (reduceMotion || SPIN.on || drag.length < 2) return null; /* v51: no fling while the plate spins */
  const a = drag[0], b = drag[drag.length - 1], dt = b[2] - a[2];
  if (now() - b[2] > 60 || dt < 16) return null;
  const vx = (b[0] - a[0]) / dt, vy = (b[1] - a[1]) / dt;
  return Math.hypot(vx, vy) > 0.35 ? [vx, vy] : null;
}
function startInertia([vx, vy]) { // momentum after a fling, so the plate feels like a physical object under your hand
  let last = now();
  const step = () => {
    const t = now(), dt = Math.min(48, t - last); last = t;
    const f = Math.pow(0.94, dt / 16); vx *= f; vy *= f;
    const zk = d3.zoomTransform(canvas).k; sel.call(zoom.translateBy, vx * dt / zk, vy * dt / zk);
    if (Math.hypot(vx, vy) > 0.02) inertiaRaf = requestAnimationFrame(step); else { inertiaRaf = 0; settle(); }
  };
  inertiaRaf = requestAnimationFrame(step);
}
function stopInertia() { if (inertiaRaf) cancelAnimationFrame(inertiaRaf); inertiaRaf = 0; }

function resize() {
  DPR = Math.min(2, devicePixelRatio || 1);
  W = stage.clientWidth; H = stage.clientHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  k0 = Math.min(W - 40, H - insetTop - insetBottom - 50) / (2 * R * 1.12);
  TH = Math.max(0.5, Math.min(1, Math.min(W, H) / 760));
  resize3(); resizeGal(); setExtent();
  hatchCache.clear();
  measureChrome();
  draw();
}
function setExtent() { zoom.scaleExtent(VIEW3D ? [1e-9, 1e9] : HOME ? (h => [h * 0.18, h * 8])(homeTarget().k) : GALAXY ? [gk0 * 0.6, gk0 * 160] : ZOOMV ? [k0 * 0.7 / ZF.k, k0 * 5e5 / ZF.k] : [k0 * 0.7, k0 * 60]); }
function renormZF() { if (isId(ZF)) return; ZF = d3.zoomIdentity; canvas.__zoom = T; lastK = T.k; setExtent(); } // fold a dive into d3's own transform, between gestures
function camTo(t) { renormZF(); sel.call(zoom.transform, t); }
function fitBox([x0, y0, x1, y1], pad = 40, maxK = Infinity, minK = 0, keyRoom = 0) { // keyRoom: extra space kept clear above the key and zoom buttons
  const top = insetTop, bot = insetBottom + keyRoom, ph = Math.min(pad, Math.max(10, (H - top - bot) * 0.1)), pw = Math.min(pad, Math.max(10, W * 0.1)), w = W - pw * 2, h = H - ph * 2 - top - bot; // a short view (phone with the sheet up) keeps less margin
  let k = Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, y1 - y0));
  k = Math.max(minK, Math.min(maxK, k));
  return d3.zoomIdentity.translate(W / 2 - (x0 + x1) / 2 * k, top + (H - top - bot) / 2 - (y0 + y1) / 2 * k).scale(k);
}
const unionBox = items => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const o of items) { x0 = Math.min(x0, o.bb[0]); y0 = Math.min(y0, o.bb[1]); x1 = Math.max(x1, o.bb[2]); y1 = Math.max(y1, o.bb[3]); } return [x0, y0, x1, y1]; };
const plateBox = [-R * 1.1, -R * 1.1, R * 1.1, R * 1.1]; // leaves room for the region names on the rim
function targetFor() {
  if (tourOn && !tourBypass) { const tt = tourTarget(); if (tt) return tt; } // v49: on a desktop a tour frames the map beside its card
  if (S.mode === 'cuisine') return fitBox(S.cuisine.bb, 44);
  if (S.mode === 'course') return fitBox(S.kc.bb, 48);
  if (S.mode === 'group') return fitBox(S.group.bb, 52);
  if (S.mode === 'sub') return fitBox(S.sub.bb, 60);
  if (S.mode === 'dish') {
    const many = S.dish.recipes.length > 1, t = fitBox((S.dish.sub || S.group).bb, S.dish.sub ? 60 : 52), d = geom(S.dish) || S.dish, want = (many ? 104 : 70) / Math.max(4, d.lr);
    if (want <= t.k) return t;
    const k = Math.min(want, t.k * (many ? 4.5 : 2.6));
    return d3.zoomIdentity.translate(W / 2 - d.lx * k, insetTop + (H - insetTop - insetBottom) / 2 - d.ly * k).scale(k);
  }
  if (S.mode === 'lens' && S.members.size) return fitBox(unionBox([...S.members]), 60, Infinity, behind && mobile() ? 0 : k0 * 0.98, mobile() ? 0 : 44); // lit dishes and their names stay clear of the key and zoom buttons
  return fitBox(plateBox, 16);
}
function fly() {
  if (VIEW3D) return fly3d();
  renormZF();
  if (HOME) homeJump();
  const t = HOME ? homeTarget() : GALAXY ? galTarget() : targetFor(), T0 = HOME ? HT : GALAXY ? GT : T;
  const p0 = [(W / 2 - T0.x) / T0.k, (H / 2 - T0.y) / T0.k, W / T0.k], p1 = [(W / 2 - t.x) / t.k, (H / 2 - t.y) / t.k, W / t.k];
  const ms = reduceMotion ? 0 : Math.max(360, Math.min(700, d3.interpolateZoom(p0, p1).duration * 0.5)); // v71: was 420 to 860 ms
  stopInertia(); clearTimeout(settleTimer); lastFlyMs = ms;
  sel.interrupt().transition().duration(ms).ease(easeEmph).call(zoom.transform, t);
}
let lastFlyMs = 0;

/* camera is state: when a free zoom or pan comes to rest, focus whatever fills the view */
function settle() {
  if (VIEW3D) return settle3d();
  if (GALAXY) return settleGal();
  if (HOME) return; // the start view has no levels to settle into
  if (S.mode === 'lens' || !W) return;
  if (tourOn) return; // v49: panning around a tour stop keeps the tour
  const vh = Math.min(W, H - insetTop - insetBottom), cx = W / 2, cy = insetTop + (H - insetTop - insetBottom) / 2;
  const [wx, wy] = T.invert([cx, cy]);
  const inB = o => o && wx >= o.bb[0] && wx <= o.bb[2] && wy >= o.bb[1] && wy <= o.bb[3] && d3.polygonContains(o.poly, [wx, wy]);
  const fillIn = o => o.lr * T.k >= 0.16 * vh, keep = o => o.lr * T.k >= 0.1 * vh;
  const cur = S.mode === 'dish' ? geom(S.dish) || S.dish : S.mode === 'sub' ? S.sub : S.mode === 'group' ? S.group : S.mode === 'course' ? S.kc : S.mode === 'cuisine' ? S.cuisine : null;
  const chain = [];
  const c = cuisines.find(inB);
  if (c) { chain.push(['cuisine', c, c]); const kc = c.kcs.find(inB);
    if (kc) { chain.push(['course', kc, kc]); const g = kc.groups.find(inB);
      if (g) { chain.push(['group', g, g]); const full = isFull(g), sg = full && g.subs.length ? g.subs.find(inB) : null;
        if (sg) chain.push(['sub', sg, sg]);
        const d = (sg ? sg.dishes : g.dishes).find(x => inB(full ? x : x.compact));
        if (d) chain.push(['dish', d, full ? d : d.compact]); } } }
  let next = null;
  for (const [mode, ref, shape] of chain) { if (fillIn(shape) || (shape === cur && keep(shape))) next = [mode, ref]; else break; }
  const target = next ? { mode: next[0], [{ cuisine: 'cuisine', course: 'kc', group: 'group', sub: 'sub', dish: 'dish' }[next[0]]]: next[1] } : { mode: 'world' };
  const same = target.mode === S.mode && (target.mode === 'world' || target.cuisine === S.cuisine && !target.kc || target.kc === S.kc && !target.group || target.group === S.group && !target.dish && !target.sub || target.sub === S.sub && !target.dish || target.dish === S.dish);
  if (same) return;
  if (S.recipe && target.dish === S.dish) return;
  setState(target, { camera: false, history: 'replace', auto: true });
}

/* every dish appears once a family is big enough on screen; zooming back out folds it to the top 5 again */
const FULL_ON = 150, FULL_OFF = 115; // family label radius in px (a gap between the two, so the switch never flickers)
function updateAutoFull(P) { // P: an open window into another cuisine; its families open by their size inside the window
  const pk = P && P.sr > 3 ? T.k * P.M.k : 0, pc = pk && P.q.cuisine;
  for (const g of groups) {
    if (!g.more) continue;
    const r = pk && g.cuisine === pc ? Math.max(px(g), g.lr * pk) : px(g), on = autoFull.has(g), pinned = litGroups.has(g) || (S.dish && S.dish.group === g) || (S.sub && S.sub.g === g);
    if (!on && r >= FULL_ON * TH) { autoFull.add(g); if (!pinned && r < W * 3 && onScreen(g.bb)) startMorph(g, true); }
    else if (on && r < FULL_OFF * TH) { autoFull.delete(g); if (!pinned && onScreen(g.bb)) startMorph(g, false); }
  }
}

/* ---------------- animation clocks ---------------- */
const morphs = new Map(); // family -> { t0, dur, expanding, items }; any family on screen can be mid-morph
let splitAt = new Map(); const splitP = [null, new Map(), new Map()]; // dish -> time its recipe tiles were first named (and one clock per window depth)
let lensT0 = 0, lensRank = new Map();
function resample(poly, n = 40) {
  let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  let P = a < 0 ? poly.slice().reverse() : poly.slice();
  const [cx, cy] = d3.polygonCentroid(P); let s = 0, best = Infinity;
  P.forEach((p, i) => { const ang = Math.atan2(p[1] - cy, p[0] - cx); if (ang < best) { best = ang; s = i; } });
  P = P.slice(s).concat(P.slice(0, s));
  const L = P.map((p, i) => Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1])), tot = L.reduce((x, y) => x + y, 0) || 1;
  const out = []; let i = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    const target = k * tot / n;
    while (i < L.length - 1 && acc + L[i] < target) { acc += L[i]; i++; }
    const t = L[i] ? (target - acc) / L[i] : 0, p = P[i], q = P[(i + 1) % P.length];
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}
function startMorph(g, expanding) { // the top 5 slide into place and the long tail grows out of the hatched tile (or folds back into it)
  if (reduceMotion || !g.more) return;
  const n = g.dishes.length;
  const items = g.dishes.map((d, i) => d.compact ? { d, top: true, from: resample(expanding ? d.compact.poly : d.poly), to: resample(expanding ? d.poly : d.compact.poly) } : { d, top: false, delay: 0.12 + 0.38 * (i / Math.max(1, n - 1)) });
  morphs.set(g, { t0: now(), dur: 460, expanding, items });
  draw();
}
const lerpPath = (a, b, t) => { const P = new Path2D(); for (let i = 0; i < a.length; i++) { const x = a[i][0] + (b[i][0] - a[i][0]) * t, y = a[i][1] + (b[i][1] - a[i][1]) * t; i ? P.lineTo(x, y) : P.moveTo(x, y); } P.closePath(); return P; };

/* ---------------- state + history ---------------- */
const S = { mode: 'world', cuisine: null, kc: null, group: null, sub: null, dish: null, recipe: null, lens: null, members: null };
let hover = null, onlyRec = false;
const depthOf = s => s.mode === 'world' ? 0 : s.mode === 'lens' || s.mode === 'cuisine' ? 1 : s.mode === 'course' ? 2 : s.mode === 'group' ? 3 : s.mode === 'sub' ? 4 : s.recipe ? 6 : 5;
// the plate opens alone; the panel slides in once something is picked, and closes with its X
let fList = false; // the filter's list panel, opened from the filter
let panelShut = false, worldPanel = false, openDish = null, aboutFirst = false; // aboutFirst: the About button puts the about text at the top // the panel opens for a dish you picked, never for one you only zoomed onto
let behind = !!PAGE; // v75: this map sits behind a dish page's sheet
if (behind) document.body.classList.remove('nopanel'); // the map keeps the panel's room free, which is where the page's sheet is
function leavePage(how) { // v75: the map's own sheet takes over from the page's: someone picked another place on the map, or used one of its buttons
  if (!behind) return; behind = false; hideCoach();
  document.documentElement.classList.remove('behind');
  syncPanel(); placeSearch(); applyInsets(); resize(); lastInset = insetBottom; lastW = W;
  dispatchEvent(new Event('dishpageleft')); PAGE.left(how);
}
function syncPanel() {
  if (behind) return; // the page's sheet is the one showing, wherever the map has been zoomed to
  const want = ((S.mode === 'lens' && (S.lens.type !== 'filter' || fList)) || (S.mode === 'dish' && S.dish === openDish) || HOME || worldPanel || QUIZ) && !panelShut && !tourOn; // v49: the tour card stands in for the panel
  if (document.body.classList.contains('nopanel') === !want) return;
  document.body.classList.toggle('nopanel', !want);
  if (want && mobile() && typeof snap !== 'undefined') snap = worldPanel ? 1 : 0; // on a phone the sheet opens small (About opens half way); drag or tap it to see more
  placeSearch();
  if (typeof booted !== 'undefined' && booted) { applyInsets(); resize(); lastInset = insetBottom; lastW = W; }
}
function placeSearch() { // desktop: the search sits atop the open panel, so a long breadcrumb keeps the header; otherwise it floats in the header
  const ps = document.querySelector('.psearch'), top = document.querySelector('.top'), pn = document.getElementById('panel');
  if (!ps || !top || !pn) return;
  const inPanel = !behind && !document.body.classList.contains('nopanel') && !matchMedia('(max-width:760px)').matches;
  if (inPanel && ps.parentNode !== pn) pn.insertBefore(ps, document.getElementById('pbody'));
  else if (!inPanel && ps.parentNode !== top) top.appendChild(ps);
}
addEventListener('resize', () => placeSearch());
function setState(next, { camera = true, history = 'push', auto = false } = {}) {
  if (SPIN.on && !SPIN.landing) spinCancel(); /* v51 */
  if (behind && booted && !auto) leavePage('pick'); // v75
  const before = depthOf(S), prevGroup = S.group;
  if (!diving && dives.length) clearDives(); // going anywhere else commits you to the frame you are in
  Object.assign(S, { cuisine: null, kc: null, group: null, sub: null, dish: null, recipe: null, lens: null, members: null }, next);
  if (S.mode !== 'world') QUIZ = null; // v43: going anywhere ends the taste questions
  if (treeOn) treeOn = S.mode === 'dish' && hasTree(S.dish) ? S.dish : null; // v45: the tree follows the dish, and closes when you leave dishes that have one
  if (treeAsk) { if (S.mode === 'dish' && S.dish === treeAsk) treeOn = treeAsk; treeAsk = null; }
  tourStep(); // v49: Guided tours: a tour moves with its own steps, and going anywhere else ends it
  if (S.dish) { S.group = S.dish.group; S.sub = S.dish.sub; }
  if (S.sub) S.group = S.sub.g;
  if (S.group) S.kc = S.group.kc;
  if (S.kc) S.cuisine = S.kc.cuisine;
  if (S.group !== prevGroup) morphs.clear();
  openFam = S.group || (openFam && S.kc && openFam.kc === S.kc ? openFam : null);
  if (S.mode === 'lens') { lensT0 = now(); lensRank = new Map([...S.members].sort(byScore).map((d, i, a) => [d, i / Math.max(1, a.length - 1)])); } else lensT0 = 0;
  hover = null; litGroups = new Set(); hideTip(); if (S.mode !== 'world') hideHint();
  if (!auto) openDish = S.mode === 'dish' ? S.dish : null; else if (S.mode !== 'dish' || S.dish !== openDish) openDish = null;
  panelShut = false; if (S.mode !== 'world') worldPanel = false; aboutFirst = false; syncPanel(); shown.clear();
  renderPanel(Math.sign(depthOf(S) - before)); renderCrumbs(); announce();
  if (history !== 'none') writeHash(history);
  lastFlyMs = 0; if (camera) fly();
  threadsStart(lastFlyMs);
  draw();
  trackNav(auto, history);
  if (typeof fSync === 'function') fSync();
  if (typeof syncColorUI === 'function') syncColorUI();
  try { dykHide(); } catch (e) {} // v43: a did-you-know caption goes as soon as you go anywhere
  try { syncTree(); } catch (e) {}
}
function trackNav(auto, history) { // one event per place someone lands, marked by whether they picked it or zoomed onto it
  if (history === 'none' && !auto) return; // first load from a link is covered by the pageview
  const p = { how: auto ? 'zoom' : 'pick', view: wantView || 'plate' }, nm = x => x && (x.name || x.title || (x.family && x.family.name) || x.id || '');
  if (S.mode === 'dish' && !S.recipe && window.wkNote) wkNote('o', S.dish); // v67
  if (S.mode === 'dish') track(S.recipe ? 'Opened recipe' : 'Opened dish', Object.assign(p, { dish: S.dish.name, cuisine: S.cuisine && S.cuisine.name, recipes: S.dish.recipes.length }, S.recipe ? { cook: S.recipe.author } : {}));
  else if (S.mode === 'lens') track('Opened list', Object.assign(p, { type: S.lens.type, name: nm(S.lens.ref) }));
  else if (S.mode === 'cuisine') track('Opened cuisine', Object.assign(p, { cuisine: S.cuisine.name }));
  else if (S.mode === 'course' || S.mode === 'group' || S.mode === 'sub') track('Opened group', Object.assign(p, { level: S.mode, cuisine: S.cuisine && S.cuisine.name, name: nm(S.mode === 'sub' ? S.sub : S.mode === 'group' ? S.group : S.kc && S.kc.course) }));
  else if (S.mode === 'world') track('Whole plate', p);
}
document.addEventListener('click', e => { // links out: recipes, Wikipedia, cookbook shops, recipe searches
  const a = e.target.closest('a[target="_blank"]'); if (!a) return;
  let host = ''; try { host = new URL(a.href).hostname.replace(/^www\./, ''); } catch (x) {}
  const kind = a.closest('.buy') ? 'book' : a.closest('.out') ? 'recipe search' : /wikipedia\.org$/.test(host) ? 'wikipedia' : 'recipe';
  track('Clicked out', { kind, ...(a.dataset.fv ? { via: 'first visit' } : a.dataset.via ? { via: a.dataset.via } : {}), site: host, dish: S.dish && S.dish.name, cuisine: S.cuisine && S.cuisine.name });
  if (kind === 'recipe' && S.dish && window.mkNote) { const r = S.dish.recipes.find(x => x.url === a.getAttribute('href') || x.url === a.href); if (r) mkNote(r); } // v66
}, true);
const goWorld = () => setState({ mode: 'world' });
const goCuisine = c => setState({ mode: 'cuisine', cuisine: c });
const goCourse = k => setState({ mode: 'course', kc: k });
const goGroup = g => setState({ mode: 'group', group: g });
const goSub = s => setState({ mode: 'sub', sub: s });
const goDish = (d, r = null) => setState({ mode: 'dish', dish: d, recipe: r });
const lensMembers = (type, ref) => type === 'taste' || type === 'filter' ? ref.dishes : type === 'family' || type === 'sub' ? ref.dishes : type === 'author' || type === 'site' ? ref.recipes.map(r => r.dish) : type === 'tag' || type === 'saved' ? ref.dishes : ref.dishes.length ? ref.dishes : ref.cuisines.flatMap(c => c.dishes.slice(0, 12));
const goLens = (type, ref) => setState({ mode: 'lens', lens: { type, ref }, members: new Set(lensMembers(type, ref)) });
function goBack() {
  if (HOME && S.mode !== 'world') return S.mode === 'dish' && TRAIL.length > 1 ? goDish(TRAIL[TRAIL.length - 2].d) : goWorld(); // in the start view, back retraces your path, then returns to your kitchen
  if (S.mode === 'dish' && S.recipe) return goDish(S.dish);
  if (S.mode === 'dish') return S.sub ? goSub(S.sub) : goGroup(S.group);
  if (S.mode === 'sub') return goGroup(S.group);
  if (S.mode === 'group') return goCourse(S.kc);
  if (S.mode === 'course') return goCuisine(S.cuisine);
  if (S.mode === 'lens' && S.lens.type === 'tag') return goCuisine(S.lens.ref.cuisine);
  if (S.mode === 'lens' && S.lens.type === 'sub') return goLens('family', S.lens.ref.family);
  if (S.mode !== 'world') return goWorld();
}

/* hash: plain tokens only (letters, digits, - . ~). Every navigation adds a history entry so Back and Forward work. */
// v40: the plate's color rides at the end of the hash (#by-heat, #c-thai~by-heat), so Back and shared links keep it
const colorOfHash = h => { const m = /(?:^|~)by-(heat|rich|effort|kitchen)$/.exec(h || ''); return m ? m[1] : 'region'; };
const stripColor = h => (h || '').replace(/(?:^|~)by-(?:heat|rich|effort|kitchen)$/, '');
function hashFor(s = S) { const h = placeHash(s); return COLOR === 'region' ? h : (h ? h + '~' : '') + 'by-' + COLOR; }
function placeHash(s) {
  if (tourOn) return tourHash(); // v49: Guided tours
  if (s.mode === 'cuisine') return 'c-' + s.cuisine.id;
  if (s.mode === 'course') return 'k-' + s.cuisine.id + '.' + s.kc.course.id;
  if (s.mode === 'group') return 'g-' + s.cuisine.id + '.' + s.group.family.id;
  if (s.mode === 'sub') return 's-' + s.cuisine.id + '.' + s.group.family.id + '.' + s.sub.slug;
  if (s.mode === 'dish') return s.recipe ? 'r-' + s.recipe.i : (treeOn && treeOn === s.dish ? 'h-' : 'd-') + s.dish.id; // v45: h- is the dish with its family tree open
  if (s.mode === 'lens' && s.lens.type === 'filter') return 'x-' + s.lens.ref.sel.join('+');
  if (s.mode === 'lens' && s.lens.type === 'saved') return 'l-saved'; // v57
  if (s.mode === 'lens') return { taste: () => 'y-' + s.lens.ref.id, family: () => 'f-' + s.lens.ref.id, sub: () => 'v-' + s.lens.ref.id, author: () => 'a-' + s.lens.ref.id, site: () => 'w-' + s.lens.ref.id, book: () => 'b-' + s.lens.ref.i, tag: () => 't-' + s.lens.ref.cuisine.id + '.' + slug(s.lens.ref.name) }[s.lens.type]();
  return '';
}
let lastHash = null;
const curHash = () => { const raw = (location.hash || '').replace(/^#/, ''); try { return decodeURIComponent(raw); } catch (e) { return raw; } }; // a malformed hash never stops the map from starting
function writeHash(how) {
  const h = hashFor(); lastHash = h;
  if (h === curHash()) return;
  try { if (how === 'replace') location.replace('#' + h); else location.hash = h; } catch (e) {}
}
const cuisineById = new Map(cuisines.map(c => [c.id, c])), dishById = new Map(dishes.map(d => [d.id, d])), famById = new Map(families.map(f => [f.id, f]));
function parseHash(h) {
  h = stripColor(h);
  if (!h) return { mode: 'world' };
  const i = h.indexOf('-'), p = h.slice(0, i), id = h.slice(i + 1);
  if (p === 'c' && cuisineById.has(id)) return { mode: 'cuisine', cuisine: cuisineById.get(id) };
  if (p === 'k') { const [cid, kid] = id.split('.'); const k = cuisineById.get(cid)?.kcs.find(k => k.course.id === kid); if (k) return { mode: 'course', kc: k }; }
  if (p === 'g') { const [cid, rest] = id.split('.'); const fid = (rest || '').split('~')[0]; const g = cuisineById.get(cid)?.groups.find(g => g.family.id === fid); if (g) return { mode: 'group', group: g }; } // old links may end in ~all; every dish now shows on zoom
  if (p === 's') { const [cid, fid, sid] = id.split('.'); const sg = cuisineById.get(cid)?.groups.find(g => g.family.id === fid)?.subs.find(x => x.slug === sid); if (sg) return { mode: 'sub', sub: sg }; }
  if (p === 'd' && dishById.has(id)) return { mode: 'dish', dish: dishById.get(id) };
  if (p === 'r' && recipes[+id]) return { mode: 'dish', dish: recipes[+id].dish, recipe: recipes[+id] };
  const lens = (type, ref) => ({ mode: 'lens', lens: { type, ref }, members: new Set(lensMembers(type, ref)) });
  if (p === 'l' && id === 'saved') return lens('saved', savedRef()); // v57: your saved dishes
  if (p === 'f' && famById.has(id)) return lens('family', famById.get(id));
  if (p === 'v' && subLens.has(id)) return lens('sub', subLens.get(id));
  if (p === 'a' && authors.has(id)) return lens('author', authors.get(id));
  if (p === 'w' && sites.has(id)) return lens('site', sites.get(id));
  if (p === 'b' && books[+id]) return lens('book', books[+id]);
  if (p === 'x') { const sel = id.split('+').filter(k => FLABEL.has(k)); if (sel.length) { fsel = sel; const m = fmatch(sel); if (m.length) return { mode: 'lens', lens: { type: 'filter', ref: { name: fname(sel), sel, dishes: m } }, members: new Set(m) }; } }
  if (p === 'h') { const s = parseHash('d-' + id); if (s && s.dish) { if (hasTree(s.dish)) treeAsk = s.dish; else if (!histIn) treeWant = s.dish; } return s; } // v45: a family tree
  if (p === 'y') { if (id === 'quiz' || !QUIZ_ON) return { mode: 'world' }; const code = TASTE_IDS.get(id); if (code) return lens('taste', tasteType(code)); } // v43: a taste type, or #y-quiz for the questions
  if (p === 't' && TOURS_ON && tourParse(id)) return tourParse(id); // v49: Guided tours (#t-<tour>, #t-<tour>.<stop>, #t-<tour>.end; a regional style is #t-<cuisine>.<style>)
  if (p === 't') { const [cid, ts] = id.split('.'); const t = cuisineById.get(cid)?.tags.find(t => slug(t.name) === ts); if (t) return lens('tag', t); }
  return null;
}
addEventListener('hashchange', () => {
  const h = curHash(); if (h === lastHash) return;
  if (stripColor(h) === 'y-quiz') { if (!QUIZ_ON) { setState({ mode: 'world' }, { history: 'replace' }); return; } lastHash = ''; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} openQuiz('link'); return; }
  treeAsk = null; if (treeOn && !/^h-/.test(stripColor(h))) treeOn = null; // v45: Back from a family tree closes it
  const same = stripColor(h) === stripColor(lastHash); lastHash = h;
  setColor(colorOfHash(h), { history: 'none' }); if (same) return; // only the color changed: the camera stays put
  const s = parseHash(h); if (s) setState(s, { history: 'none' });
  syncTree();
});

/* one line for screen readers whenever the focus changes */
const LIVE = document.getElementById('live');
function describe(s = S) {
  if (s.mode === 'world') return HOME ? `What to cook next. ${KITCHEN.size} dishes you cook.` : `Whole plate. ${cuisines.length} cuisines.`;
  if (s.mode === 'cuisine') return `${s.cuisine.name}, cuisine. ${s.cuisine.kcs.length} courses, ${s.cuisine.dishes.length} dishes.`;
  if (s.mode === 'course') return `${s.kc.course.name}, ${s.cuisine.name}. ${s.kc.groups.length} families.`;
  if (s.mode === 'group') return `${s.group.family.name}, ${s.cuisine.name}. ${s.group.dishes.length} dishes${s.group.subs.length ? ` in ${s.group.subs.length} groups` : ''}.`;
  if (s.mode === 'sub') return `${s.sub.name}, ${s.group.family.name}, ${s.cuisine.name}. ${s.sub.dishes.length} dishes.`;
  if (s.mode === 'dish') return s.recipe ? `${s.recipe.title} by ${s.recipe.author}.` : `${s.dish.name}, ${s.cuisine.name}. Number ${s.dish.rankG} in ${s.dish.family.name}. ${plural(s.dish.recipes.length, 'recipe')}.`;
  return `${s.lens.type === 'book' ? mainTitle(s.lens.ref.title) : s.lens.type === 'sub' ? subLensTitle(s.lens.ref) : s.lens.ref.name}. ${s.members.size} dishes lit.`;
}
const subLensTitle = l => `${l.name} · ${l.family.name}`; // "Corn · Vegetable dishes"
function placeHint() { // phone, Your kitchen: the how-to line sits under the header; elsewhere it sits above the toolbar
  if (typeof hint === 'undefined') return;
  const up = HOME && mobile(), home = up ? TOPEL : FOOT;
  if (hint.parentElement === home) return;
  if (up) TOPEL.appendChild(hint); else FOOT.insertBefore(hint, FOOT.firstChild);
  measureChrome(); if (typeof booted !== 'undefined' && booted) applyInsets();
}
function syncHomeHint() { // Your kitchen keeps its how-to line up, and words it for where you are
  placeHint();
  if (!HOME || typeof hint === 'undefined') return;
  const t = hintText('start'), was = hint.hidden || hint.classList.contains('gone');
  if (hint.textContent !== t) hint.textContent = t;
  if (was) { hint.hidden = false; hint.classList.remove('gone'); measureChrome(); if (typeof booted !== 'undefined' && booted) applyInsets(); }
}
function announce() { syncHomeHint(); LIVE.textContent = describe(); canvas.setAttribute('aria-label', 'Recipedia map. ' + describe() + ' Arrow keys move between neighbors, Enter opens, Escape goes up a level.'); }

/* ---------------- drawing ---------------- */
let queued = false;
function draw() { if (!queued) { queued = true; requestAnimationFrame(() => (VIEW3D ? paint3d() : GALAXY ? paintGal() : HOME ? paintHome() : paint())); } }
const px = o => o.lr * T.k;
const onScreen = bb => !(T.applyX(bb[2]) < 0 || T.applyX(bb[0]) > W || T.applyY(bb[3]) < 0 || T.applyY(bb[1]) > H);
const FONT = { sans: "'Schibsted Grotesk', system-ui, sans-serif", serif: "Newsreader, Georgia, serif" };
let placed = [], blocked = []; // label boxes; chrome the labels must avoid, in stage pixels
const CRB = document.getElementById('crumbs'), FOOT = document.querySelector('.foot'), ZOOMEL = document.querySelector('.zoom'), TOPEL = document.querySelector('.top');
function measureChrome() {
  const sr = stage.getBoundingClientRect(), rel = el => { const r = el.getBoundingClientRect(); return { x: r.left - sr.left - 6, y: r.top - sr.top - 6, w: r.width + 12, h: r.height + 12 }; };
  insetTop = Math.max(56, TOPEL.getBoundingClientRect().bottom - sr.top + 8);
  blocked = [rel(document.getElementById('home')), rel(ZOOMEL), rel(document.getElementById('key')), rel(document.getElementById('viewsw'))];
  const pk = document.getElementById('pkey'); if (pk && !pk.hidden) blocked.push(rel(pk));
  for (const id of ['ckey', 'kline']) { const el = document.getElementById(id); if (el && !el.hidden && el.offsetParent) blocked.push(rel(el)); }
  if (CRB.childElementCount) blocked.push(rel(CRB));
  const hn = document.getElementById('hint'); if (hn && !hn.hidden && !hn.classList.contains('gone')) blocked.push(rel(hn)); // the first-visit hint, while it shows
}
let ownBox = null; // while a lit dish is being named, its own dot does not count as in the way
const overlaps = b => {
  if (b.x < 4 || b.y < 4 || b.x + b.w > W - 4 || b.y + b.h > H - 4 - insetBottom) return true;
  if (CLIP) { const r2 = (CLIP.r - 3) ** 2; for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) if ((x - CLIP.x) ** 2 + (y - CLIP.y) ** 2 > r2) return true; } // inside a window, names stay inside it
  for (const o of placed) { if (o.own && o.own === ownBox) continue; if (b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y) return true; } return false; };
// lit dishes too small to name on their cell: their dots are kept clear of every label
function dotObstacles(lit, at) { for (const d of lit) { const p = at(d); if (!p) continue; const rr = Math.max(3.5, p[2]) + 1.5; placed.push({ x: p[0] - rr, y: p[1] - rr, w: rr * 2, h: rr * 2, own: d }); } }
/* v80: a cook's name, set large over the cuisine where most of their dishes are. It goes above their lit dishes, else below or
   beside them, and the other names make room for it. */
function cookName(lit) {
  const by = new Map(); for (const d of lit) { const gd = geom(d); if (gd && onScreen(gd.bb)) { const l = by.get(d.cuisine) || []; l.push(gd); by.set(d.cuisine, l); } }
  const most = [...by.values()].sort((a, b) => b.length - a.length)[0]; if (!most) return;
  const bb = unionBox(most), x0 = T.applyX(bb[0]), x1 = T.applyX(bb[2]), y0 = T.applyY(bb[1]), y1 = T.applyY(bb[3]), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, name = S.lens.ref.name;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const size of [26, 21, 17]) {
    ctx.font = `500 ${size}px ${FONT.serif}`; const w = ctx.measureText(name).width, h = size * 1.15, clampX = x => Math.max(w / 2 + 10, Math.min(W - w / 2 - 10, x));
    for (const [x, y] of [[clampX(cx), y0 - h / 2 - 8], [clampX(cx), y1 + h / 2 + 8], [x0 - w / 2 - 10, cy], [x1 + w / 2 + 10, cy]]) {
      const box = { x: x - w / 2 - 4, y: y - h / 2 - 2, w: w + 8, h: h + 4 };
      if (box.y < insetTop || overlaps(box)) continue;
      halo(name, x, y, C.ink, 5); placed.push(box); return;
    }
  }
}
const NAME_SPOTS = [[0, 0], [0, -1], [0, 1], [-0.35, 0], [0.35, 0], [-0.35, -1], [0.35, -1], [-0.35, 1], [0.35, 1], [0, -2], [0, 2], [-0.35, -2], [0.35, -2], [-0.35, 2], [0.35, 2], [0, -3], [0, 3]], NAME_HERE = [[0, 0]];
function cuisineName(o, x, y, r, size, n, fill, fit, dys) { // dys: where to try, in label widths across and heights down // spaced capitals on one line, else broken at the '&' (or a space) onto two
  ctx.font = `600 ${size}px ${FONT.sans}`;
  const sp = size * 0.12, up = o.name.toUpperCase(), tail = n ? '  ' + n : '', forms = [[up + tail]], i = up.indexOf(' & '), j = up.indexOf(' ');
  if (i > 0) forms.push([up.slice(0, i) + ' &', up.slice(i + 3) + tail]); else if (j > 0) forms.push([up.slice(0, j), up.slice(j + 1) + tail]);
  const lh = size + 3;
  for (const f of forms) {
    const w = Math.max(...f.map(t => spacedWidth(t, sp))); if (w > fit) continue;
    const h = (f.length - 1) * lh + size;
    for (const [fx, dy] of dys) {
      const ox = fx * w, oy = dy * (h + 6);
      if (Math.abs(oy) > r * 0.95 || Math.abs(ox) > r * 0.9) continue; // stays on its own cell
      const cx = x + ox, cy = y + oy, box = { x: cx - w / 2 - 2, y: cy - h / 2 - 2, w: w + 4, h: h + 4 };
      if (overlaps(box)) continue;
      f.forEach((t, k) => spacedDraw(t, cx, cy - (f.length - 1) * lh / 2 + k * lh, sp, fill));
      placed.push(box); return true;
    }
  }
  return false;
}

/* region names ride the rim of the plate, like the edge of a printed map */
const RIM = { na: 'North America', latam: 'Latin America & Caribbean', eu: 'Europe', mena: 'Middle East & North Africa', ssa: 'Sub-Saharan Africa', sa: 'South & Central Asia', ea: 'East Asia', sea: 'Southeast Asia', oce: 'Oceania' };
const RIM_SHORT = { latam: 'Latin America', mena: 'Middle East', sa: 'South Asia', sea: 'SE Asia' };
for (const r of regions) {
  const angs = r.poly.filter(p => Math.hypot(p[0], p[1]) > R * 0.985).map(p => Math.atan2(p[1], p[0])).sort((a, b) => a - b);
  if (angs.length < 2) { r.rim = null; continue; }
  let gap = 0, gi = 0;
  for (let i = 0; i < angs.length; i++) { const g = (i === angs.length - 1 ? angs[0] + 2 * Math.PI : angs[i + 1]) - angs[i]; if (g > gap) { gap = g; gi = i; } }
  const start = angs[(gi + 1) % angs.length], span = 2 * Math.PI - gap;
  r.rim = { start, span, mid: start + span / 2 };
}
function drawRim(dim) {
  const rr = R * 1.03 * T.k + 13, cx = T.applyX(0), cy = T.applyY(0), plan = new Map();
  ctx.font = `600 10.5px ${FONT.sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const clash = (a0, a1, skip) => [...plan].some(([q, p]) => q !== skip && [-2 * Math.PI, 0, 2 * Math.PI].some(k => a0 < p.a1 + k && a1 > p.a0 + k)); // compare around the circle, names near 180 degrees wrap
  const fit = (r, name, sp, px = 10.5) => { // one placement of a name along this region's arc, or null
    ctx.font = `600 ${px}px ${FONT.sans}`;
    let mid = r.rim.mid; mid = Math.atan2(Math.sin(mid), Math.cos(mid));
    const bottom = mid > 0.15 && mid < Math.PI - 0.15, text = name.toUpperCase(), ws = [...text].map(ch => ctx.measureText(ch).width + sp), tot = ws.reduce((a, b) => a + b, 0) - sp, ang = tot / rr;
    if (ang > r.rim.span * 1.3) return null;
    for (const shift of [0, -0.22, 0.22, -0.4, 0.4]) {
      const m2 = mid + shift * r.rim.span, a0 = m2 - ang / 2 - 0.07, a1 = m2 + ang / 2 + 0.07; // a clear gap between neighboring names
      if (clash(a0, a1, r)) continue;
      let a = m2 + (bottom ? 1 : -1) * ang / 2; const pos = [];
      for (let i = 0; i < text.length; i++) { const half = (ws[i] - sp) / 2 / rr; a += bottom ? -half : half; pos.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, a]); a += (bottom ? -1 : 1) * (half + sp / rr); }
      if (pos.some(([x, y]) => blocked.some(o => x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h))) continue; // never under the key, the zoom buttons or the breadcrumb
      return { text, pos, a0, a1, bottom, full: name === RIM[r.id], font: ctx.font };
    }
    return null;
  };
  const order = regions.filter(r => r.rim).sort((a, b) => a.rim.span - b.rim.span); // narrow regions choose first
  for (const r of order) { // pass 1: every region gets a name, the short one where there is one
    const short = RIM_SHORT[r.id] || RIM[r.id];
    const p = fit(r, short, 1.6) || fit(r, short, 0.5) || (short === RIM[r.id] ? fit(r, short, 0.5, 9) : null);
    if (p) plan.set(r, p);
  }
  for (const r of order) { // pass 2: upgrade to the full name wherever it fits without crowding a neighbor
    const cur = plan.get(r); if (cur && cur.full) continue;
    const p = fit(r, RIM[r.id], 1.6) || fit(r, RIM[r.id], 0.5) || fit(r, RIM[r.id], 0.5, 9);
    if (p) plan.set(r, p);
  }
  for (const r of regions) r.rimShown = plan.has(r);
  for (const [r, p] of plan) {
    ctx.font = p.font; ctx.fillStyle = hover && hover.type === 'region' && hover.ref === r ? C.ink : dim ? rgba(C.graphite, 0.55) : C.graphite;
    p.pos.forEach(([x, y, aa], i) => { if (x > -20 && x < W + 20 && y > -20 && y < H + 20) { ctx.save(); ctx.translate(x, y); ctx.rotate(p.bottom ? aa - Math.PI / 2 : aa + Math.PI / 2); ctx.fillText(p.text[i], 0, 0); ctx.restore(); } });
  }
}

function paint() {
  if (!portalDepth) queued = false;
  const t = now(); let more = false; // more: keep drawing frames while something animates
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  placed = blocked.slice();
  const PT = portalDepth > 1 ? null : portalFor(); if (!portalDepth) PORTAL = PT; // infinite zoom: the window in the dish you are zooming into, and the next one inside it
  if (PT && PT.sr > 3) placed.push({ x: PT.sx - PT.sr - 4, y: PT.sy - PT.sr - 4, w: PT.sr * 2 + 8, h: PT.sr * 2 + 8 });
  const k = T.k, cx = T.applyX(0), cy = T.applyY(0);
  ctx.beginPath(); ctx.arc(cx, cy, R * 1.03 * k, 0, Math.PI * 2); ctx.fillStyle = C.plate; ctx.fill(); ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, R * 1.005 * k, 0, Math.PI * 2); ctx.stroke();

  const lens = S.mode === 'lens' && S.members.size ? S.members : null;
  const calm = S.mode === 'world' || (S.mode === 'lens' && !lens);
  const focusC = calm || lens ? null : S.cuisine, focusK = S.kc, focusG = S.group, focusS = S.sub;
  const hov = hover && hover.ref;
  const CM = colorOn() ? COLOR : null, RAMP = CM && CM !== 'kitchen'; // v40/v41: the plate colored by a lens instead of by region
  const lit = new Set();
  if (lens) lens.forEach(d => { if (!onlyRec || d.recipes.length) lit.add(d); });
  else if (onlyRec) withRecipes.forEach(d => lit.add(d));
  if (LN.on && LN.lit.size && S.mode === 'world') LN.lit.forEach(d => lit.add(d)); /* v50: Last night's dinner lights its dish and cousins */
  if (S.mode === 'dish') { S.dish.related.forEach(r => lit.add(r.dish)); if (S.recipe) S.recipe.who.recipes.forEach(r => lit.add(r.dish)); lit.delete(S.dish); }
  litGroups = new Set([...lit].map(d => d.group)); if (CM === 'kitchen') for (const d of KITCHEN) litGroups.add(d.group); if (focusG) litGroups.delete(focusG); // the focused family keeps its own top-5 or full layout
  if (!portalDepth) updateAutoFull(PT);
  // hover only tints what is already drawn; it never changes a family's layout
  if (hover && hover.type === 'dish' && S.mode !== 'dish' && hov.group !== focusG && geom(hov)) lit.add(hov);
  if (hover && hover.type === 'recipe' && S.mode !== 'dish' && hov.dish.group !== focusG && geom(hov.dish)) lit.add(hov.dish);
  const lensCount = new Map(); if (lens) for (const d of lit) lensCount.set(d.cuisine, (lensCount.get(d.cuisine) || 0) + 1);
  const sweep = d => { if (!lens || !lensT0) return 1; const a = easeOut((t - lensT0 - 420 * (lensRank.get(d) ?? 1)) / 180); if (a < 1) more = true; return a; };

  // dishes that will be labeled; any of them zoomed in far enough shows its recipes
  const take = 200 * TH, open = 150 * TH, subTake = 110 * TH;
  const pool = new Set(), moreTiles = [], subTiles = [];
  for (const c of cuisines) {
    if (!onScreen(c.bb) || px(c) < open || lens) continue;
    for (const g of c.groups) {
      if (!((px(g) > take && !focusG && (!focusK || g.kc === focusK)) || g === focusG)) continue;
      const full = isFull(g);
      if (full && g.subs.length) { // a split family names its sub-groups first; a sub-group's dishes are named once it is big enough to read
        for (const sg of g.subs) { if (!onScreen(sg.bb)) continue; subTiles.push(sg); if (px(sg) >= subTake || sg === focusS) sg.dishes.forEach(d => pool.add(d)); }
      } else g.dishes.forEach(d => { if (full || d.compact) pool.add(d); });
      if (!full) moreTiles.push(g);
    }
  }
  lit.forEach(d => pool.add(d)); if (S.dish) pool.add(S.dish);
  const nset = new Set([...pool].filter(d => namesRecipes(d) && onScreen(geom(d).bb)));
  for (const d of [...splitAt.keys()]) if (!nset.has(d)) splitAt.delete(d);
  const mstate = new Map(); // families mid-morph between their top 5 and every dish
  for (const [g, m] of [...morphs]) { const raw = Math.min(1, (t - m.t0) / m.dur); if (raw >= 1) { morphs.delete(g); continue; } mstate.set(g, { m, raw, mp: easeOut(raw) }); more = true; }
  // draws one family's dishes at the given shading, top 5 or every dish, and the in-between morph
  const drawDishes = (g, alphaOf, hatched, dimOf) => {
    const col = regionColor(g), ms = mstate.get(g);
    const fillD = RAMP ? d => dimHex(dishFill(d), dimOf ? dimOf(d) : 0) : d => rgba(col, alphaOf(d)), hcol = RAMP ? C.ink : col; // a lens fills each dish from its profile; the hatching goes neutral
    if (ms) { // top 5 reshape in place; the long tail grows from each cell's center in rank order while the hatching fades
      const { m, raw, mp } = ms;
      if (g.more) { const ha = m.expanding ? 1 - mp : mp; ctx.globalAlpha = ha * (RAMP ? 0.35 : 1); if (RAMP) { ctx.fillStyle = tileFill(g.more, moreDishes(g)); ctx.fill(g.more.path); } ctx.fillStyle = hatchAt(hcol, k); ctx.fill(g.more.path); ctx.globalAlpha = 1; }
      for (const it of m.items) {
        ctx.strokeStyle = C.plate; ctx.lineWidth = 0.8 / k;
        if (it.top) { const p = lerpPath(it.from, it.to, mp); ctx.fillStyle = fillD(it.d); ctx.fill(p); ctx.stroke(p); continue; }
        let q = easeOut((raw - it.delay) / 0.5); if (!m.expanding) q = 1 - easeOut((raw - (0.5 - it.delay)) / 0.5);
        if (q <= 0.01) continue;
        const sc = 0.35 + 0.65 * q; ctx.save(); ctx.translate(it.d.lx, it.d.ly); ctx.scale(sc, sc); ctx.translate(-it.d.lx, -it.d.ly);
        ctx.globalAlpha = q; ctx.fillStyle = fillD(it.d); ctx.fill(it.d.path); ctx.lineWidth = 0.8 / (k * sc); ctx.stroke(it.d.path); ctx.restore();
      }
      return;
    }
    const full = isFull(g);
    for (const d of g.dishes) { const gd = full ? d : d.compact; if (!gd) continue; ctx.fillStyle = fillD(d); ctx.fill(gd.path); }
    if (!full && RAMP) { ctx.fillStyle = dimHex(tileFill(g.more, moreDishes(g)), dimOf ? dimOf(g.more) : 0); ctx.fill(g.more.path); if (hatched) { ctx.globalAlpha = 0.35; ctx.fillStyle = hatchAt(hcol, k); ctx.fill(g.more.path); ctx.globalAlpha = 1; } }
    else if (!full && hatched) { ctx.fillStyle = rgba(col, hov === g.more ? 0.16 : 0.08); ctx.fill(g.more.path); ctx.fillStyle = hatchAt(col, k); ctx.fill(g.more.path); }
  };

  ctx.save(); ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * T.x, DPR * T.y);
  // how far a tile steps back toward the plate under a lens, by where the focus is
  const dimC = c => (focusC && c !== focusC ? 0.55 : 0), dimG = g => dimC(g.cuisine) || (focusK && g.kc !== focusK ? 0.35 : 0) || (focusG && g !== focusG ? 0.3 : 0);
  if (RAMP) for (const c of cuisines) { // every family takes the weighted mean of its dishes, so the whole plate reads from the first screen
    if (!onScreen(c.bb)) continue;
    if (px(c) < 4) { ctx.fillStyle = dimHex(tileFill(c), dimC(c)); ctx.fill(c.path); continue; }
    for (const g of c.groups) { if (!onScreen(g.bb)) continue; ctx.fillStyle = dimHex(tileFill(g), dimG(g)); ctx.fill(g.path); }
  }
  else if (CM === 'kitchen') for (const c of cuisines) { // a cuisine deepens with each of its dishes you cook
    if (!onScreen(c.bb)) continue;
    const a = kitchenA(kitN(c)) * (focusC && c !== focusC ? 0.55 : 1);
    ctx.fillStyle = rgba(regionColor(c), hov === c || (hover && hover.type === 'region' && hov === c.region) ? a + 0.08 : a); ctx.fill(c.path);
  }
  else for (const c of cuisines) {
    if (!onScreen(c.bb) || c === focusC) continue;
    const base = calm ? C.wash : C.wash * 0.38;
    ctx.fillStyle = rgba(regionColor(c), hov === c || (hover && hover.type === 'region' && hov === c.region) ? base + 0.12 : base); ctx.fill(c.path);
  }
  if (focusC) {
    if (!CM) for (const kc of focusC.kcs) {
      if (kc === focusK) continue;
      ctx.fillStyle = rgba(regionColor(kc), (focusK ? C.wash * 0.5 : C.wash) + (hov === kc ? 0.12 : 0)); ctx.fill(kc.path);
    }
    if (focusK) for (const g of focusK.groups) {
      if (g === focusG) continue;
      const n = focusK.groups.length, rk = 1 - (g.rankK - 1) / Math.max(1, n - 1);
      if (!CM) { ctx.fillStyle = rgba(regionColor(g), (focusG ? 0.1 : 0.13 + 0.22 * rk) + (hov === g ? 0.12 : 0)); ctx.fill(g.path); }
      if (!focusG && !isFull(g) && px(g) > 46 && !mstate.has(g)) { ctx.globalAlpha = RAMP ? 0.3 : 0.55; ctx.fillStyle = hatchAt(RAMP ? C.ink : regionColor(g), k); ctx.fill(g.more.path); ctx.globalAlpha = 1; }
    }
  }
  // inside any family big enough to read, dishes are shaded by popularity, so zooming in never lands on a flat field
  for (const c of cuisines) {
    if (!onScreen(c.bb) || px(c) < 120 || lens || (focusC && c !== focusC)) continue;
    for (const g of c.groups) {
      if (g === focusG || px(g) < 40 || !onScreen(g.bb)) continue;
      drawDishes(g, d => 0.03 + 0.12 * d.score / 100 + (hov === d ? 0.12 : 0) + (hov && hov === d.sub ? 0.08 : 0), false, () => dimG(g));
    }
  }
  if (focusG) {
    const col = regionColor(focusG);
    // in a focused sub-group, the rest of the family steps back
    const alphaOf = d => { let a = 0.12 + 0.36 * (d.score / 100); if (focusS && d.sub !== focusS) a *= 0.45; if (hov === d) a += 0.14; if (hov && hov === d.sub) a += 0.1; if (S.dish === d) a = 0.72; return a; };
    if (mstate.has(focusG) && !RAMP) { ctx.fillStyle = rgba(col, 0.1); ctx.fill(focusG.path); }
    drawDishes(focusG, alphaOf, true, d => (focusS && d.sub !== focusS ? 0.45 : 0));
  }
  if ((onlyRec && !lens) || (RAMP && lens)) { ctx.fillStyle = rgba(C.plate, RAMP ? 0.74 : 0.55); ctx.beginPath(); ctx.arc(0, 0, R * 1.005, 0, Math.PI * 2); ctx.fill(); } // under a lens the filter's dishes keep their color and the rest step back
  for (const d of lit) {
    const gd = geom(d); if (!gd || !onScreen(gd.bb)) continue;
    if (RAMP) { // the fill is the data: a matching dish keeps it, a related or hovered one gets a line instead
      if (!lens && !onlyRec) continue;
      ctx.globalAlpha = sweep(d); ctx.fillStyle = dishFill(d); ctx.fill(gd.path);
      if (lens) { ctx.strokeStyle = rgba(C.ink, 0.45); ctx.lineWidth = 1 / k; ctx.stroke(gd.path); }
      ctx.globalAlpha = 1; continue;
    }
    const a = (S.mode === 'dish' && !onlyRec ? 0.42 : 0.62) * sweep(d);
    ctx.fillStyle = rgba(regionColor(d), hov === d ? 0.85 : a); ctx.fill(gd.path);
  }
  if (CM === 'kitchen') for (const d of KITCHEN) { const gd = geom(d); if (gd && onScreen(gd.bb)) { ctx.fillStyle = rgba(regionColor(d), 0.95); ctx.fill(gd.path); } } // the dishes you cook
  // recipe tiles split out of their dish from its center
  for (const d of nset) {
    if (!splitAt.has(d)) splitAt.set(d, portalDepth ? t - 1e4 : t); // seen through a window, recipe tiles are simply there
    const gd = geom(d), sp = reduceMotion ? 1 : easeOut((t - splitAt.get(d)) / 380); if (sp < 1) more = true;
    ctx.save(); ctx.translate(gd.lx, gd.ly); ctx.scale(0.86 + 0.14 * sp, 0.86 + 0.14 * sp); ctx.translate(-gd.lx, -gd.ly); ctx.globalAlpha = sp;
    recipeTiles(d).forEach((tl, i) => {
      let a = i % 2 ? 0.1 : 0;
      if (S.recipe === tl.r) a = 0.45; else if (hov === tl.r) a += 0.16;
      if (a) { ctx.fillStyle = RAMP || (CM && KITCHEN.has(d)) ? rgba(lum(labelBg(d, 'd')) < 0.2 ? C.plate : C.ink, a * 0.45) : rgba(regionColor(d), a); ctx.fill(tl.path); }
    });
    ctx.strokeStyle = C.plate; ctx.lineWidth = 0.9 / k; for (const tl of recipeTiles(d)) ctx.stroke(tl.path);
    ctx.restore();
  }
  if (HEAT) heatPaint();
  // grout: line weight says which level an edge belongs to
  ctx.strokeStyle = C.plate; ctx.lineJoin = 'round';
  ctx.lineWidth = 0.8 / k;
  for (const c of cuisines) {
    if (!onScreen(c.bb) || px(c) < 70) continue;
    for (const g of c.groups) {
      if ((px(g) < 26 && g !== focusG) || !onScreen(g.bb) || mstate.has(g)) continue;
      const full = isFull(g);
      for (const d of g.dishes) { const gd = full ? d : d.compact; if (gd) ctx.stroke(gd.path); }
      if (!full) ctx.stroke(g.more.path);
    }
  }
  ctx.lineWidth = 1.05 / k; // sub-group seams sit between the dish and family weights
  for (const c of cuisines) { if (!onScreen(c.bb) || px(c) < 70) continue; for (const g of c.groups) { if (!g.subs.length || !isFull(g) || mstate.has(g) || (px(g) < 26 && g !== focusG) || !onScreen(g.bb)) continue; for (const sg of g.subs) ctx.stroke(sg.path); } }
  ctx.lineWidth = 1.3 / k;
  for (const c of cuisines) { if (!onScreen(c.bb) || px(c) < 40) continue; for (const g of c.groups) ctx.stroke(g.path); }
  ctx.lineWidth = 2.2 / k;
  for (const c of cuisines) { if (!onScreen(c.bb)) continue; for (const kc of c.kcs) ctx.stroke(kc.path); }
  ctx.lineWidth = 3.4 / k;
  for (const c of cuisines) if (onScreen(c.bb)) ctx.stroke(c.path);
  ctx.lineWidth = 5.5 / k;
  for (const r of regions) if (onScreen(r.bb)) ctx.stroke(r.path);
  if (focusS && S.mode === 'sub') { ctx.strokeStyle = rgba(C.ink, 0.45); ctx.lineWidth = 1.4 / k; ctx.stroke(focusS.path); }
  if (S.mode === 'dish') { ctx.strokeStyle = C.ink; ctx.lineWidth = 2 / k; ctx.stroke((geom(S.dish) || S.dish).path); const st = S.recipe && nset.has(S.dish) && tileOf(S.recipe); if (st) { ctx.lineWidth = 1.5 / k; ctx.stroke(st.path); } }
  if (hover && hov !== S.dish) {
    const ty = hover.type;
    const shape = ty === 'dish' ? (geom(hov) || (hov.group.more && !isFull(hov.group) ? hov.group.more : hov.group)) : ty === 'recipe' ? (nset.has(hov.dish) ? tileOf(hov) : geom(hov.dish)) : ty === 'region' ? hov : ['group', 'sub', 'course', 'cuisine', 'more'].includes(ty) ? hov : null;
    if (shape) { ctx.strokeStyle = rgba(C.ink, ty === 'region' ? 0.6 : 0.5); ctx.lineWidth = (ty === 'region' ? 2 : 1.2) / k; ctx.stroke(shape.path); }
  }
  if (INTRO && !portalDepth && introTiles(t, k)) more = true; // v43: a first visit, the tiles set in around the rim
  ctx.restore();
  if (lens) for (const d of lit) { // a lit dish too small to see as a cell still gets a mark
    const gd = geom(d); if (!gd || px(gd) >= 7 || !onScreen(gd.bb)) continue;
    const a = sweep(d); if (a <= 0) continue;
    ctx.beginPath(); ctx.arc(T.applyX(gd.lx), T.applyY(gd.ly), 3, 0, 7); ctx.fillStyle = RAMP ? rgba(dishFill(d), a) : rgba(regionColor(d), 0.9 * a); ctx.fill(); ctx.strokeStyle = RAMP ? rgba(C.ink, 0.5 * a) : rgba(C.plate, 0.85 * a); ctx.lineWidth = 1; ctx.stroke(); // a thin ring keeps neighbours apart
  }
  const ia = INTRO && !portalDepth ? introLabelA(t) : 1; if (ia < 1) more = true; // v43: names wait until the tiles are set
  ctx.globalAlpha = SPIN.on ? 0 : ia; if (ia > 0 && !SPIN.on && !portalDepth && k <= k0 * 2.4) drawRim(!calm); ctx.globalAlpha = 1; /* v51: names are hidden while the plate turns */
  if (!portalDepth && lnPaint(t)) more = true; /* v50 */
  if (!portalDepth && tourOn && tourPaint(t)) more = true; // v49: the tour's ink line
  if (!portalDepth && threadsPaint(t, lit)) more = true; // related dishes: hairlines from the selected dish, and markers at the edge for those off screen

  // labels: one level at a time, chosen by rank, sized to their cell, never overlapping
  const cands = [], want = (o, level, prio) => { if (!SPIN.on) cands.push({ o, level, prio }); }; /* v51: no labels while the plate turns */
  for (const c of cuisines) {
    if (!onScreen(c.bb)) continue;
    const r = px(c);
    if (lens) { const n = lensCount.get(c) || 0; if (r >= 12 && r <= take * 1.5) want(c, 'c', (n ? 5000 + n : 900) + 100 - c.rank); continue; }
    if (r < 15 || (r > take && (c === focusC || calm))) continue;
    want(c, 'c', (calm || c === focusC ? 3000 : 1000) + 100 - c.rank);
  }
  // regions that never touch the rim are named inside their wedge
  if ((calm || lens) && k <= k0 * 1.6) for (const rg of regions) if ((!rg.rim || !rg.rimShown) && onScreen(rg.bb)) want(rg, 'R', lens ? 950 : 3200);
  for (const c of cuisines) {
    if (!onScreen(c.bb) || px(c) < open || (focusC && c !== focusC) || lens) continue;
    for (const kc of c.kcs) {
      if (!onScreen(kc.bb)) continue;
      const r = px(kc);
      if (r < 20 || (r > take && (kc === focusK || !focusK)) || (kc === focusK && focusG)) continue; // the course a focused family sits in is named in the breadcrumb, not over the family
      want(kc, 'k', (kc === focusK ? 2000 : 2700) + kc.weight / 1e5);
    }
    for (const kc of c.kcs) {
      if (!onScreen(kc.bb) || px(kc) < open || (focusK && kc !== focusK)) continue;
      for (const g of kc.groups) {
        if (!onScreen(g.bb)) continue;
        const r = px(g);
        if (r < 20 || g === focusG || (r > take && g.dishes.length > 1 && !focusG)) continue; // the focused family is named in the panel; its dishes get the room
        want(g, 'g', (g === focusG ? 2000 : 2500) + 200 - g.rankK);
      }
    }
  }
  for (const sg of subTiles) { // sub-groups: a name in the middle while small, a header along the top once their dishes are named
    const r = px(sg); if (r < 16 || mstate.has(sg.g)) continue;
    if (r >= subTake || sg === focusS) want(sg, 'S', sg === focusS ? 3700 : 3600 + sg.weight / 1e5);
    else want(sg, 's', (focusS ? 2300 : 2600) + sg.weight / 1e5);
  }
  for (const d of pool) {
    if (mstate.has(d.group)) continue;
    const gd = geom(d); if (!gd || !onScreen(gd.bb)) continue;
    const isLit = lit.has(d), r = px(gd);
    if (!isLit && d !== S.dish && r < 13) continue;
    if (isLit && sweep(d) < 0.6) continue;
    if (nset.has(d)) { want(d, 'H', d === S.dish ? 9600 : 4200); continue; }
    want(d, 'd', (d === S.dish ? 9000 : hov === d ? 8000 : isLit ? 4000 : d.group === focusG ? 3500 : 1500) + d.score);
  }
  moreTiles.forEach(g => { if (!mstate.has(g)) want(g, 'm', g === focusG ? 3400 : 1400); });
  cands.sort((a, b) => b.prio - a.prio);
  let budget = ia > 0 ? 80 : 0; ctx.globalAlpha = ia;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const perC = new Map(); // in the lens, names spread across the plate: each cuisine's top member (top two where it has many) gets a try, and no lower one takes its place
  if (lens && !portalDepth && S.lens.type === 'author') cookName(lit); // v80
  if (lens) dotObstacles(lit, d => { const gd = geom(d); if (!gd || !onScreen(gd.bb)) return null; const r = px(gd); return r < 14 ? [T.applyX(gd.lx), T.applyY(gd.ly), r] : null; });
  for (const { o, level } of cands) {
    if (budget <= 0) break;
    ownBox = level === 'd' || level === 'H' ? o : null;
    if (lens && level === 'd' && lit.has(o) && o !== S.dish) { const c = o.cuisine, n = perC.get(c) || 0; if (n >= ((lensCount.get(c) || 0) >= 8 ? 2 : 1)) continue; perC.set(c, n + 1); if (drawLabel(o, level, lit)) budget--; continue; }
    if (drawLabel(o, level, lit)) budget--;
  }
  ownBox = null; ctx.globalAlpha = 1;
  if (!portalDepth && tourOn) tourMarks(); // v49: the tour's numbered stops, above the names
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (PT && PT.sr > 3 && paintPortal(PT)) more = true;
  placeRgo();
  if (more) draw();
}
const RGO = document.getElementById('rgo');
function placeRgo() { // the Open pill sits just under the chosen recipe's tile while the tile is big enough to read
  const r = S.mode === 'dish' && S.recipe, tl = r && !HOME && !GALAXY && !VIEW3D && tileOf(r);
  if (!tl) { RGO.hidden = true; return; }
  const x = T.applyX(tl.lx), y = T.applyY(tl.ly), rr = tl.lr * T.k, top = y + Math.min(rr * 0.5, rr - 18);
  if (rr < 26 || x < 40 || x > W - 40 || top < insetTop + 10 || top > H - insetBottom - 40) { RGO.hidden = true; return; }
  if (RGO.dataset.r !== String(r.i)) { RGO.dataset.r = r.i; RGO.href = r.url; RGO.textContent = `Open on ${r.source} ↗`; RGO.setAttribute('aria-label', `Open ${r.title} on ${r.source} (new tab)`); }
  RGO.style.left = x + 'px'; RGO.style.top = top + 'px'; RGO.hidden = false;
}
const lum = hex => { const n = parseInt(hex.slice(1), 16), f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(n >> 16 & 255) + 0.7152 * f(n >> 8 & 255) + 0.0722 * f(n & 255); };
const hexMix = (a, b, t) => { const x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16); return '#' + [16, 8, 0].map(sh => Math.round(((x >> sh) & 255) * (1 - t) + ((y >> sh) & 255) * t).toString(16).padStart(2, '0')).join(''); };
const hueOwner = new WeakMap(); // tiles with no cuisine of their own (the hatched more-tile) borrow their family's hue
function subInk(o) { // secondary lettering takes its tint from the tile's own hue and still reaches 4.5:1 on the tile
  if (labBg) { const base = labInk ? labInk.ink : C.ink, Lb = lum(labBg); for (let t = 0.5; t >= 0; t -= 0.05) { const c = hexMix(base, C.graphite, t), L = lum(c); if ((Math.max(L, Lb) + 0.05) / (Math.min(L, Lb) + 0.05) >= 4.5) return c; } return base; } // under a lens: measured on the lens's own fill
  const hue = (() => { try { return regionColor(hueOwner.get(o) || o); } catch (e) { return null; } })();
  if (!hue) return C.graphite;
  const a = Math.min(0.9, 0.32 + 0.36 * ((o.score || 50) / 100)), bg = hexMix(C.plate, hue, a), Lb = lum(bg);
  for (let t = 0.5; t >= 0; t -= 0.05) { const c = hexMix(C.ink, hue, t), L = lum(c); if ((Math.max(L, Lb) + 0.05) / (Math.min(L, Lb) + 0.05) >= 4.5) return c; }
  return C.ink;
}
function inkOn(tint) { // pick dark or light lettering for a tile by the tile's real composited color
  if (!tint || !tint.hex) return C.ink;
  const a = tint.a, b = parseInt(C.plate.slice(1), 16), c = parseInt(tint.hex.slice(1), 16), mix = sh => Math.round(((c >> sh) & 255) * a + ((b >> sh) & 255) * (1 - a));
  const hex = '#' + [16, 8, 0].map(sh => mix(sh).toString(16).padStart(2, '0')).join(''), L = lum(hex);
  const dark = lum(C.ink) < 0.2 ? C.ink : C.paper, light = lum(C.ink) < 0.2 ? C.plate : C.ink;
  const cd = (L + 0.05) / (lum(dark) + 0.05), cl = (lum(light) + 0.05) / (L + 0.05), def = lum(C.ink) < 0.2 ? 'dark' : 'light';
  return def === 'dark' ? (cl > cd * 1.2 ? light : dark) : (cd > cl * 1.2 ? dark : light); // keep the theme's ink unless the other is clearly better
}
let labBg = null; // the fill under the label being drawn, under a lens
function swapInk(f) { // a label on a dark lens tile turns its ink over (keeping any dimming)
  if (!labInk) return f; if (f === C.ink) return labInk.ink;
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(f); return m && rgba(C.ink, +m[4]) === f ? rgba(labInk.ink, +m[4]) : f;
}
function halo(text, x, y, fill, w = 2.6) { fill = swapInk(fill); if (labInk && labInk.w) w = Math.max(w, labInk.w); ctx.lineJoin = 'round'; ctx.strokeStyle = labInk ? labInk.halo : rgba(C.plate, 0.78); ctx.lineWidth = w; ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y); }
function spacedWidth(text, sp) { let w = 0; for (const ch of text) w += ctx.measureText(ch).width + sp; return w - sp; }
function spacedDraw(text, x, y, sp, fill) {
  let cx = x - spacedWidth(text, sp) / 2; ctx.textAlign = 'left';
  fill = swapInk(fill);
  for (const ch of text) { const cw = ctx.measureText(ch).width; ctx.lineJoin = 'round'; ctx.strokeStyle = labInk ? labInk.halo : rgba(C.plate, 0.75); ctx.lineWidth = labInk && labInk.w || 2.6; ctx.strokeText(ch, cx, y); ctx.fillStyle = fill; ctx.fillText(ch, cx, y); cx += cw + sp; }
  ctx.textAlign = 'center';
}
const onPlate = b => { const cx = T.applyX(0), cy = T.applyY(0), rr = R * T.k * 0.99; return [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].every(([px_, py_]) => Math.hypot(px_ - cx, py_ - cy) <= rr); }; // a label box wholly on the plate, clear of the rim names
function twoLine(o, x, y, r, title, titleFont, second, size, dim, onTint, split) { // split: the second line continues the title in the same face
  ctx.font = titleFont; const w = ctx.measureText(title).width;
  if (w > r * 2.2) return false;
  let h = size + 4, y1 = y, sw = 0; const ss = split ? size : Math.max(10.5, Math.min(12, size * 0.6)), sf = split ? titleFont : `400 ${ss}px ${FONT.sans}`;
  if (second) { ctx.font = sf; sw = ctx.measureText(second).width; if (sw > r * 2) sw = 0; else { h += ss + 4; y1 = y - (ss + 2) / 2; } }
  const bw = Math.max(w, sw), box = { x: x - bw / 2 - 2, y: y1 - size / 2 - 2, w: bw + 4, h };
  if (o.r && o.poly) { const xs = [box.x - 1, box.x + box.w + 1], ys = [box.y + 1, box.y + box.h - 1]; if (!xs.every(px_ => ys.every(py_ => d3.polygonContains(o.poly, [T.invertX(px_), T.invertY(py_)])))) return false; } // a cook's name never crosses its tile's outline
  if (overlaps(box)) return false;
  ctx.font = titleFont;
  if (onTint) { const ink = inkOn(onTint); ctx.fillStyle = ink; ctx.fillText(title, x, y1); if (sw) { ctx.font = sf; ctx.fillStyle = ink; ctx.fillText(second, x, y1 + size / 2 + ss / 2 + (split ? 1 : 3)); } placed.push(box); return true; }
  halo(title, x, y1, dim ? rgba(C.ink, 0.5) : C.ink);
  if (sw && split) { ctx.font = titleFont; halo(second, x, y1 + size / 2 + ss / 2 + 1, dim ? rgba(C.ink, 0.5) : C.ink); } // a long name continued on a second line
  else if (sw) { ctx.font = `400 ${ss}px ${FONT.sans}`; const si = subInk(o); halo(second, x, y1 + size / 2 + ss / 2 + 3, dim ? rgba(si, 0.6) : si, 1.6); }
  placed.push(box); return true;
}
function familyGlyph(g, x, r, nameBox, dim) { // the family's glyph, centered just above its name; the name wins any contest for room
  const k = glyphKey(g.family); if (!k || r < 64 || !nameBox) return;
  const gs = Math.max(30, Math.min(38, r * 0.32)), top = nameBox.y - 3 - gs * 0.86, box = { x: x - gs * 0.4, y: top + gs * 0.1, w: gs * 0.8, h: gs * 0.78 }; // the art sits inside about 80% of its box
  if (overlaps(box)) return;
  if (![[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].every(([a, b]) => d3.polygonContains(g.poly, [T.invertX(a), T.invertY(b)]))) return; // stays on its own tile
  let ink = labInk ? labInk.ink : hexMix(C.ink, regionColor(g), 0.38);
  const firm = rampOn(); if (firm) ink = C.ink; // under a lens the glyph is lettered like its name: theme ink on a firm halo
  ctx.save(); ctx.translate(x - gs / 2, top); ctx.scale(gs / 48, gs / 48);
  ctx.strokeStyle = dim ? rgba(ink, 0.45) : ink; ctx.lineWidth = 1.35 * 48 / gs; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (firm) { ctx.strokeStyle = rgba(C.plate, 0.9); ctx.lineWidth = 4.2 * 48 / gs; for (const p of glyphPath(k)) ctx.stroke(p); ctx.strokeStyle = dim ? rgba(ink, 0.45) : ink; ctx.lineWidth = 1.35 * 48 / gs; }
  for (const p of glyphPath(k)) ctx.stroke(p);
  ctx.restore(); placed.push(box);
  if (!glyphSeen) { glyphSeen = true; track('Saw family glyphs', { family: g.family.name }); } // once a visit, like the zoom hint
}
function glyphSVG(fam, color, cx, cy, size) { // the family glyph for the panel's specimen: a full-strength stroke in the region hue
  const k = glyphKey(fam); if (!k) return '';
  return `<g transform="translate(${(cx - size / 2).toFixed(1)} ${(cy - size / 2).toFixed(1)}) scale(${(size / 48).toFixed(4)})" fill="none" stroke="${color}" stroke-width="${(1.5 * 48 / size).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round">${GLYPHS.g[k].map(d => `<path d="${d}"/>`).join('')}</g>`;
}
function drawLabel(o, level, lit) { // under a lens, each label picks its ink from the fill it sits on
  const pb = labBg, pi = labInk;
  labBg = colorOn() ? labelBg(o, level) : null; labInk = pickInk(labBg);
  if (rampOn() && (level === 'c' || level === 'g')) { labBg = null; labInk = { ink: C.ink, halo: rgba(C.plate, 0.92), w: 3.6 }; } // a cuisine or family name crosses many colors: it keeps the theme's ink on a firmer halo
  try { return drawLabel0(o, level, lit); } finally { labBg = pb; labInk = pi; }
}
function drawLabel0(o, level, lit) {
  if (level === 'c') {
    const x = T.applyX(o.lx), y = T.applyY(o.ly), r = px(o), size = Math.max(9.5, Math.min(16, r * 0.27)), inLens = S.mode === 'lens';
    const n = inLens ? [...(S.members || [])].filter(d => d.cuisine === o && (!onlyRec || d.recipes.length)).length : 0;
    return cuisineName(o, x, y, r, size, n, S.mode !== 'world' && o !== S.cuisine && !n ? rgba(C.ink, 0.45) : C.ink, n ? r * 3.2 : r * 2.25, inLens ? NAME_SPOTS : NAME_HERE);
  }
  if (level === 'R') {
    const fs = W < 560 ? 8.5 : 10.5, sp = W < 560 ? 1 : 1.6, lh = fs + 4; ctx.font = `600 ${fs}px ${FONT.sans}`;
    const split = n => { const w = n.split(' '), c = Math.ceil(w.length / 2); return [w.slice(0, c).join(' '), w.slice(c).join(' ')]; };
    const forms = [[o.name], RIM_SHORT[o.id] ? [RIM_SHORT[o.id]] : null, o.name.includes(' ') ? split(o.name) : null].filter(Boolean).map(f => f.map(t => t.toUpperCase())); // one line, the short name, then the full name on two lines
    let lines = null, x = 0, y = 0, box = null;
    for (const f of forms) { const w = Math.max(...f.map(t => spacedWidth(t, sp))), h = f.length * lh;
      for (const [fx, fy] of [[0, 0.55], [0, -0.55], [0, 0], [0, 0.85], [0, -0.85], [-0.5, 0.3], [0.5, 0.3], [-0.5, -0.3], [0.5, -0.3]]) { // find a gap between the cuisine names
        const wx = o.lx + fx * o.lr, wy = o.ly + fy * o.lr, hw = (w / 2 + 4) / T.k, hh = h / 2 / T.k;
        const last = f === forms[forms.length - 1] && f.length > 1, need = last ? [[wx, wy], [wx, wy - hh], [wx, wy + hh]] : [[wx, wy], [wx - hw, wy - hh], [wx + hw, wy - hh], [wx - hw, wy + hh], [wx + hw, wy + hh]];
        if (!need.every(q => d3.polygonContains(o.poly, q))) continue; // the whole name inside its region (the two-line form may overhang its sides)
        x = T.applyX(wx); y = T.applyY(wy); const bx = { x: x - w / 2 - 3, y: y - h / 2 - 2, w: w + 6, h: h + 4 };
        if (!overlaps(bx)) { box = bx; lines = f; break; }
      }
      if (box) break; }
    if (!box) return false;
    ctx.textAlign = 'left'; ctx.fillStyle = hover && hover.ref === o ? C.ink : C.graphite;
    lines.forEach((t, i) => { let cx = x - spacedWidth(t, sp) / 2; const ly = y - (lines.length - 1) * lh / 2 + i * lh;
      for (const ch of t) { ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(C.plate, 0.85); ctx.lineWidth = 3; ctx.strokeText(ch, cx, ly); ctx.fillText(ch, cx, ly); cx += ctx.measureText(ch).width + sp; } });
    ctx.textAlign = 'center'; placed.push(box); return true;
  }
  if (level === 'k') {
    const x = T.applyX(o.lx), y = T.applyY(o.ly), r = px(o), size = Math.max(12, Math.min(22, r * 0.2));
    const second = r > 60 ? o.groups.slice(0, 3).map(g => g.family.name).join(' · ') : '';
    const f = `500 ${size}px ${FONT.serif}`, dim = S.kc && S.kc !== o;
    return twoLine(o, x, y, r, o.course.name, f, second, size, dim) || (SHORT[o.course.id] !== o.course.name && twoLine(o, x, y, r, SHORT[o.course.id], f, '', size, dim));
  }
  if (level === 'g') {
    const x = T.applyX(o.lx), y = T.applyY(o.ly), r = px(o), size = Math.max(11, Math.min(21, r * 0.25));
    const second = r > 62 ? o.dishes.slice(0, 2).map(d => d.name).join(' · ') : '';
    const ok = twoLine(o, x, y, r, o.family.name, `italic 400 ${size}px ${FONT.serif}`, second, size, S.group && S.group !== o);
    if (ok && VIEW === 'plate') familyGlyph(o, x, r, placed[placed.length - 1], S.group && S.group !== o);
    return ok;
  }
  if (level === 's') { // a sub-group while small: its name, and its top dishes once there is room
    const x = T.applyX(o.lx), y = T.applyY(o.ly), r = px(o), size = Math.max(11, Math.min(18, r * 0.24));
    const second = r > 58 ? o.dishes.slice(0, 2).map(d => d.name).join(' · ') : '';
    return twoLine(o, x, y, r, o.name, `500 ${size}px ${FONT.serif}`, second, size, !!(S.sub && S.sub !== o)) || (second && twoLine(o, x, y, r, o.name, `500 ${size}px ${FONT.serif}`, '', size, !!(S.sub && S.sub !== o)));
  }
  if (level === 'S') { // a big sub-group: its name along the top of the visible part, above its named dishes
    const size = 14; ctx.font = `500 ${size}px ${FONT.serif}`;
    const w = ctx.measureText(o.name).width;
    for (const off of [16, 26, 38, 52, 68]) {
      const yw = Math.max(o.bb[1], T.invertY(insetTop + 8)) + off / T.k, span = rowSpan(o.poly, yw); if (!span) continue;
      const x0 = T.applyX(span[0]), x1 = T.applyX(span[1]); if (x1 - x0 < w + 36) continue;
      const x = (x0 + x1) / 2, y = T.applyY(yw), box = { x: x - w / 2 - 3, y: y - size / 2 - 2, w: w + 6, h: size + 4 };
      if (![[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].every(([a, b]) => d3.polygonContains(o.poly, [T.invertX(a), T.invertY(b)]))) continue; // the header never crosses the sub-group's outline
      if (overlaps(box)) continue;
      halo(o.name, x, y, S.sub && S.sub !== o ? rgba(C.ink, 0.55) : C.ink, 3.2); placed.push(box); return true;
    }
    return false;
  }
  if (level === 'm') {
    const m = o.more, x = T.applyX(m.lx), y = T.applyY(m.ly), r = px(m), size = Math.max(11, Math.min(15, r * 0.26));
    if (r < 14) return false;
    hueOwner.set(m, o);
    return twoLine(m, x, y, r, `+${o.dishes.length - TOP} dishes`, `600 ${size}px ${FONT.sans}`, '', size, S.group && S.group !== o);
  }
  if (level === 'r') {
    const x = T.applyX(o.lx), y = T.applyY(o.ly), r = o.lr * T.k, size = Math.max(10.5, Math.min(15, r * 0.23)), on = S.recipe === o.r;
    const a = o.r.author, src = o.r.source, person = !a.includes(src) && !src.includes(a), last = a.split(/\s+/).pop();
    const f = `${on ? 600 : 500} ${size}px ${FONT.sans}`, rr = o.r.dish === S.dish ? r * 1.05 : r, srcShown = r > 30 && !a.includes(src) && !src.includes(a) ? src : '';
    const sel = o.r.dish === S.dish, idx = recipeTiles(o.r.dish).indexOf(o), tint = colorOn() ? { hex: labelBg(o.r.dish, 'd'), a: 1 } : { hex: regionColor(o.r.dish), a: sel ? Math.min(1, 0.72 + (S.recipe === o.r ? 0.45 : idx % 2 ? 0.1 : 0)) : 0.3 + (idx % 2 ? 0.1 : 0) };
    const spots = [[0, 0], [0, 0.4], [0, -0.3], [0.25, 0.15], [-0.25, 0.15], [0, 0.75]].map(([fx, fy]) => [x + fx * r, y + fy * r]); // the centroid first, then nearby spots with more room
    const fits = (text, sub, sz, split) => { const ff = `${on ? 600 : 500} ${sz}px ${FONT.sans}`; for (const [sx, sy] of spots) if (twoLine(o, sx, sy, rr * 1.15, text, ff, sub, sz, false, tint, split)) return true; return false; };
    const words = a.split(/\s+/), cut = Math.ceil(words.length / 2), l1 = words.slice(0, cut).join(' '), l2 = words.slice(cut).join(' ');
    const small = Math.max(9.5, size * 0.86);
    return fits(a, srcShown, size) || fits(a, '', size) || fits(a, '', small) || (words.length > 1 && (fits(l1, l2, size, true) || fits(l1, l2, small, true))) || (person && last !== a && (fits(last, '', size) || fits(last, '', small)));
  }
  if (level === 'H') { // a dish showing its recipes: name along the top, then each cook in their tile
    const ok = drawLabel(o, 'h', lit);
    if (!ok && o !== S.dish) return drawLabel(o, 'd', lit);
    if (reduceMotion || now() - (splitAt.get(o) || 0) > 200) {
      const tiles = [...recipeTiles(o)].sort((a, b) => (S.recipe === b.r) - (S.recipe === a.r) || ((hover && hover.ref === b.r) - (hover && hover.ref === a.r)));
      for (const tl of tiles) drawLabel(tl, 'r', lit);
    }
    return true;
  }
  if (level === 'h') { // the dish's name sits along the top of its cell while its recipes fill the rest
    const gd = geom(o), size = 15; ctx.font = `italic 500 ${size}px ${FONT.serif}`;
    const w = ctx.measureText(o.name).width;
    for (const off of [18, 30, 44]) {
      const yw = Math.max(gd.bb[1], T.invertY(insetTop + 8)) + off / T.k, span = rowSpan(gd.poly, yw); if (!span) continue; // top of the visible part of the cell
      const x0 = T.applyX(span[0]), x1 = T.applyX(span[1]); if (x1 - x0 < w + 20) continue;
      const x = (x0 + x1) / 2, y = T.applyY(yw), box = { x: x - w / 2 - 3, y: y - size / 2 - 2, w: w + 6, h: size + 4 };
      if (overlaps(box)) continue;
      halo(o.name, x, y, C.ink, 3.2); placed.push(box); return true;
    }
    return false;
  }
  const isLit = lit.has(o), sel = o === S.dish, gd = geom(o) || o;
  const r = px(gd), x0 = T.applyX(gd.lx), lensOff = isLit && S.mode === 'lens' ? (r < 14 ? Math.max(11, r + 7) : r * 0.6 + 8) : 0, lensBig = r >= 14; // lit cells keep their dots visible: the name goes on them only when the cell is big, else below or above
  let size = Math.max(10, Math.min(17, r * 0.3));
  if ((isLit || sel) && r < 40) size = 11.5;
  const font = `${sel ? 600 : 500} ${size}px ${FONT.sans}`; ctx.font = font;
  let lines = [o.name];
  if (ctx.measureText(o.name).width > r * 2.3 && !isLit && !sel) {
    const parts = o.name.split(' ');
    if (parts.length < 2 || r < 22) return false;
    const mid = Math.ceil(parts.length / 2); lines = [parts.slice(0, mid).join(' '), parts.slice(mid).join(' ')];
    if (!lines.every(l => ctx.measureText(l).width <= r * 2.1)) return false;
  }
  const lh = size * 1.12, ss = 11, has = o.recipes.length > 0, dotW = has ? 9 : 0; let w = Math.max(...lines.map(l => ctx.measureText(l).width)), by = '';
  if (o.recipes.length === 1 && lines.length === 1 && r >= 44) {
    ctx.font = `400 ${ss}px ${FONT.sans}`; const bw = ctx.measureText(o.recipes[0].author).width;
    if (bw <= r * 2) { by = o.recipes[0].author; w = Math.max(w, bw); }
    ctx.font = font;
  }
  const extra = by ? ss + 3 : 0, bh = lines.length * lh + extra;
  let x = x0, y = 0, top = 0, box = null; const side = w / 2 + Math.min(r, 14) + 6;
  const spots = lensOff ? [...(lensBig ? [[0, 0]] : []), [0, lensOff], [0, -lensOff], [side, 0], [-side, 0], [side * 0.75, lensOff], [-side * 0.75, lensOff], [side * 0.75, -lensOff], [-side * 0.75, -lensOff], [0, lensOff * 1.9], [0, -lensOff * 1.9], [side * 0.75, lensOff * 1.9], [-side * 0.75, -lensOff * 1.9], [side * 0.75, -lensOff * 1.9], [-side * 0.75, lensOff * 1.9]] : [[0, 0]]; // in the lens: on, below, above, right, left, the diagonals, then a step further out
  for (const [dx, off] of spots) { x = x0 + dx; y = T.applyY(gd.ly) + off; top = y - bh / 2; box = { x: x - w / 2 - 2, y: top - 1, w: w + 4 + dotW, h: bh + 2 }; if (lensOff && !onPlate(box)) { box = null; continue; } const pad = lensOff ? 3 : 0; if (sel || !overlaps({ x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 })) break; box = null; }
  if (!box) return false;
  const fill = (S.mode === 'dish' && !sel && !isLit && o.group !== S.group) ? rgba(C.ink, 0.45) : C.ink;
  lines.forEach((l, i) => halo(l, x, top + lh / 2 + i * lh, fill, isLit || sel ? 3.6 : 2.6));
  if (has) { // the dot: this dish has recipes from named cooks
    const lw = ctx.measureText(lines[lines.length - 1]).width;
    ctx.beginPath(); ctx.arc(x + lw / 2 + 6, top + lh / 2 + (lines.length - 1) * lh, 2.6, 0, 7); ctx.fillStyle = labInk ? labInk.halo : rgba(C.plate, 0.8); ctx.fill();
    ctx.beginPath(); ctx.arc(x + lw / 2 + 6, top + lh / 2 + (lines.length - 1) * lh, 2.1, 0, 7); ctx.fillStyle = swapInk(fill); ctx.fill();
  }
  if (by) { ctx.font = `400 ${ss}px ${FONT.sans}`; const si = subInk(o); halo(by, x, top + lines.length * lh + ss / 2 + 2, fill === C.ink ? si : rgba(si, 0.6), 1.6); }
  placed.push(box); return true;
}

/* ---------------- the tiled globe ----------------
   The same hierarchy on a sphere. Every cuisine is a tile, near its real place and sized by popularity, and the tiles cover the whole globe.
   Each tile's courses, families and dishes are the round plate layout stretched to fill the tile: a point at a fraction f of the plate's
   radius, in some direction, lands at the same fraction of the tile's own reach in that direction. Spin it, and click a cuisine to go in. */
let VIEW3D = false, GEO = false, PJ = null, s30 = 1, g3fly = 0;
const G3 = { lon: 10, lat: 22, s: 1 }; // the point at the center of the view, and the scale in px per radian
const D2R = Math.PI / 180, GRAT = d3.geoGraticule10();
let GL = null, glLoading = null;
const loadGlobe = () => glLoading || (glLoading = loadJSON('globe', 'globe.json').then(j => { GL = j; }));
function buildGeo() { // plate-local cells (x east, y south, radius 1000) to lon/lat on each cuisine's plate
  if (GEO) return; GEO = true;
  const dest = (c, az, r) => { // the point r radians from the tile's centre, heading az (clockwise from north)
    const la1 = c.g3.c[1] * D2R, lo1 = c.g3.c[0] * D2R;
    const la2 = Math.asin(Math.sin(la1) * Math.cos(r) + Math.cos(la1) * Math.sin(r) * Math.cos(az));
    const lo2 = lo1 + Math.atan2(Math.sin(az) * Math.sin(r) * Math.cos(la1), Math.cos(r) - Math.sin(la1) * Math.sin(la2));
    return [lo2 / D2R, la2 / D2R];
  };
  cuisines.forEach((c, i) => {
    if (!GL.t) { const [lat, lon, rho] = GL.c[i]; c.g3 = { c: [lon, lat], rr: rho * D2R, R: rho * D2R, rho: rho * D2R * 0.94, f: d3.geoCircle().center([lon, lat]).radius(rho).precision(2)() }; return; }
    const [lat, lon, rr] = GL.t[i], rh = rr.map(v => v / 100 * D2R), n = rh.length, mean = rh.reduce((a, b) => a + b, 0) / n;
    const rs = rh.map((_, j) => { let a = 0, w = 0; for (let k = -12; k <= 12; k++) { const q = Math.cos(k / 12 * Math.PI / 2); a += rh[(j + k + n) % n] * q; w += q; } return a / w; }); // the reach, smoothed: the middle of the tile warps gently, only its edge follows every corner
    c.g3 = { c: [lon, lat], rh, rs, rr: mean, R: Math.max(...rh), rho: (Math.min(...rh) + mean) / 2 * 0.86 };
    const ring = rh.map((r, j) => dest(c, j / n * 2 * Math.PI, r)); ring.push(ring[0]);
    c.g3.f = { type: 'Polygon', coordinates: [ring] }; if (d3.geoArea(c.g3.f) > 2 * Math.PI) ring.reverse();
  });
  const toLL = (c, x, y) => {
    const az = Math.atan2(x, -y), f = Math.hypot(x, y) / 1000;
    if (!c.g3.rh) return dest(c, az, f * c.g3.rr);
    const hard = reach(c, az), soft = reach(c, az, true), u = Math.max(0, Math.min(1, (f - 0.5) / 0.5)), e = u * u * (3 - 2 * u);
    return dest(c, az, f * (soft + (hard - soft) * e));
  };
  const feat = (c, [poly, lx, ly, lr], fine) => {
    const ring = []; let x = 0, y = 0, px_ = null;
    for (let i = 0; i < poly.length; i += 2) {
      x += poly[i]; y += poly[i + 1]; const X = x / 10, Y = y / 10;
      if (fine && px_) { const n = Math.floor(Math.hypot(X - px_[0], Y - px_[1]) / 30); for (let k = 1; k <= n; k++) ring.push(toLL(c, px_[0] + (X - px_[0]) * k / (n + 1), px_[1] + (Y - px_[1]) * k / (n + 1))); } // long edges follow the tile's warp, not a straight great circle
      ring.push(toLL(c, X, Y)); px_ = [X, Y];
    }
    ring.push(ring[0]);
    const f = { type: 'Polygon', coordinates: [ring] }; if (d3.geoArea(f) > 2 * Math.PI) ring.reverse(); // d3 wants the small side
    const ctr = toLL(c, lx / 10, ly / 10); let R = 0; for (const p of ring) R = Math.max(R, d3.geoDistance(ctr, p));
    return { f, c: ctr, rho: lr / 10 / 1000 * reach(c, Math.atan2(lx, -ly)) * (c.g3.rh ? 0.9 : 1), R };
  };
  kcs.forEach((k, i) => { k.g3 = feat(k.cuisine, GL.k[i], true); });
  groups.forEach((g, i) => { g.g3 = feat(g.cuisine, GL.g[i][0], true); g.subs.forEach((s, j) => { s.g3 = feat(g.cuisine, GL.g[i][1][j]); }); });
  dishes.forEach((d, i) => { d.g3 = feat(d.cuisine, GL.d[i]); });
}
function reach(c, az, soft) { // how far the tile reaches from its centre in direction az, in radians
  const rh = soft ? c.g3.rs : c.g3.rh; if (!rh) return c.g3.rr;
  const n = rh.length, f = ((az / (2 * Math.PI)) % 1 + 1) % 1 * n, i = Math.floor(f), t = f - i;
  return rh[i % n] * (1 - t) + rh[(i + 1) % n] * t;
}
function bearing([lo1, la1], [lo2, la2]) { const a = la1 * D2R, b = la2 * D2R, dl = (lo2 - lo1) * D2R; return Math.atan2(Math.sin(dl) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl)); }
const cuisineAt3 = ll => cuisines.find(c => { const d = d3.geoDistance(ll, c.g3.c); return d <= c.g3.R && d <= reach(c, bearing(c.g3.c, ll)); });
const gcenter = () => [W / 2, insetTop + (H - insetTop - insetBottom) / 2];
function gproj(v = G3) { const [cx, cy] = gcenter(); return d3.geoOrthographic().rotate([-v.lon, -v.lat]).scale(v.s).translate([cx, cy]).clipAngle(90).precision(0.4); }
const gdist = o => d3.geoDistance(o.g3.c, [G3.lon, G3.lat]);
const px3 = o => { const d = gdist(o); return d >= Math.PI / 2 ? 0 : o.g3.rho * G3.s * Math.sqrt(Math.cos(d)); }; // foreshortened toward the rim
const vis3 = o => gdist(o) < Math.PI / 2 + o.g3.R;
function resize3() { s30 = Math.min(W - 40, H - insetTop - insetBottom - 40) / 2 * 0.94; }
function target3d(s = S) {
  const vh = Math.min(W, H - insetTop - insetBottom), fit = (o, f = 0.44) => ({ lon: o.g3.c[0], lat: o.g3.c[1], s: Math.max(s30, vh * f / Math.max(1e-4, Math.sin(o.g3.R))) });
  if (s.mode === 'cuisine') return fit(s.cuisine, 0.46);
  if (s.mode === 'course') return fit(s.kc);
  if (s.mode === 'group') return fit(s.group);
  if (s.mode === 'sub') return fit(s.sub, 0.42);
  if (s.mode === 'dish') { const t = fit(s.dish.sub || s.group, 0.42), d = s.dish; return { lon: d.g3.c[0], lat: d.g3.c[1], s: Math.max(t.s, Math.min(t.s * 2.6, 70 / Math.max(1e-5, d.g3.rho))) }; }
  if (s.mode === 'lens' && s.members && s.members.size) { // the members' average direction, globe-sized
    let x = 0, y = 0, z = 0; for (const d of s.members) { const [lo, la] = d.g3.c, a = la * D2R, b = lo * D2R; x += Math.cos(a) * Math.cos(b); y += Math.cos(a) * Math.sin(b); z += Math.sin(a); }
    return { lon: Math.atan2(y, x) / D2R, lat: Math.atan2(z, Math.hypot(x, y)) / D2R, s: s30 };
  }
  return { lon: G3.lon, lat: Math.max(-35, Math.min(45, G3.lat)), s: s30 };
}
function fly3d(to = target3d(), then) {
  cancelAnimationFrame(g3fly); clearTimeout(settleTimer);
  const from = { ...G3 }, ip = d3.geoInterpolate([from.lon, from.lat], [to.lon, to.lat]), ang = d3.geoDistance([from.lon, from.lat], [to.lon, to.lat]);
  const dip = Math.min(0.7, ang / Math.PI * 1.6) * Math.max(0, 1 - s30 / Math.max(from.s, to.s) * 0.2), ms = reduceMotion ? 0 : Math.max(480, Math.min(950, 420 + ang * 400 + Math.abs(Math.log(to.s / from.s)) * 90));
  lastFlyMs = ms; const t0 = now();
  const step = () => {
    const u = ms ? Math.min(1, (now() - t0) / ms) : 1, e = easeEmph(u), [lon, lat] = ip(e);
    G3.lon = lon; G3.lat = lat; G3.s = Math.exp(Math.log(from.s) + (Math.log(to.s) - Math.log(from.s)) * e) * (1 - dip * Math.sin(Math.PI * e)); // long trips pull back a little mid-flight
    draw(); if (u < 1) g3fly = requestAnimationFrame(step); else if (then) then();
  };
  step();
}
/* drag spins the globe, wheel and pinch change its scale; d3.zoom still reads the gestures */
let lastZT = d3.zoomIdentity;
function globeGesture(e) {
  const t = e.transform, se = e.sourceEvent;
  if (se) {
    cancelAnimationFrame(g3fly);
    const dk = t.k / lastZT.k;
    if (Math.abs(dk - 1) > 1e-6) G3.s = Math.max(s30 * 0.8, Math.min(s30 * 900, G3.s * dk));
    else { G3.lon -= (t.x - lastZT.x) / G3.s / D2R; G3.lat = Math.max(-85, Math.min(85, G3.lat + (t.y - lastZT.y) / G3.s / D2R)); }
    hideHint(); hideTip();
  }
  lastZT = t; draw();
}
function settle3d() {
  const vh = Math.min(W, H - insetTop - insetBottom), at = [G3.lon, G3.lat], inG = o => o && o.g3 && d3.geoContains(o.g3.f, at);
  const big = (o, f) => o.g3.rho * G3.s >= f * vh;
  const cur = S.mode === 'dish' ? S.dish : S.mode === 'sub' ? S.sub : S.mode === 'group' ? S.group : S.mode === 'course' ? S.kc : S.mode === 'cuisine' ? S.cuisine : null;
  const chain = [], c = cuisineAt3(at);
  if (c) { chain.push(['cuisine', c]); const kc = c.kcs.find(inG);
    if (kc) { chain.push(['course', kc]); const g = kc.groups.find(inG);
      if (g) { chain.push(['group', g]); const sg = g.subs.find(inG); if (sg) chain.push(['sub', sg]);
        const d = (sg ? sg.dishes : g.dishes).find(inG); if (d) chain.push(['dish', d]); } } }
  let next = null;
  for (const [mode, ref] of chain) { if (big(ref, 0.16) || (ref === cur && big(ref, 0.1))) next = [mode, ref]; else break; }
  const target = next ? { mode: next[0], [{ cuisine: 'cuisine', course: 'kc', group: 'group', sub: 'sub', dish: 'dish' }[next[0]]]: next[1] } : { mode: 'world' };
  const same = target.mode === S.mode && (target.mode === 'world' || target.cuisine === S.cuisine && !target.kc || target.kc === S.kc && !target.group || target.group === S.group && !target.dish && !target.sub || target.sub === S.sub && !target.dish || target.dish === S.dish);
  if (same || S.mode === 'lens') return;
  setState(target, { camera: false, history: 'replace', auto: true });
}
function pick3d(mx, my) {
  if (!PJ) return null;
  const ll = PJ.invert([mx, my]); if (!ll || isNaN(ll[0]) || d3.geoDistance(ll, [G3.lon, G3.lat]) > Math.PI / 2) return null;
  const inG = o => o && o.g3 && d3.geoContains(o.g3.f, ll);
  if (S.mode === 'lens' || S.mode === 'dish' || onlyRec) { // lit dishes are clickable wherever they are
    const lit = S.mode === 'lens' ? S.members : S.mode === 'dish' ? new Set([...S.dish.related.map(r => r.dish), ...(S.recipe ? S.recipe.who.recipes.map(r => r.dish) : [])]) : new Set();
    if (onlyRec) withRecipes.forEach(d => lit.add(d));
    for (const d of lit) if (d !== S.dish && px3(d) > 3 && inG(d)) return { type: 'dish', ref: d };
  }
  const c = cuisineAt3(ll); if (!c) return null;
  const kc = c.kcs.find(inG), g = kc && kc.groups.find(inG), sg = g && g.subs.length ? g.subs.find(inG) : null, d = g && (sg ? sg.dishes : g.dishes).find(inG);
  const chain = [{ type: 'cuisine', ref: c }];
  if (kc) chain.push({ type: 'course', ref: kc }); if (g) chain.push({ type: 'group', ref: g }); if (sg) chain.push({ type: 'sub', ref: sg }); if (d) chain.push({ type: 'dish', ref: d });
  return chooseFromChain(chain, h => px3(h.ref) >= 8, () => ({ type: 'dish', ref: S.dish, here: true }));
}

function paint3d() {
  queued = false;
  const t = now(); let more = false;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  placed = blocked.slice();
  PJ = gproj(); const gp = d3.geoPath(PJ, ctx), [cx, cy] = gcenter(), gr = G3.s;
  const fillF = (f, style) => { ctx.beginPath(); gp(f); ctx.fillStyle = style; ctx.fill(); };
  const strokeF = (f, style, w) => { ctx.beginPath(); gp(f); ctx.strokeStyle = style; ctx.lineWidth = w; ctx.stroke(); };
  // the sphere is the tablecloth the plates sit on
  const tiled = !!GL.t, cloth = tiled ? C.plate : hexMix(C.paper, C.rule, 0.6);
  ctx.beginPath(); gp({ type: 'Sphere' }); ctx.fillStyle = cloth; ctx.fill();
  ctx.beginPath(); gp(GRAT); ctx.strokeStyle = rgba(C.graphite, 0.09); ctx.lineWidth = 0.7; ctx.stroke();

  const lens = S.mode === 'lens' && S.members.size ? S.members : null, calm = S.mode === 'world' || (S.mode === 'lens' && !lens);
  const focusC = calm || lens ? null : S.cuisine, focusK = S.kc, focusG = S.group, focusS = S.sub, hov = hover && hover.ref;
  const lit = new Set();
  if (lens) lens.forEach(d => { if (!onlyRec || d.recipes.length) lit.add(d); }); else if (onlyRec) withRecipes.forEach(d => lit.add(d));
  if (S.mode === 'dish') { S.dish.related.forEach(r => lit.add(r.dish)); if (S.recipe) S.recipe.who.recipes.forEach(r => lit.add(r.dish)); lit.delete(S.dish); }
  const take = 200 * TH, open = 150 * TH, subTake = 110 * TH;
  const plates = cuisines.filter(vis3);
  // each plate: a soft shadow, the glaze, then its region's wash
  if (!tiled) for (const c of plates) { ctx.save(); ctx.translate(1.5, 2.5); fillF(c.g3.f, rgba(C.ink, 0.07)); ctx.restore(); }
  for (const c of plates) {
    fillF(c.g3.f, C.plate);
    if (c !== focusC) { const base = calm ? C.wash : C.wash * 0.38; fillF(c.g3.f, rgba(regionColor(c), hov === c || (hover && hover.type === 'region' && hov === c.region) ? base + 0.12 : base)); }
  }
  const pool = new Set(), subTiles = [];
  for (const c of plates) {
    const pc = px3(c); if (pc < (tiled && c !== focusC ? 150 : 40)) continue; // whole tiles read as tiles; their insides show once you get closer
    const inFocus = !focusC || c === focusC;
    for (const kc of c.kcs) {
      if (!vis3(kc)) continue;
      if (c === focusC && kc !== focusK) fillF(kc.g3.f, rgba(regionColor(kc), (focusK ? C.wash * 0.5 : C.wash) + (hov === kc ? 0.12 : 0)));
      if (px3(kc) < (tiled && c !== focusC ? 120 : 40) || !inFocus) continue;
      for (const g of kc.groups) {
        if (!vis3(g)) continue;
        const pg = px3(g);
        if (kc === focusK && g !== focusG) { const n = focusK.groups.length, rk = 1 - (g.rankK - 1) / Math.max(1, n - 1); fillF(g.g3.f, rgba(regionColor(g), (focusG ? 0.1 : 0.13 + 0.22 * rk) + (hov === g ? 0.12 : 0))); }
        if (pg < 40) continue;
        const col = regionColor(g), alphaOf = d => { if (g !== focusG) return 0.03 + 0.12 * d.score / 100 + (hov === d ? 0.12 : 0); let a = 0.12 + 0.36 * (d.score / 100); if (focusS && d.sub !== focusS) a *= 0.45; if (hov === d) a += 0.14; if (S.dish === d) a = 0.72; return a; };
        if (g === focusG || pg > 70) for (const d of g.dishes) if (vis3(d)) fillF(d.g3.f, rgba(col, alphaOf(d)));
        if ((pg > take && !focusG && (!focusK || g.kc === focusK)) || g === focusG) { // the same families as the flat view name their dishes
          if (g.subs.length) for (const sg of g.subs) { if (!vis3(sg)) continue; subTiles.push(sg); if (px3(sg) >= subTake || sg === focusS) sg.dishes.forEach(d => pool.add(d)); }
          else g.dishes.forEach(d => pool.add(d));
        }
        if (pg > 26) { ctx.beginPath(); for (const d of g.dishes) if (vis3(d)) gp(d.g3.f); ctx.strokeStyle = C.plate; ctx.lineWidth = 0.8; ctx.stroke();
          if (g.subs.length) { ctx.beginPath(); for (const sg of g.subs) gp(sg.g3.f); ctx.lineWidth = 1.05; ctx.stroke(); } }
      }
      ctx.beginPath(); for (const g of kc.groups) if (vis3(g)) gp(g.g3.f); ctx.strokeStyle = C.plate; ctx.lineWidth = 1.3; ctx.stroke();
    }
    ctx.beginPath(); for (const kc of c.kcs) gp(kc.g3.f); ctx.strokeStyle = C.plate; ctx.lineWidth = 2.2; ctx.stroke();
  }
  if (onlyRec && !lens) for (const c of plates) fillF(c.g3.f, rgba(C.plate, 0.55));
  for (const d of lit) if (vis3(d)) fillF(d.g3.f, rgba(regionColor(d), hov === d ? 0.85 : S.mode === 'dish' && !onlyRec ? 0.5 : 0.65));
  if (tiled) { ctx.beginPath(); for (const c of plates) gp(c.g3.f); ctx.strokeStyle = C.plate; ctx.lineWidth = 4.2; ctx.lineJoin = 'round'; ctx.stroke(); } // grout between the tiles, as on the flat plate
  else for (const c of plates) strokeF(c.g3.f, rgba(C.ink, 0.16), 1); // the rim of each plate
  // light and depth: brighter toward the light, darker toward the edge of the globe
  const dark = lum(C.paper) < 0.2, gl = ctx.createRadialGradient(cx - gr * 0.35, cy - gr * 0.4, gr * 0.05, cx, cy, gr);
  gl.addColorStop(0, `rgba(255,255,255,${dark ? 0.05 : 0.16})`); gl.addColorStop(0.55, 'rgba(255,255,255,0)'); gl.addColorStop(0.86, `rgba(0,0,0,${dark ? 0.12 : 0.05})`); gl.addColorStop(1, `rgba(0,0,0,${dark ? 0.38 : 0.2})`);
  ctx.beginPath(); gp({ type: 'Sphere' }); ctx.fillStyle = gl; ctx.fill(); ctx.strokeStyle = rgba(C.ink, 0.18); ctx.lineWidth = 1; ctx.stroke();
  if (focusS && S.mode === 'sub') strokeF(focusS.g3.f, rgba(C.ink, 0.45), 1.4);
  if (S.mode === 'dish') {
    strokeF(S.dish.g3.f, C.ink, 2);
    const a = reduceMotion ? 1 : easeOut((t - threadT0) / 320); if (a < 1) more = true;
    if (a > 0) for (const it of threadItems()) { // relatives: great-circle arcs across the globe
      ctx.setLineDash(DASH[it.kind] || []); strokeF({ type: 'LineString', coordinates: [S.dish.g3.c, it.dish.g3.c] }, rgba(C.ink, (threadHot === it.dish ? 0.8 : 0.42) * a), threadHot === it.dish ? 1.6 : 1.1);
    }
    ctx.setLineDash([]);
  }
  if (hover && hov && hov.g3 && hov !== S.dish) strokeF(hov.g3.f, rgba(C.ink, hover.type === 'cuisine' ? 0.4 : 0.5), 1.2);
  if (lens) for (const d of lit) { const pd = px3(d); if (pd >= 7 || !pd) continue; const p = PJ(d.g3.c); if (!p) continue; ctx.beginPath(); ctx.arc(p[0], p[1], 2.8, 0, 7); ctx.fillStyle = rgba(regionColor(d), 0.9); ctx.fill(); ctx.strokeStyle = rgba(C.plate, 0.85); ctx.lineWidth = 1; ctx.stroke(); }

  // labels, by rank, sized to their cell, never overlapping
  const cands = [], want = (o, level, prio) => { if (!SPIN.on) cands.push({ o, level, prio }); }; /* v51: no labels while the plate turns */
  const lensN = new Map(); if (lens) for (const d of lit) lensN.set(d.cuisine, (lensN.get(d.cuisine) || 0) + 1);
  for (const c of plates) { const r = px3(c); if (r < (W < 560 ? 9 : 11)) continue; if (lens || r <= take || (c !== focusC && !calm && r <= take * 1.6)) want(c, 'c', (lens ? (lensN.get(c) ? 5000 + lensN.get(c) : 900) : calm ? 3000 : 1000) + 100 - c.rank); }
  for (const c of plates) {
    if (px3(c) < open || (focusC && c !== focusC) || lens) continue;
    for (const kc of c.kcs) { const r = px3(kc); if (r >= 20 && r <= take && !(kc === focusK && focusG)) want(kc, 'k', 2700 + kc.weight / 1e5);
      if (r < open || (focusK && kc !== focusK)) continue;
      for (const g of kc.groups) { const rg = px3(g); if (rg >= 20 && g !== focusG && !(rg > take && g.dishes.length > 1 && !focusG)) want(g, 'g', (g === focusG ? 2000 : 2500) + 200 - g.rankK); } }
  }
  for (const sg of subTiles) { // as on the flat plate: a name in the middle while small, a header along the top once its dishes are named
    const r = px3(sg); if (r < 16) continue;
    if (r >= subTake || sg === focusS) want(sg, 'S', sg === focusS ? 3700 : 3600 + sg.weight / 1e5); else want(sg, 's', (focusS ? 2300 : 2600) + sg.weight / 1e5);
  }
  lit.forEach(d => pool.add(d)); if (S.dish) pool.add(S.dish);
  for (const d of pool) { if (!vis3(d)) continue; const r = px3(d), isLit = lit.has(d); if (!isLit && d !== S.dish && r < 13) continue; want(d, 'd', (d === S.dish ? 9000 : hov === d ? 8000 : isLit ? 4000 : d.group === focusG ? 3500 : 1500) + d.score); }
  cands.sort((a, b) => b.prio - a.prio);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  let budget = 90;
  if (lens) dotObstacles(lit, d => { if (!vis3(d)) return null; const r = px3(d); if (r >= 14) return null; const p = PJ(d.g3.c); return p ? [p[0], p[1], r] : null; });
  const perC = new Map(), onGlobe = b => [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].every(([a, c]) => Math.hypot(a - cx, c - cy) <= gr * 0.98);
  for (const { o, level } of cands) {
    if (budget <= 0) break;
    ownBox = level === 'd' ? o : null;
    if (lens && level === 'd' && lit.has(o) && o !== S.dish) { // as on the flat plate: each cuisine's top member (top two where it has many) gets a try
      const c = o.cuisine, k = perC.get(c) || 0; if (k >= ((lensN.get(c) || 0) >= 8 ? 2 : 1)) continue; perC.set(c, k + 1);
    }
    const p = PJ(o.g3.c); if (!p) continue;
    const [x, y] = p, r = px3(o); let ok = false;
    if (level === 'c') {
      const size = Math.max(W < 560 ? 7.5 : 8.5, Math.min(16, r * 0.27)), n = lens ? [...lens].filter(d => d.cuisine === o && (!onlyRec || d.recipes.length)).length : 0;
      // a name may run a little past its plate onto the cloth; a long one breaks onto two lines
      ok = cuisineName(o, x, y, r, size, n, S.mode !== 'world' && o !== S.cuisine && !n ? rgba(C.ink, 0.5) : C.ink, n ? r * 3.4 : r * 2.9, lens ? NAME_SPOTS : NAME_HERE);
    } else if (level === 'k') {
      const size = Math.max(12, Math.min(22, r * 0.2)), dim = S.kc && S.kc !== o;
      ok = twoLine(o, x, y, r, o.course.name, `500 ${size}px ${FONT.serif}`, '', size, dim) || twoLine(o, x, y, r, SHORT[o.course.id], `500 ${size}px ${FONT.serif}`, '', size, dim);
    } else if (level === 'g') {
      const size = Math.max(11, Math.min(21, r * 0.25)); ok = twoLine(o, x, y, r, o.family.name, `italic 400 ${size}px ${FONT.serif}`, r > 62 ? o.dishes.slice(0, 2).map(d => d.name).join(' · ') : '', size, S.group && S.group !== o) || twoLine(o, x, y, r, o.family.name, `italic 400 ${size}px ${FONT.serif}`, '', size, S.group && S.group !== o);
    } else if (level === 'S') {
      const size = 14; ctx.font = `500 ${size}px ${FONT.serif}`; const w = ctx.measureText(o.name).width;
      const sp = o.g3.f.coordinates[0].map(q => PJ(q)); if (sp.some(q => !q)) continue;
      const y0 = Math.max(Math.min(...sp.map(q => q[1])), insetTop + 8);
      for (const off of [16, 26, 38, 52, 68]) {
        const yy = y0 + off, span = rowSpan(sp, yy); if (!span || span[1] - span[0] < w + 36) continue;
        const xx = (span[0] + span[1]) / 2, box = { x: xx - w / 2 - 3, y: yy - size / 2 - 2, w: w + 6, h: size + 4 };
        if (![[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]].every(q => d3.polygonContains(sp, q)) || overlaps(box)) continue; // never crosses its outline
        halo(o.name, xx, yy, S.sub && S.sub !== o ? rgba(C.ink, 0.55) : C.ink, 3.2); placed.push(box); ok = true; break;
      }
    } else if (level === 's') {
      const size = Math.max(11, Math.min(18, r * 0.24)); ok = twoLine(o, x, y, r, o.name, `500 ${size}px ${FONT.serif}`, '', size, !!(S.sub && S.sub !== o));
    } else {
      const sel3 = o === S.dish, isLit = lit.has(o); let size = Math.max(10, Math.min(17, r * 0.3)); if ((isLit || sel3) && r < 40) size = 11.5;
      const f = `${sel3 ? 600 : 500} ${size}px ${FONT.sans}`, dim = S.mode === 'dish' && !sel3 && !isLit && o.group !== S.group;
      const rr = isLit || sel3 ? Math.max(r, 60) : r;
      if (isLit && lens && r < 14) { // beside its dot, never on it: below, above, right, left, then a step further out
        ctx.font = f; const off = Math.max(11, r + 7), side = ctx.measureText(o.name).width / 2 + Math.max(r, 4) + 6;
        const bh = size + 4, w = side * 2 - Math.max(r, 4) * 2 - 12;
        for (const [dx, dy] of [[0, off], [0, -off], [side, 0], [-side, 0], [0, off * 1.9], [0, -off * 1.9]]) { if (!onGlobe({ x: x + dx - w / 2 - 2, y: y + dy - bh / 2, w: w + 4, h: bh })) continue; if ((ok = twoLine(o, x + dx, y + dy, rr, o.name, f, '', size, dim))) break; }
      } else ok = twoLine(o, x, y, rr, o.name, f, '', size, dim);
      if (!ok && !isLit && !sel3 && o.name.includes(' ') && r >= 22) { const w = o.name.split(' '), cut = Math.ceil(w.length / 2); ok = twoLine(o, x, y, r, w.slice(0, cut).join(' '), f, w.slice(cut).join(' '), size, dim, null, true); }
    }
    if (ok) budget--;
  }
  ownBox = null;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (more) draw();
}

/* ---------------- the spiral galaxy: every dish a star ----------------
   The 90 dishes the whole world knows make the bright core. Each region is an arm, its cuisines strung out along it from the most
   popular near the core to the smallest at the tip; inside a cuisine each family is a little cluster, its best-known dish in the middle.
   A star's size and brightness are its popularity. The same state drives it: click a star to open the dish, a cluster to open the cuisine. */
let GT = d3.zoomIdentity, gk0 = 1, GALB = false, GQ = null, GBOX = [-1, -1, 1, 1];
const GCOL = { na: '#D9774A', latam: '#CF6E97', eu: '#A9B862', mena: '#C9636B', ssa: '#7F98CC', sa: '#DDB24E', ea: '#B99AD3', sea: '#4FA6A9', oce: '#6FB0CF' };
const GINK = '#EEE7DA', GSKY = '#090807', GOLD = Math.PI * (3 - Math.sqrt(5)), GK = 0.4; // GK: how fast the arms wind (radius grows e^(GK * angle))
const gsprites = new Map();
function gsprite(hex) { // a soft round glow, drawn once per colour
  let c = gsprites.get(hex); if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  const n = parseInt(hex.slice(1), 16), rgb = `${n >> 16 & 255},${n >> 8 & 255},${n & 255}`;
  g.addColorStop(0, `rgba(255,250,240,1)`); g.addColorStop(0.12, `rgba(${rgb},0.95)`); g.addColorStop(0.35, `rgba(${rgb},0.28)`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); gsprites.set(hex, c); return c;
}
function gnebula(hex) {
  const key = 'n' + hex; let c = gsprites.get(key); if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  const n = parseInt(hex.slice(1), 16), rgb = `${n >> 16 & 255},${n >> 8 & 255},${n & 255}`;
  g.addColorStop(0, `rgba(${rgb},0.5)`); g.addColorStop(0.5, `rgba(${rgb},0.18)`); g.addColorStop(1, `rgba(${rgb},0)`);
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); gsprites.set(key, c); return c;
}
const grand = (() => { let a = 7; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();
function buildGal() {
  if (GALB) return; GALB = true;
  const core = dishRank.slice(0, 90), inCore = new Set(core);
  core.forEach((d, i) => { const r = 150 * Math.sqrt((i + 0.6) / core.length), a = i * GOLD; d.gx = r * Math.cos(a); d.gy = r * Math.sin(a); d.core = true; });
  const NA = regions.length, r0 = 230;
  // each region is an arm: a stream of stars winding out from the core, as long as the region is big. Its cuisines are
  // consecutive stretches of the stream, the most popular nearest the core; inside a stretch each family has its own run,
  // and a dish sits closer to the bright spine the better known it is
  regions.forEach((rg, ri) => {
    const th0 = -Math.PI / 2 + ri / NA * 2 * Math.PI, cs = [...rg.cuisines].sort((a, b) => b.weight - a.weight);
    const own = c => c.dishes.filter(d => !inCore.has(d)), n = cs.reduce((a, c) => a + own(c).length, 0), len = 220 + 22 * Math.sqrt(n);
    const at = rho => { const phi = th0 + Math.log(rho / r0) / GK, tg = Math.atan2(GK * Math.sin(phi) + Math.cos(phi), GK * Math.cos(phi) - Math.sin(phi)); return [rho * Math.cos(phi), rho * Math.sin(phi), tg]; };
    const width = rho => 10 + 0.045 * rho + 26 * Math.min(1, n / 2500);
    let rho = r0 + 10;
    for (const c of cs) {
      const cd = own(c), seg = len * Math.max(cd.length, 4) / Math.max(1, n), a0 = rho;
      const [x, y] = at(rho + seg / 2); c.gx = x; c.gy = y; c.gr = Math.max(seg / 2, width(rho)); c.gseg = [a0, a0 + seg]; c.garm = rg;
      const gs = [...c.groups].sort((a, b) => b.weight - a.weight);
      let r1 = a0;
      for (const g of gs) {
        const gd = g.dishes.filter(d => !inCore.has(d)), gl = seg * gd.length / Math.max(1, cd.length);
        const [gx, gy] = at(r1 + gl / 2); g.gx = gx; g.gy = gy; g.gr = Math.max(gl / 2, 4);
        gd.forEach((d, k) => {
          const rr = r1 + gl * grand(), [sx, sy, tg] = at(rr), w = width(rr), off = (grand() + grand() + grand() - 1.5) * w * (0.35 + 0.65 * Math.sqrt((k + 1) / gd.length)); // better known: nearer the spine
          d.gx = sx - Math.sin(tg) * off; d.gy = sy + Math.cos(tg) * off;
        });
        r1 += gl;
      }
      rho += seg;
    }
    const [tx, ty] = at(rho + 70); rg.gx = tx; rg.gy = ty; rg.glen = rho;
    rg.gdust = Array.from({ length: Math.round(len * 0.9) }, () => { const rr = r0 + (rho + 120 - r0) * Math.pow(grand(), 0.8), [sx, sy, tg] = at(rr), off = (grand() + grand() - 1) * width(rr) * 2.2; return [sx - Math.sin(tg) * off, sy + Math.cos(tg) * off, 0.15 + grand() * 0.35]; }); // the arm's own faint dust, beyond the named stars
    rg.gneb = []; for (let r2 = r0 + 20; r2 < rho; r2 += 45) { const [sx, sy] = at(r2); rg.gneb.push([sx, sy, width(r2) * 2.4]); }
  });
  for (const d of dishes) { const s = d.score / 100; d.gs = 0.6 + 2.5 * s * s; d.gb = 0.3 + 0.7 * s; } // size on screen when zoomed all the way out, and brightness 0..1
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const d of dishes) { x0 = Math.min(x0, d.gx); y0 = Math.min(y0, d.gy); x1 = Math.max(x1, d.gx); y1 = Math.max(y1, d.gy); }
  GBOX = [x0 - 30, y0 - 30, x1 + 30, y1 + 30];
  GQ = d3.quadtree(dishes, d => d.gx, d => d.gy);
  for (const o of [...kcs, ...groups, ...subs, ...cuisines]) o.gbb = gbox(o.dishes);
  // faint dust far behind, so the dark is not flat
  GAL.dust = Array.from({ length: 700 }, () => { const r = 1500 * Math.sqrt(grand()), a = grand() * 2 * Math.PI; return [r * Math.cos(a), r * Math.sin(a), 0.2 + grand() * 0.5]; });
}
const GAL = { dust: [] };
function gbox(ds) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const d of ds) { x0 = Math.min(x0, d.gx); y0 = Math.min(y0, d.gy); x1 = Math.max(x1, d.gx); y1 = Math.max(y1, d.gy); } return [x0, y0, x1, y1]; }
function resizeGal() { if (W) gk0 = Math.min((W - 40) / (GBOX[2] - GBOX[0]), (H - insetTop - insetBottom - 30) / (GBOX[3] - GBOX[1])); }
const gpx = d => Math.min(9, d.gs * Math.pow(GT.k / gk0, 0.45)); // a star's radius on screen: it grows as you fly in, slower than the space around it
function galTarget() {
  const vh = Math.min(W, H - insetTop - insetBottom), pad = b => [b[0] - 14, b[1] - 14, b[2] + 14, b[3] + 14];
  if (S.mode === 'cuisine') return fitBox(pad(S.cuisine.gbb), 40);
  if (S.mode === 'course') return fitBox(pad(S.kc.gbb), 48);
  if (S.mode === 'group') return fitBox(pad(S.group.gbb), 60, Infinity, vh / 180);
  if (S.mode === 'sub') return fitBox(pad(S.sub.gbb), 60, Infinity, vh / 140);
  if (S.mode === 'dish') { const d = S.dish, k = d.core ? vh / 300 : Math.max(vh / 150, Math.min(GT.k, vh / 60)); return d3.zoomIdentity.translate(W / 2 - d.gx * k, insetTop + (H - insetTop - insetBottom) / 2 - d.gy * k).scale(Math.min(k, vh / 40)); }
  if (S.mode === 'lens' && S.members.size) return fitBox(pad(gbox([...S.members])), 50, Infinity, gk0 * 0.95);
  return fitBox(GBOX, 16);
}
function settleGal() { // flying all the way out lets go of what you had open; flying into a cluster opens that cuisine
  if (S.mode === 'lens' || !W) return;
  const vh = Math.min(W, H - insetTop - insetBottom);
  if (GT.k <= gk0 * 1.35) { if (S.mode !== 'world') setState({ mode: 'world' }, { camera: false, history: 'replace', auto: true }); return; }
  if (S.mode !== 'world') return;
  const [x, y] = GT.invert([W / 2, insetTop + (H - insetTop - insetBottom) / 2]);
  const d = GQ.find(x, y, 60 / GT.k), c = d && !d.core ? d.cuisine : null;
  if (c && (c.gbb[2] - c.gbb[0] + c.gbb[3] - c.gbb[1]) / 2 * GT.k > 0.5 * vh) setState({ mode: 'cuisine', cuisine: c }, { camera: false, history: 'replace', auto: true });
}
function pickGal(mx, my) {
  if (!GQ) return null;
  const [x, y] = GT.invert([mx, my]), far = 14 / GT.k; let best = null, bs = Infinity;
  GQ.visit((n, x0, y0, x1, y1) => {
    if (!n.length) do { const d = n.data, r = gpx(d), dd = Math.hypot(d.gx - x, d.gy - y) * GT.k; if (dd < Math.max(7, r + 5)) { const sc = dd - r * 2.2; if (sc < bs) { bs = sc; best = d; } } } while ((n = n.next));
    return x0 > x + far || x1 < x - far || y0 > y + far || y1 < y - far;
  });
  if (best && (GT.k > gk0 * 2.2 || gpx(best) >= 2.2 || S.cuisine === best.cuisine || S.mode === 'dish' || best.core)) return { type: 'dish', ref: best };
  const near = best || GQ.find(x, y, 40 / GT.k), c = near && !near.core ? near.cuisine : null; // zoomed out, a faint star stands for its cuisine
  if (!c) return near ? { type: 'dish', ref: near } : null;
  if (c && S.cuisine === c && S.mode !== 'cuisine') return { type: 'cuisine', ref: c }; // back up to the whole cuisine
  if (c) return S.mode === 'cuisine' && S.cuisine === c ? { type: 'cuisine', ref: c, here: true } : { type: 'cuisine', ref: c };
  return null;
}
function galHalo(text, x, y, fill, w = 3) { ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(9,8,7,0.82)'; ctx.lineWidth = w; ctx.strokeText(text, x, y); ctx.fillStyle = fill; ctx.fillText(text, x, y); }
function paintGal() {
  queued = false;
  const t = now(); let more = false;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.fillStyle = GSKY; ctx.fillRect(0, 0, W, H);
  placed = blocked.slice();
  const k = GT.k, zx = x => GT.applyX(x), zy = y => GT.applyY(y), z = k / gk0;
  const lens = S.mode === 'lens' && S.members.size ? S.members : null;
  const mem = lens || (S.mode === 'sub' ? new Set(S.sub.dishes) : S.mode === 'group' ? new Set(S.group.dishes) : S.mode === 'course' ? new Set(S.kc.dishes) : null);
  const rel = S.mode === 'dish' ? new Set(S.dish.related.map(r => r.dish)) : null;
  if (S.mode === 'dish' && S.recipe) S.recipe.who.recipes.forEach(r => rel.add(r.dish));
  const hov = hover && hover.ref;
  const lvl = d => { // 1 is full brightness
    if (onlyRec && !d.recipes.length) return 0.16;
    if (S.mode === 'world') return 1;
    if (lens) return lens.has(d) ? 1 : 0.16;
    if (S.mode === 'dish') return d === S.dish || rel.has(d) ? 1 : d.group === S.group ? 0.75 : d.cuisine === S.cuisine ? 0.5 : 0.24;
    if (mem) return mem.has(d) ? 1 : d.cuisine === S.cuisine ? 0.42 : 0.22;
    return d.cuisine === S.cuisine ? 1 : 0.26;
  };
  const vis = (x, y, m) => x > -m && x < W + m && y > -m && y < H + m;
  ctx.globalCompositeOperation = 'lighter';
  // dust
  ctx.fillStyle = 'rgba(238,231,218,0.5)';
  for (const [x, y, a] of GAL.dust) { const sx = W / 2 + (zx(x) - W / 2) * 0.35, sy = H / 2 + (zy(y) - H / 2) * 0.35; if (!vis(sx, sy, 2)) continue; ctx.globalAlpha = a * 0.5; ctx.fillRect(sx, sy, 1, 1); } // it sits far behind, so it drifts slower
  ctx.globalAlpha = 1;
  // the core's glow, then each cuisine's haze along its arm
  const cr = 260 * k, cx = zx(0), cy = zy(0);
  if (vis(cx, cy, cr)) { const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr); g.addColorStop(0, 'rgba(255,236,200,0.32)'); g.addColorStop(0.35, 'rgba(255,220,170,0.12)'); g.addColorStop(1, 'rgba(255,220,170,0)'); ctx.fillStyle = g; ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2); }
  for (const rg of regions) {
    const spr = gnebula(GCOL[rg.id]), on = S.mode === 'world' || lens || (S.cuisine && S.cuisine.region === rg);
    ctx.globalAlpha = on ? 0.34 : 0.14;
    for (const [x0, y0, w] of rg.gneb) { const r = w * k, x = zx(x0), y = zy(y0); if (vis(x, y, r)) ctx.drawImage(spr, x - r, y - r, r * 2, r * 2); }
    ctx.fillStyle = GCOL[rg.id];
    for (const [x0, y0, a] of rg.gdust) { const x = zx(x0), y = zy(y0); if (!vis(x, y, 2)) continue; ctx.globalAlpha = a * (on ? 0.7 : 0.35); ctx.fillRect(x - 0.5, y - 0.5, 1.1, 1.1); }
  }
  if (hov && hover.type === 'cuisine') { ctx.globalAlpha = 0.5; for (const d of hov.dishes) { if (d.core) continue; const x = zx(d.gx), y = zy(d.gy); if (vis(x, y, 8)) ctx.drawImage(gnebula(GCOL[hov.region.id]), x - 8, y - 8, 16, 16); } }
  ctx.globalAlpha = 1;
  // the stars
  const big = [], coreDim = Math.min(1, 150 * k / 38); // the core's 90 stars would burn to white when the whole galaxy is small
  for (const d of dishes) {
    const x = zx(d.gx), y = zy(d.gy); if (!vis(x, y, 20)) continue;
    const r = gpx(d), a = d.gb * lvl(d) * (d.core ? coreDim : 1), col = GCOL[d.cuisine.region.id];
    if (r < 1.7 && d !== hov) { ctx.globalAlpha = Math.min(1, a * (0.5 + r * 0.35)); ctx.fillStyle = col; ctx.fillRect(x - r, y - r, r * 2, r * 2); continue; }
    big.push([d, x, y, r, a]);
  }
  for (const [d, x, y, r, a] of big) { const s = r * 3.3; ctx.globalAlpha = Math.min(1, a * (d === hov ? 1.3 : 1)); ctx.drawImage(gsprite(GCOL[d.cuisine.region.id]), x - s, y - s, s * 2, s * 2); }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  // a dish's relatives: constellation lines
  if (S.mode === 'dish') {
    const a = reduceMotion ? 1 : easeOut((t - threadT0) / 420); if (a < 1) more = true;
    const sx = zx(S.dish.gx), sy = zy(S.dish.gy);
    for (const it of threadItems()) { const x = zx(it.dish.gx), y = zy(it.dish.gy); ctx.setLineDash(DASH[it.kind] || []); ctx.strokeStyle = `rgba(238,231,218,${(threadHot === it.dish ? 0.75 : 0.32) * a})`; ctx.lineWidth = threadHot === it.dish ? 1.4 : 1; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke(); }
    ctx.setLineDash([]);
    const r = Math.max(7, gpx(S.dish) * 2.2); ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.strokeStyle = GINK; ctx.lineWidth = 1.4; ctx.stroke();
  }
  if (lens) for (const d of lens) { const r = gpx(d); if (r > 2) continue; const x = zx(d.gx), y = zy(d.gy); if (!vis(x, y, 4)) continue; ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fillStyle = GCOL[d.cuisine.region.id]; ctx.fill(); }
  if (hov && hov.gx !== undefined && hov !== S.dish) { const x = zx(hov.gx), y = zy(hov.gy), r = Math.max(6, gpx(hov) * 2); ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.strokeStyle = 'rgba(238,231,218,0.7)'; ctx.lineWidth = 1; ctx.stroke(); }

  // names: the selected dish first, then cuisines, the regions at their arms' tips, and the brightest stars in view
  const cands = [];
  if (S.mode === 'dish') cands.push({ o: S.dish, lv: 'd', p: 1e6 });
  if (hov && hov.gx !== undefined && hover.type === 'dish') cands.push({ o: hov, lv: 'd', p: 9e5 });
  if (z < 4) for (const rg of regions) cands.push({ o: rg, lv: 'R', p: 5e4 });
  for (const c of cuisines) { const r = c.gr * k; if (r < 9 || r > Math.min(W, H) * 0.9 && c === S.cuisine) continue; cands.push({ o: c, lv: 'c', p: (c === S.cuisine ? 4e5 : 2e4) + c.weight / 1e4 + (lens ? 0 : 0) }); }
  const dishBudget = z < 1.6 ? 8 : 70;
  const named = [];
  for (const d of (rel ? [...rel] : [])) named.push(d);
  for (const [d, , , r] of big) if (r >= (z < 1.6 ? 3.1 : 2.2) || (mem && mem.has(d) && r >= 1.3)) named.push(d);
  if (lens) for (const d of lens) named.push(d);
  const inCoreView = S.mode === 'dish' && S.dish.core;
  for (const d of new Set(named)) { const l = lvl(d); if (l < 0.5 && !(d.core && inCoreView)) continue; cands.push({ o: d, lv: 'd', p: (rel && rel.has(d) ? 3e5 : mem && mem.has(d) ? 2e5 : 1e3) + d.score * 10 + (d.core ? 400 : 0) }); }
  cands.sort((a, b) => b.p - a.p);
  ctx.textBaseline = 'middle';
  let nd = 0;
  for (const { o, lv } of cands) {
    if (lv === 'R') {
      const x = zx(o.gx), y = zy(o.gy), name = (RIM_SHORT[o.id] || o.name).toUpperCase(); ctx.font = `600 10.5px ${FONT.sans}`;
      const w = spacedWidth(name, 1.8), box = { x: x - w / 2 - 3, y: y - 9, w: w + 6, h: 18 }; if (overlaps(box)) continue;
      ctx.textAlign = 'left'; let cx2 = x - w / 2; for (const ch of name) { ctx.fillStyle = GCOL[o.id]; ctx.globalAlpha = 0.85; ctx.fillText(ch, cx2, y); cx2 += ctx.measureText(ch).width + 1.8; } ctx.globalAlpha = 1;
      placed.push(box); continue;
    }
    if (lv === 'c') {
      const x = zx(o.gx), y = zy(o.gy) - Math.min(o.gr * k * 0.15, 40), size = Math.max(9.5, Math.min(15, o.gr * k * 0.14)), name = o.name.toUpperCase();
      ctx.font = `600 ${size}px ${FONT.sans}`; const w = spacedWidth(name, size * 0.12), box = { x: x - w / 2 - 3, y: y - size / 2 - 3, w: w + 6, h: size + 6 };
      if (overlaps(box)) continue;
      const dim = S.mode !== 'world' && !lens && o !== S.cuisine;
      ctx.textAlign = 'left'; let cx2 = x - w / 2; for (const ch of name) { galHalo(ch, cx2, y, dim ? 'rgba(238,231,218,0.5)' : GINK, 3); cx2 += ctx.measureText(ch).width + size * 0.12; }
      placed.push(box); continue;
    }
    if (nd >= dishBudget && o !== S.dish) continue;
    const x = zx(o.gx), y = zy(o.gy), r = gpx(o), sel = o === S.dish, size = sel ? 13 : o.core && z < 2 ? 12 : 11.5;
    ctx.font = `${sel ? 600 : 500} ${size}px ${FONT.sans}`; const w = ctx.measureText(o.name).width, gap = Math.max(5, r * 1.6) + 3;
    let ok = false;
    for (const [dx, dy, al] of [[gap, 0, 'left'], [-gap, 0, 'right'], [0, gap + 4, 'center'], [0, -gap - 4, 'center']]) {
      const bx = al === 'left' ? x + dx : al === 'right' ? x + dx - w : x - w / 2, box = { x: bx - 2, y: y + dy - size / 2 - 2, w: w + 4, h: size + 4 };
      if (!sel && overlaps(box)) continue;
      ctx.textAlign = al; galHalo(o.name, x + dx, y + dy, sel || hov === o ? GINK : 'rgba(238,231,218,0.82)', 3); placed.push(box); ok = true; break;
    }
    if (ok) nd++;
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (more) draw();
}
function galEnter() { // arriving in the galaxy: start a little further out, then glide to what you had open
  buildGal(); resizeGal(); setExtent();
  const t = galTarget(), b = GBOX, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, hw = (b[2] - b[0]) * 0.62, hh = (b[3] - b[1]) * 0.62, from = fitBox([cx - hw, cy - hh, cx + hw, cy + hh], 16);
  sel.interrupt(); sel.call(zoom.transform, S.mode === 'world' ? from : t);
  if (S.mode === 'world' && !reduceMotion) sel.transition().duration(900).ease(easeEmph).call(zoom.transform, t);
}
/* ---------------- one step away: what to cook next ----------------
   Suggestions for a dish (or for everything you cook) in three tiers: close (the same kind of dish at home), the same idea in
   another cuisine, and a leap (a different kind of dish with the same appeal). Where two dishes both have a flavor profile
   (RAW.P: form, base, protein, flavor, technique, heat, richness, effort) the score is how much of what you like in your dish
   is still there in the other one, the defining base counting most. Everywhere else it falls back on the hand-made links and
   on the family and sub-group the two dishes share. A version of your dish, and things eaten beside it, are never suggested. */
function makeSuggest(dishes, P) {
  for (const [i, form, base, protein, flavor, tech, heat, rich, effort] of P || []) if (dishes[i]) dishes[i].prof = { form, base, protein, flavor, tech, heat, rich, effort };
  const GLOBAL = new Set(['pizza']);                           // one dish everywhere: another pizza is "close" whatever the cuisine
  const KIN = {}; // forms that are the same idea under another name
  for (const [a, b] of [['pizza', 'flatbread'], ['pasta', 'noodles'], ['stew', 'braise'], ['taco', 'wrap'], ['fried', 'cutlet'], ['bbq', 'skewer'], ['bbq', 'steak'], ['roast', 'bbq'], ['porridge', 'grits'], ['bun', 'bread'], ['pie', 'pastry'], ['dip', 'sauce'], ['raw', 'sushi'], ['hotpot', 'boil']]) { (KIN[a] = KIN[a] || []).push(b); (KIN[b] = KIN[b] || []).push(a); }
  const NOT_A_DISH = new Set(['side', 'ingredient']);
  const LINK = { cousin: 0.8, sibling: 0.75, origin: 0.7, shares: 0.65 }; // a version of the dish, or something eaten with it, is not a suggestion
  const VERSION = k => k === 'version' || k === 'variant';
  const MIN = { close: 0.25, elsewhere: 0.35, leap: 0.55 };
  const words = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const kindKey = d => d.family.id + '.' + (d.family.subNames[d.sv] || '');
  const subName = d => d.family.subNames[d.sv] && d.family.subNames[d.sv] !== 'Other' ? d.family.subNames[d.sv] : d.family.name;
  const share = (a, b) => a.length ? a.filter(x => b.includes(x)).length / a.length : 0;
  const pretty = t => t === 'cajun-spice' ? 'Cajun spice' : t === 'trinity' ? 'the Cajun trinity' : t === 'zaatar' ? "za'atar" : t.replace(/-/g, ' ');
  const listOf = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0] || '';

  const rec = d => d.recipes.length ? 0.04 : 0;                 // a small lift for dishes you can cook from a linked recipe
  const exCache = new Map();
  function excluded(a) { // versions of a (and versions of those), things eaten with it, and dishes whose name contains its name
    let x = exCache.get(a); if (x) return x;
    x = new Set([a]);
    const vars = a.related.filter(r => VERSION(r.kind)).map(r => r.dish);
    for (const v of vars) { x.add(v); for (const r of v.related) if (VERSION(r.kind)) x.add(r.dish); }
    for (const r of a.related) if (r.kind === 'pairs') x.add(r.dish);
    const wa = ' ' + words(a.name) + ' ';
    for (const d of a.family.dishes) { const wd = ' ' + words(d.name) + ' '; if (d !== a && (wd.includes(wa) || wa.includes(wd))) x.add(d); }
    exCache.set(a, x); return x;
  }
  function profScore(p, q) {
    const wsum = 3 + 1.5 * (p.base.length - 1);
    // the defining base only counts in full when it is near the front of the other dish too: egg defines carbonara, not pad thai
    let base = p.base.reduce((s, t, i) => { const j = q.base.indexOf(t); return s + (j < 0 ? 0 : i ? 1.5 : j < 2 ? 3 : 1); }, 0) / wsum;
    if (base && q.base[0] === p.base[0]) base = Math.min(1, base + 0.15);
    const scales = 1 - (Math.abs(p.heat - q.heat) + Math.abs(p.rich - q.rich) + Math.abs(p.effort - q.effort)) / 8;
    return { s: (4 * base + 2 * share(p.flavor, q.flavor) + share(p.protein, q.protein) + share(p.tech, q.tech) + scales) / 9, base };
  }
  /* how much of a is still there in b: { s, tier, why } or null */
  function pair(a, b) {
    if (a === b || excluded(a).has(b)) return null;
    const link = a.related.find(r => r.dish === b), other = a.cuisine !== b.cuisine, pop = b.score / 100;
    if (link && !LINK[link.kind]) return null;
    const p = a.prof, q = b.prof;
    if (q && NOT_A_DISH.has(q.form)) return null;
    if (p && q) {
      const r = profScore(p, q), same = p.form === q.form, kin = (KIN[p.form] || []).includes(q.form) || (link && link.kind !== 'shares');
      const tier = same && (!other || GLOBAL.has(p.form)) ? 'close' : (same || kin) && other ? 'elsewhere' : same || kin ? 'close' : 'leap';
      if (tier === 'leap' && !r.base && !link) return null; // a leap has to keep something of the dish's base
      if (!link && !p.flavor.some(t => q.flavor.includes(t))) return null; // and any suggestion has to taste something like it
      if ((p.flavor[0] === 'sweet') !== (q.flavor[0] === 'sweet') && !(p.flavor.includes('sweet') && q.flavor.includes('sweet'))) return null; // a dessert is not one step from dinner
      const sb = p.base.filter(t => q.base.includes(t)), sf = p.flavor.filter(t => q.flavor.includes(t));
      const why = sb.length ? 'Shares ' + listOf(sb.slice(0, 3).map(pretty)) : sf.length ? 'Also ' + listOf(sf.slice(0, 3)) : link ? link.why : '';
      return { s: r.s + (link ? 0.06 : 0) + 0.05 * pop + rec(b), tier, why };
    }
    const sameKind = kindKey(a) === kindKey(b), sameFam = a.family === b.family;
    const st = link ? LINK[link.kind] : sameKind ? 0.5 : sameFam && !other ? 0.3 : 0;
    if (!st) return null;
    const tier = link && link.kind !== 'shares' ? (other ? 'elsewhere' : 'close') : sameFam ? (other ? 'elsewhere' : 'close') : 'leap';
    return { s: st * 0.7 + 0.2 * pop + rec(b), tier, why: link ? link.why.charAt(0).toUpperCase() + link.why.slice(1) : sameKind ? 'Same group: ' + subName(a).toLowerCase() : 'Same family: ' + a.family.name.toLowerCase() };
  }
  const profiled = dishes.filter(d => d.prof);
  function candidates(a) { const s = new Set(a.family.dishes); for (const r of a.related) s.add(r.dish); if (a.prof) for (const d of profiled) s.add(d); s.delete(a); return s; }

  /* every dish worth suggesting from a set of sources, each with its best source: Map(dish -> { d, s, tier, why, from }) */
  function scoreAll(sources, pool) {
    const out = new Map(), mine = new Set(sources), ban = new Set();
    for (const a of sources) for (const d of excluded(a)) ban.add(d);
    for (const a of sources) for (const b of pool || candidates(a)) {
      if (mine.has(b) || ban.has(b)) continue;
      const r = pair(a, b); if (!r || r.s < MIN[r.tier]) continue;
      const cur = out.get(b);
      if (!cur) out.set(b, { d: b, s: r.s, tier: r.tier, why: r.why, from: a, n: 1 });
      else { cur.n++; if (r.s > cur.s) Object.assign(cur, { s: r.s, tier: r.tier, why: r.why, from: a }); }
    }
    for (const x of out.values()) x.s += Math.min(0.08, 0.04 * (x.n - 1)); // close to several of your dishes at once
    return out;
  }
  function pickTier(items, n, nSources) { // best first, but no one dish of yours takes every slot, and no cuisine repeats before the others have had a turn
    items.sort((x, y) => y.s - x.s || y.d.score - x.d.score);
    const out = [], rest = [], per = new Map(), cap = Math.max(1, Math.ceil(n / Math.max(1, nSources)));
    for (const x of items) { const k = per.get(x.from) || 0; if (out.length < n && k < cap) { out.push(x); per.set(x.from, k + 1); } else rest.push(x); }
    for (const x of rest) if (out.length < n) out.push(x);
    return out.sort((x, y) => y.s - x.s);
  }
  /* three tiers for one dish or for a whole kitchen */
  function tiers(sources, { n = 5, onlyRec = false } = {}) {
    const all = [...scoreAll(sources).values()].filter(x => !onlyRec || x.d.recipes.length);
    const t = { close: [], elsewhere: [], leap: [] };
    for (const x of all) t[x.tier].push(x);
    for (const k in t) t[k] = pickTier(t[k], n, sources.length);
    return t;
  }
  /* inside one cuisine, course, family or lens: the dishes there nearest to what you cook */
  function near(sources, pool, { n = 8, onlyRec = false } = {}) {
    if (!sources.length) return [];
    return pickTier([...scoreAll(sources, pool).values()].filter(x => !onlyRec || x.d.recipes.length), n, sources.length);
  }
  return { pair, tiers, near, excluded };
}

/* ---------------- start where you are: what you cook, and what is one step away ----------------
   The fifth view turns the map around: instead of the whole world, it starts from the dishes you cook. They sit in the middle
   of a small plate and three rings run out from them: close (the same kind of dish at home), the same idea in another cuisine,
   and a leap. Step onto any dish and it becomes the middle. The same state drives it as every other view; the dishes you cook
   are remembered on this device. Inside a cuisine, course or family the rings show what there is nearest to your cooking. */
const SG = makeSuggest(dishes, RAW.P);
const KITCHEN = new Set(); let kitV = 0;
if (KITCHEN_ON) try { for (const id of JSON.parse(localStorage.getItem('recipedia.kitchen') || '[]')) { const d = dishById.get(id); if (d) KITCHEN.add(d); } } catch (e) {}
const kitchen = () => [...KITCHEN];
/* v57: Save for later. Dishes you want to cook, newest first, kept on this device (recipedia.saved). Not the same as Your
   kitchen, which is what you already cook. The list is a lens (#l-saved): its dishes light up on the plate. */
const SAVED = [];
try { for (const id of JSON.parse(localStorage.getItem('recipedia.saved') || '[]')) { const d = dishById.get(id); if (d && !SAVED.includes(d)) SAVED.push(d); } } catch (e) {}
const SAVE_ICON = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 1.8h6v8.6L6 8.2l-3 2.2z"/></svg>';
const savedRef = () => ({ name: 'Saved to cook', dishes: SAVED.slice() });
function setSaved(d, on = !SAVED.includes(d)) {
  const i = SAVED.indexOf(d); if (on && i < 0) SAVED.unshift(d); if (!on && i >= 0) SAVED.splice(i, 1);
  try { localStorage.setItem('recipedia.saved', JSON.stringify(SAVED.map(x => x.id))); } catch (e) {}
  track(on ? 'Saved dish' : 'Unsaved dish', { dish: d.name, count: SAVED.length });
  if (S.mode === 'lens' && S.lens.type === 'saved') { S.lens.ref = savedRef(); S.members = new Set(SAVED); }
  const top = P.scrollTop; renderPanel(0); P.scrollTop = top;
  LIVE.textContent = on ? `${d.name} saved. Your saved dishes are under Recipedia on the whole plate.` : `${d.name} removed from your saved dishes.`;
  if (window.svSync) svSync(); draw();
}
const STARTERS = (() => { const seen = new Set(), out = []; for (const d of dishRank) { if (seen.has(d.cuisine) || !d.recipes.length) continue; seen.add(d.cuisine); out.push(d); if (out.length === 14) break; } return out; })(); // one well-known dish from each of the best-known cuisines
function setCook(d, on = !KITCHEN.has(d)) {
  if (on && !KITCHEN.has(d) && window.wkNote) wkNote('c', d); // v67
  if (on) KITCHEN.add(d); else KITCHEN.delete(d);
  kitV++; try { localStorage.setItem('recipedia.kitchen', JSON.stringify(kitchen().map(x => x.id))); } catch (e) {}
  const top = P.scrollTop; renderPanel(0); P.scrollTop = top;
  LIVE.textContent = on ? `${d.name} added to the dishes you cook.` : `${d.name} removed from the dishes you cook.`;
  if (HOME) { syncHomeHint(); fly(); }
  syncColorUI(); draw();
}
const COOKBTN = document.getElementById('cookbtn');
COOKBTN.onclick = () => { if (S.dish) { track('Tapped I cook this', { dish: S.dish.name }); setCook(S.dish); } };
function syncCook() { // the "I cook this" switch beside the map key, for the dish in the middle
  const on = HOME && S.mode === 'dish'; COOKBTN.hidden = !on;
  if (on) COOKBTN.setAttribute('aria-pressed', String(KITCHEN.has(S.dish)));
}

const TIERS = ['close', 'elsewhere', 'leap'];
const TIER = { close: ['Close to what you cook', 'Close'], elsewhere: ['The same idea, another cuisine', 'Same idea elsewhere'], leap: ['A leap', 'A leap'] };
let HL = null, homeKey = '', homeT0 = 0, hk0 = 1;
let TRAIL = []; // the dishes you have stepped through, each where it stood, so the path stays on the table
const homeN = () => (S.mode === 'dish' ? (mobile() ? 4 : 5) : (mobile() ? 4 : 6));
function homeScope() { // in a cuisine, course, family, sub-group or lens: its name and its dishes
  if (S.mode === 'cuisine') return [S.cuisine.name, S.cuisine.dishes];
  if (S.mode === 'course') return [`${S.cuisine.name} ${S.kc.course.name.toLowerCase()}`, S.kc.dishes];
  if (S.mode === 'group') return [`${S.cuisine.name} ${S.group.family.name.toLowerCase()}`, S.group.dishes];
  if (S.mode === 'sub') return [`${S.cuisine.name} ${S.sub.name.toLowerCase()}`, S.sub.dishes];
  if (S.mode === 'lens') return [S.lens.type === 'book' ? mainTitle(S.lens.ref.title) : S.lens.type === 'sub' ? subLensTitle(S.lens.ref) : S.lens.ref.name, [...S.members]];
  return null;
}
function homeShape() { // the plate is an oval that follows the room it has: wide on a desk, tall on a phone
  const aw = Math.max(120, W - 96), ah = Math.max(120, H - insetTop - insetBottom - 84), q = Math.max(0.72, Math.min(1.5, ah / aw));
  return [Math.round(100 / Math.sqrt(q)) / 100, Math.round(100 * Math.sqrt(q)) / 100];
}
function homeModel() {
  const sc = homeScope(), [ex, ey] = homeShape(), n = homeN();
  const key = [S.mode, S.dish ? S.dish.i : '', sc ? sc[0] : '', kitV, onlyRec, n, ex, ey].join('|');
  if (HL && key === homeKey) return HL;
  const prev = HL; homeKey = key; homeT0 = now();
  const mine = kitchen(), M = { mode: 'kitchen', centre: mine.slice(-12), rings: [], t: null, near: [], ex, ey, nodes: [], ox: 0, oy: 0, delay: 0, grow: 1 };
  if (S.mode === 'dish') {
    // stepping onto a dish that is on the table keeps it where it stands and adds it to the path; a dish from search starts a new path
    const d = S.dish, ti = TRAIL.findIndex(p => p.d === d), pn = prev && prev.nodes.find(nd => nd.d === d);
    if (ti >= 0) { if (ti < TRAIL.length - 1) M.delay = 260; TRAIL.length = ti + 1; }
    else if (pn) { const p = { d, x: pn.x, y: pn.y }; M.delay = 260; M.grow = pn.r / 40; if (prev.mode === 'dish') TRAIL.push(p); else TRAIL = pn.from ? [{ d: pn.from.d, x: pn.from.x, y: pn.from.y }, p] : [p]; }
    else { const last = TRAIL[TRAIL.length - 1]; TRAIL = [{ d, x: last ? last.x : 0, y: last ? last.y : 0 }]; M.jump = true; M.delay = 420; }
    const here = TRAIL[TRAIL.length - 1], seen = new Set(TRAIL.map(p => p.d)); M.ox = here.x; M.oy = here.y;
    M.mode = 'dish'; M.centre = [d]; M.t = SG.tiers([d], { n: n + 2, onlyRec });
    for (const k of TIERS) M.t[k] = M.t[k].filter(x => !seen.has(x.d)).slice(0, n); // what is already on your path is not offered again
  } else if (sc) {
    M.mode = 'scope'; M.scope = sc[0];
    M.near = SG.near(mine, sc[1], { n: mobile() ? 5 : 8, onlyRec });
    const got = new Set(M.near.map(x => x.d)), pop = [...sc[1]].sort(byScore).filter(d => !got.has(d) && !KITCHEN.has(d) && (!onlyRec || d.recipes.length)).slice(0, mobile() ? 5 : 8).map(d => ({ d, s: d.score / 100, why: '', from: null }));
    if (M.near.length) M.rings.push({ label: 'Nearest to what you cook', items: M.near });
    if (pop.length) M.rings.push({ label: 'Best known here', items: pop });
  } else if (!mine.length) { M.mode = 'empty'; M.rings = [{ label: '', items: STARTERS.slice(0, 5).map(d => ({ d, s: 1, why: '', from: null })) }, { label: '', items: STARTERS.slice(5).map(d => ({ d, s: 1, why: '', from: null })) }]; }
  else M.t = SG.tiers(mine, { n, onlyRec });
  if (M.mode !== 'dish') TRAIL = [];
  if (M.t) { let last = 0; TIERS.forEach((k, i) => { if (M.t[k].length) last = i + 1; }); M.rings = TIERS.slice(0, last).map(k => ({ label: TIER[k][1], items: M.t[k], tier: k })); }
  // the middle: one dish, or the dishes you cook in a tight sunflower
  // a few dishes stand in a circle; more than seven pack into a sunflower. The rings start outside them.
  const nc = M.centre.length, circle = nc > 1 && nc <= 7, cr = nc === 1 ? 40 : circle ? 28 - nc : 15, cs = nc === 1 ? 0 : circle ? 32 + 10 * nc : 34 * Math.sqrt(nc);
  const inner = nc <= 1 ? 46 : cs + cr; M.rad = [0, 1, 2, 3].map(i => (i ? inner + 104 + 112 * (i - 1) : 0));
  const node = (d, x, y, r, role, x0) => { const g = d.poly, far = Math.max(...g.map(([px_, py_]) => Math.hypot(px_ - d.lx, py_ - d.ly))), s = r / Math.max(4, d.lr, far / 2); const nd = { d, x: x + M.ox, y: y + M.oy, r, role, pts: g.map(([px_, py_]) => [(px_ - d.lx) * s, (py_ - d.ly) * s]), ...x0 }; M.nodes.push(nd); return nd; };
  const at = new Map();
  M.centre.forEach((d, i) => { const rr = circle ? cs : cs * Math.sqrt((i + 0.5) / nc), a = circle ? -Math.PI / 2 + 2 * Math.PI * i / nc : i * 2.39996 - Math.PI / 2; at.set(d, node(d, nc === 1 ? 0 : rr * Math.cos(a), nc === 1 ? 0 : rr * Math.sin(a), cr, M.mode === 'dish' ? 'centre' : 'me')); });
  const back = TRAIL.slice(0, -1);
  M.rings.forEach((ring, ri) => {
    const rad = M.rad[ri + 1], m = ring.items.length, gap0 = ring.label ? [0.3, 0.26, 0.16][ri] : 0, base = [0.5, 0.22, 0.78][ri];
    // turn the ring so no suggestion lands on a dish of the path behind you
    const clear = o => { let best = Infinity; for (let i = 0; i < m; i++) { const a = -Math.PI / 2 + gap0 + (2 * Math.PI - 2 * gap0) * (i + o) / m, x = M.ox + rad * ex * Math.cos(a), y = M.oy + rad * ey * Math.sin(a); for (const p of back) best = Math.min(best, Math.hypot(p.x - x, p.y - y)); } return best; };
    const off = back.length ? [base, (base + 0.5) % 1, (base + 0.25) % 1, (base + 0.75) % 1].map(o => [Math.min(clear(o), 90), o]).sort((a, b) => b[0] - a[0])[0][1] : base, gap = ring.label ? [0.3, 0.26, 0.16][ri] : 0; // the top of each ring is kept clear for its name
    // a suggestion sits on the side of the plate nearest the dish of yours it comes from
    const items = nc > 1 && M.mode !== 'dish' ? [...ring.items].sort((a, b) => ang(at.get(a.from)) - ang(at.get(b.from))) : ring.items;
    items.forEach((x, i) => { const a = -Math.PI / 2 + gap + (2 * Math.PI - 2 * gap) * (i + off) / m; node(x.d, rad * ex * Math.cos(a), rad * ey * Math.sin(a), 17 + 13 * x.d.score / 100, M.mode === 'empty' ? 'start' : 'sug', { fx: M.ox, fy: M.oy, why: x.why, from: x.from ? at.get(x.from) : null, tier: ring.tier, s: x.s }); });
  });
  const R3 = M.rad[Math.max(1, M.rings.length)];
  for (const p of back) node(p.d, p.x - M.ox, p.y - M.oy, 15, 'trail');
  M.R = R3; M.box = [M.ox - R3 * ex - 34, M.oy - R3 * ey - 40, M.ox + R3 * ex + 34, M.oy + R3 * ey + 52];
  return (HL = M);
}
const ang = nd => (nd ? (Math.atan2(nd.y, nd.x) + Math.PI * 2.5) % (Math.PI * 2) : 0); // clockwise from the top
function homeTarget() { const t = fitBox(homeModel().box, 40); hk0 = t.k; return t; }
function homeJump() { // a dish that was not on the table: start pulled back, so the camera zooms in on it before its rings open
  const M = homeModel(); if (!M.jump || M.jumped || reduceMotion) return; M.jumped = true;
  const t = homeTarget(), k0 = t.k * 0.42, sx = t.applyX(M.ox), sy = t.applyY(M.oy);
  sel.interrupt().call(zoom.transform, d3.zoomIdentity.translate(sx - M.ox * k0, sy - M.oy * k0).scale(k0));
}
function homeEnter() { homeKey = ''; setExtent(); sel.interrupt(); sel.call(zoom.transform, homeTarget()); }
function pickHome(mx, my) {
  const M = homeModel(), k = HT.k; let best = null, bd = Infinity;
  for (const nd of M.nodes) { const dd = Math.hypot(HT.applyX(nd.x) - mx, HT.applyY(nd.y) - my); if (dd < Math.max(16, nd.r * k + 5) && dd < bd) { bd = dd; best = nd; } }
  if (!best) return null;
  return { type: 'dish', ref: best.d, mark: true, why: best.why, here: S.mode === 'dish' && best.d === S.dish, add: M.mode === 'empty' };
}
function homeStep(dx, dy) { // arrow keys walk from the dish in the middle to the nearest dish that way
  const M = homeModel(), cur = M.nodes.find(nd => nd.d === S.dish) || { x: 0, y: 0 }; let best = null, bs = Infinity;
  for (const nd of M.nodes) { if (nd === cur) continue; const vx = nd.x - cur.x, vy = nd.y - cur.y, d = Math.hypot(vx, vy); if (!d) continue; const cos = (vx * dx + vy * dy) / d; if (cos < 0.35) continue; const s = d * (1 + 2.2 * (1 - cos)); if (s < bs) { bs = s; best = nd; } }
  if (best) goDish(best.d);
}
function wrap2(text, max) { // a long dish name breaks once, near its middle
  if (ctx.measureText(text).width <= max || !text.includes(' ')) return [text];
  const ws = text.split(' '); let best = 1, bd = Infinity;
  for (let i = 1; i < ws.length; i++) { const d = Math.abs(ctx.measureText(ws.slice(0, i).join(' ')).width - ctx.measureText(ws.slice(i).join(' ')).width); if (d < bd) { bd = d; best = i; } }
  return [ws.slice(0, best).join(' '), ws.slice(best).join(' ')];
}
function paintHome() {
  queued = false;
  const t = now(), M = homeModel(), k = HT.k, zx = x => HT.applyX(x), zy = y => HT.applyY(y), cx = zx(M.ox), cy = zy(M.oy);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  placed = blocked.slice();
  // the rings open out of the middle once the camera is on its way there
  const te = reduceMotion ? 1 : easeOut(Math.max(0, Math.min(1, (t - homeT0 - M.delay) / 460))), tc = reduceMotion ? 1 : easeOut(Math.max(0, Math.min(1, (t - homeT0) / 380))), small = mobile();
  const px = nd => zx(nd.fx === undefined ? nd.x : nd.fx + (nd.x - nd.fx) * te), py = nd => zy(nd.fy === undefined ? nd.y : nd.fy + (nd.y - nd.fy) * te), pe = 0.12 + 0.88 * te;
  const gk = nd => k * (nd.role === 'centre' ? M.grow + (1 - M.grow) * tc : 1);
  const hov = hover && (hover.type === 'dish' || hover.type === 'recipe') ? (hover.type === 'recipe' ? hover.ref.dish : hover.ref) : null, hn = hov && M.nodes.find(nd => nd.d === hov);
  // the plate, and a grout line for each ring
  ctx.beginPath(); ctx.ellipse(cx, cy, (M.R * M.ex + 30) * k * pe, (M.R * M.ey + 30) * k * pe, 0, 0, 7); ctx.fillStyle = C.plate; ctx.fill(); ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.stroke();
  M.rings.forEach((ring, i) => { ctx.beginPath(); ctx.ellipse(cx, cy, M.rad[i + 1] * M.ex * k * pe, M.rad[i + 1] * M.ey * k * pe, 0, 0, 7); ctx.strokeStyle = C.rule; ctx.lineWidth = 1; ctx.stroke(); });
  // the path so far: an ink line through every dish you stepped on
  ctx.globalAlpha = 1; ctx.lineCap = 'round';
  for (let i = 1; i < TRAIL.length; i++) { const a = TRAIL[i - 1], b = TRAIL[i]; ctx.strokeStyle = rgba(C.ink, 0.5); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(zx(a.x), zy(a.y)); ctx.lineTo(zx(b.x), zy(b.y)); ctx.stroke(); }
  ctx.globalAlpha = te;
  // hairlines from each suggestion back to the dish it comes from
  for (const nd of M.nodes) {
    if (!nd.from) continue;
    const hot = hn && (hn === nd || hn === nd.from), x1 = zx(nd.from.x), y1 = zy(nd.from.y), x2 = px(nd), y2 = py(nd), dx = x2 - x1, dy = y2 - y1;
    ctx.strokeStyle = rgba(C.ink, hot ? 0.8 : hn ? 0.08 : 0.16); ctx.lineWidth = hot ? 1.5 : 1;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo((x1 + x2) / 2 - dy * 0.06, (y1 + y2) / 2 + dx * 0.06, x2, y2); ctx.stroke();
  }
  // the tiles: each dish keeps the shape it has on the big plate
  const tile = nd => { ctx.beginPath(); const x0 = px(nd), y0 = py(nd), g = gk(nd); nd.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x0 + x * g, y0 + y * g) : ctx.moveTo(x0 + x * g, y0 + y * g))); ctx.closePath(); };
  ctx.lineJoin = 'round';
  for (const nd of M.nodes) {
    const col = regionColor(nd.d), mineT = KITCHEN.has(nd.d), lit = nd.d === hov || nd.role === 'centre';
    ctx.globalAlpha = nd.fx === undefined ? 1 : te;
    tile(nd); ctx.fillStyle = C.plate; ctx.fill();
    ctx.fillStyle = rgba(col, lit ? 0.62 : nd.role === 'me' || nd.role === 'trail' ? 0.46 : C.wash + 0.1); ctx.fill();
    ctx.strokeStyle = mineT ? C.ink : col; ctx.lineWidth = mineT ? 1.6 : nd.role === 'centre' ? 1.6 : 1; ctx.stroke(); // an ink outline marks a dish you cook
    if (nd.d.recipes.length && nd.r * k >= 8) { ctx.beginPath(); ctx.arc(px(nd), py(nd), Math.min(2.6, nd.r * k * 0.16), 0, 7); ctx.fillStyle = rgba(C.ink, 0.72); ctx.fill(); } // the "has recipes" dot
  }
  // ring names go over the path behind you, so they stay readable
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = te;
  M.rings.forEach((ring, i) => {
    if (!ring.label || te < 0.5) return;
    ctx.font = `italic 400 ${small ? 12.5 : 13.5}px ${FONT.serif}`; const w = ctx.measureText(ring.label).width, y = cy - M.rad[i + 1] * M.ey * k;
    ctx.fillStyle = C.plate; ctx.fillRect(cx - w / 2 - 7, y - 9, w + 14, 18); ctx.fillStyle = C.graphite; ctx.fillText(ring.label, cx, y);
    placed.push({ x: cx - w / 2 - 7, y: y - 10, w: w + 14, h: 20 });
  });
  // names: the middle first, then the hovered dish, then the best matches
  for (const nd of M.nodes) if (nd.role === 'me') placed.push({ x: zx(nd.x) - nd.r * k * 0.8, y: zy(nd.y) - nd.r * k * 0.8, w: nd.r * k * 1.6, h: nd.r * k * 1.6, own: nd });
  const order = [...M.nodes].sort((a, b) => (b.role === 'centre') - (a.role === 'centre') || (b.role === 'trail') - (a.role === 'trail') || (b.d === hov) - (a.d === hov) || (b.role === 'me') - (a.role === 'me') || (b.s || 0) - (a.s || 0) || b.d.score - a.d.score);
  for (const nd of order) {
    if (nd.fx !== undefined && te < 0.6) continue;
    ctx.globalAlpha = nd.fx === undefined ? 1 : te;
    const x = px(nd), y = py(nd), rr = nd.r * gk(nd), sel2 = nd.role === 'centre', size = sel2 ? 13.5 : nd.role === 'trail' ? 11 : small ? 11.5 : 12, lh = size + 2.5;
    ctx.font = `${sel2 || nd.d === hov ? 600 : 500} ${size}px ${FONT.sans}`;
    const lines = wrap2(nd.d.name, small ? 92 : 118), w = Math.max(...lines.map(l => ctx.measureText(l).width));
    const second = M.mode === 'scope' || nd.role === 'me' || nd.role === 'trail' ? '' : nd.d.cuisine.name, sw = second ? (ctx.font = `400 ${size - 1.5}px ${FONT.sans}`, ctx.measureText(second).width) : 0;
    let done = false;
    if (nd.role === 'me' && Math.abs(nd.x) > Math.abs(nd.y) * 0.8) { // a dish of yours at the side of the circle is named on its outer side
      const right = nd.x > 0, h = lines.length * lh, bx = right ? x + rr + 6 : x - rr - 6 - w, box = { x: bx - 3, y: y - h / 2 - 1, w: w + 6, h: h + 2 };
      ownBox = nd; const hit = overlaps(box); ownBox = null;
      if (!hit) { ctx.textAlign = right ? 'left' : 'right'; lines.forEach((l, i) => halo(l, right ? x + rr + 6 : x - rr - 6, y - h / 2 + lh * (i + 0.5), C.ink, 3)); ctx.textAlign = 'center'; placed.push(box); done = true; }
    }
    if (!done) for (const withSecond of second ? [true, false] : [false]) {
      const h = lines.length * lh + (withSecond ? lh - 1 : 0), bw = Math.max(w, withSecond ? sw : 0) + 8;
      for (const up of nd.role === 'me' && nd.y < -1 ? [true, false] : [false, true]) {
        const top = up ? y - rr - 5 - h : y + rr + 5, box = { x: x - bw / 2, y: top - 1, w: bw, h: h + 2 };
        ownBox = nd; const hit = !sel2 && overlaps(box); ownBox = null;
        if (hit) continue;
        ctx.font = `${sel2 || nd.d === hov ? 600 : 500} ${size}px ${FONT.sans}`;
        lines.forEach((l, i) => halo(l, x, top + lh * (i + 0.5), C.ink, 3));
        if (withSecond) { ctx.font = `400 ${size - 1.5}px ${FONT.sans}`; halo(second, x, top + lh * (lines.length + 0.5) - 1, C.graphite, 3); }
        placed.push(box); done = true; break;
      }
      if (done) break;
    }
  }
  ctx.globalAlpha = 1;
  if (!M.nodes.length || M.mode === 'empty' || (M.mode === 'scope' && !M.centre.length)) { // nothing in the middle yet: say what goes there
    const msg = M.mode === 'empty' ? ['Start with a dish', 'you already cook'] : !M.nodes.length ? ['Nothing here yet'] : ['Mark what you cook', 'to see what is nearest'];
    ctx.font = `italic 400 ${small ? 15 : 17}px ${FONT.serif}`; ctx.fillStyle = C.graphite;
    msg.forEach((l, i) => ctx.fillText(l, cx, cy + (i - (msg.length - 1) / 2) * 21));
  } else if (M.mode !== 'scope' && !M.rings.length) { ctx.font = `italic 400 15px ${FONT.serif}`; ctx.fillStyle = C.graphite; ctx.fillText('Nothing one step away yet', cx, cy + 96 * k + 30); }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (TEST) canvas.dataset.home = JSON.stringify(M.nodes.map(nd => [nd.d.id, Math.round(zx(nd.x)), Math.round(zy(nd.y)), nd.role]));
  if (te < 1 || tc < 1) draw();
}

/* the panel for the start view: add what you cook, then read what is one step away */
const sugRow = (x, sub) => `<li><a class="row" href="${hD(x.d)}" data-d="${x.d.id}"><span class="g">${glyph(x.d, gsize(x.d.score, 100), rcVar(x.d))}</span><span class="nm">${esc(x.d.name)}${x.d.recipes.length ? `<span class="has">${plural(x.d.recipes.length, 'recipe')}</span>` : ''}</span><span class="rk"></span><span class="sub">${esc(sub)}</span></a></li>`;
const COOK_ICON = '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 6.4l2.5 2.5 5.1-5.6"/></svg>';
function kitchenPanel() {
  const mine = kitchen(), M = homeModel(), nSug = M.t ? TIERS.reduce((s, k) => s + M.t[k].length, 0) : 0;
  let h = head('var(--graphite)', `<h2>What to cook next</h2><p class="meta">${mine.length ? `<span class="nw"><b>${mine.length}</b> ${mine.length === 1 ? 'dish' : 'dishes'} you cook</span> · <span class="nw"><b>${nSug}</b> one step away</span>` : 'Pick 3 dishes you love or cook, and see what to try next.'}</p>`);
  if (mine.length && mine.length < 3) h += `<p class="note" style="margin-top:14px">Pick ${3 - mine.length} more ${3 - mine.length === 1 ? 'dish' : 'dishes'} you love for better suggestions.</p>`;
  h += `<div class="kadd"><input class="filter" id="kadd" type="search" placeholder="Add a dish you love" aria-label="Add a dish you love" autocomplete="off" spellcheck="false"><ul class="list" id="kres"></ul></div>`;
  if (!mine.length) return h + (QUIZ_ON ? TASTE_CARD : '') + sec('Or start with one of these') + `<div class="chips">${STARTERS.map(d => `<button class="chip" data-cook="${d.id}" data-d="${d.id}"><i style="background:${rcVar(d)}"></i>${esc(d.name)}</button>`).join('')}</div>`;
  h += `<div class="chips">${mine.map(d => `<button class="chip on" data-cook="${d.id}" data-d="${d.id}" aria-label="Remove ${esc(d.name)}"><i style="background:${rcVar(d)}"></i>${esc(d.name)}<span class="x" aria-hidden="true">×</span></button>`).join('')}</div>`;
  if (SHAREPLATE_ON) h += `<div class="tacts kacts"><button type="button" class="btn ink" data-kshare>Share my plate</button><button type="button" class="btn" data-ksave>Save image</button></div>`; // v65
  h += recNote();
  for (const k of TIERS) if (M.t[k].length) h += sec(TIER[k][0], M.t[k].length) + `<ul class="list">${M.t[k].map(x => sugRow(x, mine.length > 1 ? `${x.d.cuisine.name} · like your ${x.from.name}` : `${x.d.cuisine.name} · ${x.why}`)).join('')}</ul>`;
  if (!nSug) h += `<p class="empty" style="margin-top:20px">Nothing close yet${onlyRec ? ' with a recipe' : ''}. Add another dish.</p>`;
  return h + (QUIZ_ON ? `<div class="actions" style="margin-top:18px"><button type="button" class="linkbtn" data-tquiz="kitchen">Find your taste type ${ICON.fwd}</button></div>` : '');
}
const TASTE_CARD = `<div class="tqcard"><h4>Not sure where to start?</h4><p>Choose between two dishes, three times. You get a taste type, and the dishes made for it light up on the plate.</p><button type="button" class="btn ink" data-tquiz="kitchen">Find your taste type</button></div>`;
function stepsSection(d) { // on every dish, in every view: where to go from here
  const t = HOME ? homeModel().t : SG.tiers([d], { n: 3, onlyRec }), list = t ? TIERS.flatMap(k => t[k].map(x => [k, x])) : [];
  return list.length ? sec('One step away', list.length) + `<ul class="list">${list.map(([k, x]) => sugRow(x, `${TIER[k][1]} · ${x.d.cuisine.name}${x.why ? ' · ' + x.why : ''}`)).join('')}</ul>` : '';
}
function nearSection() { // inside a cuisine, course or family, in the start view
  const M = homeModel(); if (M.mode !== 'scope') return '';
  if (!KITCHEN.size) return `<p class="note">Mark a few dishes you cook and this shows what here is nearest to them.</p>`;
  return M.near.length ? sec('Nearest to what you cook', M.near.length) + `<ul class="list">${M.near.map(x => sugRow(x, `Like your ${x.from.name}${x.why ? ' · ' + x.why : ''}`)).join('')}</ul>` : `<p class="note">Nothing here is close to what you cook yet.</p>`;
}
document.addEventListener('input', e => { // add-a-dish: a short list of matches under the field, most popular first
  if (e.target.id !== 'kadd') return;
  const q = norm(e.target.value.trim()), out = document.getElementById('kres');
  if (q.length < 2) { out.innerHTML = ''; return; }
  const terms = q.split(/\s+/), hit = [];
  for (const d of dishes) { const n = d.nk || (d.nk = norm(d.name)); if (!KITCHEN.has(d) && terms.every(tm => n.includes(tm))) hit.push([n.startsWith(q) ? 0 : 1, -d.score, d]); }
  hit.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  out.innerHTML = hit.length ? hit.slice(0, 6).map(([, , d]) => `<li><button class="row" data-cook="${d.id}" data-d="${d.id}" data-refocus="1"><span class="g">${glyph(d, gsize(d.score, 100), rcVar(d))}</span><span class="nm">${esc(d.name)}</span><span class="rk">Add</span><span class="sub">${esc(d.cuisine.name)}</span></button></li>`).join('') : `<li><p class="note">No dish by that name. Try one word.</p></li>`;
});
document.addEventListener('keydown', e => { if (e.target.id === 'kadd' && e.key === 'Enter') { const b = document.querySelector('#kres [data-cook]'); if (b) { e.preventDefault(); b.click(); } } });

/* ---------------- five ways to look at the same map ----------------
   Start where you are, infinite zoom, the flat plate (the default), the spiral galaxy and the tiled globe all share one state, one panel, one search and
   the same links. Switching keeps what you had open and moves the camera to it. The choice is remembered on this device. */
const VIEWS = {
  start: { name: 'What to cook next', short: 'Cook next', live: 'What to cook next. The dishes you cook are in the middle, with what is one step away around them.' },
  zoom: { name: 'Infinite zoom', short: 'Zoom', live: 'Infinite zoom. Keep zooming into a dish to go through to its cousin.' },
  plate: { name: 'The whole plate', short: 'Plate', live: 'The whole plate.' },
  galaxy: { name: 'Night sky', short: 'Night sky', live: 'Night sky. Every dish is a star. Scroll to fly in, click a star to open it.' },
  globe: { name: 'Tiled globe', short: 'Globe', live: 'Globe view. Drag to spin, scroll to zoom.' },
};
const ON_VIEWS = new Set([...(KITCHEN_ON ? ['start'] : []), 'plate', ...(NIGHTSKY_ON ? ['galaxy'] : [])]); // Dec 18: Night sky sunset (NIGHTSKY_ON). Infinite zoom and globe are switched off for now (Nov 2026): add them here and unhide their menu items to bring them back. v43: the galaxy is back, as the Night sky
let wantView = null;
const VBTN = document.getElementById('vbtn'), VMENU = document.getElementById('vmenu');
function markView(v) {
  document.getElementById('vname').textContent = VIEWS[v].short;
  { const ic = document.querySelector(`#vmenu [data-v="${v}"] svg`); document.getElementById('vic').innerHTML = ic ? ic.outerHTML : ''; }
  VMENU.querySelectorAll('[data-v]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v)));
}
function setView(v, { save = true } = {}) {
  if (save) track('Switched view', { view: v });
  if (!VIEWS[v] || !ON_VIEWS.has(v)) v = 'plate';
  wantView = v;
  if (v === 'globe' && !GL) { // the globe's layout is a separate file, fetched the first time someone asks for it
    markView('globe'); document.body.classList.add('loadingView'); LIVE.textContent = 'Loading the globe.';
    loadGlobe().then(() => { document.body.classList.remove('loadingView'); if (wantView === 'globe') setView('globe', { save }); },
      () => { document.body.classList.remove('loadingView'); glLoading = null; wantView = VIEW; markView(VIEW); LIVE.textContent = 'The globe did not load. Try again.'; });
    return;
  }
  markView(v);
  if (VIEW === v) return;
  const from = VIEW;
  stopInertia(); clearTimeout(settleTimer); sel.interrupt(); cancelAnimationFrame(g3fly);
  if (from === 'zoom') { renormZF(); clearDives(); }
  VIEW = v; VIEW3D = v === 'globe'; GALAXY = v === 'galaxy'; ZOOMV = v === 'zoom'; HOME = v === 'start';
  if (save) try { localStorage.setItem('recipedia.view2', v); } catch (e) {}
  document.body.classList.toggle('is3d', VIEW3D); document.body.classList.toggle('isgal', GALAXY); document.body.classList.toggle('ishome', HOME);
  if (HOME || from === 'start') { renderPanel(0); renderCrumbs(); announce(); } // the world panel is your kitchen in the start view
  hover = null; hideTip(); setExtent();
  if (VIEW3D) {
    buildGeo(); resize3(); lastZT = d3.zoomTransform(canvas);
    const t = target3d(); Object.assign(G3, { lon: t.lon, lat: Math.max(-35, Math.min(45, t.lat)), s: s30 }); // start from the whole globe, turned toward where you were
    if (S.mode !== 'world') fly3d(t); else draw();
  } else if (GALAXY) galEnter();
  else if (HOME) homeEnter();
  else { lastK = T.k; camTo((from === 'zoom' || from === 'plate') && T.k <= k0 * 60 ? T : targetFor()); } // plate and zoom share a camera; the plate cannot zoom as deep
  LIVE.textContent = VIEWS[v].live;
  hint.textContent = hintText(v); if (hint.hidden || hint.classList.contains('gone')) { hint.hidden = false; hint.classList.remove('gone'); hinted = false; }
  syncColorUI(); measureChrome(); draw();
}
function openViews(on) {
  VMENU.hidden = !on; VBTN.setAttribute('aria-expanded', String(on));
  if (on) (VMENU.querySelector('[aria-checked="true"]') || VMENU.querySelector('[data-v]')).focus();
}
VBTN.addEventListener('click', e => { e.stopPropagation(); openViews(VMENU.hidden); });
VMENU.addEventListener('click', e => { const cb = e.target.closest('[data-color]'); if (cb) { openViews(false); VBTN.focus(); setColor(cb.dataset.color, { user: true }); return; } if (e.target.closest('[data-about]')) { openViews(false); document.getElementById('aboutbtn').click(); return; } if (e.target.closest('[data-browse]')) { track('Opened browse'); openViews(false); aboutFirst = false; worldPanel = true; panelShut = false; if (S.mode !== 'world') goWorld(); else { syncPanel(); renderPanel(0); } return; } const x = e.target.closest('[data-x]'); if (x) { openViews(false); VBTN.focus(); exportCSV(x.dataset.x); return; } const b = e.target.closest('[data-v]'); if (!b) return; openViews(false); VBTN.focus(); setView(b.dataset.v); });
VMENU.addEventListener('keydown', e => {
  const items = [...VMENU.querySelectorAll('button:not([hidden])')].filter(b => b.offsetParent), i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  if (e.key === 'Escape') { e.preventDefault(); openViews(false); VBTN.focus(); }
  if (e.key === 'Tab') openViews(false);
});
document.addEventListener('pointerdown', e => { if (!VMENU.hidden && !e.target.closest('#viewsw')) openViews(false); });
// export: the data the page already holds, written out as CSV in the browser (nothing is fetched)
const csvCell = v => { v = v == null ? '' : Array.isArray(v) ? v.join('; ') : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
let DL = null; // the viewer's download capability: the export items show only where it is available
Promise.resolve(window.claude && window.claude.use ? window.claude.use('downloads') : { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); } }).then(d => { DL = d; }).catch(() => {});
async function downloadCSV(name, rows) {
  if (!DL) { LIVE.textContent = 'Downloads are not available here.'; return; }
  const blob = new Blob(['﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  try { await DL.save({ filename: name, data: blob }); LIVE.textContent = `Saved ${name}.`; }
  catch (err) { const c = err && err.code; LIVE.textContent = c === 'declined' ? 'Download cancelled.' : c === 'rate_limited' ? 'A download is already waiting for you to confirm.' : 'That download did not work here.'; }
}
function exportCSV(what) {
  const day = new Date().toISOString().slice(0, 10);
  if (what === 'recipes') {
    const rows = [['dish_id', 'dish', 'cuisine', 'course', 'family', 'popularity_1_100', 'cook', 'source', 'recipe_title', 'note', 'url', 'added_on_this_device']];
    for (const r of recipes) rows.push([r.dish.id, r.dish.name, r.dish.cuisine.name, r.dish.course.name, r.dish.family.name, r.dish.score, r.author, r.source, r.title, r.note, r.url, r.mine ? 'yes' : '']);
    downloadCSV(`recipedia-recipes-${day}.csv`, rows); return;
  }
  const prof = new Map((RAW.P || []).map(p => [p[0], p]));
  const rows = [['dish_id', 'dish', 'cuisine', 'regional_style', 'course', 'family', 'sub_group', 'popularity_1_100', 'description', 'also_cooked_in', 'recipes', 'related_dishes', 'form', 'base', 'protein', 'flavor', 'technique', 'heat_0_3', 'richness_0_3', 'effort_1_3']];
  for (const d of dishes) { const p = prof.get(d.i) || [];
    rows.push([d.id, d.name, d.cuisine.name, d.tag, d.course.name, d.family.name, d.sub ? d.sub.name : '', d.score, d.gloss, d.also.map(c => c.name), d.recipes.length, d.related.length, p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8]]); }
  downloadCSV(`recipedia-dishes-${day}.csv`, rows);
}
VMENU.querySelector('[data-v="globe"]').addEventListener('pointerenter', () => loadGlobe().catch(() => { glLoading = null; }), { once: true });
/* ---------------- infinite zoom: every dish opens onto a cousin ----------------
   Zoom far enough into a dish and a round window opens in it, showing a related dish in another cuisine with its neighbours around it.
   Keep zooming: once the window fills the screen the camera re-roots inside it, so you are simply there, and the dive carries on.
   Zoom back out before you move on and you come back out through the same window. The plate is the same plate in every frame;
   only the camera jumps, and it jumps where the window hides the seam. */
const PORT = { a: 0.36, off: 0.45, F: 3.4, open0: 70, open1: 130 }; // window radius and drop below the dish's centre (fractions of its label radius); how much of the cousin's family shows; label radius in px at which the window starts and finishes opening
const PORT_KIND = { cousin: 'a cousin', variant: 'a version', version: 'a version', sibling: 'a sister dish', origin: 'shared roots', shares: 'shares a technique', pairs: 'eaten with it', family: 'same family' };
const PORT_ORDER = ['cousin', 'sibling', 'version', 'variant', 'origin', 'shares', 'pairs'];
const hashI = n => { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); return (n ^ (n >>> 15)) >>> 0; };
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
let portCache = { key: '', v: null };
function cousinOf(d) { // a related dish in another cuisine; failing that, a dish of the same kind somewhere else. Never back where you came from.
  const avoid = new Set([...trail, ...dives.map(f => f.host), ...portAvoid]), key = d.i + ':' + [...avoid].map(x => x.i).join(',');
  if (portCache.key === key) return portCache.v;
  let v = null;
  const rel = d.related.filter(r => r.dish.cuisine !== d.cuisine && !avoid.has(r.dish) && r.dish !== d);
  if (rel.length) {
    rel.sort((a, b) => PORT_ORDER.indexOf(a.kind) - PORT_ORDER.indexOf(b.kind) || b.dish.score - a.dish.score);
    v = { dish: rel[0].dish, kind: rel[0].kind };
  } else {
    const n = d.family.subNames[d.sv], l = n && n !== 'Other' ? subLens.get(d.family.id + '.' + slug(n)) : null;
    const pool = (l && l.dishes.some(x => x.cuisine !== d.cuisine) ? l.dishes : d.family.dishes).filter(x => x.cuisine !== d.cuisine && !avoid.has(x));
    if (pool.length) v = { dish: pool[hashI(d.i) % Math.min(5, pool.length)], kind: 'family', what: l ? l.name : d.family.name }; // one of the top few, the same one every time
  }
  portCache = { key, v }; return v;
}
function hostNow() { // the dish being zoomed into: the selected one, or the one under the middle of the view once its family shows every dish
  if (S.mode === 'dish') return S.dish;
  if (S.mode === 'lens' || S.mode === 'world') return null;
  const [wx, wy] = T.invert([W / 2, insetTop + (H - insetTop - insetBottom) / 2]);
  const inB = o => o && wx >= o.bb[0] && wx <= o.bb[2] && wy >= o.bb[1] && wy <= o.bb[3] && d3.polygonContains(o.poly, [wx, wy]);
  const c = S.cuisine && inB(S.cuisine) ? S.cuisine : cuisines.find(inB); if (!c) return null;
  const kc = c.kcs.find(inB), g = kc && kc.groups.find(inB); if (!g || !isFull(g)) return null;
  return g.dishes.find(inB) || null;
}
function portalFor() {
  if (!ZOOMV || portalDepth > 1 || !W) return null;
  const host = hostNow(); if (!host) return null;
  const hg = geom(host); if (!hg) return null;
  const hp = hg.lr * T.k; if (hp < PORT.open0) return null;
  const c = cousinOf(host); if (!c) return null;
  const q = c.dish, H0 = [hg.lx, hg.ly + PORT.off * hg.lr], rho = PORT.a * hg.lr, s = rho / (PORT.F * q.lr);
  const M = new d3.ZoomTransform(s, H0[0] - s * q.lx, H0[1] - s * q.ly); // plate -> plate: the cousin lands in the window
  const open = smooth((hp - PORT.open0) / (PORT.open1 - PORT.open0));
  return { host, q, kind: c.kind, what: c.what, H: H0, rho, M, open, sx: T.applyX(H0[0]), sy: T.applyY(H0[1]), sr: rho * T.k * open,
    state: { mode: 'dish', dish: q, cuisine: q.cuisine, kc: q.kc, group: q.group, sub: q.sub, recipe: null, lens: null, members: null } };
}
function paintPortal(P) { // the same paint, through the window, with the cousin as the selected dish
  const { sx, sy, sr } = P, keep = { T, hover, litGroups, splitAt, placed, S: { ...S } };
  let more = false;
  ctx.save(); ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 2 * Math.PI); ctx.clip();
  const clip0 = CLIP; T = compose(T, P.M); Object.assign(S, P.state); hover = null; portalDepth++; splitAt = splitP[portalDepth]; portAvoid.push(P.host); CLIP = { x: sx, y: sy, r: sr };
  try { paint(); } finally {
    portalDepth--; portAvoid.pop(); CLIP = clip0; T = keep.T; hover = keep.hover; litGroups = keep.litGroups; splitAt = keep.splitAt; placed = keep.placed; Object.assign(S, keep.S);
    ctx.restore();
  }
  // a little depth at the rim, then the rim itself
  const g = ctx.createRadialGradient(sx, sy, sr * 0.7, sx, sy, sr);
  g.addColorStop(0, rgba(C.ink, 0)); g.addColorStop(1, rgba(C.ink, 0.12));
  ctx.beginPath(); ctx.arc(sx, sy, sr, 0, 2 * Math.PI); ctx.fillStyle = g; ctx.fill();
  const hot = hover && hover.type === 'portal';
  ctx.lineWidth = 4; ctx.strokeStyle = C.plate; ctx.stroke(); ctx.lineWidth = hot ? 1.8 : 1.2; ctx.strokeStyle = rgba(C.ink, hot ? 0.75 : 0.42); ctx.stroke();
  if (sr < 130) { // while the window is small, its caption says where it leads
    const text = P.q.name + ' · ' + P.q.cuisine.name, size = 11.5; ctx.font = `italic 500 ${size + 1}px ${FONT.serif}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width, y = sy + sr + 12, box = { x: sx - w / 2 - 3, y: y - size / 2 - 3, w: w + 6, h: size + 6 };
    if (!overlaps(box)) { halo(text, sx, y, rgba(C.ink, 0.8), 3); placed.push(box); }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  if (P.open < 1) more = true;
  return more;
}
const covers = (cx, cy, r) => [[0, 0], [W, 0], [0, H], [W, H]].every(([x, y]) => Math.hypot(x - cx, y - cy) <= r);
function zoomFrames(pk) { // after every camera move in the zoom view: through the window, or back out of it
  const P = portalFor();
  if (P && P.open >= 1 && covers(P.sx, P.sy, P.sr)) return dive(P);
  const f = dives[dives.length - 1];
  if (f && S.mode === 'dish' && S.dish === f.q) {
    const cov = covers(T.applyX(f.q.lx), T.applyY(f.q.ly), PORT.F * f.q.lr * T.k * 1.08); // the window you came in by, seen from this side
    if (!cov && f.armed && T.k < pk && userZoom) return pop(); // only your own zooming takes you back out
    f.armed = cov;
  }
}
function framesRest() { const f = dives[dives.length - 1]; if (f && !f.armed) clearDives(); } // moved away from the window: you live here now
function clearDives() { for (const f of dives) trail.push(f.host); trail.splice(0, Math.max(0, trail.length - 8)); dives.length = 0; }
function dive(P) {
  ZF = compose(ZF, P.M); T = compose(T, P.M);
  dives.push({ host: P.host, q: P.q, M: P.M, armed: true });
  for (const [d, t0] of splitP[1]) if (!splitAt.has(d)) splitAt.set(d, t0);
  splitP[1] = splitP[2]; splitP[2] = new Map();
  diving = true; try { setState({ mode: 'dish', dish: P.q }, { camera: false, history: 'push', auto: true }); } finally { diving = false; }
  setExtent(); hideTip();
  LIVE.textContent = `Through ${P.host.name} into ${P.q.name}, ${P.q.cuisine.name}.`;
}
function pop() {
  const f = dives.pop(), Mi = invT(f.M);
  ZF = compose(ZF, Mi); T = compose(T, Mi);
  diving = true; try { setState({ mode: 'dish', dish: f.host }, { camera: false, history: 'replace', auto: true }); } finally { diving = false; }
  setExtent(); hideTip();
  LIVE.textContent = `Back out to ${f.host.name}, ${f.host.cuisine.name}.`;
}
function diveTo(P) { // a click on the window: fly in until it fills the screen; the dive happens on the way
  renormZF(); stopInertia(); clearTimeout(settleTimer);
  const cy = insetTop + (H - insetTop - insetBottom) / 2, far = Math.max(...[[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => Math.hypot(x - W / 2, y - cy)));
  const kc = far * 1.1 / (PORT.F * P.q.lr), Tc = new d3.ZoomTransform(kc, W / 2 - P.q.lx * kc, cy - P.q.ly * kc); // the camera we want, in the cousin's frame
  const ms = reduceMotion ? 0 : 900;
  sel.interrupt().transition().duration(ms).ease(easeEmph).call(zoom.transform, compose(Tc, invT(P.M)))
    .on('end', () => { const p = portalFor(); if (p && p.q === P.q && !dives.some(f => f.q === P.q)) dive(p); renormZF(); });
}
/* ---------------- picking: a click always goes exactly one level below the current focus ---------------- */
function pick(mx, my) { return VIEW3D ? pick3d(mx, my) : GALAXY ? pickGal(mx, my) : HOME ? pickHome(mx, my) : pick2d(mx, my); }
function pick2d(mx, my) {
  const mk = markAt(mx, my); if (mk) return { type: 'dish', ref: mk.dish, mark: true }; // a marker for a relative off screen
  const P = PORTAL; if (P && P.sr > 8 && Math.hypot(mx - P.sx, my - P.sy) < P.sr) return { type: 'portal', ref: P.q, P }; // the window into a cousin
  const [wx, wy] = T.invert([mx, my]);
  if (wx * wx + wy * wy > R * R) return null;
  const inB = o => o && wx >= o.bb[0] && wx <= o.bb[2] && wy >= o.bb[1] && wy <= o.bb[3] && d3.polygonContains(o.poly, [wx, wy]);
  const dishAt = g => {
    if (!isFull(g)) { if (inB(g.more)) return { type: 'more', ref: g }; const d = g.dishes.slice(0, TOP).find(d => inB(d.compact)); return d ? { type: 'dish', ref: d } : null; }
    const d = g.dishes.find(inB); return d ? { type: 'dish', ref: d } : null;
  };
  const subAt = g => (isFull(g) && g.subs.length ? g.subs.find(inB) : null);
  // lit dishes (a lens, a dish's relatives, the has-recipes filter) are clickable wherever they are
  if (S.mode === 'lens' || S.mode === 'dish' || onlyRec) {
    const lit = S.mode === 'lens' ? S.members : S.mode === 'dish' ? new Set([...S.dish.related.map(r => r.dish), ...(S.recipe ? S.recipe.who.recipes.map(r => r.dish) : [])]) : new Set();
    if (onlyRec) withRecipes.forEach(d => lit.add(d));
    for (const d of lit) { const gd = geom(d); if (gd && px(gd) > 3 && inB(gd) && d !== S.dish) return { type: 'dish', ref: d }; }
  }
  const c = cuisines.find(inB); if (!c) return null;
  const kc = c.kcs.find(inB), g = kc && kc.groups.find(inB), sg = g && subAt(g), dt = g && dishAt(g);
  const chain = [{ type: 'cuisine', ref: c }];
  if (kc) chain.push({ type: 'course', ref: kc });
  if (g) chain.push({ type: 'group', ref: g });
  if (sg) chain.push({ type: 'sub', ref: sg });
  if (dt) chain.push(dt);
  const big = h => h.type === 'more' ? px(h.ref.more) >= 10 : px(h.type === 'dish' ? geom(h.ref) || h.ref : h.ref) >= 10;
  return chooseFromChain(chain, big, () => { // inside the selected dish: its recipe tiles
    if (namesRecipes(S.dish)) { const tl = recipeTiles(S.dish).find(inB); if (tl) return { type: 'recipe', ref: tl.r }; }
    return { type: 'dish', ref: S.dish, here: true };
  });
}
function chooseFromChain(chain, big, inSelected) { // chain: cuisine > course > family > sub-group > dish under the pointer
  const focus = S.mode === 'cuisine' ? S.cuisine : S.mode === 'course' ? S.kc : S.mode === 'group' ? S.group : S.mode === 'sub' ? S.sub : S.mode === 'dish' ? S.dish : null;
  const fi = focus ? chain.findIndex(h => h.ref === focus) : -1, inFocus = !focus || fi >= 0;
  if (S.mode === 'dish' && inFocus) return inSelected();
  // one level in, or a sibling at the focus's own level (or, failing that, the level above it)
  const levels = ['cuisine', 'course', 'group', 'sub', 'dish'], ft = { cuisine: 'cuisine', course: 'course', group: 'group', sub: 'sub', dish: 'dish' }[S.mode];
  let want = 0;
  if (focus && inFocus) want = fi + 1;
  else if (focus) { for (let l = levels.indexOf(ft); l >= 0 && want === 0; l--) { const j = chain.findIndex(h => h.type === levels[l] || (levels[l] === 'dish' && h.type === 'more')); if (j >= 0) want = j; } }
  want = Math.min(want, chain.length - 1);
  while (want > 0 && !big(chain[want])) want--;
  return chain[want];
}
const tip = document.getElementById('tip');
function hideTip() { tip.hidden = true; }
function showTip(h, mx, my) {
  if (!h || matchMedia('(hover: none)').matches) return hideTip();
  const o = h.ref; let t = '', s = '', e = '';
  if (h.type === 'cuisine') { t = o.name; s = `${NUM.format(o.dishes.length)} dishes · #${o.rank} of ${cuisines.length}`; }
  else if (h.type === 'course') { t = o.course.name; s = `${o.dishes.length} ${o.cuisine.name} dishes · ${o.groups.slice(0, 3).map(g => g.family.name).join(', ')}`; }
  else if (h.type === 'group') { t = o.family.name; s = `${o.dishes.length} ${o.cuisine.name} dishes · ${o.dishes.slice(0, 3).map(d => d.name).join(', ')}`; }
  else if (h.type === 'more') { t = `${o.dishes.length - TOP} more ${o.family.name.toLowerCase()}`; s = `Zoom in or click to see all ${o.dishes.length}.`; }
  else if (h.type === 'sub') { t = o.name; s = `${o.dishes.length} ${o.cuisine.name} ${o.family.name.toLowerCase()} · ${o.dishes.slice(0, 3).map(d => d.name).join(', ')}`; }
  else if (h.type === 'recipe') { t = o.author; s = `${o.title} · ${o.source}`; }
  else if (h.type === 'region') { t = o.name; s = `${o.cuisines.length} cuisines`; }
  else if (h.type === 'portal') { const P = h.P; t = o.name; s = `${o.cuisine.name} · ${P.kind === 'family' ? 'more ' + P.what.toLowerCase() : PORT_KIND[P.kind] + ' of ' + P.host.name}`; e = 'Zoom in or click to go through'; }
  else { t = o.name; s = [h.mark ? o.cuisine.name : '', o.gloss, `#${o.rankG} in ${o.family.name}`].filter(Boolean).join(' · '); if (o.recipes.length) e = plural(o.recipes.length, 'recipe'); if (h.why) s = `${o.cuisine.name} · ${h.why}`; if (h.add) e = 'Click to add it to what you cook'; }
  tip.innerHTML = `<b>${esc(t)}</b><span>${esc(s)}</span>${e ? `<em>${esc(e)}</em>` : ''}`;
  tip.hidden = false;
  tip.style.left = Math.min(W - tip.offsetWidth - 12, mx + 16) + 'px';
  tip.style.top = Math.min(H - tip.offsetHeight - 12, my + 16) + 'px';
}
const hkey = h => h ? h.type + (h.ref.i ?? h.ref.id) : '';
canvas.addEventListener('mousemove', e => {
  const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  const h = pick(mx, my);
  canvas.classList.toggle('pointer', !!h && (!h.here || (S.mode === 'dish' && openDish !== S.dish)));
  const nh = h && h.type === 'more' ? { type: 'more', ref: h.ref.more, g: h.ref } : h;
  if (hkey(nh) !== hkey(hover)) { hover = nh; draw(); threadHover(h && h.type === 'dish' ? h.ref : null); }
  showTip(h && !h.here ? h : null, mx, my);
});
canvas.addEventListener('mouseleave', () => { hover = null; hideTip(); draw(); threadHover(null); });
function act(h) {
  if (!h) return goBack();
  if (h.here) { if (S.mode === 'dish' && openDish !== S.dish) { openDish = S.dish; panelShut = false; syncPanel(); } return null; } // tapping the dish you zoomed onto opens it
  if (h.add) return setCook(h.ref, true);
  if (h.type === 'portal') return diveTo(h.P);
  if (h.type === 'cuisine') return goCuisine(h.ref);
  if (h.type === 'course') return goCourse(h.ref);
  if (h.type === 'group') return goGroup(h.ref);
  if (h.type === 'sub') return goSub(h.ref);
  if (h.type === 'more') return goGroup(h.ref); // the family fills the view, so every dish appears
  if (h.type === 'dish') return h.here ? null : goDish(h.ref);
  if (h.type === 'recipe') {
    if (S.recipe === h.ref) { // a second tap on the chosen recipe opens it
      window.open(h.ref.url, '_blank', 'noopener');
      let site = ''; try { site = new URL(h.ref.url).hostname.replace(/^www\./, ''); } catch (e) {}
      track('Clicked out', { kind: 'recipe', via: 'tile', site, dish: h.ref.dish.name, cuisine: h.ref.dish.cuisine.name });
      if (window.mkNote) mkNote(h.ref); // v66
      return null;
    }
    return goDish(h.ref.dish, h.ref);
  }
}
sel.on('click', e => { const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, h = pick(mx, my); hideHint(); tapAt(mx, my, h); act(h); });
/* Plate heatmap data. Taps and resting views are sent in plate coordinates (x, y from -1 to 1, centre 0,0, zoom 1 = whole plate),
   so the same spot means the same dish whatever the camera did. Only on the flat plate, only where tracking is on. */
function tapAt(mx, my, h) {
  if (!PH_ON || VIEW3D || GALAXY || HOME || !W) return;
  const [wx, wy] = T.invert([mx, my]), r = h && h.ref;
  track('Tapped plate', { x: +(wx / R).toFixed(3), y: +(wy / R).toFixed(3), zoom: +(T.k / k0).toFixed(1), hit: h ? h.type : 'nothing', name: r ? r.name || r.title || '' : '' });
}
const LOOK = { key: '', t0: 0 };
function lookNow() {
  if (!PH_ON || document.hidden || VIEW3D || GALAXY || HOME || !W) return null;
  const [wx, wy] = T.invert([W / 2, insetTop + (H - insetTop - insetBottom) / 2]), z = T.k / k0, st = 0.05 / Math.max(1, z);
  const x = Math.round(wx / R / st) * st, y = Math.round(wy / R / st) * st, zz = Math.round(Math.log2(Math.max(1, z)) * 2);
  return { key: `${x.toFixed(4)},${y.toFixed(4)},${zz}`, x: +(wx / R).toFixed(3), y: +(wy / R).toFixed(3), zoom: +z.toFixed(1) };
}
function lookFlush(end) {
  if (LOOK.key && end - LOOK.t0 >= 1500) track('Looked at', { x: LOOK.x, y: LOOK.y, zoom: LOOK.zoom, seconds: Math.round((end - LOOK.t0) / 100) / 10, cuisine: LOOK.cuisine, dish: LOOK.dish, mode: LOOK.mode, panel: LOOK.panel });
  LOOK.key = '';
}
if (PH_ON) {
  setInterval(() => { // every second: if the view has moved, log how long the last one was held
    const l = lookNow(), t = Date.now();
    if (l && l.key === LOOK.key) return;
    lookFlush(t);
    if (l) Object.assign(LOOK, l, { t0: t, cuisine: S.cuisine ? S.cuisine.name : '', dish: S.dish ? S.dish.name : '', mode: S.mode, panel: !document.body.classList.contains('nopanel') });
  }, 1000);
  addEventListener('pagehide', () => lookFlush(Date.now()));
  document.addEventListener('visibilitychange', () => { if (document.hidden) lookFlush(Date.now()); });
}

/* keyboard: arrows move between neighbors on the map, Enter goes in, Escape goes out */
function siblings() {
  if (S.mode === 'dish') return (S.sub ? S.sub.dishes : S.group.dishes).filter(d => geom(d));
  if (S.mode === 'sub') return S.group.subs;
  if (S.mode === 'group') return S.kc.groups;
  if (S.mode === 'course') return S.cuisine.kcs;
  return cuisines;
}
const current = () => S.mode === 'dish' ? S.dish : S.mode === 'sub' ? S.sub : S.mode === 'group' ? S.group : S.mode === 'course' ? S.kc : S.mode === 'cuisine' ? S.cuisine : null;
function goNode(o) { if (dishById.get(o.id) === o) return goDish(o); if (subs[o.i] === o) return goSub(o); if (groups[o.i] === o) return goGroup(o); if (kcs[o.i] === o) return goCourse(o); return goCuisine(o); }
function stepArrow(dx, dy) {
  if (HOME) return homeStep(dx, dy);
  const sib = siblings(), cur = current();
  const at = o => { const g = o.score !== undefined ? geom(o) || o : o; return [g.lx, g.ly]; };
  if (!cur || !sib.includes(cur)) { // nothing focused yet: start from the most popular cuisine
    return goCuisine(cuisineRank[0]);
  }
  const [x0, y0] = at(cur); let best = null, bs = Infinity;
  for (const o of sib) {
    if (o === cur) continue;
    const [x, y] = at(o), vx = x - x0, vy = y - y0, d = Math.hypot(vx, vy); if (!d) continue;
    const cos = (vx * dx + vy * dy) / d; if (cos < 0.35) continue;
    const s = d * (1 + 2.2 * (1 - cos)); if (s < bs) { bs = s; best = o; }
  }
  if (best) goNode(best);
}
function enter() {
  if (HOME) { if (S.mode === 'dish' && !S.recipe && S.dish.recipes.length) goDish(S.dish, S.dish.recipes[0]); return; }
  if (S.mode === 'world' || S.mode === 'lens') return goCuisine(cuisineRank[0]);
  if (S.mode === 'cuisine') return goCourse([...S.cuisine.kcs].sort((a, b) => b.weight - a.weight)[0]);
  if (S.mode === 'course') return goGroup(S.kc.groups[0]);
  if (S.mode === 'group') return S.group.subs.length ? goSub(S.group.subs[0]) : goDish(S.group.dishes[0]);
  if (S.mode === 'sub') return goDish(S.sub.dishes[0]);
  if (S.mode === 'dish' && !S.recipe && S.dish.recipes.length) return goDish(S.dish, S.dish.recipes[0]);
}
const zoomBy = f => (renormZF(), VIEW3D) ? fly3d({ lon: G3.lon, lat: G3.lat, s: Math.max(s30 * 0.8, Math.min(s30 * 900, G3.s * f)) }, settle) : sel.interrupt().transition().duration(reduceMotion ? 0 : 220).ease(easeEmph).call(zoom.scaleBy, f).on('end', () => settle());
canvas.addEventListener('keydown', e => {
  const A = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (A) { e.preventDefault(); return stepArrow(...A); }
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); return enter(); }
  if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); return goBack(); }
  if (e.key === '+' || e.key === '=') { e.preventDefault(); return zoomBy(1.6); }
  if (e.key === '-' || e.key === '_') { e.preventDefault(); return zoomBy(1 / 1.6); }
});

/* ---------------- related dishes: quiet threads ----------------
   A selected dish's relatives light up where they already sit on the plate. A hairline joins each one to the selected dish;
   relatives off screen get a short marker at the edge of the view, pointing their way. Nothing moves except a short fade. */
let threadT0 = 0, threadHot = null, edgeMarks = [];
const DASH = { cousin: [], origin: [], variant: [5, 4], version: [5, 4], sibling: [5, 4], pairs: [1.5, 4.5], shares: [1.5, 4.5], cook: [1.5, 3.5] };
function threadItems() {
  if (S.mode !== 'dish' || tourOn) return []; // v49: a tour draws its own ink line instead
  if (S.recipe) return S.recipe.who.recipes.filter(r => r.dish !== S.dish).map(r => ({ dish: r.dish, kind: 'cook', why: 'also by ' + r.who.name }));
  return S.dish.related;
}
function threadsStart(delay = 0) { threadT0 = now() + (reduceMotion ? 0 : delay); threadHot = null; edgeMarks = []; }
function threadHover(d) { if (threadHot !== d) { threadHot = d; draw(); } }
function outlinePoint(o, tx, ty) { // where the line from a cell's label point toward (tx, ty) leaves the cell, in screen px
  const cx = T.applyX(o.lx), cy = T.applyY(o.ly), dx = tx - cx, dy = ty - cy, P = o.poly; let best = 1;
  for (let i = 0; i < P.length; i++) {
    const ax = T.applyX(P[i][0]), ay = T.applyY(P[i][1]), bx = T.applyX(P[(i + 1) % P.length][0]), by = T.applyY(P[(i + 1) % P.length][1]);
    const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex; if (Math.abs(den) < 1e-9) continue;
    const tt = ((ax - cx) * ey - (ay - cy) * ex) / den, u = ((ax - cx) * dy - (ay - cy) * dx) / den;
    if (tt > 0 && tt < best && u >= 0 && u <= 1) best = tt;
  }
  return [cx + dx * best, cy + dy * best];
}
function threadsPaint(t) {
  edgeMarks = [];
  const items = threadItems(); if (!items.length) return false;
  const a = reduceMotion ? 1 : easeOut((t - threadT0) / 320);
  if (a <= 0) return true; // wait for the camera to land
  const src = (S.recipe && namesRecipes(S.dish) && tileOf(S.recipe)) || geom(S.dish) || S.dish;
  const sx = T.applyX(src.lx), sy = T.applyY(src.ly);
  const top = insetTop + 4, bot = H - insetBottom - 8, left = 8, right = W - 8, off = [];
  ctx.save(); ctx.lineCap = 'round';
  for (const it of items) {
    const g = geom(it.dish) || (it.dish.group.more && !isFull(it.dish.group) ? it.dish.group.more : it.dish.group);
    const tx = T.applyX(g.lx), ty = T.applyY(g.ly);
    if (!(tx > left && tx < right && ty > top && ty < bot)) { off.push({ it, tx, ty }); continue; }
    if (Math.hypot(tx - sx, ty - sy) < 6) continue;
    const [x1, y1] = outlinePoint(src, tx, ty), [x2, y2] = outlinePoint(g, sx, sy), mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
    const hot = threadHot === it.dish;
    ctx.strokeStyle = rgba(C.ink, (hot ? 0.8 : 0.42) * a); ctx.lineWidth = hot ? 1.6 : 1.1; ctx.setLineDash(DASH[it.kind] || []);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(mx - dy * 0.1, my + dx * 0.1, x2, y2); ctx.stroke();
  }
  ctx.setLineDash([]);
  // relatives off screen: a short name at the edge of the view, with a small arrow toward where the dish is
  ctx.font = `500 12px ${FONT.sans}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const ox = Math.max(left + 60, Math.min(right - 60, sx)), oy = Math.max(top + 30, Math.min(bot - 30, sy));
  const sg = geom(S.dish) || S.dish, sb = { x: T.applyX(sg.bb[0]) - 4, y: T.applyY(sg.bb[1]) - 4, w: (sg.bb[2] - sg.bb[0]) * T.k + 8, h: (sg.bb[3] - sg.bb[1]) * T.k + 8 }; // markers keep off the selected dish
  const onDish = b => b.x < sb.x + sb.w && b.x + b.w > sb.x && b.y < sb.y + sb.h && b.y + b.h > sb.y;
  for (const o of off) {
    let dx = o.tx - ox, dy = o.ty - oy; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const tX = dx > 0 ? (right - ox) / dx : dx < 0 ? (left - ox) / dx : Infinity, tY = dy > 0 ? (bot - oy) / dy : dy < 0 ? (top - oy) / dy : Infinity, tt = Math.min(tX, tY);
    const ex = ox + dx * tt, ey = oy + dy * tt, d = o.it.dish;
    const text = d.name + (d.cuisine === S.dish.cuisine ? '' : ' · ' + d.cuisine.name), w = ctx.measureText(text).width + 18, h = 20;
    const alongY = Math.abs(dx) * (right - left) > Math.abs(dy) * (bot - top); // on a side edge the markers stack vertically
    let box = null;
    for (const n of [0, 1, -1, 2, -2, 3, -3]) {
      const b = { x: Math.max(left, Math.min(right - w, ex - w / 2 - dx * w / 2)) + (alongY ? 0 : n * (w * 0.6)), y: Math.max(top, Math.min(bot - h, ey - h / 2 - dy * h / 2)) + (alongY ? n * (h + 4) : 0), w, h };
      if (b.x >= left && b.x + w <= right && b.y >= top && b.y + h <= bot && !overlaps(b) && !onDish(b)) { box = b; break; }
    }
    if (!box) continue;
    placed.push(box); edgeMarks.push({ ...box, dish: d, dx, dy, tx: o.tx, ty: o.ty });
    const hot = threadHot === d, ink = rgba(C.ink, (hot ? 1 : 0.78) * a);
    // the arrow sits before the name (after it when the dish is off to the right), turned toward the dish
    const ax = box.x + (dx > 0.4 ? w - 7 : 7), ay = box.y + h / 2, tx0 = 0;
    const textX = box.x + (dx > 0.4 ? 6 : 15);
    ctx.lineJoin = 'round'; ctx.strokeStyle = rgba(C.plate, 0.85 * a); ctx.lineWidth = 3; ctx.strokeText(text, textX, box.y + h / 2); ctx.fillStyle = ink; ctx.fillText(text, textX, box.y + h / 2);
    ctx.save(); ctx.translate(ax + tx0, ay); ctx.rotate(Math.atan2(dy, dx)); ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(3.5, 0); ctx.moveTo(0.5, -3); ctx.lineTo(3.5, 0); ctx.lineTo(0.5, 3); ctx.strokeStyle = ink; ctx.lineWidth = 1.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore(); // a small arrow toward the dish
    if (hot) { ctx.strokeStyle = rgba(C.ink, 0.5); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(textX, box.y + h - 3); ctx.lineTo(textX + w - 24, box.y + h - 3); ctx.stroke(); }
  }
  ctx.textAlign = 'center'; ctx.restore();
  if (TEST) canvas.dataset.marks = JSON.stringify(edgeMarks.map(m => [m.dish.id, Math.round(m.x + m.w / 2), Math.round(m.y + m.h / 2)]));
  return a < 1;
}
const markAt = (mx, my) => edgeMarks.find(b => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);

/* ---------------- panel ---------------- */
const P = document.getElementById('pbody');
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const PL = { dish: 'dishes', family: 'families' };
const plural = (n, w) => `${NUM.format(n)} ${n === 1 ? w : (PL[w] || w + 's')}`;
const mainTitle = t => t.split(':')[0].trim();
const hC = c => '#c-' + c.id, hK = k => '#k-' + k.cuisine.id + '.' + k.course.id, hG = g => '#g-' + g.cuisine.id + '.' + g.family.id, hS = sg => '#s-' + sg.cuisine.id + '.' + sg.family.id + '.' + sg.slug, hV = l => '#v-' + l.id, hD = d => '#d-' + d.id, hR = r => '#r-' + r.i, hF = f => '#f-' + f.id, hA = a => '#a-' + a.id, hW = w => '#w-' + w.id, hB = b => '#b-' + b.i, hT = t => '#t-' + t.cuisine.id + '.' + slug(t.name);
const KSHORT = { cousin: 'Cousin', origin: 'Origin', variant: 'Version', version: 'Version', sibling: 'Sister dish', pairs: 'Eaten with', shares: 'Shares', cook: 'Same cook' };
const F = list => onlyRec ? list.filter(d => d.recipes.length) : list;
const recNote = () => onlyRec ? `<p class="note">Showing dishes with recipes only. <button class="linkbtn" data-unrec>Show every dish</button></p>` : '';
const chipC = c => `<a class="chip" href="${hC(c)}" data-c="${c.id}"><i style="background:var(--${c.region.id})"></i>${esc(c.name)}</a>`;
const buyLinks = b => { const q = encodeURIComponent(`${mainTitle(b.title)} ${b.author}`); return `<div class="buy"><a href="https://bookshop.org/search?keywords=${q}" target="_blank" rel="noopener noreferrer">Bookshop ${ICON.ext}</a><a href="https://www.amazon.com/s?k=${q}&i=stripbooks" target="_blank" rel="noopener noreferrer">Amazon ${ICON.ext}</a></div>`; };
const bookItem = (b, note) => `<li class="book"><p class="bt"><a href="${hB(b)}">${esc(mainTitle(b.title))}</a></p><p class="ba">${esc(b.author)}${b.year ? ' · ' + b.year : ''}</p>${b.why ? `<p class="bw">${esc(b.why)}</p>` : ''}${note ? `<p class="bsig">${note}</p>` : ''}${buyLinks(b)}</li>`;
const dishRow = (d, rank, sub, cls = '') => `<li><a class="row${cls}" href="${hD(d)}" data-d="${d.id}" data-name="${esc(norm(d.name))}"><span class="g">${glyph(d, gsize(d.score, 100), rcVar(d))}</span><span class="nm">${esc(d.name)}${d.recipes.length ? `<span class="has">${plural(d.recipes.length, 'recipe')}</span>` : ''}</span><span class="rk">${rank}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</a></li>`;
const recipeRow = (r, rank, sub) => `<li><a class="row" href="${hR(r)}" data-r="${r.i}"><span class="g">${glyph(r.dish, gsize(r.dish.score, 100), rcVar(r.dish))}</span><span class="nm">${esc(r.dish.name)}</span><span class="rk">${rank}</span><span class="sub">${esc(sub)}</span></a></li>`;
const sec = (title, n) => `<div class="sec"><h3>${esc(title)}</h3>${n !== undefined && n !== '' ? `<span class="n">${n}</span>` : ''}</div>`;
const searchLine = name => { const q = encodeURIComponent(name), qr = encodeURIComponent(name + ' recipe'), a = (u, t) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`; return `<p class="out outq">More on ${a('https://www.seriouseats.com/search?q=' + q, 'Serious Eats')} · ${a('https://cooking.nytimes.com/search?q=' + q, 'NYT Cooking')} · ${a('https://www.bbcgoodfood.com/search?q=' + q, 'BBC Good Food')} · ${a('https://www.google.com/search?q=' + qr, 'Google')}</p>`; };
const searchOut = (name, lead) => { const q = encodeURIComponent(name), qr = encodeURIComponent(name + ' recipe'); return `<p class="note">${lead}</p><div class="out"><a href="https://www.seriouseats.com/search?q=${q}" target="_blank" rel="noopener noreferrer">Serious Eats ${ICON.ext}</a><a href="https://cooking.nytimes.com/search?q=${q}" target="_blank" rel="noopener noreferrer">NYT Cooking ${ICON.ext}</a><a href="https://www.bbcgoodfood.com/search?q=${q}" target="_blank" rel="noopener noreferrer">BBC Good Food ${ICON.ext}</a><a href="https://www.google.com/search?q=${qr}" target="_blank" rel="noopener noreferrer">Google ${ICON.ext}</a></div>`; };

/* the specimen: the current node drawn as it sits on the plate, with its own subdivisions */
function specimen(node, children, color, opts = {}) {
  const [x0, y0, x1, y1] = opts.box || node.bb, w = x1 - x0, h = y1 - y0, s = 70 / Math.max(w, h), ox = 3 + (70 - w * s) / 2, oy = 3 + (70 - h * s) / 2;
  const d = p => { let o = ''; for (let i = 0; i < p.length; i++) o += (i ? 'L' : 'M') + (ox + (p[i][0] - x0) * s).toFixed(1) + ' ' + (oy + (p[i][1] - y0) * s).toFixed(1); return o + 'Z'; };
  const maxW = Math.max(...children.map(c => c.w || 1));
  let out = `<svg class="specimen" viewBox="0 0 76 76" aria-hidden="true">`;
  if (opts.plate) out += `<circle cx="38" cy="38" r="35.6" fill="var(--plate)" stroke="var(--rule)"/>`;
  for (const c of children) out += `<path d="${d(c.poly)}" fill="${c.color || color}" fill-opacity="${c.hatch ? 0.08 : opts.glyph ? '0.16' : (0.22 + 0.42 * Math.sqrt((c.w || 1) / maxW)).toFixed(2)}" stroke="var(--card)" stroke-width="${c.hatch ? 0.6 : 0.9}" stroke-linejoin="round"${c.hatch ? ' stroke-dasharray="1.5 1.5"' : ''}/>`;
  if (!opts.plate) out += `<path d="${d(node.poly)}" fill="none" stroke="${color}" stroke-width="1.2" stroke-linejoin="round"/>`;
  if (opts.glyph && node.lr) { const gz = Math.max(30, Math.min(46, node.lr * s * 2.3)); out += glyphSVG(opts.glyph, color, ox + (node.lx - x0) * s, oy + (node.ly - y0) * s, gz); } // the dish's family glyph, centered on its tile, on a lighter fill so the full hue reads
  return out + '</svg>';
}
function head(rc, inner, spec) { return `<header class="spec" style="--rc:${rc}"><div class="txt">${inner}</div>${spec || ''}</header>`; }

let openFam = null;
const shown = new Set();
const FOLD = 3; // lists in the panel show a few, then a quiet "…" row that opens the rest in place
const foldList = (key, items, n = FOLD) => shown.has(key) ? items : items.slice(0, n);
const moreRow = (key, items, n = FOLD) => !shown.has(key) && items.length > n ? `<button class="morebtn" data-show="${key}"><span class="dots" aria-hidden="true">…</span>${items.length - n} more</button>` : '';
function famBlock(g, link) {
  const open = !link && openFam === g, maxW = g.kc.groups[0].weight, nr = F(g.dishes).length;
  if (onlyRec && !nr) return ''; // "Has recipes" hides families with nothing to cook from yet
  const gl = `<span class="g">${glyph(g, gsize(g.weight, maxW), rcVar(g))}</span>`;
  const top = `${gl}<span class="nm">${esc(g.family.name)}</span><span class="end">${onlyRec ? `${nr} of ${g.dishes.length}` : plural(g.dishes.length, 'dish')}${link ? ICON.fwd : ICON.chev}</span>${open ? '' : `<span class="sub">${esc(F(g.dishes).slice(0, 3).map(d => d.name).join(', '))}</span>`}`;
  let h = `<div class="fam${open ? ' open' : ''}">` + (link ? `<a class="famhead${S.group === g ? ' hl' : ''}" href="${hG(g)}" data-g="${g.i}">${top}</a>` : `<button class="famhead${S.group === g ? ' hl' : ''}" data-acc="${g.i}" data-g="${g.i}" aria-expanded="${open}">${top}</button>`);
  if (open) {
    h += `<div class="famlist">` + (g.subs.length ? `<p class="subline">${g.subs.map(sg => `<a href="${hS(sg)}" data-s="${sg.i}">${esc(sg.name)}</a>`).join(' · ')}</p>` : '') + `<ul class="list">${F(g.dishes).slice(0, TOP).map(d => dishRow(d, d.rankG, d.gloss)).join('')}</ul>`;
    h += `<div class="actions"><a class="linkbtn" href="${hG(g)}">${g.dishes.length > TOP ? `All ${g.dishes.length} ${esc(g.family.name.toLowerCase())}` : `Open ${esc(g.family.name.toLowerCase())}`} ${ICON.fwd}</a><a class="linkbtn" href="${hF(g.family)}">${esc(g.family.name)} everywhere</a></div></div>`;
  }
  return h + `</div>`;
}
function groupList(g) { // every dish, ranked; a split family lists them under its sub-groups
  const list = F(g.dishes), n = list.length;
  let h = sec(onlyRec ? 'Dishes with recipes' : g.subs.length ? 'Every dish, by group' : 'Every dish, most popular first', onlyRec ? `${n} of ${g.dishes.length}` : g.dishes.length);
  if (n > 12) h += `<input class="filter" id="flt" type="search" placeholder="Filter ${n} ${esc(g.family.name.toLowerCase())}" aria-label="Filter this list" autocomplete="off">`;
  if (g.subs.length) {
    h += `<div id="glist">` + g.subs.map(sg => { const l = F(sg.dishes); if (!l.length) return ''; const maxW = Math.max(...g.subs.map(x => x.weight));
      return `<section class="subsec"><a class="subhead" href="${hS(sg)}" data-s="${sg.i}"><span class="g">${glyph(sg, gsize(sg.weight, maxW), rcVar(sg))}</span><span class="t">${esc(sg.name)}</span><span class="c">${l.length}${ICON.fwd}</span></a><ul class="list">${l.map(d => dishRow(d, d.rankG, d.gloss, S.dish === d ? ' hl' : '')).join('')}</ul></section>`; }).join('') + `</div>`;
  } else h += `<ul class="list" id="glist">${list.map(d => dishRow(d, d.rankG, d.gloss, S.dish === d ? ' hl' : '')).join('')}</ul>`;
  if (!n) h += `<p class="empty">No ${esc(g.family.name.toLowerCase())} here have recipes yet.</p>`;
  return h;
}
function aboutHTML() {
  let h = '';
    h += sec('About') + `<div class="about"><p>Recipedia maps ${NUM.format(dishes.length)} dishes from ${cuisines.length} cuisines. Click or tap your way in: a cuisine, then a course, then a kind of dish, then the dish. Inside a dish, each cell is one cook's recipe.</p><p>Bigger tiles are better-known dishes. A dot after a name means it has a recipe. Striped tiles hold more dishes; zoom in to open them.</p><p>${KITCHEN_ON ? '<b>What to cook next</b>: pick 3 dishes you already make, and Recipedia suggests what to try next, from close cousins to a leap. ' : ''}<b>Surprise me</b> jumps to a random dish with a recipe; the arrow next to it picks a course.</p><p><b>Today's dish</b> is one well-known dish a day, the same for everyone; it sits under the wordmark.${KITCHEN_ON && QUIZ_ON ? ' Not sure what you cook? <b>Find your taste type</b> in What to cook next: three quick picks.' : ''}${NIGHTSKY_ON ? ' The View menu also has the <b>Night sky</b>, every dish a star.' : ''}</p><p>Recipedia hosts no recipes. Each recipe is a link to the original page, credited to its cook or site, so the traffic goes to the people who wrote it.</p><p>The dishes, popularity estimates and recipe links were gathered with the help of AI. Every link was opened and checked when it was added, but expect some mistakes and gaps. Dishes with no recipe yet are ones where no trustworthy recipe turned up.</p><p>Visits are recorded anonymously, including where people tap and zoom, to see how the map gets used and make it better.</p></div>`;
  return h;
}
/* v64: the dish at a glance (mockup 7). Four small readings in one row (heat, richness, effort from the flavor profile,
   and how many recipes), then the key ingredients and the tastes in a line each. Every dish has a profile; a dish
   without one shows nothing here. It sits under Cook it and Save (v61), not above them, so the recipe button stays in
   the sheet's first screen. */
function glanceHtml(d) {
  const p = d.prof; if (!p) return '';
  const meter = (n, of) => `<span class="gm" aria-hidden="true">${[0, 1, 2].map(i => `<i${i < n ? ' class="on"' : ''}></i>`).join('')}</span>`;
  const cell = (k, n, word) => `<div class="gc"><span class="gk">${k}</span>${meter(n)}<span class="gw">${word}</span></div>`;
  const H = LENSES.heat.steps, Rr = LENSES.rich.steps, E = LENSES.effort.steps, nr = d.recipes.length;
  const ing = [...(p.base || []), ...(p.protein || []).filter(x => x !== 'veg')].map(x => x.replace(/-/g, ' ')).filter((x, i, a) => a.indexOf(x) === i);
  let h = `<div class="glance"><div class="grow">${cell('Heat', p.heat, H[p.heat] || '')}${cell('Rich', p.rich, Rr[p.rich] || '')}${cell('Effort', p.effort, E[p.effort - 1] || '')}<div class="gc"><span class="gk">Recipes</span><span class="gn">${nr}</span><span class="gw">${nr === 1 ? 'cook' : 'cooks'}</span></div></div>`;
  if (ing.length) h += `<p class="gl"><span class="gk">Key ingredients</span>${esc(ing.join(' · ').replace(/^./, c => c.toUpperCase()))}</p>`;
  if (p.flavor && p.flavor.length) h += `<p class="gl"><span class="gk">Tastes</span><i>${esc(p.flavor.join(', '))}</i></p>`;
  return h + `</div>`;
}
/* end v64 */
/* v63: labels on a dish's recipes (mockup 6), so the list says why you might pick each one. Built only from facts we
   already hold, in our own words: the time from the recipe comparisons (Quickest and Longest when two or more recipes
   have a time and they differ), and a few plain tags found in our own note and comparison line for the recipe (pressure
   cooker, weeknight, traditional, vegetarian and so on). At most three per recipe. "Quickest first" sorts by that time;
   recipes with no time keep their order after the timed ones. The choice is kept on this device (recipedia.rsort). */
var RSORT = 'list'; try { RSORT = localStorage.getItem('recipedia.rsort') || 'list'; } catch (e) {}
const REC_TAGS = [[/pressure cooker|instant pot/, 'Pressure cooker'], [/slow cooker|crock ?pot/, 'Slow cooker'], [/air[- ]fr/, 'Air fryer'], [/no[- ]oven|without an oven|no[- ]bake/, 'No oven'],
  [/weeknight|quick|fast|shortcut|30[- ]minute|in minutes/, 'Weeknight'], [/\beasy\b|simple|beginner|foolproof/, 'Easy'], [/traditional|classic|authentic|old[- ]style|old[- ]school|heritage|grandmother|nonna/, 'Traditional'],
  [/\bvegan\b|plant[- ]based/, 'Vegan'], [/vegetarian|meatless|meat[- ]free/, 'Vegetarian'], [/gluten[- ]free/, 'Gluten free'], [/make[- ]ahead|overnight/, 'Make ahead'], [/crowd|big batch|large batch|party/, 'For a crowd']];
function recLabels(d) {
  const c = CMP[d.id], n = c ? c.a.length : 0, mins = new Map(), out = new Map();
  for (const r of d.recipes) { const v = c && c.r[r.url]; if (v && v[n] > 0) mins.set(r, v[n]); }
  const ts = [...mins.values()], lo = Math.min(...ts), hi = Math.max(...ts), spread = ts.length > 1 && hi > lo;
  for (const r of d.recipes) {
    const v = c && c.r[r.url], txt = [r.note, r.title, v && v[n + 2]].filter(Boolean).join(' ').toLowerCase(), l = [];
    if (spread && mins.get(r) === lo) l.push('Quickest'); else if (spread && ts.length > 2 && mins.get(r) === hi) l.push('Longest');
    for (const [re, tag] of REC_TAGS) { if (l.length >= 3) break; if (re.test(txt) && !(tag === 'Weeknight' && l.includes('Quickest')) && !(tag === 'Vegetarian' && l.includes('Vegan'))) l.push(tag); }
    if (l.length) out.set(r, l);
  }
  out.timed = ts.length; out.mins = mins;
  return out;
}
function recOrder(d, RL) { if (RSORT !== 'time' || RL.timed < 2) return d.recipes; const m = RL.mins; return d.recipes.slice().sort((a, b) => (m.has(a) ? m.get(a) : 1e9) - (m.has(b) ? m.get(b) : 1e9)); }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-rsort]'); if (!b) return; e.preventDefault();
  const want = b.dataset.rsort; if (want === RSORT) return; RSORT = want; try { localStorage.setItem('recipedia.rsort', want); } catch (x) {}
  const d = S.mode === 'dish' && S.dish, ul = b.closest('.rpick') && b.closest('.rpick').nextElementSibling; if (!d || !ul) return;
  const lis = new Map([...ul.children].map(li => [li.dataset.r, li]));
  for (const r of recOrder(d, recLabels(d))) { const li = lis.get(String(r.i)); if (li) ul.appendChild(li); }
  b.parentElement.querySelectorAll('[data-rsort]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.rsort === want)));
  track('Sorted recipes', { by: want, dish: d.name });
});
/* end v63 */
function renderPanel(dir = 0) {
  let h = '';
  if (QUIZ) h += quizPanel();
  else if (S.mode === 'world' && HOME && !aboutFirst) h += kitchenPanel();
  else if (S.mode === 'world') {
    const nRec = recipes.length;
    h += head('var(--graphite)', `<h2>The world's dishes</h2><p class="meta"><span class="nw"><b>${cuisines.length}</b> cuisines</span> · <span class="nw"><b>${NUM.format(dishes.length)}</b> dishes</span> · <span class="nw"><b>${NUM.format(nRec)}</b> recipes</span></p>`,
      specimen({ bb: [-R, -R, R, R], poly: [] }, cuisines.map(c => ({ poly: c.poly, w: 1, color: `var(--${c.region.id})` })), 'var(--graphite)', { plate: true, box: [-R * 1.02, -R * 1.02, R * 1.02, R * 1.02] }));
    h += `<div class="legend" aria-label="Regions">${regions.map(r => `<button data-region="${r.i}"><i style="background:var(--${r.id})"></i>${esc(r.name)}</button>`).join('')}</div>`;
    if (aboutFirst) h += aboutHTML();
    h += recNote();
    h += sec('Most popular dishes') + `<ul class="list">${F(dishRank).slice(0, 12).map((d, k) => dishRow(d, d.rankW, d.cuisine.name)).join('')}</ul>`;
    const all = shown.has('cuisines'), maxW = cuisineRank[0].weight;
    h += sec('Cuisines', cuisines.length) + `<ul class="list">` + cuisineRank.slice(0, all ? 999 : 20).map(c => `<li><a class="row" href="${hC(c)}" data-c="${c.id}"><span class="g">${glyph(c, gsize(c.weight, maxW), `var(--${c.region.id})`)}</span><span class="nm">${esc(c.name)}</span><span class="rk">${c.rank}</span><span class="sub">${esc(c.dishes.slice(0, 3).map(d => d.name).join(', '))}</span></a></li>`).join('') + `</ul>`;
    if (!all) h += `<div class="actions"><button class="linkbtn" data-show="cuisines">Show all ${cuisines.length} cuisines ${ICON.fwd}</button></div>`;
    const famRank = families.filter(f => F(f.dishes).length).map(f => ({ f, w: f.groups.reduce((a, g) => a + g.weight, 0), top: f.groups.slice().sort((a, b) => b.weight - a.weight)[0] })).sort((a, b) => b.w - a.w), allF = shown.has('fams'), maxF = famRank.length ? famRank[0].w : 1;
    h += sec('Dish types', famRank.length) + `<ul class="list">${famRank.slice(0, allF ? 999 : 12).map(({ f, w, top }, k) => `<li><a class="row" href="${hF(f)}"><span class="g">${glyph(top, gsize(w, maxF), 'var(--graphite)')}</span><span class="nm">${esc(f.name)}</span><span class="rk">${k + 1}</span><span class="sub">${NUM.format(F(f.dishes).length)} dishes · ${esc(F(f.dishes).slice(0, 3).map(d => d.name).join(', '))}</span></a></li>`).join('')}</ul>`;
    if (famRank.length > 12 && !allF) h += `<div class="actions"><button class="linkbtn" data-show="fams">Show all ${famRank.length} dish types ${ICON.fwd}</button></div>`;
    const allW = shown.has('sites');
    h += sec('Recipe websites', siteRank.length) + `<ul class="list">${siteRank.slice(0, allW ? 60 : 10).map((w, k) => `<li><a class="row" href="${hW(w)}"><span class="g">${glyph(w.recipes[0].dish, gsize(w.recipes.length, siteRank[0].recipes.length), 'var(--graphite)')}</span><span class="nm">${esc(w.name)}</span><span class="rk">${w.recipes.length}</span><span class="sub">${w.cuisines.size === 1 ? '1 cuisine' : w.cuisines.size + ' cuisines'} · ${esc([...w.cuisines].slice(0, 3).map(c => c.name).join(', '))}</span></a></li>`).join('')}</ul>`;
    if (!allW) h += `<div class="actions"><button class="linkbtn" data-show="sites">Show top 60 websites ${ICON.fwd}</button></div>`;
    if (!aboutFirst) h += aboutHTML();
  } else if (S.mode === 'cuisine') {
    const c = S.cuisine, nRec = c.dishes.reduce((s, d) => s + d.recipes.length, 0);
    let inner = `<h2>${esc(c.name)}</h2><p class="meta">${esc(c.region.name)} · <b>#${c.rank}</b> of ${cuisines.length} · <span class="nw"><b>${NUM.format(c.dishes.length)}</b> dishes</span> · <span class="nw"><b>${nRec}</b> recipes</span></p>`;
    if (c.tags.length) inner += `<div class="chips">${c.tags.map(t => `<a class="chip" href="${hT(t)}">${esc(t.name)} <span class="n">${t.dishes.length}</span></a>`).join('')}</div>`;
    h += head(rcVar(c), inner, specimen(c, c.kcs.map(k => ({ poly: k.poly, w: k.weight })), rcVar(c)));
    h += recNote();
    for (const kc of c.kcs) { const nk = F(kc.dishes).length; if (onlyRec && !nk) continue; h += `<section class="course"><a class="coursehead" href="${hK(kc)}" data-k="${kc.i}"><span class="t">${esc(kc.course.name)}</span><span class="c">${onlyRec ? `${nk} of ${kc.dishes.length}` : kc.dishes.length}${ICON.fwd}</span></a>` + kc.groups.map(g => famBlock(g, false)).join('') + `</section>`; }
  } else if (S.mode === 'course') {
    const kc = S.kc;
    h += head(rcVar(kc), `<h2>${esc(kc.course.name)}</h2><p class="meta"><a href="${hC(kc.cuisine)}" data-c="${kc.cuisine.id}">${esc(kc.cuisine.name)}</a> · <span class="nw"><b>${kc.dishes.length}</b> dishes</span> · <span class="nw"><b>${kc.groups.length}</b> families</span></p>`, specimen(kc, kc.groups.map(g => ({ poly: g.poly, w: g.weight })), rcVar(kc)));
    h += recNote();
    const fams = kc.groups.map(g => famBlock(g, true)).filter(Boolean);
    h += sec('Families, most popular first', fams.length) + `<div>${fams.join('')}</div>`;
    if (!fams.length) h += `<p class="empty">No ${esc(kc.course.name.toLowerCase())} here have recipes yet.</p>`;
    const bk = kc.cuisine.books.filter(b => b.families.some(f => f.course === kc.course));
  } else if (S.mode === 'group') {
    const g = S.group;
    const kids = g.subs.length ? g.subs.map(sg => ({ poly: sg.poly, w: sg.weight })) : g.dishes.map(d => ({ poly: d.poly, w: dishW(d.score) }));
    h += head(rcVar(g), `<h2>${esc(g.family.name)}</h2><p class="meta"><a href="${hC(g.cuisine)}" data-c="${g.cuisine.id}">${esc(g.cuisine.name)}</a> · <a href="${hK(g.kc)}" data-k="${g.kc.i}">${esc(g.course.name)}</a> · <span class="nw"><b>${g.dishes.length}</b> dishes</span>${g.subs.length ? ` · <span class="nw"><b>${g.subs.length}</b> groups</span>` : ''}</p>`, specimen(g, kids, rcVar(g)));
    h += recNote() + groupList(g);
    h += `<div class="actions" style="margin-top:14px"><a class="linkbtn" href="${hF(g.family)}">${esc(g.family.name)} in every cuisine ${ICON.fwd}</a></div>`;
    const bk = g.cuisine.books.filter(b => b.families.includes(g.family));
  } else if (S.mode === 'sub') {
    const sg = S.sub, g = sg.g, l = F(sg.dishes);
    h += head(rcVar(sg), `<h2>${esc(sg.name)}</h2><p class="meta"><a href="${hG(g)}" data-g="${g.i}">${esc(g.family.name)}</a> · <a href="${hC(sg.cuisine)}" data-c="${sg.cuisine.id}">${esc(sg.cuisine.name)}</a> · <span class="nw"><b>${sg.dishes.length}</b> dishes</span></p>`, specimen(sg, sg.dishes.map(d => ({ poly: d.poly, w: dishW(d.score) })), rcVar(sg)));
    h += recNote() + sec(onlyRec ? 'Dishes with recipes' : 'Every dish, most popular first', onlyRec ? `${l.length} of ${sg.dishes.length}` : sg.dishes.length);
    h += `<ul class="list">${l.map((d, k) => dishRow(d, k + 1, d.gloss)).join('')}</ul>`;
    if (!l.length) h += `<p class="empty">None of these have recipes yet.</p>`;
    if (sg.lens && new Set(sg.lens.dishes.map(d => d.cuisine)).size > 1) h += `<div class="actions" style="margin-top:14px"><a class="linkbtn" href="${hV(sg.lens)}">${esc(sg.name)} in every cuisine ${ICON.fwd}</a></div>`;
    const maxW = Math.max(...g.subs.map(x => x.weight));
    h += sec(`More ${g.family.name.toLowerCase()}`, g.subs.length - 1) + `<ul class="list">${g.subs.filter(x => x !== sg).map(x => `<li><a class="row" href="${hS(x)}" data-s="${x.i}"><span class="g">${glyph(x, gsize(x.weight, maxW), rcVar(x))}</span><span class="nm">${esc(x.name)}</span><span class="rk">${x.dishes.length}</span><span class="sub">${esc(x.dishes.slice(0, 3).map(d => d.name).join(', '))}</span></a></li>`).join('')}</ul>`;
  } else if (S.mode === 'dish' && S.recipe) {
    const r = S.recipe, more = r.who.recipes.filter(x => x !== r), others = r.dish.recipes.filter(x => x !== r);
    h += head(rcVar(r.dish), `<a class="back" href="${hD(r.dish)}">${ICON.back}${esc(r.dish.name)}</a><h2 class="sm">${esc(r.title || r.source)}</h2><p class="meta"><a href="${hA(r.who)}">${esc(r.author)}</a> · ${r.site ? `<a href="${hW(r.site)}">${esc(r.source)}</a>` : esc(r.source)}</p>${r.note ? `<p class="gloss">${esc(r.note)}</p>` : ''}<a class="cta" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open recipe on ${esc(r.source)} ${ICON.ext}</a>`, specimen(geom(r.dish) || r.dish, recipeTiles(r.dish).length ? recipeTiles(r.dish).map(t => ({ poly: t.poly, w: t.r === r ? 4 : 1 })) : [{ poly: (geom(r.dish) || r.dish).poly, w: 1 }], rcVar(r.dish)));
    if (more.length) h += sec(`More from ${r.author}`, more.length) + `<ul class="list">${more.map(x => recipeRow(x, '', `${x.dish.cuisine.name} · ${x.title}`)).join('')}</ul>`;
    if (others.length) h += sec('Other versions', others.length) + `<ul class="list">${others.map(x => `<li><a class="row" href="${hR(x)}" data-r="${x.i}"><span class="g">${glyph(x.dish, 16, rcVar(x.dish))}</span><span class="nm">${esc(x.author)}</span><span class="rk"></span><span class="sub">${esc(x.source)}${x.note ? ' · ' + esc(x.note) : ''}</span></a></li>`).join('')}</ul>`;
  } else if (S.mode === 'dish') {
    const d = S.dish, gd = geom(d) || d, tiles = d.recipes.length > 1 ? recipeTiles(d) : [];
    // v61: the first screen of the sheet holds the dish, one grey line of where it sits, and the way to cook it
    const crumbs = [`<a href="${hC(d.cuisine)}" data-c="${d.cuisine.id}">${esc(d.cuisine.name)}</a>`, `<a href="${hG(d.group)}" data-g="${d.group.i}">${esc(d.family.name)}</a>`];
    const more = [`<a href="${hK(d.kc)}" data-k="${d.kc.i}">${esc(d.course.name)}</a>`];
    if (d.sub) more.push(`<a href="${hS(d.sub)}" data-s="${d.sub.i}">${esc(d.sub.name)}</a>`);
    if (d.tag) more.push(`<a href="${hT(d.cuisine.tags.find(t => t.name === d.tag) || { cuisine: d.cuisine, name: d.tag })}">${esc(d.tag)}</a>`);
    let inner = `${d === TODAY ? `<p class="todayk">Today's dish</p>` : ''}<h2>${esc(d.name)}</h2><p class="dline">${crumbs.join(' · ')}${d.gloss ? ` · ${esc(d.gloss)}` : ''}</p>`;
    const fv = INTRO_FLY_ON && introRan && d === TODAY, r0 = d.recipes[0];
    if (fv) inner += `<p class="fvnote">New here? Recipedia maps ${NUM.format(dishes.length)} dishes from ${cuisines.length} cuisines to help you find something new to cook.</p>`; // v58
    if (r0) { const c = CMP[d.id], v = c && c.r[r0.url], tm = v ? cmpTime(v[c.a.length]) : '', sub = [tm, r0.note].filter(Boolean).join(' · ');
      inner += `<a class="cta dcook${fv ? ' fvcta' : ''}" href="${esc(r0.url)}" target="_blank" rel="noopener noreferrer" data-via="cook it"${fv ? ' data-fv="1"' : ''}><span class="l1">Cook it: ${esc(r0.author)}'s recipe ${ICON.ext}</span>${sub ? `<span class="l2">${esc(sub)}</span>` : ''}</a>`; }
    { const sv = SAVED.includes(d), n = d.recipes.length - 1; inner += `<div class="drow"><button class="toggle dsave" data-save="${d.id}" aria-pressed="${sv}">${SAVE_ICON}${sv ? 'Saved' : 'Save for later'}</button>${n > 0 ? `<button type="button" class="qlink" data-morerec>${n} more recipe${n > 1 ? 's' : ''}</button>` : ''}</div>`; } // v57 save, v61 moved up
    inner += glanceHtml(d); // v64: the dish at a glance, just under Cook it and Save
    if (KITCHEN_ON) inner += `<button class="toggle" data-cook="${d.id}" aria-pressed="${KITCHEN.has(d)}">${COOK_ICON}I cook this</button>`;
    inner += `<button class="toggle dshare" data-dshare="${d.id}">Share</button>`;
    inner += `<p class="dline dtags">${more.join(' · ')}</p>`; // v61: the rest of the old chips, below the fold // Dec 10: shares the dish's own page, which has its own preview card
    if (SAVED.includes(d)) inner += `<p class="svnote"><a href="#l-saved" data-svopen="panel">Your saved dishes <span class="n">${SAVED.length}</span></a></p>`; // v57
    inner += `<p class="ranks" title="Ranked by how widely a dish is known, cooked and ordered (an editorial estimate)."><span class="nw"><b>#${d.rankG}</b> in ${esc(d.family.name)}</span> <span class="nw">· <b>#${d.rankC}</b> in ${esc(d.cuisine.name)}</span>${d.rankW <= 500 ? ` <span class="nw">· <b>#${d.rankW}</b> worldwide</span>` : ''}</p>`;
    h += head(rcVar(d), inner, specimen(gd, tiles.length ? tiles.map(t => ({ poly: t.poly, w: 1 })) : [{ poly: gd.poly, w: 1 }], rcVar(d), { glyph: d.family }));
    h += `<div id="recs"></div>` + sec('Recipes', d.recipes.length || ''); // v58: recipes come before Through time
    if (d.recipes.length) {
      const tbl = cmpTable(d);
      // one row per recipe: who, how long, and the one thing that sets it apart; the whole row opens the recipe
      const RL = recLabels(d); // v63: a short label on each recipe that helps you pick one, and a switch to put the quickest first
      if (d.recipes.length > 1) h += `<div class="rpick"><p>${d.recipes.length} recipes. Which one fits tonight?</p>${RL.timed > 1 ? `<div class="rsort" role="group" aria-label="Order"><button type="button" data-rsort="list" aria-pressed="${RSORT !== 'time'}">As listed</button><button type="button" data-rsort="time" aria-pressed="${RSORT === 'time'}">Quickest first</button></div>` : ''}</div>`;
      h += `<ul class="recipes">${recOrder(d, RL).map(r => { const c = CMP[d.id], v = c && c.r[r.url], tm = v ? cmpTime(v[c.a.length]) : ''; const diff = r.note || (r.author.includes(r.source) || r.source.includes(r.author) ? '' : r.source), lb = RL.get(r) || [];
        return `<li class="rc" data-r="${r.i}"><a class="rrow" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${lb.length ? `<span class="rlab">${lb.map(esc).join(' · ')}</span>` : ''}<span class="who">${esc(r.author)}</span>${tm ? `<span class="tm">${tm}</span>` : '<span></span>'}<span class="ext">${ICON.ext}</span>${diff ? `<span class="diff${r.note ? '' : ' q'}">${esc(diff)}</span>` : ''}</a>${mineHtml(r)}</li>`; }).join('')}</ul>`;
      h += `<div class="rfoot">${tbl ? `<button type="button" class="qlink" data-cmp="${d.id}" aria-expanded="false" aria-controls="cmpbox">Compare side by side</button>` : ''}${addHtml()}</div>`;
      if (tbl) h += `<div class="cmpbox" id="cmpbox" hidden>${tbl}</div>`;
      h += searchLine(d.name);
    } else h += addHtml() + searchOut(d.name, 'No recipe is linked here yet. Search trusted sites:');
    h += historySection(d); // v45: through time (v58: after the recipes)
    h += worthSection(d); /* v48: Worth it */
    h += `<div id="vrec" data-d="${d.id}"></div>` + tweaksHtml(d);
    const near = d.sub || d.group, nearList = F(near.dishes).filter(x => x !== d);
    const nearName = d.sub ? `More ${d.sub.name.toLowerCase()} from ${d.cuisine.name}` : `More ${d.family.name.toLowerCase()} from ${d.cuisine.name}`;
    if (nearList.length) {
      h += sec(nearName, nearList.length) + `<ul class="list">${foldList('near', nearList).map(x => dishRow(x, '', '')).join('')}</ul>` + moreRow('near', nearList);
      if (shown.has('near')) h += `<div class="actions"><a class="linkbtn" href="${d.sub ? hS(d.sub) : hG(d.group)}">See them on the plate ${ICON.fwd}</a></div>`;
    }
    const st = HOME ? homeModel().t : SG.tiers([d], { n: 3, onlyRec }), seen = new Set([d, ...d.related.map(x => x.dish)]);
    const relRows = [...d.related.map(x => `<li><a class="row" href="${hD(x.dish)}" data-d="${x.dish.id}"><span class="g">${glyph(x.dish, gsize(x.dish.score, 100), rcVar(x.dish))}</span><span class="nm">${esc(x.dish.name)}</span><span class="rk"></span><span class="sub">${esc(KSHORT[x.kind] || x.kind)} · ${esc(x.dish.cuisine.name)} · ${esc(x.why)}</span></a></li>`),
      ...(st ? TIERS.flatMap(k => st[k].map(x => [k, x])) : []).filter(([, x]) => !seen.has(x.d) && seen.add(x.d)).map(([k, x]) => sugRow(x, `${TIER[k][1]} · ${x.d.cuisine.name}${x.why ? ' · ' + x.why : ''}`))];
    if (relRows.length) h += sec('Related dishes', relRows.length) + `<ul class="list">${foldList('rel', relRows).join('')}</ul>` + moreRow('rel', relRows);
    if (d.also.length) h += sec('Also cooked in') + `<div class="chips">${d.also.map(chipC).join('')}</div>`;
    const sig = d.books, cb = d.cuisine.books.filter(b => !sig.includes(b));
    const famB = cb.filter(b => b.families.includes(d.family)), tagB = d.tag ? cb.filter(b => b.tag === d.tag && !famB.includes(b)) : [];
    const rest = cb.filter(b => !b.families.length && !b.tag);
    const list = [...sig.map(b => [b, 'Recipe in this book']), ...famB.map(b => [b, `Strong on ${d.family.name.toLowerCase()}`]), ...tagB.map(b => [b, `${esc(d.tag)} cooking`]), ...rest.slice(0, Math.max(0, 3 - sig.length - famB.length - tagB.length)).map(b => [b, ''])];
    h += `<p style="margin-top:22px"><a class="ext" href="https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(d.name)}" target="_blank" rel="noopener noreferrer">Read about ${esc(d.name)} on Wikipedia ${ICON.ext}</a></p>`;
    h += weeklyHtml();
  } else if (S.mode === 'lens') {
    const L = S.lens, CAP = 10;
    const ranked = (list, sub, title) => { list = F(list); return sec(title, list.length) + `<ul class="list">${foldList('lens', list, CAP).map((d, k) => dishRow(d, k + 1, sub(d))).join('')}</ul>` + moreRow('lens', list, CAP); };
    if (L.type === 'taste') { // v43: a taste type, from the three picks or from a shared link
      const ty = L.ref, picks = TASTE_PICKS && TASTE_PICKS.code === ty.code ? TASTE_PICKS.dishes : null;
      h += head('var(--graphite)', `<p class="todayk">${picks ? 'Your taste type' : 'A taste type'}</p><h2>${esc(ty.name)}</h2><p class="gloss">${esc(ty.desc)}</p><p class="meta">Most at home in ${ty.corner.map(c => `<a href="${hC(c)}" data-c="${c.id}">${esc(c.name)}</a>`).join(', ')} cooking · <span class="nw"><b>${ty.dishes.length}</b> dishes lit on the plate</span></p><div class="tacts">${picks ? `<button type="button" class="btn ink" data-tshare>Share your type</button><button type="button" class="btn" data-tsave>Save image</button><button type="button" class="btn" data-tquiz="again">Take it again</button>` : `<button type="button" class="btn ink" data-tquiz="link">Find your own taste type</button>`}</div>`);
      if (picks) { const inK = picks.every(d => KITCHEN.has(d)); h += sec('Your picks') + `<div class="chips">${picks.map(d => `<a class="chip" href="${hD(d)}" data-d="${d.id}"><i style="background:${rcVar(d)}"></i>${esc(d.name)}</a>`).join('')}</div><div class="actions" style="margin-top:6px">${inK ? `<span class="note">You cook these</span>` : `<button type="button" class="linkbtn" data-tadd>I cook these ${ICON.fwd}</button>`}</div>`; }
      h += ranked(ty.dishes, d => d.cuisine.name + ' · ' + d.family.name, picks ? 'Made for your type' : 'Made for this type');
    } else if (L.type === 'filter') {
      const m = L.ref.dishes, cs = new Set(m.map(d => d.cuisine));
      h += head('var(--graphite)', `<h2>${esc(L.ref.name)}</h2><p class="meta"><span class="nw"><b>${NUM.format(m.length)}</b> ${m.length === 1 ? 'dish' : 'dishes'}</span> across <span class="nw"><b>${cs.size}</b> cuisines</span>, lit on the plate · <button class="linkbtn" data-fedit>Edit filter</button> · <button class="linkbtn" data-fclear2>Clear</button></p>`);
      h += ranked(m, d => d.cuisine.name + (FTAGS.get(d) && FTAGS.get(d).has('effort:1') ? ' · easy' : FTAGS.get(d) && FTAGS.get(d).has('effort:3') ? ' · a project' : ''), 'Most popular first');
    } else if (L.type === 'sub') {
      const l = L.ref, cs = new Set(l.dishes.map(d => d.cuisine));
      h += head('var(--graphite)', `<h2>${esc(l.name)}</h2><p class="meta"><a href="${hF(l.family)}">${esc(l.family.name)}</a> in every cuisine · <span class="nw"><b>${l.dishes.length}</b> dishes</span> across <span class="nw"><b>${cs.size}</b> cuisines</span>, lit on the plate</p>`);
      h += recNote() + ranked(l.dishes, d => d.cuisine.name, 'Most popular first');
    } else if (L.type === 'family') {
      const f = L.ref, cs = new Set(f.dishes.map(d => d.cuisine));
      h += head('var(--graphite)', `<h2>${esc(f.name)} everywhere</h2><p class="meta"><span class="nw"><b>${f.dishes.length}</b> dishes</span> across <span class="nw"><b>${cs.size}</b> cuisines</span>, lit on the plate</p>`);
      h += recNote() + famTreesHtml(f);
      const gs = f.groups.filter(g => F(g.dishes).length).sort((a, b) => b.weight - a.weight), allG = shown.has('fgroups'), maxG = gs.length ? gs[0].weight : 1;
      h += sec('By cuisine', gs.length) + `<ul class="list">${gs.slice(0, allG ? 999 : 5).map((g, k) => `<li><a class="row" href="${hG(g)}"><span class="g">${glyph(g, gsize(g.weight, maxG), rcVar(g.cuisine))}</span><span class="nm">${esc(g.cuisine.name)}</span><span class="rk">${k + 1}</span><span class="sub">${plural(F(g.dishes).length, 'dish')} · ${esc(F(g.dishes).slice(0, 3).map(d => d.name).join(', '))}</span></a></li>`).join('')}</ul>`;
      h += moreRow('fgroups', gs, 5);
      h += ranked(f.dishes, d => d.cuisine.name, 'Most popular first');
    } else if (L.type === 'tag') {
      const t = L.ref;
      h += head(rcVar(t.cuisine), `<h2>${esc(t.name)}</h2><p class="meta">Regional style of <a href="${hC(t.cuisine)}">${esc(t.cuisine.name)}</a> · <span class="nw"><b>${t.dishes.length}</b> dishes</span></p>`);
      h += recNote() + ranked(t.dishes, d => d.family.name, 'Most popular first');
      const tb = t.cuisine.books.filter(b => b.tag === t.name);
    } else if (L.type === 'site') {
      const w = L.ref;
      h += head('var(--graphite)', `<h2>${esc(w.name)}</h2><p class="meta">Website · <span class="nw"><b>${w.recipes.length}</b> ${w.recipes.length === 1 ? 'recipe' : 'recipes'}</span> across <span class="nw"><b>${w.cuisines.size}</b> ${w.cuisines.size === 1 ? 'cuisine' : 'cuisines'}</span>, lit on the plate</p><a class="cta" href="https://${esc(w.host)}/" target="_blank" rel="noopener noreferrer">Open ${esc(w.host)} ${ICON.ext}</a>`);
      const byC = [...w.cuisines].map(c => [c, w.recipes.filter(r => r.dish.cuisine === c).length]).sort((a, b) => b[1] - a[1]);
      if (byC.length > 1) h += `<div class="chips" style="margin-top:16px">${byC.slice(0, 12).map(([c, n]) => `<a class="chip" href="${hC(c)}"><i style="background:var(--${c.region.id})"></i>${esc(c.name)} <span class="n">${n}</span></a>`).join('')}</div>`;
      h += sec('Recipes, most popular dish first', w.recipes.length) + `<ul class="list">${foldList('lens', w.recipes, 10).map((r, k) => recipeRow(r, k + 1, `${r.dish.cuisine.name} · ${r.author !== w.name ? r.author + ' · ' : ''}${r.title}`)).join('')}</ul>`;
      h += moreRow('lens', w.recipes, 10);
    } else if (L.type === 'saved') { // v57
      const l = L.ref.dishes, cs = new Set(l.map(d => d.cuisine));
      h += head('var(--graphite)', `<h2>Saved to cook</h2><p class="meta">${l.length ? `<span class="nw"><b>${l.length}</b> ${l.length === 1 ? 'dish' : 'dishes'}</span> from <span class="nw"><b>${cs.size}</b> ${cs.size === 1 ? 'cuisine' : 'cuisines'}</span>, lit on the plate` : 'Nothing saved yet'}</p>`);
      if (!l.length) h += `<p class="empty" style="margin-top:18px">Tap Save on any dish to keep it here for when you plan what to cook.</p>`;
      else h += sec('Newest first', l.length) + `<ul class="list svlist">${l.map(d => `<li class="svrow">${dishRow(d, '', d.cuisine.name + (d.recipes.length ? '' : ' · no recipe yet')).replace(/^<li>|<\/li>$/g, '')}<button type="button" class="svx" data-save="${d.id}" aria-label="Remove ${esc(d.name)}" title="Remove"><svg class="i" viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg></button></li>`).join('')}</ul>`;
      h += `<p class="note" style="margin-top:14px">Saved on this device only.</p>`;
      h += weeklyHtml();
    } else if (L.type === 'author') {
      const a = L.ref, cs = new Set(a.recipes.map(r => r.dish.cuisine));
      h += head('var(--graphite)', `<h2>${esc(a.name)}</h2><p class="meta">Cook · <span class="nw"><b>${a.recipes.length}</b> ${a.recipes.length === 1 ? 'recipe' : 'recipes'}</span> across <span class="nw"><b>${cs.size}</b> ${cs.size === 1 ? 'cuisine' : 'cuisines'}</span></p><button class="toggle dshare" data-ashare="${esc(a.id)}">Share</button>`); // v60: shares the cook's own page
      h += sec('Recipes, most popular dish first', a.recipes.length) + `<ul class="list">${foldList('lens', a.recipes, 10).map((r, k) => recipeRow(r, k + 1, `${r.dish.cuisine.name} · ${r.title}`)).join('')}</ul>` + moreRow('lens', a.recipes, 10);
    } else {
      const b = L.ref;
      let inner = `<h2 class="sm">${esc(b.title)}</h2><p class="meta">Cookbook · ${esc(b.author)}${b.year ? ' · ' + b.year : ''}</p>`;
      if (b.cuisines.length) inner += `<div class="chips">${b.cuisines.map(chipC).join('')}</div>`;
      if (b.why) inner += `<p class="gloss">${esc(b.why)}</p>`;
      h += head(b.cuisines[0] ? rcVar(b.cuisines[0]) : 'var(--graphite)', inner + buyLinks(b));
      if (b.dishes.length) h += sec('Recipes from this book on the plate', b.dishes.length) + `<ul class="list">${b.dishes.map((d, k) => dishRow(d, k + 1, d.cuisine.name)).join('')}</ul>`;
      else if (S.members.size) h += sec('Top dishes it covers') + `<ul class="list">${[...S.members].sort(byScore).slice(0, 20).map((d, k) => dishRow(d, k + 1, d.cuisine.name)).join('')}</ul>`;
      else h += `<p class="empty" style="margin-top:20px">A general cookbook: it covers cooking broadly rather than one cuisine.</p>`;
    }
  }
  if (HOME && S.mode !== 'world' && S.mode !== 'dish') h = h.replace('</header>', '</header>' + nearSection());
  P.innerHTML = h;
  P.scrollTop = 0;
  syncCook();
  if (!reduceMotion) P.animate(dir ? [{ opacity: 0, transform: `translateX(${dir * 12}px)` }, { opacity: 1, transform: 'none' }] : [{ opacity: 0.4 }, { opacity: 1 }], { duration: dir ? 240 : 140, easing: 'cubic-bezier(.16,1,.3,1)' });
  try { if (booted && mobile() && snap === 0 && !document.body.classList.contains('nopanel') && Math.abs(snaps()[0] - (parseFloat(PANEL.style.getPropertyValue('--sheet')) || 0)) > 1) { applyInsets(); resize(); lastInset = insetBottom; } } catch (e) {} // the small sheet fits the new title
  const flt = document.getElementById('flt');
  if (flt) flt.addEventListener('input', () => { const q = norm(flt.value.trim()); for (const li of document.querySelectorAll('#glist .row')) li.parentElement.hidden = !!q && !li.dataset.name.includes(q); for (const sc of document.querySelectorAll('#glist .subsec')) sc.hidden = !!q && !sc.querySelector('li:not([hidden])'); });
}
// --- add a recipe by pasting its link (see guessRecipe)
const mineHtml = r => (r.mine ? `<span class="mine">Added by you <button type="button" data-rdel="${esc(r.url)}">Remove</button></span>` : '');
const addHtml = () => `<div class="radd"><button type="button" class="raddb" data-radd="open">+ Add a recipe link</button>${MINE.length ? `<button type="button" class="raddc" data-radd="copy">Copy my ${plural(MINE.length, 'added recipe')}</button>` : ''}</div>`;
const addForm = () => `<form class="raddf" novalidate><input class="filter" name="u" type="url" inputmode="url" placeholder="Paste the recipe link" aria-label="Recipe link" autocomplete="off" spellcheck="false"><div class="raddx" hidden><label>Title<input class="filter" name="t" autocomplete="off"></label><label>Cook<input class="filter" name="a" autocomplete="off"></label><label>Site<input class="filter" name="s" autocomplete="off"></label><label>Note (optional)<input class="filter" name="n" autocomplete="off" maxlength="120" placeholder="What makes this one different"></label></div><p class="raddm" role="status"></p><p class="raddn">It shows for you right away, and goes to the editor to review for everyone.</p><div class="radda"><button type="submit" class="raddb">Add</button><button type="button" data-radd="cancel">Cancel</button></div></form>`;
function fillAdd(f) { // fill title, cook and site from the pasted link, without overwriting what was typed
  const g = guessRecipe(f.u.value), x = f.querySelector('.raddx'), msg = f.querySelector('.raddm');
  if (!g) { msg.textContent = f.u.value.trim() ? 'That does not look like a link.' : ''; return null; }
  x.hidden = false;
  for (const [k, v] of [['t', g.title], ['a', g.author], ['s', g.source]]) if (!f[k].dataset.touched) f[k].value = v;
  const dup = recipes.find(r => r.url === g.url);
  msg.textContent = dup ? `Already in Recipedia under ${dup.dish.name}.` : g.known ? 'Filled in from the link. Fix anything that is off.' : 'A site Recipedia has not seen. Check the title, cook and site.';
  return dup ? null : g;
}
P.addEventListener('input', e => { const f = e.target.closest('.raddf:not(.twf)'); if (!f) return; if (e.target.name === 'u') fillAdd(f); else e.target.dataset.touched = '1'; });
P.addEventListener('submit', e => {
  const f = e.target.closest('.raddf:not(.twf)'); if (!f) return; e.preventDefault();
  const g = fillAdd(f), d = S.dish, msg = f.querySelector('.raddm'); if (!g || !d) return;
  const t = f.t.value.trim(), s = f.s.value.trim(), a = f.a.value.trim() || s;
  if (!t || !s) { msg.textContent = 'Give it a title and a site.'; return; }
  MINE.push({ d: d.id, u: g.url, t, a, s, n: f.n.value.trim() });
  if (!saveMine()) { MINE.pop(); msg.textContent = 'This browser would not save it.'; return; }
  msg.textContent = 'Adding…'; const sb = f.querySelector('[type=submit]'); if (sb) sb.disabled = true;
  sbSend('recipe_submissions', { dish_id: d.id, url: g.url, title: t.slice(0, 200), cook: a.slice(0, 120), site: s.slice(0, 120), note: f.n.value.trim().slice(0, 300) || null })
    .then(() => { track('Sent recipe link', { dish: d.name, site: s }); location.reload(); }, // the map is rebuilt with the new recipe in it
      err => { MINE.pop(); saveMine(); msg.textContent = netMsg(err); if (sb) sb.disabled = false; }); // nothing half-saved: the form stays, ready to try again
});
P.addEventListener('click', e => { // the comparison table opens under its link
  const b = e.target.closest('[data-cmp]'); if (!b) return;
  const box = document.getElementById('cmpbox'); if (!box) return;
  box.hidden = !box.hidden; b.setAttribute('aria-expanded', !box.hidden); b.textContent = box.hidden ? 'Compare side by side' : 'Hide comparison';
  if (!box.hidden) track('Compared recipes', { dish: S.dish && S.dish.name });
});
P.addEventListener('click', e => {
  const del = e.target.closest('[data-rdel]');
  if (del) { MINE = MINE.filter(m => m.u !== del.dataset.rdel); saveMine(); location.reload(); return; }
  const b = e.target.closest('[data-radd]'); if (!b) return;
  const box = b.closest('.radd, .raddf'), how = b.dataset.radd;
  if (how === 'open') { box.outerHTML = addForm(); const u = P.querySelector('.raddf [name=u]'); if (u) u.focus(); }
  else if (how === 'cancel') box.outerHTML = addHtml();
  else if (how === 'copy') { const txt = JSON.stringify(MINE, null, 1); (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Could not copy'; }); }
});
P.addEventListener('click', e => {
  const t = e.target.closest('[data-show],[data-acc],[data-unrec],[data-region],[data-cook],[data-save],[data-svopen],[data-morerec]');
  if (!t) return;
  const ds = t.dataset;
  if (ds.morerec !== undefined) { e.preventDefault(); if (mobile() && snap < 2) setSnap(2, false); const a = document.getElementById('recs'); if (a) setTimeout(() => a.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' }), mobile() ? 320 : 0); track('Opened more recipes', { dish: S.dish && S.dish.name }); return; } // v61
  if (ds.save) { e.preventDefault(); const d = dishById.get(ds.save); if (d) setSaved(d); return; } // v57
  if (ds.svopen) { e.preventDefault(); svOpen(ds.svopen); return; }
  if (ds.cook) { setCook(dishById.get(ds.cook)); if (ds.refocus) { const f = document.getElementById('kadd'); if (f) f.focus(); } return; }
  if (ds.show) { track('Expanded list', { list: ds.show, dish: S.dish && S.dish.name }); shown.add(ds.show); const top = P.scrollTop; renderPanel(0); P.scrollTop = top; return; }
  if (ds.unrec !== undefined) return setOnlyRec(false);
  if (ds.region && VIEW3D) { const r = regions[+ds.region]; let x = 0, y = 0, z = 0; for (const c of r.cuisines) { const a = c.g3.c[1] * D2R, b = c.g3.c[0] * D2R; x += Math.cos(a) * Math.cos(b); y += Math.cos(a) * Math.sin(b); z += Math.sin(a); } return fly3d({ lon: Math.atan2(y, x) / D2R, lat: Math.atan2(z, Math.hypot(x, y)) / D2R, s: s30 * 1.7 }); }
  if (ds.region && GALAXY) { const r = regions[+ds.region]; stopInertia(); sel.interrupt().transition().duration(reduceMotion ? 0 : 700).ease(easeEmph).call(zoom.transform, fitBox(gbox(r.cuisines.flatMap(c => c.dishes)), 40)); return; }
  if (ds.region) { const r = regions[+ds.region]; renormZF(); stopInertia(); sel.interrupt().transition().duration(reduceMotion ? 0 : 700).ease(easeEmph).call(zoom.transform, fitBox(r.bb, 40)); return; }
  if (ds.acc) { const g = groups[+ds.acc]; openFam = openFam === g ? null : g; const top = P.scrollTop; renderPanel(0); P.scrollTop = top; hover = { type: 'group', ref: g }; draw(); }
});
P.addEventListener('mouseover', e => {
  const t = e.target.closest('[data-c],[data-k],[data-g],[data-s],[data-d],[data-r],[data-region]');
  let h = null;
  if (t) { const ds = t.dataset; if (ds.region) h = { type: 'region', ref: regions[+ds.region] }; else if (ds.d) h = { type: 'dish', ref: dishById.get(ds.d) }; else if (ds.r) h = { type: 'recipe', ref: recipes[+ds.r] }; else if (ds.s) h = { type: 'sub', ref: subs[+ds.s] }; else if (ds.g) h = { type: 'group', ref: groups[+ds.g] }; else if (ds.k) h = { type: 'course', ref: kcs[+ds.k] }; else if (ds.c) h = { type: 'cuisine', ref: cuisineById.get(ds.c) }; }
  if ((h && h.ref) !== (hover && hover.ref)) { hover = h; draw(); threadHover(h && h.type === 'dish' ? h.ref : null); }
});
P.addEventListener('mouseleave', () => { if (hover) { hover = null; draw(); threadHover(null); } });

/* ---------------- breadcrumb ---------------- */
const CR = document.getElementById('crumbs');
const stemW = w => w.toLowerCase().replace(/ies$/, 'y').replace(/(ch|sh|ss|x)es$/, '$1').replace(/s$/, '');
function subLensName(l) { // "Corn vegetable dishes", but "Long pasta" and "Fried chicken", never "Long pasta pasta"
  const fw = new Set(l.family.name.split(/[\s&]+/).filter(Boolean).map(stemW));
  return l.name.split(/[\s&]+/).some(w => w && fw.has(stemW(w))) ? l.name : `${l.name} ${l.family.name.toLowerCase()}`;
}
function renderCrumbs() {
  const parts = [];
  if (S.mode !== 'world') parts.push([HOME ? 'What to cook next' : 'All cuisines', '#']);
  if (S.mode === 'lens' && S.lens.type === 'tag') parts.push([S.lens.ref.cuisine.name, hC(S.lens.ref.cuisine)]);
  if (S.mode === 'lens' && S.lens.type === 'sub') parts.push([S.lens.ref.family.name, hF(S.lens.ref.family)]);
  if (S.mode === 'lens') parts.push([S.lens.type === 'book' ? mainTitle(S.lens.ref.title) : S.lens.ref.name, '']);
  else {
    if (S.cuisine) parts.push([S.cuisine.name, S.mode === 'cuisine' ? '' : hC(S.cuisine)]);
    if (S.kc) parts.push([S.kc.course.name, S.mode === 'course' ? '' : hK(S.kc)]);
    if (S.group && !(S.dish && S.dish.name === S.group.family.name && !S.recipe)) parts.push([S.group.family.name, S.mode === 'group' ? '' : hG(S.group)]);
    if (S.sub) parts.push([S.sub.name, S.mode === 'sub' ? '' : hS(S.sub)]);
    if (S.dish) parts.push([S.dish.name, S.recipe ? hD(S.dish) : '']);
    if (S.recipe) parts.push([S.recipe.author, '']);
  }
  let html;
  if (mobile() && parts.length >= 2) { // narrow: only a back link to the parent; the sheet below already names where you are
    const [pn, ph] = parts[HOME ? 0 : parts.length - 2];
    html = `<a href="${ph}" aria-label="Back to ${esc(pn)}">${ICON.back}<span class="ct">${esc(pn)}</span></a>`;
  } else html = parts.map(([n, href], i) => (i ? '<span class="sep">/</span>' : '') + (href ? `<a href="${href}">${esc(n)}</a>` : `<span class="here" aria-current="location">${esc(n)}</span>`)).join('');
  CR.innerHTML = html;
  measureChrome();
  try { syncKey(); syncDeep(); } catch (e) {} // not ready during boot
}
document.getElementById('home').onclick = () => goWorld();

/* ---------------- search, forgiving of typos ---------------- */
const Q = document.getElementById('q'), RES = document.getElementById('results');
function norm(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
let index_ = null; // v71: the search index is built when the page goes idle after boot, or on the first search, not during boot
const searchIndex = () => index_ || (index_ = [
  ...cuisines.map(c => ({ n: c.name, t: `Cuisine · ${plural(c.dishes.length, 'dish')}`, w: 2000 + c.weight / 50, go: () => goCuisine(c), f: 1, cat: c.dishes })),
  ...kcs.map(k => ({ n: `${k.cuisine.name} ${k.course.name.toLowerCase()}`, t: 'Course', w: 1200 + k.weight / 100, go: () => goCourse(k) })),
  ...groups.map(g => ({ n: `${g.cuisine.name} ${g.family.name.toLowerCase()}`, t: plural(g.dishes.length, 'dish'), w: 1000 + g.weight / 100, go: () => goGroup(g), cat: g.dishes, t: `In ${g.cuisine.name} · ${plural(g.dishes.length, 'dish')}` })),
  ...families.map(f => ({ n: f.name, t: `Dish type · ${plural(f.dishes.length, 'dish')}`, w: 1500, go: () => goLens('family', f), f: 1, cat: f.dishes })),
  ...subs.map(sg => ({ n: `${sg.cuisine.name} ${sg.name.toLowerCase()}`, t: `${sg.family.name} · ${sg.dishes.length}`, w: 900 + sg.weight / 100, go: () => goSub(sg), cat: sg.dishes })),
  ...[...subLens.values()].map(l => ({ n: l.name, label: subLensName(l), t: `Across cuisines · ${plural(l.dishes.length, 'dish')}`, w: 1300, go: () => goLens('sub', l), f: 1, cat: l.dishes, k2: norm(subLensName(l)) })),
  ...cuisines.flatMap(c => c.tags.map(t => ({ n: t.name, t: `${c.name} style · ${t.dishes.length}`, w: 1400, go: () => goLens('tag', t), f: 1, cat: t.dishes }))),
  ...dishes.map(d => ({ n: d.name, t: d.cuisine.name + (d.recipes.length ? ` · ${plural(d.recipes.length, 'recipe')}` : ''), w: d.score, go: () => goDish(d), f: 1, dish: d })),
  ...[...authors.values()].map(a => ({ n: a.name, t: `Cook · ${plural(a.recipes.length, 'recipe')}`, w: 300 + a.recipes.length, go: () => goLens('author', a), f: 1 })),
].map(x => ({ ...x, k: norm(x.n), cat: x.cat ? new Set(x.cat) : null })));
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; let low = i; for (let j = 1; j <= b.length; j++) { const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); cur.push(v); if (v < low) low = v; } if (low > max) return max + 1; prev = cur; }
  return prev[b.length];
}
let hits = [], hi = 0, fuzzy = false;
/* v50: the matching half of search(), so Last night's dinner finds dishes the way the search box does */
function searchRank(q) {
  const terms = q.split(/\s+/);
  let list = [];
  for (const x of searchIndex()) {
    if (!terms.every(t => x.k.includes(t)) && !(x.k2 && terms.length > 1 && terms.every(t => x.k2.includes(t)))) continue;
    const i = Math.max(0, x.k.indexOf(terms[0]));
    list.push([x.k === q ? -1 : i === 0 ? 0 : x.k[i - 1] === ' ' ? 1 : 2, -x.w, x.k.length, x]);
  }
  let fz = false;
  if (list.length < 3 && q.length >= 4) { // nothing close: try one or two typos
    const max = q.length >= 8 ? 2 : 1, seen = new Set(list.map(a => a[3]));
    for (const x of searchIndex()) {
      if (!x.f || seen.has(x)) continue;
      const d = Math.min(lev(q, x.k, max), lev(q, x.k.slice(0, q.length), max));
      if (d <= max) list.push([3 + d, -x.w, x.k.length, x]);
    }
    fz = !list.some(a => a[0] < 3); // only when nothing matched as typed
  }
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  return { ranked: list.map(a => a[3]), fuzzy: fz };
}
function search() {
  const q = norm(Q.value.trim());
  if (!q) { resShow(false); hits = []; return; }
  const sr = searchRank(q), ranked = sr.ranked; fuzzy = sr.fuzzy;
  const cats = ranked.filter(x => x.cat).slice(0, 4), dishHits = ranked.filter(x => x.dish).slice(0, 40), rest = ranked.filter(x => !x.cat && !x.dish);
  const home = new Map(); // each dish goes under the smallest matching category that holds it
  for (const x of dishHits) { const c = cats.filter(c => c.cat.has(x.dish)).sort((a, b) => a.cat.size - b.cat.size)[0]; if (c) home.set(x, c); }
  const rows = []; // [item, kind]: kind is 'cat', 'kid', 'more' or ''
  const firstDish = ranked.findIndex(x => x.dish), firstCat = ranked.findIndex(x => x.cat);
  const loose = dishHits.filter(x => !home.has(x));
  const pushLoose = () => loose.slice(0, 5).forEach(x => rows.push([x, '']));
  if (firstDish >= 0 && (firstCat < 0 || firstDish < firstCat) && loose.length && loose[0] === dishHits[0]) { pushLoose(); loose.length = 0; } // an exact dish name comes first
  for (const c of cats) {
    rows.push([c, 'cat']);
    const kids = dishHits.filter(x => home.get(x) === c).sort((a, b) => (b.k === q) - (a.k === q) || b.dish.score - a.dish.score);
    kids.slice(0, 3).forEach(x => rows.push([x, 'kid']));
    if (kids.length > 3) rows.push([{ n: `${kids.length - 3} more matching in ${c.label || c.n}`, t: '', go: c.go }, 'more']);
  }
  pushLoose();
  rest.slice(0, Math.max(2, 12 - rows.length)).forEach(x => rows.push([x, '']));
  const fk = [...FLABEL].find(([, l]) => { const n = norm(l); return n === q || n === q + 's' || n + 's' === q; }); // an ingredient: offer the filter first
  if (fk) { const n = fmatch([fk[0]]).length; if (n) rows.unshift([{ n: `Filter by ${fk[1].toLowerCase()}`, t: plural(n, 'dish'), go: () => { fsel = [fk[0]]; track('Filtered', { picks: fk[1], added: fk[1], matches: n, from: 'search' }); fApply(); } }, 'filt']); }
  const shownRows = rows.slice(0, 14);
  hits = shownRows.map(r => r[0]); hi = 0;
  RES.innerHTML = (fuzzy && hits.length ? `<li class="note" role="presentation">No exact match. Closest:</li>` : '') + (hits.length ? shownRows.map(([x, kind], i) => `<li role="option" id="opt-${i}" class="${kind}" aria-selected="${i === hi}" data-i="${i}"><span class="n">${esc(x.label || x.n)}</span><span class="t">${esc(kind === 'kid' ? x.dish.cuisine.name + (x.dish.recipes.length ? ' · ' + plural(x.dish.recipes.length, 'recipe') : '') : x.t)}</span></li>`).join('') : `<li role="option" aria-disabled="true" id="opt-none"><span class="t">No match for "${esc(Q.value.trim())}". Check the spelling or try one word.</span></li>`);
  resShow(true); Q.setAttribute('aria-activedescendant', hits.length ? 'opt-0' : 'opt-none');
}
function choose(i) { const x = hits[i]; if (!x) return; track('Searched', { query: Q.value.trim(), picked: x.n, rank: i }); Q.value = ''; resShow(false); Q.blur(); hideHint(); x.go(); }
function resShow(on) { RES.hidden = !on; Q.setAttribute('aria-expanded', on); if (!on) Q.removeAttribute('aria-activedescendant'); }
Q.addEventListener('input', search);

Q.addEventListener('keydown', e => {
  const opts = [...RES.querySelectorAll('li[data-i]')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!hits.length) return; hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; opts.forEach((li, i) => li.setAttribute('aria-selected', i === hi)); Q.setAttribute('aria-activedescendant', 'opt-' + hi); if (opts[hi]) opts[hi].scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(hi); }
  else if (e.key === 'Escape') { Q.value = ''; resShow(false); Q.blur(); }
});
RES.addEventListener('mousedown', e => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); choose(+li.dataset.i); } });
Q.addEventListener('blur', () => setTimeout(() => resShow(false), 120));
const SOPEN = document.getElementById('sopen');
function searchOpen(on) { document.body.classList.toggle('sopen', on); SOPEN.setAttribute('aria-expanded', on); if (on) Q.focus(); measureChrome(); }
SOPEN.onclick = () => { const on = !document.body.classList.contains('sopen'); searchOpen(on); if (on) track('Opened search'); };
Q.addEventListener('blur', () => setTimeout(() => { if (document.body.classList.contains('sopen') && document.activeElement !== Q && !Q.value.trim()) searchOpen(false); }, 160)); // closes once you leave it empty
if (!/Mac|iPhone|iPad/.test(navigator.platform || '')) document.getElementById('kbd').textContent = 'Ctrl K';
addEventListener('keydown', e => {
  const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); Q.focus(); Q.select(); return; }
  if (e.key === 'Escape' && !typing && document.activeElement !== canvas) goBack();
});

/* ---------------- phone: the panel is a bottom sheet with three resting heights ---------------- */
const PANEL = document.getElementById('panel'), GRAB = document.getElementById('grab');
function peekH() { // the closed sheet shows the handle and the title; on a dish (v61) also the Cook it button and Save
  const top = PANEL.getBoundingClientRect().top, row = S.mode === 'dish' && !S.recipe && PANEL.querySelector('.spec .drow');
  if (row) return Math.round(Math.max(72, Math.min(innerHeight * 0.5, row.getBoundingClientRect().bottom - top + 14)));
  const t = PANEL.querySelector('.spec h2, h2'); if (!t) return 84;
  const b = t.getBoundingClientRect().bottom;
  return Math.round(Math.max(72, Math.min(132, b - top + 12)));
}
const snaps = () => { const pk = peekH(); return [pk, Math.round(Math.min(innerHeight * 0.88 - 40, Math.max(innerHeight * 0.5, pk + 120))), Math.round(innerHeight * 0.88)]; }; // v61: half open stays clearly taller than the small sheet
let snap = 0;
function setSnap(i, recenter = true) {
  snap = i;
  applyInsets(); lastInset = insetBottom;
  measureChrome(); resize();
  if (recenter && mobile()) fly();
}
(() => {
  let y0 = 0, h0 = 0, pid = null, moved = false, last = [];
  const cur = () => parseFloat(getComputedStyle(PANEL).getPropertyValue('--sheet')) || snaps()[snap];
  GRAB.addEventListener('pointerdown', e => { if (!mobile()) return; pid = e.pointerId; GRAB.setPointerCapture(pid); y0 = e.clientY; h0 = cur(); moved = false; last = [[e.clientY, now()]]; PANEL.classList.add('dragging'); });
  GRAB.addEventListener('pointermove', e => {
    if (e.pointerId !== pid) return;
    const dy = e.clientY - y0; if (Math.abs(dy) > 4) moved = true;
    const s = snaps(); PANEL.style.setProperty('--sheet', Math.max(s[0] - 40, Math.min(s[2], h0 - dy)) + 'px');
    last.push([e.clientY, now()]); if (last.length > 5) last.shift();
  });
  const up = e => {
    if (e.pointerId !== pid) return; pid = null; PANEL.classList.remove('dragging');
    if (!moved) return setSnap((snap + 1) % 3);
    const s = snaps(), h = cur(), a = last[0], b = last[last.length - 1], v = (b[0] - a[0]) / Math.max(1, b[1] - a[1]); // px per ms, positive = dragging down
    let i = s.reduce((bi, x, k) => Math.abs(x - h) < Math.abs(s[bi] - h) ? k : bi, 0);
    if (v > 0.5) { let j = s.length - 1; while (j >= 0 && !(s[j] < h)) j--; i = Math.max(0, j); } else if (v < -0.5) i = Math.min(2, s.findIndex(x => x > h));
    setSnap(i < 0 ? 2 : i);
  };
  GRAB.addEventListener('pointerup', up); GRAB.addEventListener('pointercancel', up);
  PANEL.addEventListener('click', e => { if (!mobile() || snap !== 0 || e.target.closest('#grab,#pclose,.dcook,.drow')) return; e.preventDefault(); e.stopPropagation(); setSnap(1); track('Opened sheet', { how: 'tap' }); }, true);
})();


/* ---------------- heatmap (private copy only: window.HEAT_MODE plus heat.json) ----------------
   heat.json: { looks: [[x, y, zoom, seconds]], taps: [[x, y, hit, name]], opens: [[dish, cuisine, n]], meta }.
   x, y are plate coordinates (-1..1), zoom 1 = whole plate. Looked at: each resting view spreads its seconds over
   the area it showed, so a long close look glows hot and a glance at the whole plate barely tints it. */
let heatLayer = 'look', heatGrid = null, heatOpenMap = null;
const HG = 512, HSPAN = 1.06; // grid cells across, plate radii covered each side of centre
function heatBuildLook() {
  const v = new Float32Array(HG * HG), cell = 2 * HSPAN / HG, aspect = (H - insetTop - insetBottom) / Math.max(1, W);
  for (const [x, y, z, sec] of HEAT.looks) {
    const r = Math.max(0.006, 1.12 / Math.max(0.5, z) * Math.min(1, Math.max(aspect, 1 / aspect) > 1 ? 1 : 1)), w = sec / (r * r);
    const gx = (x + HSPAN) / cell, gy = (y + HSPAN) / cell, gr = r / cell * 1.3;
    const x0 = Math.max(0, Math.floor(gx - gr)), x1 = Math.min(HG - 1, Math.ceil(gx + gr)), y0 = Math.max(0, Math.floor(gy - gr)), y1 = Math.min(HG - 1, Math.ceil(gy + gr));
    const inv = 1 / ((r / cell) ** 2);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) { const d2 = ((i + 0.5 - gx) ** 2 + (j + 0.5 - gy) ** 2) * inv; if (d2 < 1.7) v[j * HG + i] += w * Math.exp(-2 * d2); }
  }
  let max = 0; for (const a of v) if (a > max) max = a;
  const cv = document.createElement('canvas'); cv.width = cv.height = HG; const g = cv.getContext('2d'), im = g.createImageData(HG, HG), v0 = max / 200;
  for (let n = 0; n < v.length; n++) {
    if (!v[n]) continue; const t = Math.log1p(v[n] / v0) / Math.log1p(max / v0), [r, gg, b] = heatRamp(t);
    if (t < 0.12) continue; im.data.set([r, gg, b, Math.round(255 * 0.8 * (t - 0.12) / 0.88)], n * 4); // the faintest glances stay clear
  }
  g.putImageData(im, 0, 0); return cv;
}
function heatRamp(t) { // pale yellow, orange, red, deep red
  const stops = [[255, 236, 150], [255, 170, 60], [230, 70, 40], [150, 20, 40]], f = Math.min(0.999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(f), u = f - i;
  return stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * u));
}
function heatPaint() {
  ctx.save(); ctx.setTransform(DPR * T.k, 0, 0, DPR * T.k, DPR * T.x, DPR * T.y);
  ctx.beginPath(); ctx.arc(0, 0, R * 1.005, 0, Math.PI * 2); ctx.clip();
  if (heatLayer === 'look') {
    if (!heatGrid) heatGrid = heatBuildLook();
    ctx.imageSmoothingEnabled = true; ctx.drawImage(heatGrid, -HSPAN * R, -HSPAN * R, 2 * HSPAN * R, 2 * HSPAN * R);
  } else if (heatLayer === 'open') {
    if (!heatOpenMap) { heatOpenMap = new Map(); for (const [dn, cn, n] of HEAT.opens) { const d = dishes.find(x => x.name === dn && x.cuisine.name === cn); if (d) heatOpenMap.set(d, (heatOpenMap.get(d) || 0) + n); } }
    const max = Math.max(1, ...heatOpenMap.values());
    for (const [d, n] of heatOpenMap) { const t = Math.log1p(n) / Math.log1p(max), [r, g, b] = heatRamp(t), gd = geom(d) || d; if (!gd || !gd.path) continue; ctx.fillStyle = `rgba(${r},${g},${b},0.9)`; ctx.fill(gd.path); ctx.strokeStyle = `rgba(${r},${g},${b},1)`; ctx.lineWidth = 3 / T.k; ctx.stroke(gd.path); }
  } else {
    const col = { dish: '255,236,150', recipe: '255,170,60', nothing: '120,200,255' };
    for (const [x, y, hit] of HEAT.taps) { ctx.beginPath(); ctx.arc(x * R, y * R, 5 / T.k, 0, Math.PI * 2); ctx.fillStyle = `rgba(${col[hit] || '230,70,40'},0.9)`; ctx.fill(); ctx.lineWidth = 1.2 / T.k; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke(); }
  }
  ctx.restore();
}
if (HEAT) { // the controls and the numbers behind them
  const m = HEAT.meta || {}, box = document.createElement('div');
  box.id = 'heatbox';
  box.innerHTML = `<b>Heatmap</b><span class="hm">${esc(m.range || '')} · ${m.sessions || 0} visits</span>
    <div class="hl">${[['look', 'Where people looked'], ['open', 'Dishes opened'], ['tap', 'Taps on the plate']].map(([k, t]) => `<button data-hl="${k}" aria-pressed="${k === heatLayer}">${t}</button>`).join('')}</div>
    <p class="hn" id="heatnote"></p><ol id="heattop"></ol>`;
  document.body.appendChild(box);
  const st = document.createElement('style');
  st.textContent = '#heatbox{position:fixed;left:16px;top:64px;z-index:20;width:250px;background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:10px;padding:12px 14px;font-size:12.5px;box-shadow:0 10px 30px rgba(0,0,0,.25)}#heatbox b{font-size:14px;display:block}#heatbox .hm{color:var(--graphite)}#heatbox .hl{display:flex;flex-direction:column;gap:4px;margin:10px 0 6px}#heatbox .hl button{all:unset;cursor:pointer;padding:6px 8px;border-radius:6px;border:1px solid var(--rule)}#heatbox .hl button[aria-pressed=true]{background:var(--hover);font-weight:600}#heatbox .hn{color:var(--graphite);margin:6px 0}#heatbox ol{margin:0;padding-left:18px}#heatbox li{margin:2px 0}@media(max-width:760px){#heatbox{top:auto;bottom:12px;left:12px;right:12px;width:auto}}';
  document.head.appendChild(st);
  const notes = {
    look: 'Brighter means more time spent looking at that part of the plate, counting zoomed-in views most. Top cuisines by time:',
    open: 'Dishes people opened, by tap or by zooming onto them. Most opened:',
    tap: 'Every tap on the plate. Yellow hit a dish, orange a recipe, blue hit nothing, red a cuisine or group.',
  };
  const tops = {
    look: () => { const m2 = new Map(); for (const [, , , sec, c] of HEAT.looks) if (c) m2.set(c, (m2.get(c) || 0) + sec); return [...m2].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c, s2]) => `${esc(c)} · ${Math.round(s2)} s`); },
    open: () => { const m2 = new Map(); for (const [dn, cn, n] of HEAT.opens) m2.set(`${dn} (${cn})`, (m2.get(`${dn} (${cn})`) || 0) + n); return [...m2].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([d, n]) => `${esc(d)} · ${n}`); },
    tap: () => [],
  };
  const sync = () => { box.querySelectorAll('[data-hl]').forEach(b => b.setAttribute('aria-pressed', b.dataset.hl === heatLayer)); document.getElementById('heatnote').textContent = notes[heatLayer]; document.getElementById('heattop').innerHTML = tops[heatLayer]().map(x => `<li>${x}</li>`).join(''); draw(); };
  box.addEventListener('click', e => { const b = e.target.closest('[data-hl]'); if (b) { heatLayer = b.dataset.hl; sync(); } });
  addEventListener('resize', () => { heatGrid = null; });
  sync();
}


/* ---------------- filter, surprise me, pick 3 favorites ---------------- */
/* Filter: every pick narrows the dishes (all picks must match), and each option shows how many would be left.
   Ingredient and difficulty data come from RAW.P, which covers the most popular ~3,800 dishes. */
const FPROT = { chicken: 'chicken', beef: 'beef', pork: 'pork', 'cured-pork': 'bacon-ham', sausage: 'sausage', lamb: 'lamb-goat', goat: 'lamb-goat', fish: 'fish', shrimp: 'shellfish', seafood: 'shellfish', egg: 'egg', cheese: 'cheese', legume: 'beans', tofu: 'tofu', duck: 'poultry', turkey: 'poultry', offal: 'offal', game: 'game', veg: 'meatless' };
const FGROUPS = [
  ['Difficulty', [['effort:1', 'Easy'], ['effort:2', 'Medium'], ['effort:3', 'A project']]],
  ['Proteins', [['chicken', 'Chicken'], ['beef', 'Beef'], ['pork', 'Pork'], ['bacon-ham', 'Bacon & ham'], ['sausage', 'Sausage'], ['lamb-goat', 'Lamb & goat'], ['poultry', 'Duck & turkey'], ['game', 'Game & other meats'], ['fish', 'Fish'], ['shellfish', 'Shrimp & seafood'], ['egg', 'Eggs'], ['tofu', 'Tofu'], ['beans', 'Beans & lentils'], ['offal', 'Offal'], ['meatless', 'No meat or fish']]],
  ['Vegetables & fruit', [['tomato', 'Tomato'], ['onion', 'Onion'], ['garlic', 'Garlic'], ['potato', 'Potato'], ['peppers', 'Bell peppers'], ['chili', 'Chiles'], ['greens', 'Leafy greens'], ['cabbage', 'Cabbage'], ['carrot', 'Carrot'], ['mushroom', 'Mushrooms'], ['eggplant', 'Eggplant'], ['corn', 'Corn'], ['root', 'Root vegetables'], ['beet', 'Beets'], ['scallion', 'Scallions'], ['avocado', 'Avocado'], ['olives', 'Olives'], ['plantain', 'Plantain'], ['coconut', 'Coconut'], ['lemon', 'Lemon'], ['lime', 'Lime'], ['fruit', 'Other fruit']]],
  ['Grains & breads', [['rice', 'Rice'], ['noodles', 'Noodles & pasta'], ['bread', 'Bread'], ['tortilla', 'Tortillas'], ['flatbread', 'Flatbread'], ['bun', 'Buns'], ['dough', 'Dough'], ['pastry', 'Pastry'], ['batter', 'Batter'], ['breadcrumb', 'Breadcrumbs'], ['grain', 'Other grains']]],
  ['Dairy', [['cheese', 'Cheese'], ['butter', 'Butter'], ['cream', 'Cream'], ['milk', 'Milk'], ['yogurt', 'Yogurt'], ['sour-cream', 'Sour cream']]],
  ['Sauces & seasonings', [['soy', 'Soy sauce'], ['fish-sauce', 'Fish sauce'], ['miso', 'Miso'], ['gochujang', 'Gochujang'], ['curry-paste', 'Curry paste'], ['shrimp-paste', 'Shrimp paste'], ['vinegar', 'Vinegar'], ['mustard', 'Mustard'], ['mayo', 'Mayo'], ['herbs', 'Fresh herbs'], ['herb-sauce', 'Herb sauce'], ['spice', 'Spices'], ['warm-spice', 'Warm spices'], ['cajun-spice', 'Cajun spice'], ['saffron', 'Saffron'], ['ginger', 'Ginger'], ['sesame', 'Sesame'], ['tamarind', 'Tamarind'], ['zaatar', "Za'atar"], ['trinity', 'Holy trinity'], ['broth', 'Broth'], ['gravy', 'Gravy'], ['roux', 'Roux'], ['wine', 'Wine'], ['beer', 'Beer'], ['olive-oil', 'Olive oil'], ['pickles', 'Pickles'], ['fermented', 'Fermented'], ['seaweed', 'Seaweed'], ['nuts', 'Nuts'], ['peanut', 'Peanuts']]],
  ['Sweet', [['sugar', 'Sugar'], ['honey', 'Honey'], ['chocolate', 'Chocolate'], ['vanilla', 'Vanilla'], ['caramel', 'Caramel'], ['jam', 'Jam'], ['coffee', 'Coffee'], ['tea', 'Tea']]],
];
const FMEAT = new Set(['chicken', 'beef', 'pork', 'cured-pork', 'sausage', 'lamb', 'goat', 'fish', 'shrimp', 'seafood', 'duck', 'turkey', 'offal', 'game']);
const FLABEL = new Map(FGROUPS.flatMap(([, o]) => o));
const FTAGS = new Map(); // dish -> its filter keys
for (const p of RAW.P || []) {
  const d = dishes[p[0]]; if (!d) continue;
  const t = new Set(p[2]); for (const x of p[3]) if (FPROT[x]) t.add(FPROT[x]); if (t.has('beans')) t.add('beans');
  t.delete('meatless'); if (!p[3].some(x => FMEAT.has(x))) t.add('meatless'); // veg-led dishes that still carry meat are not meatless
  if (p[8]) t.add('effort:' + p[8]);
  FTAGS.set(d, t);
}
let fsel = []; // picked keys, in the order picked
const fmatch = (sel = fsel) => { const out = []; for (const [d, t] of FTAGS) if (sel.every(k => t.has(k))) out.push(d); return out; };
const fname = sel => sel.map(k => FLABEL.get(k) || k).join(' · ');
const fShown = new Set();
const FSHEET = document.createElement('div'); FSHEET.className = 'fsheet'; FSHEET.id = 'fsheet'; FSHEET.setAttribute('role', 'dialog'); FSHEET.setAttribute('aria-label', 'Filter dishes'); FSHEET.hidden = true;
document.body.appendChild(FSHEET);
function fRender() {
  const m = fmatch(), cnt = new Map();
  for (const d of m) for (const k of FTAGS.get(d)) cnt.set(k, (cnt.get(k) || 0) + 1);
  let h = `<div class="fh"><h3>Filter</h3><span class="ct" aria-live="polite">${fsel.length ? `${NUM.format(m.length)} ${m.length === 1 ? 'dish' : 'dishes'}` : 'Pick what you want to cook with'}</span>${fsel.length ? '<button data-fclear>Clear</button>' : ''}${fsel.length && m.length ? `<button data-flist>List ${m.length > 999 ? '' : m.length}</button>` : ''}<button class="done" data-fdone>Done</button></div><div class="fb">`;
  if (fsel.length) h += `<div class="fsel">${fsel.map(k => `<button class="fo" aria-pressed="true" data-fk="${k}" aria-label="Remove ${esc(FLABEL.get(k))}">${esc(FLABEL.get(k))} ×</button>`).join('')}</div>`;
  for (const [g, opts] of FGROUPS) {
    const live = opts.filter(([k]) => !fsel.includes(k)).map(([k, l]) => [k, l, cnt.get(k) || 0]);
    if (g !== 'Difficulty') live.sort((a, b) => b[2] - a[2]);
    const any = live.some(x => x[2]); if (!any) continue;
    const cap = g === 'Difficulty' || fShown.has(g) ? 99 : 8, vis = live.filter(x => x[2]).slice(0, cap), rest = live.filter(x => x[2]).length - vis.length;
    h += `<div class="fg"><h4>${esc(g)}</h4><div class="fc">${vis.map(([k, l, n]) => `<button class="fo" aria-pressed="false" data-fk="${k}">${esc(l)}<i>${NUM.format(n)}</i></button>`).join('')}${rest > 0 ? `<button class="fmore" data-fg="${esc(g)}">… ${rest} more</button>` : ''}</div></div>`;
  }
  h += `<p class="fnote">Ingredient and difficulty info covers the ${NUM.format(FTAGS.size)} most popular dishes, so the long tail drops out when you filter.</p></div>`;
  FSHEET.innerHTML = h;
  const fb = document.getElementById('fbtn'); fb.classList.toggle('on', !!fsel.length); const fn = document.getElementById('fn'); fn.hidden = !fsel.length; fn.textContent = fsel.length ? '· ' + fsel.length : '';
}
function fApply() { // light the matches on the plate, with the list in the panel
  if (fsel.length) {
    const m = fmatch(), inF = S.mode === 'lens' && S.lens.type === 'filter';
    setState({ mode: 'lens', lens: { type: 'filter', ref: { name: fname(fsel), sel: fsel.slice(), dishes: m } }, members: new Set(m) }, { history: inF ? 'replace' : 'push' });
  } else if (S.mode === 'lens' && S.lens.type === 'filter') setState({ mode: 'world' }, { history: 'replace' });
  fRender();
}
function fSync() { // picks are forgotten once you leave the filter for anything but a dish
  if (fsel.length && !(S.mode === 'lens' && S.lens.type === 'filter') && S.mode !== 'dish') fsel = [];
  if (!fsel.length) fList = false;
  const fb = document.getElementById('fbtn'), fn = document.getElementById('fn'); fb.classList.toggle('on', !!fsel.length); fn.hidden = !fsel.length; fn.textContent = fsel.length ? '· ' + fsel.length : '';
}
function fOpen(open = FSHEET.hidden) {
  if (open && fsel.length && !(S.mode === 'lens' && S.lens.type === 'filter')) fApply(); // reopening from a dish goes back to the filtered plate
  const had = FSHEET.contains(document.activeElement);
  FSHEET.hidden = !open; document.getElementById('fbtn').setAttribute('aria-expanded', open);
  if (open) { hideHint(); if (!mobile()) FSHEET.style.bottom = Math.round(innerHeight - FOOT.querySelector('.key').getBoundingClientRect().top + 8) + 'px'; else FSHEET.style.bottom = ''; fRender(); track('Opened filter'); const b = FSHEET.querySelector('.fo'); if (b) b.focus({ preventScroll: true }); }
  else if (had) document.getElementById('fbtn').focus({ preventScroll: true });
}
document.getElementById('fbtn').onclick = e => { e.stopPropagation(); closeSurprise(); fOpen(); };
FSHEET.addEventListener('click', e => {
  e.stopPropagation();
  const b = e.target.closest('[data-fk],[data-fclear],[data-fdone],[data-fg],[data-flist]'); if (!b) return;
  if ('flist' in b.dataset) { fList = true; fOpen(false); panelShut = false; syncPanel(); renderPanel(0); track('Opened filter list', { picks: fname(fsel) }); return; }
  if (b.dataset.fg) { fShown.add(b.dataset.fg); fRender(); return; }
  if ('fdone' in b.dataset) { fOpen(false); return; }
  if ('fclear' in b.dataset) { fsel = []; track('Filtered', { picks: '', matches: 0 }); fApply(); return; }
  const k = b.dataset.fk; fsel = fsel.includes(k) ? fsel.filter(x => x !== k) : fsel.concat(k);
  track('Filtered', { picks: fname(fsel), added: fsel.includes(k) ? FLABEL.get(k) : '', matches: fmatch().length });
  fApply();
});
document.addEventListener('click', e => { if (!FSHEET.hidden && !e.target.closest('#fsheet,#fbtn')) fOpen(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && (!FSHEET.hidden || !SMENU.hidden)) { if (!FSHEET.hidden) fOpen(false); closeSurprise(); e.stopPropagation(); } }); // closing a sheet is all Esc does

/* Surprise me: a random dish with recipes, by course, from the filter when one is on */
const SMENU = document.getElementById('smenu');
const SCARET = document.getElementById('scaret');
function closeSurprise() { const had = SMENU.contains(document.activeElement); SMENU.hidden = true; SCARET.setAttribute('aria-expanded', 'false'); if (had) SCARET.focus({ preventScroll: true }); }
document.getElementById('sbtn').onclick = e => { e.stopPropagation(); if (!FSHEET.hidden) fOpen(false); closeSurprise(); hideHint(); surprise(''); };
SCARET.onclick = e => {
  e.stopPropagation(); if (!FSHEET.hidden) fOpen(false);
  if (!SMENU.hidden) return closeSurprise();
  const inF = S.mode === 'lens' && S.lens.type === 'filter';
  SMENU.innerHTML = `<div class="sh" role="presentation">${inF ? 'A random dish from your filter' : 'A random dish with a recipe'}</div><button role="menuitem" data-sk="">Anything</button>${courses.map(c => `<button role="menuitem" data-sk="${c.id}">${esc(c.name)}</button>`).join('')}`;
  spinMenuItem(); /* v51 */
  SMENU.hidden = false; SCARET.setAttribute('aria-expanded', 'true'); SMENU.querySelector('button').focus({ preventScroll: true });
};
SMENU.addEventListener('keydown', e => {
  const items = [...SMENU.querySelectorAll('button')], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSurprise(); }
  else if (e.key === 'Tab') { SMENU.hidden = true; SCARET.setAttribute('aria-expanded', 'false'); }
});
SMENU.addEventListener('click', e => {
  e.stopPropagation(); const b = e.target.closest('[data-sk]'); if (!b) return;
  closeSurprise(); surprise(b.dataset.sk);
});
function surprise(ck) {
  const inF = S.mode === 'lens' && S.lens.type === 'filter';
  let pool = (inF ? [...S.members] : [...withRecipes]).filter(d => !ck || d.course.id === ck);
  if (inF && pool.some(d => d.recipes.length)) pool = pool.filter(d => d.recipes.length);
  if (!pool.length) { LIVE.textContent = 'Nothing in that course matches your filter.'; return; }
  const w = pool.map(d => Math.sqrt(d.score + 4)), tot = w.reduce((a, x) => a + x, 0); let r = Math.random() * tot, i = 0;
  while (i < pool.length - 1 && (r -= w[i]) > 0) i++;
  if (pool[i] === S.dish && pool.length > 1) i = (i + 1) % pool.length;
  track('Surprise me', { course: ck || 'any', from_filter: inF, dish: pool[i].name });
  goDish(pool[i]);
}
document.addEventListener('click', e => { if (!SMENU.hidden && !e.target.closest('#smenu,#scaret')) closeSurprise(); });

/* v51: Spin the plate. A playful Surprise me: the plate turns like a lazy Susan, slows, and a pointer at the top lands on a
   well-known dish with a recipe. It bends "only the camera moves" for the length of the spin: the canvas is turned with a CSS
   rotation about the plate's centre (every hit test and the camera stay as they were), names are hidden while it turns, and
   the plate turns back upright as the camera flies to the dish. Only on the whole plate. Started from the Surprise me menu, or
   on touch by a fast circular flick on the rim band, so ordinary panning is never taken over. Reduced motion: no spin, a pick. */
const SPIN_MS = 3000, SPIN_HOLD = 700, SPIN_BACK = 900, TAU = Math.PI * 2;
const SPOV = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); SPOV.setAttribute('class', 'spinov'); SPOV.setAttribute('aria-hidden', 'true');
SPOV.innerHTML = '<path class="sp-ptr"/><line class="sp-line"/><circle class="sp-ringb"/><circle class="sp-ring"/>';
stage.appendChild(SPOV);
const SP = { ptr: SPOV.querySelector('.sp-ptr'), line: SPOV.querySelector('.sp-line'), rb: SPOV.querySelector('.sp-ringb'), ring: SPOV.querySelector('.sp-ring') };
const spinReady = () => !!W && !SPIN.on && S.mode === 'world' && VIEW === 'plate' && !VIEW3D && !GALAXY && !HOME && !tourOn && !portalDepth && !QUIZ && !worldPanel && T.k < k0 * 1.25;
function spinPick() { // well-known dishes with a recipe (popularity 50+), the better known more likely; each sits on the plate as a tile
  let pool = [...withRecipes].filter(d => d.score >= 50 && geom(d));
  if (!pool.length) pool = [...withRecipes].filter(d => d.score >= 50);
  if (!pool.length) return null;
  const w = pool.map(d => dishW(d.score)), tot = w.reduce((a, x) => a + x, 0); let r = Math.random() * tot, i = 0;
  while (i < pool.length - 1 && (r -= w[i]) > 0) i++;
  return pool[i];
}
function spinApply() { // the turn, about wherever the plate's centre is right now
  const cx = T.applyX(0), cy = T.applyY(0), rr = R * 1.03 * T.k, g = SPIN.dish && (geom(SPIN.dish) || SPIN.dish);
  canvas.style.transformOrigin = cx + 'px ' + cy + 'px'; canvas.style.transform = 'rotate(' + SPIN.rot + 'rad)';
  SPOV.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  const ty = cy - rr + 3, by = ty - 14; SP.ptr.setAttribute('d', 'M' + (cx - 7.5) + ' ' + by + 'L' + (cx + 7.5) + ' ' + by + 'L' + cx + ' ' + ty + 'Z');
  if (g) {
    const dy = cy - Math.hypot(g.lx, g.ly) * T.k, rad = Math.max(9, Math.min(30, g.lr * T.k + 5));
    SP.line.setAttribute('x1', cx); SP.line.setAttribute('y1', ty); SP.line.setAttribute('x2', cx); SP.line.setAttribute('y2', dy - rad);
    for (const c of [SP.ring, SP.rb]) { c.setAttribute('cx', cx); c.setAttribute('cy', dy); c.setAttribute('r', rad); }
  }
}
function spinEnd() {
  if (SPIN.raf) cancelAnimationFrame(SPIN.raf);
  SPIN.raf = 0; SPIN.on = false; SPIN.landing = false; SPIN.rot = 0; SPIN.dish = null;
  canvas.style.transform = ''; canvas.style.transformOrigin = ''; canvas.classList.remove('spinning'); SPOV.classList.remove('on', 'lock');
  draw();
}
function spinCancel() { spinEnd(); } // anything else the person does (back, Esc, a search) ends the spin where it is
const spinEase = x => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
const spinInOut = x => { x = Math.max(0, Math.min(1, x)); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
function spinStart(via, dir = 1, turns = 2) {
  if (!SPIN_ON) return; // Dec 18: sunset (the menu item and the circular flick both land here)
  if (!spinReady()) return false;
  const d = spinPick(); if (!d) return false;
  const g = geom(d) || d, a = Math.atan2(g.ly, g.lx);
  closeSurprise(); hideHint(); try { dykHide(); } catch (e) {}
  track('Spun the plate', { via, dish: d.name, cuisine: d.cuisine && d.cuisine.name });
  if (reduceMotion) { SPIN.landing = true; goDish(d); SPIN.landing = false; return true; } // no spin: it acts like Surprise me
  stopInertia(); clearTimeout(settleTimer); fly(); // a flick may have nudged the plate: back to the whole plate while it turns
  const tgt = ((-Math.PI / 2 - a) % TAU + TAU) % TAU, total = dir >= 0 ? turns * TAU + tgt : -(turns * TAU + (TAU - tgt) % TAU);
  Object.assign(SPIN, { on: true, rot: 0, dish: d, landing: false });
  canvas.classList.add('spinning'); SPOV.classList.add('on'); SPOV.classList.remove('lock');
  LIVE.textContent = 'Spinning the plate.';
  draw(); // once, to hide the names; then the turn is only a CSS rotation
  const t0 = now(); let phase = 0, back0 = 0, from = 0;
  const tick = () => {
    SPIN.raf = 0; if (!SPIN.on) return;
    const t = now() - t0;
    if (phase === 0) { SPIN.rot = total * spinEase(t / SPIN_MS); if (t >= SPIN_MS) { phase = 1; SPOV.classList.add('lock'); LIVE.textContent = 'Landed on ' + d.name + '.'; } }
    else if (phase === 1) { SPIN.rot = total; if (t >= SPIN_MS + SPIN_HOLD) { // the pointer has landed: fly there, turn back upright
      phase = 2; back0 = now(); from = total - TAU * Math.round(total / TAU); SPIN.rot = total; SPOV.classList.remove('lock'); SPOV.classList.remove('on');
      SPIN.landing = true; goDish(d); SPIN.landing = false; } }
    if (phase === 2) { const e = (now() - back0) / SPIN_BACK; const base = total - from; SPIN.rot = base + from * (1 - spinInOut(e)); if (e >= 1) { spinEnd(); return; } }
    spinApply(); SPIN.raf = requestAnimationFrame(tick);
  };
  spinApply(); SPIN.raf = requestAnimationFrame(tick);
  return true;
}
function spinMenuItem() { // last item in the Surprise me menu; greyed out away from the whole plate
  if (!SPIN_ON) return; // Dec 18: sunset
  const ok = spinReady(), b = document.createElement('button'); b.className = 'sp'; b.setAttribute('role', 'menuitem'); b.dataset.spin = '';
  b.textContent = ok ? 'Spin the plate' : 'Spin the plate (zoom out first)';
  if (!ok) { b.setAttribute('aria-disabled', 'true'); b.title = 'Spinning works on the whole plate'; }
  SMENU.appendChild(b);
}
SMENU.addEventListener('click', e => {
  const b = e.target.closest('[data-spin]'); if (!b || b.getAttribute('aria-disabled') === 'true') return;
  closeSurprise(); spinStart('menu');
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && SPIN.on) { e.stopPropagation(); spinCancel(); LIVE.textContent = 'Spin stopped.'; } }, true); // Esc stops a spin
/* touch: a fast circular flick on the rim band (the ring with the region names) */
let spinTrack = null;
const spinPt = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, now()]; };
canvas.addEventListener('pointerdown', e => {
  spinTrack = null;
  if (e.pointerType !== 'touch' || !e.isPrimary || !spinReady()) return;
  const [x, y] = spinPt(e), cx = T.applyX(0), cy = T.applyY(0), d = Math.hypot(x - cx, y - cy), rr = R * T.k;
  if (d < rr * 0.9 || d > rr * 1.03 + 44) return;
  spinTrack = { id: e.pointerId, cx, cy, pts: [spinPt(e)] };
}, true);
canvas.addEventListener('pointermove', e => { if (spinTrack && e.pointerId === spinTrack.id) { spinTrack.pts.push(spinPt(e)); if (spinTrack.pts.length > 14) spinTrack.pts.shift(); } }, true);
canvas.addEventListener('pointercancel', () => { spinTrack = null; }, true);
canvas.addEventListener('pointerup', e => {
  const k = spinTrack; spinTrack = null; if (!k || e.pointerId !== k.id) return;
  const up = now(), pts = k.pts.filter(p => up - p[2] <= 160); if (pts.length < 3 || up - pts[pts.length - 1][2] > 90) return;
  let dphi = 0, rad = 0;
  const ang = p => Math.atan2(p[1] - k.cy, p[0] - k.cx);
  for (let i = 1; i < pts.length; i++) { let q = ang(pts[i]) - ang(pts[i - 1]); if (q > Math.PI) q -= TAU; if (q < -Math.PI) q += TAU; dphi += q; }
  for (const p of pts) rad += Math.hypot(p[0] - k.cx, p[1] - k.cy); rad /= pts.length;
  const dt = pts[pts.length - 1][2] - pts[0][2], w = Math.abs(dphi) / Math.max(1, dt) * 1000, arc = Math.abs(dphi) * rad;
  const radial = Math.abs(Math.hypot(pts[pts.length - 1][0] - k.cx, pts[pts.length - 1][1] - k.cy) - Math.hypot(pts[0][0] - k.cx, pts[0][1] - k.cy));
  if (dt < 30 || w < 3.5 || arc < 30 || radial > 0.7 * arc) return; // not a circular flick: it was a pan or a tap
  spinStart('flick', dphi >= 0 ? 1 : -1, Math.round(Math.max(1, Math.min(3, 1 + w / 6))));
}, true);
/* end v51 */

/* Start from dishes you cook: the front door to Your kitchen (the event keeps its old name so PostHog history lines up) */
document.addEventListener('click', e => { // Edit filter and Clear, from the filter's panel
  const b = e.target.closest('[data-fedit],[data-fclear2]'); if (!b) return; e.stopPropagation();
  if ('fedit' in b.dataset) fOpen(true); else { fsel = []; fApply(); }
}, true);
document.getElementById('favbtn').onclick = () => {
  track('Tapped Pick 3 favorites', { have: KITCHEN.size }); closeSurprise(); if (!FSHEET.hidden) fOpen(false);
  if (!HOME) setView('start');
  if (S.mode !== 'world') goWorld();
  panelShut = false; syncPanel(); renderPanel(0);
  if (mobile() && !KITCHEN.size) setSnap(2, false);
  setTimeout(() => { const k = document.getElementById('kadd'); if (k) k.focus({ preventScroll: true }); }, 350);
};


/* ---------------- tweaks and the review queue (Supabase) ----------------
   Suggested tweaks are written into tweaks.json. Visitors' own tweaks and recipe links go to Supabase as pending;
   only approved tweaks are readable, and only admins can approve (row level security). */
const SB = { url: 'https://vfitqbrwpnwwlmhxhbox.supabase.co', key: 'sb_publishable_BQ2xpju8Ay-wpFC2T0buNQ_QUQkGRvc' };
const sbHead = { apikey: SB.key, 'Content-Type': 'application/json' };
function netMsg(err) { return err instanceof TypeError ? 'Could not reach Recipedia. Check your connection and try again.' : (err && err.message) || 'Could not send. Try again in a minute.'; }
async function sbSend(table, row) {
  const r = await fetch(`${SB.url}/rest/v1/${table}`, { method: 'POST', headers: { ...sbHead, Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  if (!r.ok) { let m = ''; try { m = (await r.json()).message || ''; } catch (e) {} throw new Error(m || 'Could not send'); }
}
let TWEAKS = null, tweaksLoading = null; const userTweaks = new Map();
function loadTweaks(d) {
  if (!TWEAKS && !tweaksLoading) tweaksLoading = fetch('tweaks.json').then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => { TWEAKS = j; });
  const got = userTweaks.has(d.id) ? Promise.resolve() : fetch(`${SB.url}/rest/v1/tweaks?select=body,name&dish_id=eq.${encodeURIComponent(d.id)}&status=eq.approved&order=created_at.asc&limit=30`, { headers: sbHead })
    .then(r => r.ok ? r.json() : []).catch(() => []).then(rows => { userTweaks.set(d.id, rows); });
  fetch(`${SB.url}/rest/v1/recipe_submissions?select=url,title,cook,site,note&dish_id=eq.${encodeURIComponent(d.id)}&status=eq.approved&order=created_at.asc&limit=20`, { headers: sbHead })
    .then(r => r.ok ? r.json() : []).catch(() => []).then(rows => {
      const el = document.getElementById('vrec'); if (!el || el.dataset.d !== d.id || !rows.length) return;
      const fresh = rows.filter(x => !recipes.some(r => r.url === x.url)); if (!fresh.length) return;
      el.innerHTML = sec('Shared by visitors', fresh.length) + `<ul class="tweaks">${fresh.map(x => { let h2 = ''; try { h2 = new URL(x.url).hostname.replace(/^www\./, ''); } catch (e) {} return `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${esc(x.title || h2)}</a><span class="by">${esc([x.cook, x.site || h2].filter(Boolean).join(' · '))}${x.note ? ' · ' + esc(x.note) : ''}</span></li>`; }).join('')}</ul>`;
    });
  Promise.all([tweaksLoading || Promise.resolve(), got]).then(() => { const el = document.getElementById('tweaks'); if (el && el.dataset.d === d.id && !el.querySelector('form')) el.innerHTML = tweaksInner(d); });
}
function tweaksInner(d) {
  const mine = (TWEAKS && TWEAKS[d.id]) || [], theirs = userTweaks.get(d.id) || [], n = mine.length + theirs.length;
  let h = sec('Tweaks to try', n || '');
  if (n) h += `<ul class="tweaks">${mine.map(t => `<li>${esc(t)}</li>`).join('')}${theirs.map(t => `<li>${esc(t.body)}<span class="by">from ${esc(t.name || 'a visitor')}</span></li>`).join('')}</ul>`;
  else if (TWEAKS) h += `<p class="note">No tweaks for this one yet. Made it your own way? Share it.</p>`;
  return h + `<div class="radd"><button type="button" data-tw="open">+ Add your own tweak</button></div>`;
}
function tweaksHtml(d) { setTimeout(() => loadTweaks(d), 0); return `<section id="tweaks" data-d="${d.id}">${tweaksInner(d)}</section>`; }
const twForm = () => `<form class="raddf twf" novalidate><label for="twb">Your tweak</label><textarea id="twb" name="b" maxlength="280" placeholder="e.g. a spoon of curry powder with the onions"></textarea><span class="cnt" id="twc">0 / 280</span><label>Your name (optional)<input class="filter" name="nm" maxlength="40" autocomplete="nickname"></label><span class="hp" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></span><p class="raddm" role="status"></p><p class="raddn">The editor reviews every tweak before it shows here.</p><div class="radda"><button type="submit" class="raddb">Send</button><button type="button" data-tw="cancel">Cancel</button></div></form>`;
P.addEventListener('click', e => {
  const b = e.target.closest('[data-tw]'); if (!b) return;
  const el = document.getElementById('tweaks'); if (!el) return;
  if (b.dataset.tw === 'open') { el.querySelector('.radd').outerHTML = twForm(); el.querySelector('textarea').focus(); track('Opened tweak form', { dish: S.dish && S.dish.name }); }
  else el.innerHTML = tweaksInner(S.dish);
});
P.addEventListener('input', e => { if (e.target.id === 'twb') { const c = document.getElementById('twc'); if (c) c.textContent = `${e.target.value.length} / 280`; } });
/* Weekly email: "one new dish a week", at the bottom of every dish. KIT_FORM is the subscribe address of the Kit form
   (from Kit's embed code). Empty = not connected yet: prod shows nothing, UAT shows the box and says nothing was sent.
   Once someone signs up on this device the box stays away. */
const KIT_FORM = 'https://app.kit.com/forms/10279491/subscriptions'; // Kit form 10279491 (uid f6000f9b41), set Dec 12
let weeklyDone = false; try { weeklyDone = localStorage.getItem('recipedia.weekly') === '1'; } catch (e) {}
function weeklyHtml() {
  if (weeklyDone || (!KIT_FORM && !UAT)) return '';
  return `<form class="weekly" novalidate><h4>One new dish a week</h4><p>A dish you probably haven't cooked yet, with a good recipe for it. One email a week, nothing else.</p><div class="wrow"><input class="filter" type="email" name="email_address" placeholder="you@email.com" autocomplete="email" aria-label="Email address"><button type="submit">Sign me up</button></div><p class="wmsg" role="status"></p></form>`;
}
P.addEventListener('submit', async e => {
  const f = e.target.closest('.weekly'); if (!f) return; e.preventDefault();
  const inp = f.elements.email_address, msg = f.querySelector('.wmsg'), btn = f.querySelector('button'), v = inp.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { msg.textContent = `That email doesn't look right.`; inp.focus(); return; }
  if (!KIT_FORM) { msg.textContent = 'UAT: not connected to the email service yet, so nothing was sent.'; return; }
  btn.disabled = true; msg.textContent = 'Signing you up\u2026';
  try {
    await fetch(KIT_FORM, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ email_address: v }) });
    weeklyDone = true; try { localStorage.setItem('recipedia.weekly', '1'); } catch (x) {}
    f.innerHTML = `<h4>You're in</h4><p>Check your inbox to confirm your email. The first dish comes next week.</p>`;
    track('Signed up for weekly email', { dish: S.dish && S.dish.name });
  } catch (x) { btn.disabled = false; msg.textContent = 'That did not go through. Try again in a minute.'; }
});
P.addEventListener('submit', async e => {
  const f = e.target.closest('.twf'); if (!f) return; e.preventDefault();
  const d = S.dish, msg = f.querySelector('.raddm'), body = f.b.value.trim(), nm = f.nm.value.trim();
  if (!d) return;
  if (f.website.value) { f.outerHTML = '<p class="twdone">Thanks. It will show here once it is reviewed.</p>'; return; } // a bot filled the hidden field
  if (body.length < 3) { msg.textContent = 'Write a few words about your tweak.'; return; }
  f.querySelector('[type=submit]').disabled = true; msg.textContent = 'Sending…';
  try { await sbSend('tweaks', { dish_id: d.id, body, name: nm || null }); track('Sent tweak', { dish: d.name, length: body.length }); f.outerHTML = '<p class="twdone">Thanks. It will show here once it is reviewed.</p>'; }
  catch (err) { msg.textContent = netMsg(err); f.querySelector('[type=submit]').disabled = false; }
});

/* ---------------- controls, hint, boot ---------------- */
function setOnlyRec(on) {
  onlyRec = on;
  litGroups = new Set(); renderPanel(0); draw();
  LIVE.textContent = on ? `Showing the ${withRecipes.size} dishes that have recipes.` : 'Showing every dish.';
}
document.getElementById('aboutbtn').onclick = () => { track('Tapped About'); worldPanel = true; setState({ mode: 'world' }, { history: S.mode === 'world' ? 'replace' : 'push' }); aboutFirst = true; renderPanel(0); }; // refits the plate above the open panel
document.getElementById('pclose').onclick = () => { track('Closed panel', { mode: S.mode, dish: S.dish && S.dish.name }); QUIZ = null; panelShut = true; worldPanel = false; syncPanel(); };
document.getElementById('zin').onclick = () => zoomBy(1.7);
document.getElementById('zout').onclick = () => zoomBy(1 / 1.7);
document.getElementById('zhome').onclick = () => goWorld();
const hint = document.getElementById('hint');
const touchOnly = matchMedia('(hover: none)').matches; // phones and tablets: tap and pinch, not click and scroll
function hintText(v) {
  if (v === 'start') { const t = touchOnly ? 'Tap' : 'Click';
    if (!KITCHEN.size) return `${t} a dish you already cook.`;
    return S.mode === 'dish' ? `${t} a dish to keep going, or empty space to go back.` : `Your dishes sit in the middle. ${t} any to explore.`; }
  if (v === 'globe') return touchOnly ? 'Drag to spin the globe. Tap a cuisine to go in.' : 'Drag to spin the globe. Click a cuisine to go in.';
  if (v === 'galaxy') return touchOnly ? 'Pinch to fly in. Tap a star to open it.' : 'Scroll to fly in. Click a star to open it.';
  if (v === 'zoom') return touchOnly ? 'Pinch to zoom, and keep going: every dish opens onto a cousin.' : 'Scroll to zoom, and keep going: every dish opens onto a cousin.';
  return touchOnly ? 'Tap to go one level in. Pinch to zoom.' : 'Click to go one level in. Scroll or pinch to zoom.';
}
hint.textContent = hintText('plate');
let hinted = false;
function hideHint() { hideCoach(); if (HOME) return; /* in Your kitchen the how-to line stays */ if (!hinted) { hinted = true; if (document.activeElement === canvas && canvas.matches(':focus-visible')) return; hint.classList.add('gone'); setTimeout(() => { hint.hidden = true; measureChrome(); }, 400); } }
/* Zoom coach: on a first visit, a small animation in the middle of the plate shows how to zoom (a scroll wheel on desktop,
   a pinch on touch screens). It goes away on the first zoom, tap or click, or after 8 seconds, and shows on two visits at most.
   v76, v80: it also shows on the map of a dish or cook page, with its own words, on the first such page of every visit. */
const COACH = document.getElementById('coach'); let coachT = 0;
function hideCoach() { if (COACH.hidden) return; clearTimeout(coachT); COACH.classList.remove('on'); setTimeout(() => { COACH.hidden = true; }, 450); }
function showCoach() {
  if (window.HEAT_MODE || HOME || tourOn || wantView !== 'plate' || (S.mode !== 'world' && !behind) || INTRO || (introRan && INTRO_FLY_ON)) return; // v43: a first visit has the opener instead (Dec 18: without the flight, the hint follows the opener)
  const key = behind ? 'recipedia.coach.page' : 'recipedia.coach';
  let n = 0; try { const st = behind ? sessionStorage : localStorage; n = +st.getItem(key) || 0; st.setItem(key, n + 1); } catch (e) {}
  if (n >= (behind ? 1 : 2)) return;
  COACH.classList.toggle('touch', touchOnly);
  document.getElementById('coacht').textContent = behind ? (touchOnly ? 'Pinch or drag to explore the map' : 'Scroll or drag to explore the map') : touchOnly ? 'Pinch to zoom in, or tap a cuisine' : 'Scroll to zoom in, or click a cuisine';
  COACH.hidden = false; requestAnimationFrame(() => COACH.classList.add('on'));
  coachT = setTimeout(hideCoach, 8000); track('Saw zoom hint', { touch: touchOnly, dish_page: behind });
}
for (const ev of ['wheel', 'pointerdown', 'touchstart', 'keydown']) addEventListener(ev, () => { if (!COACH.hidden) hideCoach(); }, { passive: true, capture: true });
// keyboard users get the keys spelled out while the map has focus
canvas.addEventListener('focus', () => { if (!canvas.matches(':focus-visible')) return; hint.textContent = 'Arrow keys move between neighbors. Enter opens, Esc goes up a level, + and \u2212 zoom.'; hint.hidden = false; hint.classList.remove('gone'); measureChrome(); });
canvas.addEventListener('blur', () => { if (hinted) { hint.classList.add('gone'); hint.hidden = true; measureChrome(); } else hint.textContent = hintText(VIEW || 'plate'); });
/* v40/v41: color the plate by. The switch lives in the View menu (the one control on every screen size), the key sits at the
   bottom left in the plate key's place, and the choice is kept in the hash and on this device. */
const CKEY = document.getElementById('ckey'), KLINE = document.getElementById('kline');
const XICON = '<svg class="i" viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
function setColor(c, { history = 'push', user = false } = {}) {
  if (c === 'kitchen' && !KITCHEN_ON) c = 'region'; // v44: the kitchen coloring is off with the kitchen
  if (!LENSES[c]) c = 'region';
  if (user) track('Colored plate by', { by: c });
  if (c === COLOR) return syncColorUI();
  COLOR = c; aggFor = null; hover = null; hideTip();
  try { localStorage.setItem('recipedia.color', c); } catch (e) {}
  if (history !== 'none') writeHash(history);
  LIVE.textContent = c === 'region' ? 'The plate is colored by region.' : `The plate is colored by ${LENSES[c].name.toLowerCase()}.`;
  syncColorUI(); draw();
}
function keyHTML() {
  const L = LENSES[COLOR], x = `<button type="button" class="x" data-cx aria-label="Color by region again" title="Color by region again">${XICON}</button>`;
  if (COLOR === 'kitchen') {
    if (!KITCHEN.size) return `<em>What you cook</em><span class="msg">Mark dishes you cook and their cuisines fill in.</span><button type="button" class="go" data-cstart>Start from dishes you cook</button>${x}`;
    return `<em>What you cook</em>${[[6, 'None'], [26, '1 dish'], [76, '8 or more']].map(([a, t]) => `<span><i style="background:color-mix(in srgb,var(--ink) ${a}%,transparent)"></i>${t}</span>`).join('')}${x}`;
  }
  return `<em>${L.name}</em>${L.steps.map((t, i) => `<span><i style="background:var(--${L.tok(i)})"></i>${t}</span>`).join('')}${hasUnrated() ? '<span><i style="background:var(--unrated)"></i>Not rated yet</span>' : ''}${x}`;
}
var colorUI = false, keyFor = ''; // var: setState may ask before this block has run
function syncColorUI() {
  if (!colorUI) return;
  const plate = VIEW === 'plate';
  VMENU.querySelectorAll('.vcol').forEach(el => { el.hidden = !plate; });
  VMENU.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.color === COLOR)));
  const on = booted && colorOn(), sig = on ? COLOR + (COLOR === 'kitchen' ? KITCHEN.size > 0 : hasUnrated()) : '';
  if (sig !== keyFor) { keyFor = sig; CKEY.hidden = !on; CKEY.innerHTML = on ? keyHTML() : ''; }
  syncKitchenLine(); syncKey(); measureChrome(); if (booted && mobile()) applyInsets();
}
CKEY.addEventListener('click', e => {
  if (e.target.closest('[data-cx]')) { setColor('region', { user: true }); canvas.focus({ preventScroll: true }); }
  else if (e.target.closest('[data-cstart]')) document.getElementById('favbtn').click();
});
// v43: today's dish, under the wordmark on the whole plate (a first visit is flown there instead)
const TLINE = document.getElementById('tline');
function syncToday() {
  if (window.lnSync) lnSync(); /* v50 */
  if (window.mkSync) mkSync(); /* v66 */
  if (window.wkSync) wkSync(); /* v67 */
  if (window.svSync) svSync(); /* v57 */
  if (window.gmSync) gmSync(); /* v59 */
  const on = !!TODAY && booted && VIEW === 'plate' && S.mode === 'world' && !INTRO;
  if (on && !TLINE.innerHTML) { TLINE.innerHTML = `<em>Today's dish</em><b>${esc(TODAY.name)}</b>`; TLINE.setAttribute('aria-label', `Today's dish: ${TODAY.name}, ${TODAY.cuisine.name}`); }
  if (TLINE.hidden === !on) return; TLINE.hidden = !on;
}
TLINE.onclick = () => { track('Tapped today line', { dish: TODAY.name }); goDish(TODAY); };
// v41: one line under the wordmark on the whole plate, once you cook something: how wide your cooking runs, and a region still to try
function kitchenSentence() {
  const n = KITCHEN.size; if (!n) return '';
  const byC = new Map(), byR = new Map();
  for (const d of KITCHEN) { byC.set(d.cuisine, (byC.get(d.cuisine) || 0) + 1); byR.set(d.cuisine.region, (byR.get(d.cuisine.region) || 0) + 1); }
  let s = `You cook <b>${NUM.format(n)}</b> ${n === 1 ? 'dish' : 'dishes'} from <b>${byC.size}</b> ${byC.size === 1 ? 'cuisine' : 'cuisines'}.`;
  const size = o => o.cuisines ? o.cuisines.reduce((a, c) => a + c.dishes.length, 0) : o.dishes.length;
  const r = regions.filter(r => !byR.has(r)).sort((a, b) => size(b) - size(a))[0]; // the largest region with nothing cooked
  const c = r ? null : cuisines.filter(c => !byC.has(c)).sort((a, b) => b.dishes.length - a.dishes.length)[0]; // else the largest cuisine
  if (r || c) s += ` <span class="k2">Nothing from ${esc(r ? RIM_SHORT[r.id] || r.name : c.name)}${c ? ' cooking' : ''} yet.</span>`;
  return s;
}
var klineFor = '';
function syncKitchenLine() {
  syncToday();
  const on = booted && VIEW === 'plate' && S.mode === 'world' && KITCHEN.size > 0;
  const html = on ? kitchenSentence() : '';
  if (html !== klineFor) { klineFor = html; KLINE.innerHTML = html; KLINE.setAttribute('aria-label', html.replace(/<[^>]+>/g, '') + (html ? ' Color the plate by what you cook.' : '')); }
  if (KLINE.hidden === !on) return; KLINE.hidden = !on;
}
KLINE.onclick = () => { track('Tapped kitchen count'); setColor('kitchen', { user: true }); };
colorUI = true;
// the plate key: shown once you are inside the plate, until hidden with its X
const PKEY = document.getElementById('pkey'); let pkeyOff = false; try { pkeyOff = localStorage.getItem('recipedia.keyhidden') === '1'; } catch (e) {}
function syncKey() { const on = !pkeyOff && booted && !HOME && !VIEW3D && !GALAXY && S.mode !== 'world' && !colorOn(); /* a color key takes the plate key's place */ if (PKEY.hidden === !on) return; PKEY.hidden = !on; measureChrome(); if (mobile()) applyInsets(); } // before the camera flies, so the map fits above it
// phones: inside the plate the toolbar steps aside for the map; a filter that is on stays visible as a chip
const FCHIP = document.getElementById('fchip'), FBTN = document.getElementById('fbtn');
function syncDeep() {
  const deep = mobile() && booted && !HOME && !VIEW3D && !GALAXY && S.mode !== 'world', fon = FBTN.classList.contains('on');
  const was = FCHIP.hidden; FCHIP.hidden = !(deep && fon); FCHIP.querySelector('b').textContent = fon ? ' ' + (document.getElementById('fn').textContent || '').trim() : '';
  if (document.body.classList.contains('deep') === deep && was === FCHIP.hidden) return;
  document.body.classList.toggle('deep', deep); measureChrome(); applyInsets();
}
FCHIP.onclick = () => FBTN.click();
new MutationObserver(() => syncDeep()).observe(FBTN, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true, characterData: true });
addEventListener('resize', () => { syncDeep(); placeHint(); });
document.getElementById('pkeyx').onclick = () => { pkeyOff = true; try { localStorage.setItem('recipedia.keyhidden', '1'); } catch (e) {} track('Hid plate key'); syncKey(); };

/* ---------------- v43: first ten seconds ---------------- */
/* the whole plate first, then a slow flight down to the dish: a shared dish link, or a first visit's today's dish */
function flyInNow(ev) {
  if (!arriving) return; arriving = false;
  if ((S.mode !== 'dish' && !behind) || VIEW !== 'plate') return threadsStart(0);
  const t = targetFor(), p0 = [(W / 2 - T.x) / T.k, (H / 2 - T.y) / T.k, W / T.k], p1 = [(W / 2 - t.x) / t.k, (H / 2 - t.y) / t.k, W / t.k];
  const ms = Math.max(1600, Math.min(2800, d3.interpolateZoom(p0, p1).duration * 1.1));
  stopInertia(); clearTimeout(settleTimer); lastFlyMs = ms;
  sel.interrupt().transition().duration(ms).ease(d3.easeCubicInOut).call(zoom.transform, t); threadsStart(ms);
  track(ev, S.dish ? { dish: S.dish.name } : { cook: S.lens && S.lens.ref.name });
}
/* A first visit: the plate sets itself, cuisine by cuisine clockwise from the top (each tile drops in with a small overshoot),
   the names fade in once the tiles are down, then the camera flies to today's dish and its panel opens. About four seconds.
   A touch, scroll or key while the tiles are setting ends it there on the whole plate; one during the flight goes straight to
   the dish. Once per device, never from a link, never under reduced motion. This bends "the plate never drifts on its own"
   once, on purpose. */
const INTRO_SPAN = 820, INTRO_TILE = 400;
const easeBack = q => { const c1 = 1.15, x = q - 1; return 1 + (c1 + 1) * x * x * x + c1 * x * x; };
function introTiles(t, k) {
  const e = t - INTRO.t0; let busy = false;
  for (const c of cuisines) {
    const a = (e - c.introAt) / INTRO_TILE; // 0 to 1: the tile drops in; 1 to 1.4: its grout and dishes show through
    if (a >= 1.4) continue; busy = true;
    const fade = a < 1 ? 1 : 1 - (a - 1) / 0.4;
    ctx.globalAlpha = fade; ctx.fillStyle = C.plate; ctx.fill(c.path); ctx.strokeStyle = C.plate; ctx.lineWidth = 3.4 / k; ctx.stroke(c.path);
    if (a > 0) {
      const q = Math.min(1, a), sc = 0.45 + 0.55 * easeBack(q);
      ctx.save(); ctx.translate(c.lx, c.ly); ctx.scale(sc, sc); ctx.translate(-c.lx, -c.ly);
      ctx.globalAlpha = Math.min(1, q * 2.2) * fade; ctx.fillStyle = rgba(regionColor(c), C.wash); ctx.fill(c.path);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  return busy;
}
function introLabelA(t) { if (!INTRO) return 1; const e = t - INTRO.t0 - INTRO.tilesEnd; return e <= 0 ? 0 : Math.min(1, e / 280); }
function startIntro() {
  for (const c of cuisines) { let a = Math.atan2(c.lx, -c.ly); if (a < 0) a += Math.PI * 2; c.introAt = 60 + a / (Math.PI * 2) * INTRO_SPAN + Math.hypot(c.lx, c.ly) / R * 110; }
  const end = Math.max(...cuisines.map(c => c.introAt)) + INTRO_TILE * 1.4;
  INTRO = { t0: now() + 120, tilesEnd: end }; introRan = true; syncToday(); hideCoach(); draw();
  const skip = () => { if (!INTRO) return; clearTimeout(INTRO.timer); INTRO = null; syncColorUI(); draw(); dykArm(); track('Skipped opener', { dish: TODAY.name }); };
  for (const ev of ['wheel', 'pointerdown', 'keydown']) addEventListener(ev, skip, { passive: true, capture: true, once: true });
  if (!INTRO_FLY_ON) { // Dec 18: the plate sets itself and stays on the whole plate; no flight to today's dish
    INTRO.timer = setTimeout(() => { if (!INTRO) return; INTRO = null; removeEventListener('wheel', skip, true); removeEventListener('pointerdown', skip, true); removeEventListener('keydown', skip, true);
      syncColorUI(); syncToday(); draw(); dykArm(); track('Saw opener', { fly: false }); setTimeout(showCoach, 400); }, 120 + end + 280);
    return;
  }
  INTRO.timer = setTimeout(() => {
    if (!INTRO) return; INTRO = null; removeEventListener('wheel', skip, true); removeEventListener('pointerdown', skip, true); removeEventListener('keydown', skip, true);
    arriving = true; // hold the whole plate while the panel opens, then fly
    setState({ mode: 'dish', dish: TODAY }, { camera: false }); threadsStart(6e4);
    if (mobile()) setSnap(1, false); // v58: on a phone the sheet opens half way, so the recipes show, not just the name
    // a touch before the flight leaves the camera where it is; one during it stops the camera there (d3's own interrupt), and the tap picks what is under it
    for (const ev of ['wheel', 'pointerdown', 'keydown']) addEventListener(ev, () => { if (arriving) { arriving = false; threadsStart(0); } }, { passive: true, capture: true, once: true });
    setTimeout(() => flyInNow('Saw opener'), 380);
  }, 120 + end + 280 + 820); // v44: half a second longer on the finished plate before the flight
}

/* v43: did you know. On the whole plate, once nobody has touched anything for a while, a caption tells one thing the data
   knows, with a hairline to the tile it is about; tapping it goes there. Any touch, scroll or key puts it away, and a quiet
   spell gets four facts at most. The facts are worked out from the data on the page, so they stay true as it changes. */
const DYK = document.getElementById('dyk'), DYKB = document.getElementById('dykb'), DYKL = document.getElementById('dykl');
const DYK_IDLE = 7000, DYK_EVERY = 6500, DYK_MAX = 4;
let facts = null, factI = 0, dykT = 0, dykShown = 0, dykFact = null;
function makeFacts() {
  const out = [], B = s => `<b>${esc(s)}</b>`;
  const atD = d => () => { const g = geom(d); return g ? [g.lx, g.ly, d] : [d.group.lx, d.group.ly, d]; }, atC = c => () => [c.lx, c.ly, c];
  // one idea, many names: groups of dishes joined by cousin links, where most share a kind of dish
  const par = new Map(), find = d => { while (par.get(d) !== d) { par.set(d, par.get(par.get(d))); d = par.get(d); } return d; };
  for (const d of dishes) for (const r of d.related) if (r.kind === 'cousin') { if (!par.has(d)) par.set(d, d); if (!par.has(r.dish)) par.set(r.dish, r.dish); par.set(find(d), find(r.dish)); }
  const comps = new Map(); for (const d of par.keys()) { const k = find(d); if (!comps.has(k)) comps.set(k, []); comps.get(k).push(d); }
  const cousins = [...comps.values()].filter(l => l.length >= 6).map(l => { const fc = new Map(); for (const d of l) fc.set(d.family, (fc.get(d.family) || 0) + 1); const top = Math.max(...fc.values()); return { l: l.sort(byScore), share: top / l.length }; })
    .filter(x => x.share >= 0.6).sort((a, b) => b.l.length - a.l.length).slice(0, 3);
  for (const { l } of cousins) { const n = new Set(l.map(d => d.cuisine)).size; out.push({ id: 'cousins-' + l[0].id, html: `${B(l[0].name)}, ${B(l[1].name)} and ${B(l[2].name)} are cousins: one idea, cooked ${l.length} ways across ${n} cuisines.`, at: atD(l[0]), go: () => goDish(l[0]) }); }
  const big = dishRank[0]; out.push({ id: 'biggest', html: `The biggest tile on the plate is ${B(big.name)}. A tile's size follows how well known its dish is.`, at: atD(big), go: () => goDish(big) });
  const cm = [...cuisines].sort((a, b) => b.dishes.length - a.dishes.length)[0];
  out.push({ id: 'most-dishes', html: `${B(cm.name)} cooking has the most dishes here: ${NUM.format(cm.dishes.length)}.`, at: atC(cm), go: () => goCuisine(cm) });
  const fiery = dishes.filter(d => d.prof && d.prof.heat === 3);
  if (fiery.length) { const n = new Map(); for (const d of fiery) n.set(d.cuisine, (n.get(d.cuisine) || 0) + 1); const fc = [...n].sort((a, b) => b[1] - a[1])[0][0];
    out.push({ id: 'fiery', html: `Only ${fiery.length} dishes are rated fiery, and ${B(fc.name)} cooking has the most of them.`, at: atC(fc), go: () => { goCuisine(fc); setColor('heat', { user: true, history: 'replace' }); } }); }
  const numb = dishes.filter(d => d.prof && d.prof.flavor.includes('numbing')).sort(byScore);
  if (numb.length >= 5) out.push({ id: 'numbing', html: `${numb.length} dishes are numbing as well as hot, like ${B(numb[0].name)} and ${B(numb[1].name)}.`, at: atD(numb[0]), go: () => goDish(numb[0]) });
  const game = dishes.filter(d => d.prof && d.prof.protein.includes('game')).sort(byScore);
  if (game.length >= 5) out.push({ id: 'game', html: `${game.length} dishes are made with game and other less common meats, like ${B(game[0].name)}.`, at: atD(game[0]), go: () => goDish(game[0]) });
  const fe = families.map(f => [f, new Set(f.dishes.map(d => d.cuisine)).size]).sort((a, b) => b[1] - a[1])[0];
  if (fe) { const g = fe[0].groups.slice().sort((a, b) => b.weight - a.weight)[0]; out.push({ id: 'everywhere', html: `${B(fe[0].name)} turn up in ${fe[1]} of ${cuisines.length} cuisines, more than any other kind of dish.`, at: () => [g.lx, g.ly, g], go: () => goLens('family', fe[0]) }); }
  out.push({ id: 'cooks', html: `${NUM.format(recipes.length)} recipes from ${NUM.format(authors.size)} cooks and sites. Each one links to the page it came from.`, at: null, go: () => document.getElementById('aboutbtn').click() });
  if (TODAY) out.push({ id: 'today', html: `Today's dish is ${B(TODAY.name)}, from ${esc(TODAY.cuisine.name)} cooking. There is a new one every day.`, at: atD(TODAY), go: () => goDish(TODAY) });
  { const desc = d => { const seen = new Set(), q = [d]; while (q.length) for (const k of q.shift().kids) if (!seen.has(k)) { seen.add(k); q.push(k); } return seen; }; // v45: the dish with the biggest family tree
    const best = dishes.filter(d => d.kids.length).map(d => [d, desc(d)]).sort((a, b) => b[1].size - a[1].size)[0];
    if (best && best[1].size >= 5) { const [d, ks] = best, l = [...ks].sort(byScore); out.push({ id: 'tree-' + d.id, html: `${B(d.name)} has a family tree: ${ks.size} dishes came from it, ${B(l[0].name)} and ${B(l[1].name)} among them.`, at: atD(d), go: () => openTree(d, 'did-you-know') }); } }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  const c0 = out.findIndex(f => f.id.startsWith('cousins')); if (c0 > 0) out.unshift(out.splice(c0, 1)[0]); // open with the most surprising kind
  return out;
}
function dykOk() {
  return booted && !INTRO && !arriving && !QUIZ && !tourOn && VIEW === 'plate' && S.mode === 'world' && document.body.classList.contains('nopanel') && COACH.hidden && VMENU.hidden && FSHEET.hidden && SMENU.hidden && !document.hidden && !document.body.classList.contains('sopen');
}
function dykArm(ms) { clearTimeout(dykT); dykT = setTimeout(dykNext, ms || (dykShown ? DYK_EVERY : DYK_IDLE)); }
function dykNext() {
  if (!dykOk()) { dykHide(); return dykArm(DYK_IDLE); } // not now: look again in a while
  if (dykShown >= DYK_MAX) return dykHide(); // this quiet spell has had its share; the next touch starts another
  facts = facts || makeFacts(); if (!facts.length) return;
  const f = facts[factI++ % facts.length], wasOn = DYK.classList.contains('on');
  dykShown++; dykHide(true);
  setTimeout(() => {
    if (!dykOk()) return dykArm(DYK_IDLE);
    dykFact = f; DYKB.innerHTML = `<em>Did you know?</em>${f.html}`; DYKB.setAttribute('aria-label', 'Did you know? ' + DYKB.textContent.replace(/^Did you know\?/, '') + ' Opens it on the plate.');
    DYK.hidden = false; requestAnimationFrame(() => { DYK.classList.add('on'); setTimeout(() => dykLine(f), 360); });
    track('Saw did-you-know', { fact: f.id });
    dykArm(DYK_EVERY);
  }, wasOn ? 380 : 0);
}
function dykHide(keep) {
  if (!keep) { dykFact = null; }
  DYKL.classList.remove('on');
  if (!DYK.classList.contains('on')) { if (!keep) DYK.hidden = true; return; }
  DYK.classList.remove('on'); setTimeout(() => { if (!DYK.classList.contains('on')) DYK.hidden = true; }, 380);
}
function dykLine(f) { // a hairline from the caption to the tile it is about, and a dot on the tile
  const p = f.at && f.at(); if (!p || !DYK.classList.contains('on') || dykFact !== f) { DYKL.innerHTML = ''; return; }
  const sr = stage.getBoundingClientRect(), br = DYKB.getBoundingClientRect(), x = T.applyX(p[0]), y = T.applyY(p[1]);
  if (x < 8 || x > W - 8 || y < 8 || y > H - 8) { DYKL.innerHTML = ''; return; }
  const bx = br.left - sr.left, by = br.top - sr.top, bw = br.width, bh = br.height;
  let ax, ay; // leave from the top of the caption, or from its side when the tile sits lower than the caption's top
  if (y < by - 14) { ax = Math.max(bx + 18, Math.min(bx + bw - 18, x)); ay = by; } else { ax = x < bx + bw / 2 ? bx : bx + bw; ay = by + bh / 2; }
  if (x > bx - 6 && x < bx + bw + 6 && y > by - 6 && y < by + bh + 6) { DYKL.innerHTML = ''; return; } // the tile is under the caption
  const my = (ay + y) / 2, d = y < by - 14 ? `M${ax},${ay} C${ax},${my} ${x},${my} ${x},${y + 5}` : `M${ax},${ay} C${(ax + x) / 2},${ay} ${x},${(ay + y) / 2} ${x},${y + (y < ay ? 5 : -5)}`;
  const o = p[2], hue = o && (o.cuisine || o.region) ? rcVar(o) : 'var(--ink)';
  DYKL.setAttribute('viewBox', `0 0 ${sr.width} ${sr.height}`);
  DYKL.innerHTML = `<path d="${d}" fill="none" stroke="var(--ink)" stroke-opacity=".42" stroke-width="1.1"/><circle cx="${x}" cy="${y}" r="4" fill="${hue}" stroke="var(--plate)" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="5.6" fill="none" stroke="var(--ink)" stroke-opacity=".55" stroke-width="1"/>`;
  DYKL.classList.add('on');
}
DYKB.onclick = () => { const f = dykFact; if (!f) return; track('Tapped did-you-know', { fact: f.id }); dykShown = 0; dykHide(); f.go(); };
for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart']) addEventListener(ev, e => { if (e.target && e.target.closest && e.target.closest('#dyk')) return; dykShown = 0; if (DYK.classList.contains('on') || !DYK.hidden) dykHide(); dykArm(DYK_IDLE); }, { passive: true, capture: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) dykHide(); else dykArm(DYK_IDLE); });

/* v50: Last night's dinner. A small prompt on the whole plate from the second visit on ("What did you cook last night?"),
   also in the View menu. Type a dish with the same matching the search box uses, pick it, and three cousins from other
   cuisines light up with hairlines from it, found by the same suggestion engine as Your kitchen. Each cousin opens its
   dish. "Add it to Your kitchen" marks the typed dish as cooked, only when asked. Nothing is saved on its own. */
var LN = { on: false, step: '', dish: null, cousins: [], lit: new Set(), t0: 0, hi: 0, list: [], from: '' };
{
  const CARD = document.getElementById('lncard'), LNLINE = document.getElementById('lnline');
  let returning = false; try { returning = !!localStorage.getItem('recipedia.seen'); } catch (e) {} // read before this visit marks itself seen
  const today = () => new Date().toISOString().slice(0, 10);
  let answeredDay = ''; try { answeredDay = localStorage.getItem('recipedia.lastnight') || ''; } catch (e) {}
  const lnState = () => booted && VIEW === 'plate' && S.mode === 'world' && !INTRO;
  window.lnSync = () => { // the prompt under the wordmark: second visit on, not while the card is open, and not again once you have answered today
    const on = returning && lnState() && !LN.on && answeredDay !== today() && !window.HEAT_MODE && !(mobile() && window.GMON && SAVED.length); // v59: on a phone, at most three lines under the wordmark
    if (LNLINE.hidden === !on) return;
    if (on && !LNLINE.innerHTML) LNLINE.innerHTML = `<b>What did you cook last night?</b>`;
    LNLINE.hidden = !on;
  };
  const wordsOf = q => q.split(/\s+/).filter(w => w.length >= 3);
  function lnFind(raw) { // dishes for what was typed: the search box's matching, then a plural or a single word as a fallback
    const q = norm(raw.trim()); if (q.length < 2) return { dishes: [], loose: false };
    const dishOf = r => r.ranked.filter(x => x.dish).map(x => x.dish);
    let r = searchRank(q), ds = dishOf(r), loose = r.fuzzy;
    if (!ds.length && /s$/.test(q) && q.length > 3) for (const alt of [q.slice(0, -1), q.replace(/es$/, '')]) { if (ds.length) break; ds = dishOf(searchRank(alt)); } // tacos: taco
    if (!ds.length) { const cat = searchRank(q).ranked.find(x => x.cat && x.cat.size); if (cat) ds = [...cat.cat].sort(byScore); }
    if (!ds.length) { const seen = new Set(); for (const w of wordsOf(q)) { const rw = searchRank(w); if (rw.fuzzy) continue; for (const d of dishOf(rw).slice(0, 4)) if (!seen.has(d)) { seen.add(d); ds.push(d); } } loose = ds.length > 0; } // the closest the search finds, by word
    return { dishes: ds.slice(0, 5), loose, exact: ds.length && norm(ds[0].name) === q };
  }
  function lnCousins(d) { // three from other cuisines, each from a different cuisine, nearest first
    const t = SG.tiers([d], { n: 14 }), out = [], used = new Set([d.cuisine]);
    for (const k of ['elsewhere', 'close', 'leap']) for (const x of t[k]) { if (out.length < 3 && !used.has(x.d.cuisine)) { used.add(x.d.cuisine); out.push(x); } }
    return out;
  }
  const row = (x, i) => `<li><button type="button" class="lnrow" data-lnpick="${x.id}" aria-selected="${i === LN.hi}"><b>${esc(x.name)}</b><span>${esc(x.cuisine.name)}</span></button></li>`;
  function lnRender() {
    CARD.classList.toggle('ask', LN.step === 'ask'); CARD.classList.toggle('ans', LN.step === 'ans');
    const x = `<button type="button" class="lnx" data-lnclose aria-label="Close"><svg class="i" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>`;
    if (LN.step === 'ask') {
      const typed = (document.getElementById('lnin') || {}).value || '';
      CARD.innerHTML = `${x}<p class="lnq" id="lnq">What did you cook last night?</p><input id="lnin" class="lnin" type="text" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="A dish, like tacos" aria-label="A dish you cooked last night" aria-controls="lnres"><ul class="lnres" id="lnres" aria-live="polite"></ul>`;
      const inp = document.getElementById('lnin'); inp.value = typed;
      inp.addEventListener('input', lnType);
      inp.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); lnClose(true); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!LN.list.length) return; e.preventDefault(); LN.hi = (LN.hi + (e.key === 'ArrowDown' ? 1 : -1) + LN.list.length) % LN.list.length; lnList(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (LN.list[LN.hi]) lnPick(LN.list[LN.hi]); else if (LN.list.length) { LN.hi = 0; lnList(); } else if (inp.value.trim().length > 1) lnMiss(inp.value.trim()); }
      });
      if (typed) lnType(); inp.focus({ preventScroll: true });
    } else if (LN.step === 'ans') {
      const d = LN.dish, mine = KITCHEN_ON && KITCHEN.has(d);
      const cs = LN.cousins.map(c => `<li><button type="button" class="lncz" data-lncz="${c.d.id}"><i style="background:${rcVar(c.d)}"></i><span><b>${esc(c.d.name)}</b><em>${esc(c.d.cuisine.name)}${c.why ? '<span class="lnwhy"> &middot; ' + esc(c.why) + '</span>' : ''}</em></span></button></li>`).join('');
      CARD.innerHTML = `${x}<p class="lnq" id="lnq"><b>${esc(d.name)}</b> <span>${esc(d.cuisine.name)}</span></p>` +
        (LN.cousins.length ? `<p class="lnsub">${LN.cousins.length === 3 ? 'Three cousins' : plural(LN.cousins.length, 'cousin')} from other cuisines</p><ul class="lncs">${cs}</ul>` : `<p class="lnsub">No cousins from other cuisines yet.</p>`) +
        `<div class="lnact">${KITCHEN_ON ? (mine ? `<span class="lndone"><svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 6.4l2.5 2.5 5.1-5.6"/></svg>You cook this</span>` : `<button type="button" class="toggle" data-lnadd>I cook this too</button>`) : ''}<button type="button" class="lnlink" data-lnagain>Pick another</button><button type="button" class="lnlink" data-lnopen>Open ${esc(d.name)}</button></div>`;
    }
  }
  function lnList() {
    const ul = document.getElementById('lnres'); if (!ul) return; const inp = document.getElementById('lnin');
    const q = inp.value.trim();
    if (!q) { ul.innerHTML = ''; return; }
    ul.innerHTML = LN.list.length ? (LN.loose ? `<li class="lnnote" role="presentation">${esc(q)} is not on the plate. Closest:</li>` : '') + LN.list.map(row).join('') : q.length < 3 ? '' : lnMissHtml(q);
    inp.setAttribute('aria-activedescendant', '');
  }
  const lnMissHtml = q => `<li class="lnnote" role="presentation">${esc(q)} is not on the plate. Try another dish, or</li><li><button type="button" class="lnlink" data-lnsurprise>Surprise me</button></li>`;
  function lnType() { const inp = document.getElementById('lnin'); const f = lnFind(inp.value); LN.list = f.dishes; LN.loose = f.loose && !f.exact; LN.hi = LN.loose ? -1 : 0; lnList(); /* a close match is offered, never picked for you */ }
  function lnMiss(q) { track('Last night not found', { typed: q.slice(0, 60) }); const ul = document.getElementById('lnres'); if (ul) ul.innerHTML = lnMissHtml(q); }
  function lnPick(d) {
    const typed = ((document.getElementById('lnin') || {}).value || '').trim();
    LN.dish = d; LN.cousins = lnCousins(d); LN.step = 'ans'; LN.lit = new Set([d, ...LN.cousins.map(c => c.d)]); LN.t0 = now();
    track('Picked last night dish', { dish: d.name, typed: typed.slice(0, 60), cousins: LN.cousins.length });
    answeredDay = today(); try { localStorage.setItem('recipedia.lastnight', answeredDay); } catch (e) {}
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    lnRender(); LIVE.textContent = `${d.name}. ${LN.cousins.length ? 'Cousins from other cuisines: ' + LN.cousins.map(c => c.d.name + ', ' + c.d.cuisine.name).join('; ') + '.' : 'No cousins from other cuisines yet.'}`;
    draw();
  }
  window.lnOpen = from => {
    if (LN.on) { const i = document.getElementById('lnin'); if (i) i.focus(); return; }
    if (VIEW !== 'plate') setView('plate', { save: false });
    if (S.mode !== 'world') goWorld();
    if (T.k > k0 * 1.4 || S.mode === 'world') camTo(targetFor());
    LN.on = true; LN.step = 'ask'; LN.dish = null; LN.cousins = []; LN.lit = new Set(); LN.list = []; LN.hi = 0; LN.from = from;
    track('Asked last night', { from });
    CARD.hidden = false; lnRender(); requestAnimationFrame(() => CARD.classList.add('on')); lnSync(); draw();
  };
  window.lnClose = refocus => {
    if (!LN.on) return;
    LN.on = false; LN.lit = new Set(); LN.dish = null; LN.cousins = []; CARD.classList.remove('on'); CARD.hidden = true; CARD.innerHTML = '';
    lnSync(); draw(); if (refocus) canvas.focus({ preventScroll: true });
  };
  CARD.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-lnclose]')) return lnClose(true);
    const pk = t.closest('[data-lnpick]'); if (pk) return lnPick(dishById.get(pk.dataset.lnpick) || dishes.find(d => String(d.id) === pk.dataset.lnpick));
    const cz = t.closest('[data-lncz]'); if (cz) { const d = dishById.get(cz.dataset.lncz) || dishes.find(x => String(x.id) === cz.dataset.lncz); track('Tapped last night cousin', { dish: d.name, from: LN.dish.name }); lnClose(); return goDish(d); }
    if (t.closest('[data-lnadd]')) { const d = LN.dish; setCook(d, true); track('Added last night to kitchen', { dish: d.name }); lnRender(); const b = CARD.querySelector('.lndone'); if (b) b.setAttribute('role', 'status'); return; }
    if (t.closest('[data-lnagain]')) { LN.step = 'ask'; LN.dish = null; LN.cousins = []; LN.lit = new Set(); LN.list = []; lnRender(); return draw(); }
    if (t.closest('[data-lnopen]')) { const d = LN.dish; lnClose(); return goDish(d); }
    if (t.closest('[data-lnsurprise]')) { lnClose(); return document.getElementById('sbtn').click(); }
  });
  CARD.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); lnClose(true); } });
  LNLINE.onclick = () => lnOpen('line');
  document.querySelector('#vmenu [data-lastnight]').addEventListener('click', () => { openViews(false); lnOpen('menu'); });
  document.querySelector('#vmenu [data-play]').addEventListener('click', () => { track('Opened daily game', { via: 'menu' }); location.href = 'play/'; }); // Dec 10: the daily game lives at play/
  /* the hairlines: from the typed dish to each cousin, drawn in on the canvas so they stay put as the plate moves */
  window.lnPaint = t => {
    if (!LN.on) return false;
    if (!lnState()) { setTimeout(() => lnClose(), 0); return false; }
    if (LN.step !== 'ans' || !LN.dish) return false;
    const at = d => { const g = geom(d) || d.group; return [T.applyX(g.lx), T.applyY(g.ly)]; };
    const [sx, sy] = at(LN.dish); let more = false;
    ctx.save(); ctx.lineCap = 'round';
    LN.cousins.forEach((c, i) => {
      const a = reduceMotion ? 1 : easeOut((t - LN.t0 - 140 - 220 * i) / 520); if (a < 1) more = true; if (a <= 0) return;
      const [tx, ty] = at(c.d), dx = tx - sx, dy = ty - sy, len = Math.hypot(dx, dy); if (len < 8) return;
      const ex = sx + dx * a, ey = sy + dy * a, mx = (sx + ex) / 2, my = (sy + ey) / 2, hot = threadHot === c.d;
      ctx.strokeStyle = rgba(C.ink, 0.5 * a + 0.1); ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(mx - (ey - sy) * 0.1, my + (ex - sx) * 0.1, ex, ey); ctx.stroke();
      if (a > 0.9) { ctx.beginPath(); ctx.arc(tx, ty, 4.2, 0, 7); ctx.fillStyle = rgba(regionColor(c.d), 0.95); ctx.fill(); ctx.strokeStyle = rgba(C.ink, 0.6); ctx.lineWidth = 1.1; ctx.stroke(); ctx.beginPath(); ctx.arc(tx, ty, 6.6, 0, 7); ctx.strokeStyle = rgba(C.ink, 0.3); ctx.stroke(); }
    });
    ctx.beginPath(); ctx.arc(sx, sy, 5, 0, 7); ctx.fillStyle = rgba(regionColor(LN.dish), 1); ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.6; ctx.stroke(); ctx.beginPath(); ctx.arc(sx, sy, 8, 0, 7); ctx.strokeStyle = rgba(C.ink, 0.45); ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
    return more;
  };
}

/* v43: taste type. Three this-or-that picks between real, well-known dishes that have a recipe (spicy or mild, rich or
   light, a project or quick, from their flavor profiles). The answers make one of eight types; the dishes that fit it light
   up on the plate, and its corner of the world is the cuisines where those dishes are most common. The three picks can
   become your first dishes in Your kitchen. A type has its own link (#y-heat-seeker), so a result can be shared, and #y-quiz
   opens the questions. */
const TASTE_AX = [
  { ask: 'Which sounds better tonight?', hi: p => p.heat >= 2, lo: p => p.heat === 0, letters: 'sm' },
  { ask: 'And which of these?', hi: p => p.rich === 3, lo: p => p.rich === 0, letters: 'rl' },
  { ask: 'Last one. Which would you rather make?', hi: p => p.effort === 3, lo: p => p.effort === 1, letters: 'pq' },
];
const TASTE_TYPES = { // heat (spicy, mild), richness (rich, light), effort (a project, quick). v53: names and blurbs reworked; the ids (links) are unchanged
  srp: ['slow-burn-feaster', 'Slow-burn feaster', 'You like it spicy, rich and worth the wait. Curries and braises that simmer all afternoon.'],
  srq: ['heat-seeker', 'Heat seeker', 'Hot, rich and on the table fast. You reach for the chili first.'],
  slp: ['spice-route-wanderer', 'Spice tinkerer', 'You like fragrant heat in lighter food, and you will spend an hour getting it right.'],
  slq: ['street-food-chaser', 'Street food chaser', 'Bright, spicy and quick. You would rather eat at a stall than wait for a table.'],
  mrp: ['sunday-braiser', 'Sunday braiser', 'Rich, slow food for a full table. The pot goes on in the morning.'],
  mrq: ['comfort-keeper', 'Comfort keeper', 'Warm, rich and easy. The dish people ask you to make again.'],
  mlp: ['patient-purist', 'Patient purist', 'Clean flavors, careful technique. A few ingredients, done right.'],
  mlq: ['weeknight-minimalist', 'Weeknight minimalist', 'Light, fresh and fast. Good ingredients and not much fuss.'],
};
const TASTE_COURSES = ['mains', 'street', 'starch', 'soups'];
const TASTE_IDS = new Map(Object.entries(TASTE_TYPES).map(([code, [id]]) => [id, code]));
const tasteMemo = new Map();
function tasteType(code) {
  let ty = tasteMemo.get(code); if (ty) return ty;
  const [id, name, desc] = TASTE_TYPES[code], [hs, rs, es] = code;
  const fits = p => (hs === 's' ? p.heat >= 1 : p.heat === 0) && (rs === 'r' ? p.rich >= 2 : p.rich <= 1) && (es === 'p' ? p.effort === 3 : p.effort === 1);
  const savory = d => d.prof && TASTE_COURSES.includes(d.course.id); // the same savory courses the questions ask about
  const all = dishes.filter(d => savory(d) && fits(d.prof)).sort(byScore);
  const tot = new Map(), per = new Map();
  for (const d of dishes) if (savory(d)) tot.set(d.cuisine, (tot.get(d.cuisine) || 0) + 1);
  for (const d of all) per.set(d.cuisine, (per.get(d.cuisine) || 0) + 1);
  const corner = [...per].filter(([, n]) => n >= Math.max(6, all.length * 0.02)).sort((a, b) => b[1] / tot.get(b[0]) - a[1] / tot.get(a[0])).slice(0, 3).map(([c]) => c);
  ty = { id, code, name, desc, dishes: all.slice(0, 150), corner, n: all.length };
  tasteMemo.set(code, ty); return ty;
}
function quizPairs() {
  const pool = dishes.filter(d => d.prof && d.recipes.length && d.score >= 55 && TASTE_COURSES.includes(d.course.id)), used = new Set();
  const pick = (f, avoid) => { // well-known dishes come up more often; the two in a pair come from different cuisines
    const l = pool.filter(d => f(d.prof) && !used.has(d) && (!avoid || d.cuisine !== avoid.cuisine)), w = l.map(d => Math.pow(d.score, 3));
    if (!l.length) return null;
    let r = Math.random() * w.reduce((a, x) => a + x, 0), i = 0; while (i < l.length - 1 && (r -= w[i]) > 0) i++;
    used.add(l[i]); return l[i];
  };
  return TASTE_AX.map(ax => { const hi = pick(ax.hi), lo = pick(ax.lo, hi) || pick(ax.lo); return { hi, lo, first: Math.random() < 0.5 ? hi : lo }; });
}
function quizPanel() {
  const q = QUIZ, ax = TASTE_AX[q.step], pr = q.pairs[q.step], two = pr.first === pr.hi ? [pr.hi, pr.lo] : [pr.lo, pr.hi];
  const opt = d => `<button type="button" class="tqo" data-tpick="${d.id}"><span class="g">${glyph(d, 34, rcVar(d), 38)}</span><span class="nm">${esc(d.name)}</span><span class="sub">${esc(d.cuisine.name)}${d.gloss ? ' · ' + esc(d.gloss) : ''}</span></button>`;
  return head('var(--graphite)', `<p class="todayk">Your taste type · ${q.step + 1} of 3</p><h2>${esc(ax.ask)}</h2>`) + `<div class="tq">${two.map(opt).join('')}</div><div class="tqbar" aria-hidden="true">${[0, 1, 2].map(i => `<i class="${i <= q.step ? 'on' : ''}"></i>`).join('')}</div><div class="actions" style="margin-top:10px"><button type="button" class="linkbtn" data-tqx>Not now</button></div>`;
}
function openQuiz(from) {
  if (!QUIZ_ON || !dishes.some(d => d.prof)) return;
  QUIZ = { step: 0, pairs: quizPairs(), picks: [], from };
  dykHide(); closeSurprise(); if (!FSHEET.hidden) fOpen(false);
  if (S.mode !== 'world') goWorld();
  panelShut = false; aboutFirst = false; syncPanel(); renderPanel(1);
  if (mobile()) setSnap(Math.max(snap, 1), false);
  setTimeout(() => { const b = P.querySelector('.tqo'); if (b) b.focus({ preventScroll: true }); }, 300);
  track('Started taste quiz', { from });
}
function finishQuiz() {
  const q = QUIZ, code = q.pairs.map((pr, i) => TASTE_AX[i].letters[q.picks[i] === pr.hi ? 0 : 1]).join('');
  QUIZ = null; const ty = tasteType(code); TASTE_PICKS = { code, dishes: q.picks }; worldPanel = false;
  if (VIEW !== 'plate') setView('plate');
  goLens('taste', ty);
  if (mobile() && snap > 1) setSnap(1); // a phone: let the lit plate show above the result
  track('Finished taste quiz', { type: ty.name, from: q.from });
  setTimeout(() => tasteBlob(ty), 600); // v53: the share picture is ready by the time Share is tapped
}
/* v53: taste type card */
// A 1080 x 1350 picture of the result, drawn on a canvas in the light theme whatever the page theme: wordmark, "My taste
// type", name, blurb, the whole plate with the type's dishes lit, its three cuisines and the address. No libraries.
const TC = { paper: '#F4EFE6', plate: '#FAF7F1', ink: '#1E1B16', graphite: '#665F54', faint: '#8F8677', rule: '#E2DACB' };
let tasteLight = null; const tasteBlobs = new Map();
function tasteLightTokens() { // the light region colors, read from the page's own :root rule so the palette stays one
  if (tasteLight) return tasteLight; tasteLight = {};
  try { for (const sh of document.styleSheets) for (const r of sh.cssRules) if (r.selectorText === ':root') for (const rg of regions) { const v = r.style.getPropertyValue('--' + rg.id).trim(); if (v) tasteLight[rg.id] = v; } } catch (e) {}
  for (const rg of regions) if (!tasteLight[rg.id]) tasteLight[rg.id] = C[rg.id] || '#8F8677';
  return tasteLight;
}
function tasteWrap(x, text, maxW) { const out = []; let line = ''; for (const w of text.split(' ')) { const t = line ? line + ' ' + w : w; if (line && x.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; } if (line) out.push(line); return out; }
async function tasteCard(ty) {
  try { await Promise.all([document.fonts.load('400 96px Newsreader'), document.fonts.load('italic 400 40px Newsreader'), document.fonts.load('500 28px "Schibsted Grotesk"')]); } catch (e) {}
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'), col = tasteLightTokens();
  const serif = 'Newsreader, Georgia, serif', sans = '"Schibsted Grotesk", system-ui, sans-serif', M = 84;
  x.fillStyle = TC.paper; x.fillRect(0, 0, W, H); x.textBaseline = 'alphabetic';
  x.fillStyle = TC.ink; x.font = `400 46px ${serif}`; x.fillText('Recipedia', M, 112);
  x.textAlign = 'right'; x.fillStyle = TC.graphite; x.font = `500 24px ${sans}`; x.fillText('MY TASTE TYPE', W - M, 110); x.textAlign = 'left';
  x.strokeStyle = TC.rule; x.lineWidth = 2; x.beginPath(); x.moveTo(M, 150); x.lineTo(W - M, 150); x.stroke();
  let y = 270; x.fillStyle = TC.ink; x.font = `400 108px ${serif}`;
  let nl = tasteWrap(x, ty.name, W - 2 * M); if (nl.length > 2) { x.font = `400 90px ${serif}`; nl = tasteWrap(x, ty.name, W - 2 * M); }
  for (const l of nl) { x.fillText(l, M, y); y += 112; }
  y -= 112 - 58; x.fillStyle = TC.graphite; x.font = `italic 400 42px ${serif}`;
  const full = tasteWrap(x, ty.desc, W - 2 * M); let bw = W - 2 * M; while (bw > 500 && tasteWrap(x, ty.desc, bw - 20).length === full.length) bw -= 20; // balanced lines, no lone last word
  for (const l of tasteWrap(x, ty.desc, bw)) { x.fillText(l, M, y); y += 56; }
  // the plate, small: every dish a pale tile in its region color, this type's dishes lit
  const lit = new Set(ty.dishes), top = y + 10, bot = 1160, r = Math.min((bot - top) / 2 - 10, 380), cx = W / 2, cy = (top + bot) / 2, sc = r / R;
  x.beginPath(); x.arc(cx, cy, r + 10, 0, 7); x.fillStyle = TC.plate; x.fill(); x.strokeStyle = TC.rule; x.lineWidth = 2; x.stroke();
  const tile = d => { x.beginPath(); const p = d.poly; for (let i = 0; i < p.length; i++) x[i ? 'lineTo' : 'moveTo'](cx + p[i][0] * sc, cy + p[i][1] * sc); x.closePath(); };
  x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.clip();
  for (const d of dishes) { if (lit.has(d) || !d.poly || !d.poly.length) continue; tile(d); x.fillStyle = rgba(col[d.cuisine.region.id], 0.2); x.fill(); }
  for (const c of cuisines) { if (!c.poly) continue; tile(c); x.strokeStyle = rgba(TC.ink, 0.22); x.lineWidth = 1; x.stroke(); }
  for (const d of ty.dishes) { if (!d.poly || !d.poly.length) continue; tile(d); x.fillStyle = col[d.cuisine.region.id]; x.fill(); x.strokeStyle = TC.ink; x.lineWidth = 0.8; x.stroke(); }
  for (const d of ty.dishes) { x.beginPath(); x.arc(cx + d.lx * sc, cy + d.ly * sc, 4.4, 0, 7); x.fillStyle = col[d.cuisine.region.id]; x.fill(); x.strokeStyle = TC.paper; x.lineWidth = 2; x.stroke(); }
  x.restore();
  x.beginPath(); x.arc(cx, cy, r, 0, 7); x.strokeStyle = rgba(TC.ink, 0.35); x.lineWidth = 2; x.stroke();
  x.textAlign = 'center'; x.fillStyle = TC.graphite; x.font = `500 24px ${sans}`; x.fillText(`${ty.dishes.length} dishes lit, out of ${NUM.format(dishes.length)}`, W / 2, cy + r + 52);
  x.fillStyle = TC.ink; x.font = `400 36px ${serif}`; x.fillText('Most at home in ' + ty.corner.map(c => c.name).join(', '), W / 2, 1262, W - 2 * M);
  x.fillStyle = TC.faint; x.font = `500 26px ${sans}`; x.fillText('tryrecipedia.com', W / 2, 1318 - 4);
  return new Promise(ok => cv.toBlob(b => ok(b), 'image/png'));
}
function tasteBlob(ty) { let p = tasteBlobs.get(ty.id); if (!p) { p = tasteCard(ty).catch(() => null); tasteBlobs.set(ty.id, p); } return p; }
const tasteFile = async ty => { const b = await tasteBlob(ty); return b ? new File([b], 'recipedia-' + ty.id + '.png', { type: 'image/png' }) : null; };
const tasteLink = ty => location.origin + location.pathname + '#y-' + ty.id;
const tasteText = ty => `I'm a ${ty.name} on Recipedia. ${ty.desc} What's your taste type?`;
/* Dec 10: share a dish. The link is the dish's own page (dish/<id>/), whose preview card names the dish; ?s=1 sends a person
   who opens it straight on to the dish on the plate, while crawlers and the canonical URL keep the plain page. */
async function shareDish(d, btn) {
  const say = t => { if (btn) { const o = btn.dataset.lbl || (btn.dataset.lbl = btn.textContent); btn.textContent = t; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = o; }, 2200); } };
  const url = new URL('dish/' + d.id + '/?s=1', location.href.split('#')[0]).href, text = `${d.name}, on Recipedia`;
  try { if (navigator.share) { track('Shared dish', { dish: d.name, as: 'sheet' }); await navigator.share({ title: 'Recipedia', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); track('Shared dish', { dish: d.name, as: 'copy' }); say('Link copied'); LIVE.textContent = 'Link copied.'; } catch (e) { say('Could not copy the link'); }
}
/* v60: share a cook. The link is the cook's own page (cook/<slug>/, built by pipeline/build_pages.py), which lists their
   recipes for crawlers and link previews; ?s=1 sends a person on to the cook's recipes lit on the plate (#a-<slug>). */
async function shareCook(a, btn) {
  const say = t => { if (btn) { const o = btn.dataset.lbl || (btn.dataset.lbl = btn.textContent); btn.textContent = t; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = o; }, 2200); } };
  const url = new URL('cook/' + a.id + '/?s=1', location.href.split('#')[0]).href, text = `${a.name}'s recipes, on Recipedia`;
  try { if (navigator.share) { track('Shared cook', { cook: a.name, as: 'sheet' }); await navigator.share({ title: 'Recipedia', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); track('Shared cook', { cook: a.name, as: 'copy' }); say('Link copied'); LIVE.textContent = 'Link copied.'; } catch (e) { say('Could not copy the link'); }
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-ashare]'); if (!b) return; e.preventDefault(); const a = authors.get(b.dataset.ashare); if (a) shareCook(a, b); });
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-dshare]'); if (!b) return; e.preventDefault(); const d = dishById.get(b.dataset.dshare); if (d) shareDish(d, b); });
async function shareTaste(ty, btn) {
  const url = tasteLink(ty), text = tasteText(ty), say = t => { if (btn) { const o = btn.dataset.lbl || (btn.dataset.lbl = btn.textContent); btn.textContent = t; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = o; }, 2200); } };
  try { // the picture first, where the phone's share sheet takes files
    const file = navigator.canShare && navigator.share ? await tasteFile(ty) : null;
    if (file && navigator.canShare({ files: [file] })) { track('Shared taste type', { type: ty.name, as: 'image' }); await navigator.share({ files: [file], title: 'Recipedia', text: text + ' ' + url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  track('Shared taste type', { type: ty.name, as: 'link' });
  try { if (navigator.share) { await navigator.share({ title: 'Recipedia', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); say('Link copied'); LIVE.textContent = 'Link copied.'; }
  catch (e) { LIVE.textContent = 'Copy this link: ' + url; if (btn) btn.textContent = url; }
}
/* v65: Your plate, as a picture to share (mockup 19). A story-sized 1080 x 1920 picture of Your kitchen, drawn on a canvas
   in the light theme like the taste card (v53): the wordmark and month, the whole plate with the cuisines you cook washed in
   and your dishes lit, "I cook N dishes from M cuisines.", the biggest region you have not touched yet, and the address.
   Share puts the picture in the phone's share sheet where it takes files, else shares or copies the link; Save image
   downloads it. Made fresh each time, since Your kitchen changes. */
async function kitchenCard() {
  try { await Promise.all([document.fonts.load('400 96px Newsreader'), document.fonts.load('italic 400 40px Newsreader'), document.fonts.load('500 28px "Schibsted Grotesk"'), document.fonts.load('400 26px "IBM Plex Mono"')]); } catch (e) {}
  const mine = kitchen(), cs = new Set(mine.map(d => d.cuisine)), rs = new Set(mine.map(d => d.cuisine.region));
  const W = 1080, H = 1920, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d'), col = tasteLightTokens();
  const serif = 'Newsreader, Georgia, serif', sans = '"Schibsted Grotesk", system-ui, sans-serif', mono = '"IBM Plex Mono", ui-monospace, monospace', M = 90;
  x.fillStyle = TC.paper; x.fillRect(0, 0, W, H); x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  x.fillStyle = TC.ink; x.font = `400 84px ${serif}`; x.fillText('Recipedia', W / 2, 250);
  const mo = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' }).toUpperCase();
  x.fillStyle = TC.graphite; x.font = `400 28px ${mono}`; x.fillText(`MY PLATE · ${mo}`, W / 2, 320);
  const r = 430, cx = W / 2, cy = 860, sc = r / R, lit = new Set(mine);
  x.beginPath(); x.arc(cx, cy, r + 12, 0, 7); x.fillStyle = TC.plate; x.fill(); x.strokeStyle = TC.rule; x.lineWidth = 2; x.stroke();
  const tile = o => { x.beginPath(); const p = o.poly; for (let i = 0; i < p.length; i++) x[i ? 'lineTo' : 'moveTo'](cx + p[i][0] * sc, cy + p[i][1] * sc); x.closePath(); };
  x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.clip();
  for (const d of dishes) { if (lit.has(d) || !d.poly || !d.poly.length) continue; tile(d); x.fillStyle = rgba(col[d.cuisine.region.id], cs.has(d.cuisine) ? 0.5 : 0.16); x.fill(); }
  for (const c of cuisines) { if (!c.poly) continue; tile(c); x.strokeStyle = rgba(TC.ink, cs.has(c) ? 0.5 : 0.18); x.lineWidth = cs.has(c) ? 1.6 : 1; x.stroke(); }
  for (const d of mine) { if (!d.poly || !d.poly.length) continue; tile(d); x.fillStyle = col[d.cuisine.region.id]; x.fill(); x.strokeStyle = TC.ink; x.lineWidth = 1; x.stroke(); }
  for (const d of mine) { x.beginPath(); x.arc(cx + d.lx * sc, cy + d.ly * sc, 6, 0, 7); x.fillStyle = TC.ink; x.fill(); x.strokeStyle = TC.paper; x.lineWidth = 2.5; x.stroke(); }
  x.restore();
  x.beginPath(); x.arc(cx, cy, r, 0, 7); x.strokeStyle = rgba(TC.ink, 0.35); x.lineWidth = 2; x.stroke();
  const line1 = `I cook ${mine.length} ${mine.length === 1 ? 'dish' : 'dishes'} from ${cs.size} ${cs.size === 1 ? 'cuisine' : 'cuisines'}.`;
  const gap = regions.filter(rg => !rs.has(rg)).sort((a, b) => dishes.filter(d => d.cuisine.region === b).length - dishes.filter(d => d.cuisine.region === a).length)[0];
  x.fillStyle = TC.ink; x.font = `400 58px ${serif}`; let y = 1450;
  for (const l of tasteWrap(x, line1, W - 2 * M)) { x.fillText(l, W / 2, y); y += 70; }
  x.fillStyle = TC.graphite; x.font = `italic 400 46px ${serif}`; x.fillText(gap ? `Nothing from ${gap.name} yet.` : 'Something from every region.', W / 2, y + 14, W - 2 * M);
  x.strokeStyle = TC.rule; x.lineWidth = 2; x.beginPath(); x.moveTo(M, 1760); x.lineTo(W - M, 1760); x.stroke();
  x.fillStyle = TC.faint; x.font = `400 30px ${mono}`; x.fillText('TRYRECIPEDIA.COM', W / 2, 1830);
  return new Promise(ok => cv.toBlob(b => ok(b), 'image/png'));
}
async function shareKitchen(btn) {
  const mine = kitchen(), cs = new Set(mine.map(d => d.cuisine)), url = location.origin + location.pathname, text = `I cook ${mine.length} ${mine.length === 1 ? 'dish' : 'dishes'} from ${cs.size} ${cs.size === 1 ? 'cuisine' : 'cuisines'}. What's on your plate?`;
  const say = t => { if (btn) { const o = btn.dataset.lbl || (btn.dataset.lbl = btn.textContent); btn.textContent = t; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = o; }, 2200); } };
  try {
    if (navigator.canShare && navigator.share) { const b = await kitchenCard(); const file = b && new File([b], 'recipedia-my-plate.png', { type: 'image/png' });
      if (file && navigator.canShare({ files: [file] })) { track('Shared my plate', { as: 'image', dishes: mine.length, cuisines: cs.size }); await navigator.share({ files: [file], title: 'Recipedia', text: text + ' ' + url }); return; } }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  track('Shared my plate', { as: 'link', dishes: mine.length, cuisines: cs.size });
  try { if (navigator.share) { await navigator.share({ title: 'Recipedia', text, url }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + ' ' + url); say('Link copied'); LIVE.textContent = 'Link copied.'; } catch (e) { LIVE.textContent = 'Copy this link: ' + url; }
}
document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('[data-kshare],[data-ksave]'); if (!b) return; e.preventDefault();
  if ('kshare' in b.dataset) return shareKitchen(b);
  const bl = await kitchenCard().catch(() => null); if (!bl) { LIVE.textContent = 'Could not make the picture.'; return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(bl); a.download = 'recipedia-my-plate.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  track('Saved my plate image', { dishes: kitchen().length }); LIVE.textContent = 'Picture saved.';
}, true); // capture: the panel's own click handler stops some clicks
/* end v65 */
async function saveTasteImage(ty, btn) {
  const b = await tasteBlob(ty); if (!b) { LIVE.textContent = 'Could not make the picture.'; return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'recipedia-' + ty.id + '.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  track('Saved taste card', { type: ty.name }); LIVE.textContent = 'Picture saved.';
}
/* end v53: taste type card */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-tpick],[data-tqx],[data-tquiz],[data-tadd],[data-tshare],[data-tsave]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  if ('tquiz' in b.dataset) return openQuiz(b.dataset.tquiz || 'panel');
  if ('tqx' in b.dataset) { track('Closed taste quiz', { step: QUIZ ? QUIZ.step : 0 }); QUIZ = null; worldPanel = false; syncPanel(); renderPanel(-1); return; }
  if ('tsave' in b.dataset) return S.mode === 'lens' && S.lens.type === 'taste' && saveTasteImage(S.lens.ref, b);
  if ('tshare' in b.dataset) return S.mode === 'lens' && S.lens.type === 'taste' && shareTaste(S.lens.ref, b);
  if ('tadd' in b.dataset) { if (!TASTE_PICKS) return; track('Added quiz picks to kitchen', { n: TASTE_PICKS.dishes.length }); for (const d of TASTE_PICKS.dishes) if (!KITCHEN.has(d)) setCook(d, true); return; }
  const d = dishById.get(b.dataset.tpick); if (!QUIZ || !d) return;
  QUIZ.picks.push(d); QUIZ.step++;
  if (QUIZ.step < 3) { renderPanel(1); setTimeout(() => { const o = P.querySelector('.tqo'); if (o) o.focus({ preventScroll: true }); }, 60); return; }
  finishQuiz();
}, true);

/* ---------------- v45: a family tree through time ---------------- */
/* For a dish with a history (RAW.H), the stage swaps the plate for its family tree: the dishes it came from below it, the
   ones that came from it above, time running up the page in bands (the oldest at the bottom). A solid line is a dish's main
   parent, a dashed one a second parent; a dashed box is a date or line marked uncertain. Tap a dish to move to it (its panel
   opens beside the tree); pan and pinch like the plate. Its link is #h-<dish>; Escape, the close button or Back returns to
   the plate. Only the families with histories have trees so far. */
const TREE = document.getElementById('tree'), TREEIN = document.getElementById('treein'), TREET = document.getElementById('treet');
const TREE_ROWH = 66, TREE_NODEH = 44, TREE_MAX = 48; let TREE_COLW = 188; // a phone uses narrower columns (set when drawn)
const TREE_BANDS = [[-1e9, -1000, 'Before 1000 BCE'], [-1000, 1, '1000 BCE to 1 CE'], [1, 500, '1 to 500'], [500, 1000, '500 to 1000'], [1000, 1500, '1000 to 1500'],
  [1500, 1700, '1500s and 1600s'], [1700, 1800, '1700s'], [1800, 1850, 'Early 1800s'], [1850, 1900, 'Late 1800s'], [1900, 1925, '1900 to 1925'],
  [1925, 1950, '1925 to 1950'], [1950, 1975, '1950 to 1975'], [1975, 2000, '1975 to 2000'], [2000, 1e9, 'Since 2000']];
const treeBand = y => TREE_BANDS.findIndex(([a, b]) => y >= a && y < b);
let treeNodes = null, treePos = null, treeSize = null;
function treeFamily(d) { // the dish's own line: every dish it came from, everything that came from it, and the other children of its ancestors
  const set = new Set([d]), anc = [];
  const up = x => { for (const p of x.hist.parents) if (p.hist && !set.has(p)) { set.add(p); anc.push(p); up(p); } };
  const down = x => { for (const k of x.kids.slice().sort(byScore)) if (!set.has(k) && set.size < TREE_MAX) { set.add(k); down(k); } };
  up(d); down(d);
  for (const a of anc) for (const k of a.kids.slice().sort(byScore)) if (!set.has(k) && set.size < TREE_MAX) set.add(k);
  return [...set];
}
function treeLayout(nodes) {
  const set = new Set(nodes), inSet = n => n.hist.parents.filter(p => set.has(p));
  const kids = new Map(nodes.map(n => [n, []])), tops = [];
  for (const n of nodes) { const p = inSet(n)[0]; if (p) kids.get(p).push(n); else tops.push(n); }
  const C = mobile() ? 3 : 5, byAge = (a, b) => a.hist.year - b.hist.year || b.score - a.score;
  // columns: a dish with children of its own is a subtree; a parent's other children share one block, C to a row in each time band
  const col = new Map(), extra = new Map(), W = new Map();
  const split = n => { const ks = kids.get(n).slice().sort(byAge); return { subs: ks.filter(k => kids.get(k).length), leaves: ks.filter(k => !kids.get(k).length) }; };
  const leafCols = leaves => { const per = new Map(); for (const k of leaves) { const b = treeBand(k.hist.year); per.set(b, (per.get(b) || 0) + 1); } return leaves.length ? Math.min(C, Math.max(...per.values())) : 0; };
  const width = n => { if (W.has(n)) return W.get(n); const { subs, leaves } = split(n); const w = Math.max(1, leafCols(leaves) + subs.reduce((a, k) => a + width(k), 0)); W.set(n, w); return w; };
  const place = (n, x0) => {
    const { subs, leaves } = split(n), cols = leafCols(leaves); let x = x0;
    if (cols) { const bands = new Map(); for (const k of leaves) { const b = treeBand(k.hist.year); if (!bands.has(b)) bands.set(b, []); bands.get(b).push(k); }
      for (const l of bands.values()) l.forEach((k, i) => { const r = Math.floor(i / cols), inRow = Math.min(cols, l.length - r * cols); col.set(k, x + (i % cols) + (cols - inRow) / 2); extra.set(k, r); });
      x += cols; }
    for (const k of subs) { place(k, x); x += width(k); }
    col.set(n, x0 + (width(n) - 1) / 2);
  };
  let x0 = 0; for (const t of tops.sort(byAge)) { place(t, x0); x0 += width(t) + 0.25; }
  // rows: time bands from the bottom up, each as tall as its longest chain (plus the wrapped rows) inside it
  const level = new Map(), lv = n => { if (level.has(n)) return level.get(n); level.set(n, 0); const b = treeBand(n.hist.year); let v = 0; for (const p of inSet(n)) if (treeBand(p.hist.year) === b) v = Math.max(v, lv(p) + 1); v += extra.get(n) || 0; level.set(n, v); return v; };
  const bands = new Map(); for (const n of nodes) { const b = treeBand(n.hist.year); bands.set(b, Math.max(bands.get(b) ?? 0, lv(n) + 1)); }
  const start = new Map(); let r = 0; for (const b of [...bands.keys()].sort((a, c) => a - c)) { start.set(b, r); r += bands.get(b); }
  const rows = r, pos = new Map();
  for (const n of nodes) pos.set(n, { x: col.get(n) * TREE_COLW, row: start.get(treeBand(n.hist.year)) + level.get(n) });
  const byRow = new Map(); for (const p of pos.values()) { if (!byRow.has(p.row)) byRow.set(p.row, []); byRow.get(p.row).push(p); }
  for (const l of byRow.values()) { l.sort((a, c) => a.x - c.x); for (let i = 1; i < l.length; i++) l[i].x = Math.max(l[i].x, l[i - 1].x + TREE_COLW * 0.96); } // nothing sits on another
  for (const p of pos.values()) p.y = (rows - 1 - p.row) * TREE_ROWH; // time runs up
  const labels = [...start].map(([b, s0]) => ({ text: TREE_BANDS[b][2], y: (rows - 1 - s0) * TREE_ROWH, top: (rows - s0 - bands.get(b)) * TREE_ROWH - TREE_ROWH / 2 }));
  return { pos, labels, rows };
}
function drawTree(focus) {
  TREE_COLW = mobile() ? 156 : 188;
  const nodes = treeFamily(focus), { pos, labels, rows } = treeLayout(nodes);
  const xs = [...pos.values()].map(p => p.x), ox = (mobile() ? 150 : 200) - Math.min(...xs), oy = TREE_NODEH; // room on the left for the era names
  const w = Math.max(...xs) + ox + 140, hgt = (rows - 1) * TREE_ROWH + oy * 2;
  for (const p of pos.values()) { p.x += ox; p.y += oy; }
  let e = '';
  for (const l of labels) e += `<line x1="0" x2="${w}" y1="${l.top + oy}" y2="${l.top + oy}"/>`;
  for (const n of nodes) n.hist.parents.forEach((p, i) => {
    if (!pos.has(p)) return; const a = pos.get(p), b = pos.get(n), y1 = a.y - TREE_NODEH / 2, y2 = b.y + TREE_NODEH / 2, my = (y1 + y2) / 2;
    e += `<path d="M${a.x},${y1} C${a.x},${my} ${b.x},${my} ${b.x},${y2}"${i ? ' class="alt"' : ''}/>`;
  });
  treeLabels = labels.map(l => ({ text: l.text, y: l.y + oy }));
  TERAS.innerHTML = treeLabels.map(l => `<span class="tera">${esc(l.text)}</span>`).join('');
  const node = n => { const p = pos.get(n); return `<button type="button" class="tn${n === focus ? ' on' : ''}${n.hist.conf === 2 ? ' low' : ''}" data-tn="${n.id}" style="left:${p.x}px;top:${p.y}px" aria-label="${esc(n.name)}, ${esc(n.cuisine.name)}, ${esc(n.hist.when)}${n.hist.conf === 2 ? ', uncertain' : ''}"><span class="g">${glyph(n, 22, rcVar(n))}</span><span class="tx"><b>${esc(n.name)}</b><span class="y">${esc(n.hist.when)} · ${esc(n.cuisine.name)}</span></span></button>`; };
  TREEIN.style.width = w + 'px'; TREEIN.style.height = hgt + 'px';
  TREEIN.innerHTML = `<svg class="tedges" width="${w}" height="${hgt}" aria-hidden="true">${e}</svg>${nodes.map(node).join('')}`;
  treeNodes = new Set(nodes); treePos = pos; treeSize = [w, hgt];
}
const TERAS = document.getElementById('teras'); let treeLabels = [];
const treeZ = d3.zoom().scaleExtent([0.3, 1.8]).on('zoom', e => {
  const t = e.transform; TREEIN.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.k})`;
  [...TERAS.children].forEach((el, i) => { el.style.top = (t.y + treeLabels[i].y * t.k) + 'px'; }); // the era names stay at the left edge
});
TREE.addEventListener('scroll', () => { TREE.scrollLeft = 0; TREE.scrollTop = 0; }); // focusing a dish must not scroll the tree under its title
d3.select(TREE).call(treeZ).on('dblclick.zoom', null);
function treeView() { // the part of the stage the tree can use: under its title, above the phone's sheet
  const r = TREE.getBoundingClientRect(), tb = document.getElementById('treetop').getBoundingClientRect();
  const top = tb.bottom - r.top + 6, sheet = mobile() && !document.body.classList.contains('nopanel') ? parseFloat(getComputedStyle(stage).getPropertyValue('--inset')) || 0 : 0;
  return { w: r.width, top, h: Math.max(160, r.height - top - sheet - 12) };
}
function focusTree(d, move) {
  const p = treePos && treePos.get(d); if (!p) return;
  const v = treeView(), [tw, th] = treeSize;
  let k, cx, cy;
  if (move) { k = d3.zoomTransform(TREE).k; cx = p.x; cy = p.y; }
  else { k = Math.min(1, v.w / (tw + 24), v.h / (th + 24)); if (k >= 0.55) { cx = tw / 2; cy = th / 2; } else { k = mobile() ? 0.75 : 0.85; cx = p.x; cy = p.y; } }
  const t = d3.zoomIdentity.translate(v.w / 2 - cx * k, v.top + v.h / 2 - cy * k).scale(k);
  (move && !reduceMotion ? d3.select(TREE).transition().duration(520).ease(d3.easeCubicOut) : d3.select(TREE)).call(treeZ.transform, t);
}
var treeShown = null;
function syncTree() {
  document.body.classList.toggle('treeon', !!treeOn); TREE.hidden = !treeOn;
  if (!treeOn) { treeShown = null; treeNodes = null; return; }
  TREET.innerHTML = `<em>Family tree</em><b>${esc(treeOn.name)}</b>`;
  TREE.setAttribute('aria-label', `Family tree of ${treeOn.name}`);
  if (treeShown === treeOn) return;
  const moving = !!treeShown && treeNodes && treeNodes.has(treeOn);
  drawTree(treeOn); requestAnimationFrame(() => focusTree(treeOn, false));
  if (moving) TREEIN.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: reduceMotion ? 0 : 260, easing: 'ease-out' });
  treeShown = treeOn;
}
function openTree(d, from) {
  if (!hasTree(d)) return;
  track('Opened family tree', { dish: d.name, from });
  if (S.mode !== 'dish' || S.dish !== d) { treeAsk = d; goDish(d); return; }
  treeOn = d; writeHash('push'); syncTree(); renderPanel(0);
}
function closeTree() { if (!treeOn) return; treeOn = null; writeHash('push'); syncTree(); renderPanel(0); try { canvas.focus({ preventScroll: true }); } catch (e) {} }
TREEIN.addEventListener('click', e => {
  const b = e.target.closest('[data-tn]'); if (!b) return;
  const d = dishById.get(b.dataset.tn); if (!d) return;
  if (d === S.dish) { if (mobile() && snap === 0) setSnap(1); return; }
  track('Moved in family tree', { from: S.dish && S.dish.name, to: d.name }); goDish(d);
});
document.getElementById('treex').onclick = () => { track('Closed family tree'); closeTree(); };
document.addEventListener('keydown', e => { if (treeOn && e.key === 'Escape' && !e.target.closest('input,textarea')) { e.preventDefault(); e.stopPropagation(); closeTree(); } }, true);
addEventListener('resize', () => { if (treeOn) focusTree(treeOn, false); });
function famTreesHtml(f) { // v47: a family's biggest family trees, as links that open the tree (#h-<dish>)
  const cnt = d => { const seen = new Set(), q = [d]; while (q.length) for (const k of q.shift().kids) if (!seen.has(k)) { seen.add(k); q.push(k); } return seen; };
  const ranked = f.dishes.filter(d => d.hist && d.kids.length).map(d => [d, cnt(d)]).filter(([, ks]) => ks.size >= 3).sort((a, b) => b[1].size - a[1].size || byScore(a[0], b[0]));
  const out = [];
  for (const [d, ks] of ranked) { if (out.some(([o, oks]) => oks.has(d) || ks.has(o))) continue; out.push([d, ks]); if (out.length === 5) break; }
  if (!out.length) return '';
  return sec('Family trees') + `<div class="chips">${out.map(([d, ks]) => `<a class="chip" href="#h-${d.id}" data-tree="${d.id}">${esc(d.name)} <span class="n">${ks.size}</span></a>`).join('')}</div>`;
}
function historySection(d) { // in the dish panel: when it began, how, where it came from and what came from it
  const hs = d.hist; if (!hs) return '';
  const link = x => `<a href="${hD(x)}" data-d="${x.id}">${esc(x.name)}</a>`, kids = d.kids.slice().sort(byScore);
  let h = sec('Through time') + `<p class="hist"><span class="when">${esc(hs.when)}${hs.conf === 2 ? ' · uncertain' : ''}</span>${esc(hs.story)}</p>`;
  const bits = [];
  if (hs.parents.length) bits.push(`Came from ${hs.parents.map(link).join(' and ')}`);
  if (kids.length) bits.push(`Led to ${kids.slice(0, 3).map(link).join(', ')}${kids.length > 3 ? ` and ${kids.length - 3} more` : ''}`);
  if (bits.length) h += `<p class="meta histrel">${bits.join(' · ')}</p>`;
  if (hasTree(d)) h += `<div class="actions" style="margin-top:8px">${treeOn === d ? `<button type="button" class="linkbtn" data-treex>Back to the plate ${ICON.fwd}</button>` : `<button type="button" class="btn" data-tree="${d.id}">See its family tree</button>`}</div>`;
  return h;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-tree],[data-treex]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  if ('treex' in b.dataset) { track('Closed family tree'); return closeTree(); }
  const d = dishById.get(b.dataset.tree); if (d) openTree(d, 'panel');
}, true);

/* ---------------- v48: Worth it ---------------- */
/* RAW.W, a pilot for 20 dishes: each choice in a dish runs from the shortcut to the scratch way, and each option carries a
   cost (minutes at the stove, total minutes, money per pot, skill, gear, whether it needs planning) and a payoff (how much
   better the dish gets, on a 0-10 scale that starts at the shortcut version's floor). Editorial estimates, written like the
   flavor profiles. The panel's "I have __" slider spends a budget in the cost the cook picked on the best-value upgrades
   first (one option per choice), shows the score that buys and the closest real recipe. Groups use hands-on time and
   planning only, so rows do not jump between groups when the cost switch changes. */
const WORTH = Object.assign({}, RAW.W); // v55: filled from data-more.json when it lands
const WI_BY = [['At the stove', 'stove'], ['Total time', 'total'], ['Money', 'money']];
const WI_GROUPS = ['Do every time', 'Worth it tonight', 'Plan ahead', 'Skip unless you love it'];
const WI = { by: 0, at: {} }; // the cost picked (0 stove, 1 total, 2 money) and each dish's slider value per cost
try { const b = +localStorage.getItem('recipedia.worthby'); if (b === 1 || b === 2) WI.by = b; } catch (e) {}
const wiT = m => m < 60 ? m + ' min' : m % 60 && m < 600 ? `${Math.floor(m / 60)} hr ${m % 60} min` : Math.round(m / 60) + ' hr';
const wiC = (v, by) => by === 2 ? '$' + (Number.isInteger(v) ? v : v.toFixed(2)) : wiT(v);
const wiN = x => (Math.round(x * 10) / 10).toFixed(1);
function wiModel(d) {
  const w = WORTH[d.id]; if (!w) return null;
  if (w.model) return w.model;
  const axes = w.a.map(([name, opts], ai) => ({ name, opts: opts.map((o, k) => ({ ai, k, name: o[0], c: [o[1], o[2], o[3]], skill: o[4], gear: o[5], plan: !!o[6], pay: o[7], what: o[8] })) }));
  const recs = d.recipes.filter(r => w.r[r.url]).map(r => ({ r, pick: axes.map(a => a.opts.find(o => o.k && w.r[r.url].includes(o.name)) || a.opts[0]) }));
  const m = { d, axes, recs, floor: w.f, base: w.b, short: w.s, ceil: w.f + axes.reduce((s, a) => s + Math.max(...a.opts.map(o => o.pay)), 0), steps: [] };
  for (let by = 0; by < 3; by++) { // per axis, the steps up its best-value line; then every axis's steps, best value first
    const st = [];
    for (const a of axes) {
      let cur = a.opts[0], prev = null;
      for (;;) {
        let best = null, br = -1;
        for (const o of a.opts) { if (o.pay <= cur.pay) continue; const dc = o.c[by] - cur.c[by], r = dc <= 0 ? Infinity : (o.pay - cur.pay) / dc; if (r > br || (r === br && o.pay > best.pay)) { best = o; br = r; } }
        if (!best) break;
        const s = { ai: a.opts[0].ai, to: best, dc: Math.max(0, best.c[by] - cur.c[by]), dp: best.pay - cur.pay, r: br, prev };
        st.push(s); prev = s; cur = best;
      }
    }
    st.sort((x, y) => (x.r === y.r ? 0 : y.r - x.r) || y.dp - x.dp);
    const pick = axes.map(a => a.opts[0]); let cx = 0, cy = w.f; const path = [[0, w.f]];
    for (const s of st) { pick[s.ai] = s.to; cx = wiCost(m, pick, by) - w.b[by]; cy += s.dp; path.push([cx, cy]); }
    const stops = new Set(path.map(p => +(p[0] + w.b[by]).toFixed(2)));
    if (by === 2) for (let v = Math.ceil(w.b[2]); v < w.b[2] + cx; v++) stops.add(v);
    else for (const v of [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480, 600, 720, 900, 1080, 1260, 1440]) if (v > w.b[by] && v < w.b[by] + cx) stops.add(v);
    // the slider starts where three quarters of the payoff is in, or at an ordinary evening's budget if that comes first
    const most = path.find(([, y]) => y >= w.f + 0.75 * (cy - w.f) - 1e-9) || path[path.length - 1];
    m.steps[by] = { st, path, max: cx, start: Math.min(most[0] + w.b[by], [60, 180, w.b[2] + 15][by]), stops: [...stops].sort((a, b) => a - b) };
  }
  return w.model = m;
}
function wiCost(m, pick, by) { // what a set of choices costs; in total time, things left overnight wait side by side, so only the longest counts
  let c = m.base[by], wait = 0;
  for (const o of pick) { if (by === 1 && o.plan) wait = Math.max(wait, o.c[1]); else c += o.c[by]; }
  return c + wait;
}
function wiPick(m, by, budget) { // the best-value upgrades that fit, one option per choice
  const pick = m.axes.map(a => a.opts[0]), taken = new Set(); let used = m.base[by];
  for (const s of m.steps[by].st) {
    if (s.prev && !taken.has(s.prev)) continue;
    const was = pick[s.ai]; pick[s.ai] = s.to; const c = wiCost(m, pick, by);
    if (c > budget + 1e-9) { pick[s.ai] = was; continue; }
    taken.add(s); used = c;
  }
  return { pick, used, score: m.floor + pick.reduce((s, o) => s + o.pay, 0) };
}
const wiRecCost = (m, rc, by) => wiCost(m, rc.pick, by);
const wiRecScore = (m, rc) => m.floor + rc.pick.reduce((s, o) => s + o.pay, 0);
function wiClosest(m, pick, by, budget) { // most choices in common, then nearest in cost
  let best = null;
  for (const rc of m.recs) {
    const same = rc.pick.filter((o, i) => o === pick[i]).length, gap = Math.abs(wiRecCost(m, rc, by) - budget);
    if (!best || same > best.same || (same === best.same && gap < best.gap)) best = { rc, same, gap };
  }
  return best;
}
const wiGroup = o => (o.plan ? 2 : o.c[0] <= 2 && o.pay >= 0.3 ? 0 : o.pay / o.c[0] >= 1 / 20 ? 1 : 3);
function wiHave(m, by, v) {
  return by === 0 ? `I have <b>${wiC(v, 0)}</b> at the stove` : by === 1 ? `I have <b>${wiC(v, 1)}</b>, start to finish` : `I can spend <b>${wiC(v, 2)}</b> on it`;
}
function wiChart(m, by, res, close) { // the dish's line from the shortcut (floor) to everything (ceiling), its recipes as dots
  const S = m.steps[by], W = 320, H = 116, L = 28, R = 10, T = 8, B = 18, sx = by === 1 ? Math.sqrt : (x => x);
  const X = sx(S.max) || 1, y0 = Math.floor(m.floor) - 0.5, y1 = Math.min(10, Math.ceil(m.ceil + 0.3));
  const px = x => L + (W - L - R) * sx(Math.max(0, x)) / X, py = y => T + (H - T - B) * (1 - (y - y0) / (y1 - y0));
  const line = S.path.map(([x, y]) => `${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(' ');
  const bx = px(res.used - m.base[by]);
  let h = `<svg class="wich" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`From ${wiN(m.floor)} with every shortcut to ${wiN(m.ceil)} with every upgrade. Dots are recipes.`)}">`;
  h += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="var(--rule)"/>`;
  h += `<text x="${L - 5}" y="${py(m.floor) + 3.5}" text-anchor="end">${wiN(m.floor)}</text><text x="${L - 5}" y="${py(m.ceil) + 3.5}" text-anchor="end">${wiN(m.ceil)}</text>`;
  h += `<text x="${L}" y="${H - 4}">shortcut</text><text x="${W - R}" y="${H - 4}" text-anchor="end">+${wiC(+S.max.toFixed(2), by)}</text>`;
  h += `<polyline points="${line}" fill="none" stroke="var(--graphite)" stroke-width="1.5" stroke-linejoin="round"/>`;
  h += `<line x1="${bx.toFixed(1)}" x2="${bx.toFixed(1)}" y1="${T}" y2="${H - B}" stroke="var(--edge)" stroke-dasharray="2 3"/>`;
  for (const rc of m.recs) { const on = close && close.rc === rc; h += `<circle cx="${px(wiRecCost(m, rc, by) - m.base[by]).toFixed(1)}" cy="${py(wiRecScore(m, rc)).toFixed(1)}" r="${on ? 5 : 4}" fill="${rcVar(m.d)}" fill-opacity="${on ? 1 : .55}" stroke="${on ? 'var(--ink)' : 'none'}" stroke-width="1.5"><title>${esc(rc.r.author)}: about ${wiN(wiRecScore(m, rc))}, ${esc(wiC(wiRecCost(m, rc, by), by))}</title></circle>`; }
  h += `<circle cx="${bx.toFixed(1)}" cy="${py(res.score).toFixed(1)}" r="4.5" fill="var(--ink)"/>`;
  return h + `</svg>`;
}
function wiOut(m, by, v) { // everything under the slider
  const res = wiPick(m, by, v), close = wiClosest(m, res.pick, by, v), n = res.pick.filter(o => o.k).length;
  let h = `<div class="wires"><span class="sc">${wiN(res.score)}</span><span class="of">out of 10${n ? ` with ${n === 1 ? '1 upgrade' : n + ' upgrades'}` : ', the shortcut version'}</span><span class="rng">From ${wiN(m.floor)} for the shortcut version (${esc(m.short)}) to ${wiN(m.ceil)} with every upgrade.</span></div>`;
  const plan = res.pick.filter(o => o.plan);
  if (close) h += `<p class="wirec">Closest recipe: <a href="${esc(close.rc.r.url)}" target="_blank" rel="noopener noreferrer" data-wir="${esc(close.rc.r.author)}">${esc(close.rc.r.author)}</a> <span class="m">· same on ${close.same} of ${m.axes.length} choices · about ${wiN(wiRecScore(m, close.rc))}</span></p>`;
  if (plan.length && by !== 1) h += `<p class="wirec m">Start the day before: ${esc(plan.map(o => o.name).join(', '))}.</p>`;
  h += wiChart(m, by, res, close);
  const chosen = new Set(res.pick), rows = [[], [], [], []];
  for (const a of m.axes) for (const o of a.opts.slice(1)) rows[wiGroup(o)].push(o);
  rows.forEach((l, g) => {
    if (!l.length) return;
    l.sort((x, y) => y.pay - x.pay);
    h += `<div class="wigrp"><h4>${WI_GROUPS[g]}</h4><ul class="wiul">${l.map(o => { const c = o.c[by], bits = [o.what, c ? '+' + wiC(c, by) : by === 2 ? 'no extra cost' : 'no extra time'];
      if (o.gear) bits.push('needs ' + o.gear); if (o.skill) bits.push(o.skill > 1 ? 'takes practice' : 'a little practice');
      return `<li class="wiu${chosen.has(o) ? ' on' : ''}"><span class="ck" aria-hidden="true">✓</span><span class="nm">${esc(o.name[0].toUpperCase() + o.name.slice(1))}${chosen.has(o) ? '<span class="vh"> (picked)</span>' : ''}</span><span class="py">+${wiN(o.pay)}</span><span class="wh">${esc(bits.join(' · '))}</span></li>`; }).join('')}</ul></div>`;
  });
  return h;
}
function wiBody(m) {
  const by = WI.by, S = m.steps[by], key = m.d.id + by;
  let v = WI.at[key]; if (v === undefined || !S.stops.includes(v)) v = S.stops.reduce((a, s) => (a === null && s >= S.start - 1e-9 ? s : a), null) ?? S.stops[S.stops.length - 1];
  const i = S.stops.indexOf(v);
  return `<p class="wilede">What each step costs and how much better it makes the dish. <b>The numbers are estimates</b> from cooking know-how, not a taste test.</p>`
    + `<div class="wiby" role="group" aria-label="Cost by"><span>Cost by</span>${WI_BY.map(([t], k) => `<button type="button" data-wiby="${k}" aria-pressed="${k === by}">${t}</button>`).join('')}</div>`
    + `<label class="wihave" for="wislider" id="wihave">${wiHave(m, by, v)}</label><input type="range" id="wislider" min="0" max="${S.stops.length - 1}" step="1" value="${i}" aria-valuetext="${esc(wiHave(m, by, v).replace(/<[^>]+>/g, ''))}">`
    + `<div id="wiout">${wiOut(m, by, v)}</div>`;
}
function worthSection(d) { // in the dish panel, after the recipes
  const m = wiModel(d); if (!m) return '';
  return sec('Worth it') + `<div class="wi" id="wi" data-d="${d.id}">${wiBody(m)}</div>`;
}
P.addEventListener('input', e => {
  if (e.target.id !== 'wislider') return;
  const box = document.getElementById('wi'), d = box && dishById.get(box.dataset.d), m = d && wiModel(d); if (!m) return;
  const by = WI.by, v = m.steps[by].stops[+e.target.value]; WI.at[d.id + by] = v;
  document.getElementById('wihave').innerHTML = wiHave(m, by, v);
  e.target.setAttribute('aria-valuetext', wiHave(m, by, v).replace(/<[^>]+>/g, ''));
  document.getElementById('wiout').innerHTML = wiOut(m, by, v);
});
P.addEventListener('change', e => { if (e.target.id === 'wislider' && S.dish) track('Moved Worth it slider', { dish: S.dish.name, by: WI_BY[WI.by][1], to: WI.at[S.dish.id + WI.by] }); });
P.addEventListener('click', e => {
  const b = e.target.closest('[data-wiby]'), a = e.target.closest('[data-wir]');
  if (a && S.dish) track('Opened Worth it recipe', { dish: S.dish.name, cook: a.dataset.wir });
  if (!b) return;
  const box = document.getElementById('wi'), d = box && dishById.get(box.dataset.d), m = d && wiModel(d); if (!m) return;
  WI.by = +b.dataset.wiby; try { localStorage.setItem('recipedia.worthby', WI.by); } catch (err) {}
  box.innerHTML = wiBody(m);
  const nb = box.querySelector(`[data-wiby="${WI.by}"]`); if (nb) nb.focus();
  track('Switched Worth it cost', { dish: d.name, by: WI_BY[WI.by][1] });
});
/* ---------------- end v48: Worth it ---------------- */
/* ---------------- v49: Guided tours ---------------- */
/* Story walks across the plate (RAW.T, from data/source/tours.json). A tour opens on the whole plate with its route dotted in
   and a card with its title (#t-<tour>); each stop flies to its dish and the card tells its story (#t-<tour>.<n>); the end shows
   the whole route inked on the plate (#t-<tour>.end). An ink line joins the stops walked so far. The card sits where the phone
   sheet sits (bottom left on a desktop), and the dish panel stays shut while a tour is on. Back/Next, the arrow keys and the
   browser's Back move through it; Escape or the X ends it on the whole plate; going anywhere else on the plate ends it too. */
var tourOn = null, tourAsk = null; // { t: tour, i: -1 cover, 0..n-1 a stop, n the end }
var tourSeg = null, tourBypass = false; // tourSeg: the segment being inked as the camera flies: { i, t0, ms }
const TOURS = (RAW.T || []).map(([id, title, blurb, stops]) => ({ id, title, blurb, stops: stops.map(([di, text]) => ({ dish: dishes[di], text })).filter(s => s.dish) }));
const tourById = new Map(TOURS.map(t => [t.id, t]));
const TOUR = document.getElementById('tour'), TRBODY = document.getElementById('trbody');
function tourParse(id) { // #t-<tour>, #t-<tour>.<stop from 1>, #t-<tour>.end
  const m = /^([a-z0-9-]+)(?:\.(\d+|end))?$/.exec(id || ''), t = m && tourById.get(m[1]); if (!t) return null;
  const n = t.stops.length, i = !m[2] ? -1 : m[2] === 'end' ? n : Math.max(0, Math.min(n - 1, +m[2] - 1));
  tourAsk = { t, i };
  return i >= 0 && i < n ? { mode: 'dish', dish: t.stops[i].dish } : { mode: 'world' };
}
function tourHash() { const { t, i } = tourOn, n = t.stops.length; return 't-' + t.id + (i < 0 ? '' : i >= n ? '.end' : '.' + (i + 1)); }
function tourStep() { // inside setState: take up a step the tour asked for, or end the tour if the plate went somewhere else
  if (tourAsk) {
    const was = tourOn, via = tourAsk.via; tourOn = { t: tourAsk.t, i: tourAsk.i }; tourAsk = null; treeOn = null; QUIZ = null;
    if (!via) { // a link, or the browser's Back and Forward
      if (!was || was.t !== tourOn.t) track('Started tour', { tour: tourOn.t.title, from: 'link', at: tourAt() });
      else if (was.i !== tourOn.i) track('Moved in tour', { tour: tourOn.t.title, to: tourAt(), how: 'history' });
    }
    tourSeg = was && was.t === tourOn.t && tourOn.i === was.i + 1 && tourOn.i > 0 ? { i: tourOn.i, t0: 0, ms: 0 } : null; // only a step forward inks a new line
    tourRender();
    return;
  }
  if (tourOn) { track('Closed tour', { tour: tourOn.t.title, at: tourAt(), how: 'left' }); tourOff(); }
}
const tourAt = () => { const { t, i } = tourOn; return i < 0 ? 'start' : i >= t.stops.length ? 'end' : i + 1; };
function tourOff() { tourOn = null; tourSeg = null; TOUR.hidden = true; document.body.classList.remove('touron'); if (booted) { applyInsets(); draw(); } }
function tourGo(t, i, how) { // move to a step of a tour (the camera follows through setState)
  if (VIEW !== 'plate') setView('plate', { save: false });
  const n = t.stops.length; i = Math.max(-1, Math.min(n, i));
  const fresh = !tourOn || tourOn.t !== t;
  if (fresh && tourOn) track('Closed tour', { tour: tourOn.t.title, at: tourAt(), how: 'switched' });
  if (fresh) track('Started tour', { tour: t.title, from: how });
  else if (how === 'next' || how === 'back') track('Moved in tour', { tour: t.title, to: i >= n ? 'end' : i < 0 ? 'start' : i + 1, dish: i >= 0 && i < n ? t.stops[i].dish.name : undefined, how });
  if (!fresh && i >= n && tourOn.i < n) track('Finished tour', { tour: t.title });
  tourAsk = { t, i, via: how };
  setState(i >= 0 && i < n ? { mode: 'dish', dish: t.stops[i].dish } : { mode: 'world' });
  if (tourSeg && !tourSeg.t0) { tourSeg.t0 = now(); tourSeg.ms = reduceMotion ? 0 : Math.max(650, lastFlyMs * 0.95); }
}
function tourClose(how) { // end the tour on the whole plate
  if (!tourOn) return;
  track('Closed tour', { tour: tourOn.t.title, at: tourAt(), how });
  tourOff(); setState({ mode: 'world' });
  try { canvas.focus({ preventScroll: true }); } catch (e) {}
}
function tourRender() {
  const { t, i } = tourOn, n = t.stops.length, s = t.stops[i];
  document.body.classList.add('touron'); TOUR.hidden = false;
  document.getElementById('trk').innerHTML = `Tour · <b>${esc(t.title)}</b>`;
  const back = document.getElementById('trback'), next = document.getElementById('trnext');
  let h = '';
  if (i < 0) {
    h = `<h3>${esc(t.title)}</h3><p class="trtx">${esc(t.blurb)}</p><p class="trmore">${n} stops: ${t.stops.map(x => esc(x.dish.name)).join(', ')}.</p>`;
    back.hidden = true; next.textContent = 'Start the tour';
  } else if (i >= n) {
    const k = TOURS.indexOf(t), others = [1, 2, 3].map(j => TOURS[(k + j) % TOURS.length]).filter((x, j, a) => x !== t && a.indexOf(x) === j); // the next three, so a long list doesn't fill the phone screen
    h = `<h3>The end of the walk</h3><p class="trtx">${n} stops, from ${esc(t.stops[0].dish.name)} to ${esc(t.stops[n - 1].dish.name)}. The ink line shows the way you came across the plate.</p>`
      + (others.length ? `<p class="trmore">Another tour:</p><ul class="trlist">${others.map(x => `<li><button type="button" data-tourgo="${x.id}">${esc(x.title)}<span>${tourSub(x)}</span></button></li>`).join('')}</ul>` : '');
    back.hidden = false; next.textContent = 'Close';
  } else {
    const d = s.dish;
    h = `<h3><span class="g">${glyph(d, 24, rcVar(d))}</span>${esc(d.name)}<small>${esc(d.cuisine.name)}</small></h3><p class="trtx">${esc(s.text)}</p><p class="trmore"><a href="${hD(d)}" data-trdish>Open ${esc(d.name)}${d.recipes.length ? ' and its recipes' : ''}</a></p>`;
    back.hidden = false; next.textContent = i === n - 1 ? 'Finish' : 'Next';
  }
  TRBODY.innerHTML = h;
  document.getElementById('trp').innerHTML = i < 0 ? '' : t.stops.map((_, k) => `<i class="${k === i ? 'on' : k < i || i >= n ? 'done' : ''}"></i>`).join('') + (i < n ? `<em>${i + 1}/${n}</em>` : '');
  TOUR.setAttribute('aria-label', `Guided tour: ${t.title}` + (i >= 0 && i < n ? `, stop ${i + 1} of ${n}` : ''));
  applyInsets();
}
const tourSub = t => `${t.stops.length} stops, ${esc(t.stops[0].dish.name)} to ${esc(t.stops[t.stops.length - 1].dish.name)}`;
function tourInsets() { // on a phone the card covers the bottom of the map: the camera centers above it, and the zoom buttons ride over it
  const h = TOUR.offsetHeight || 0;
  if (mobile()) { insetBottom = h + 8; stage.style.setProperty('--inset', h + 'px'); }
  else if (!tourSide()) insetBottom = Math.max(insetBottom, h + 28); // a narrow desktop window: above the card, as on a phone
}
const tourSide = () => { const L = TOUR.offsetLeft + TOUR.offsetWidth + 24; return W - L - 64 >= 380 ? L : 0; }; // a desktop wide enough to frame the map right of the card
function tourTarget() { // a stop: the usual zoom, with the dish in the middle of the room the card leaves; on a desktop the whole plate moves beside the card
  const L = mobile() ? 0 : tourSide(), w = L ? W - L - 64 : W, cx = L ? L + w / 2 : W / 2, h = H - insetTop - insetBottom, cy = insetTop + h / 2;
  if (S.mode === 'world') { if (!L) return null; const k = Math.min(w, h - 24) / (R * 2.2); return d3.zoomIdentity.translate(cx, cy).scale(k); }
  if (S.mode !== 'dish') return null;
  tourBypass = true; const t = targetFor(); tourBypass = false;
  const o = geom(S.dish) || S.dish;
  return d3.zoomIdentity.translate(cx - o.lx * t.k, cy - o.ly * t.k).scale(t.k);
}
document.getElementById('trnext').onclick = () => { if (!tourOn) return; const { t, i } = tourOn; if (i >= t.stops.length) return tourClose('done'); tourGo(t, i + 1, 'next'); };
document.getElementById('trback').onclick = () => { if (tourOn) tourGo(tourOn.t, tourOn.i - 1, 'back'); };
document.getElementById('trx').onclick = () => tourClose('x');
TOUR.addEventListener('click', e => { const b = e.target.closest('[data-tourgo]'); if (b && tourById.has(b.dataset.tourgo)) { e.preventDefault(); tourGo(tourById.get(b.dataset.tourgo), -1, 'end card'); } });
document.addEventListener('keydown', e => {
  if (!tourOn || e.target.closest('input,textarea') || e.metaKey || e.ctrlKey || e.altKey || !VMENU.hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); tourClose('escape'); }
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); const { t, i } = tourOn; if (e.key === 'ArrowRight' && i < t.stops.length) tourGo(t, i + 1, 'next'); else if (e.key === 'ArrowLeft' && i > -1) tourGo(t, i - 1, 'back'); }
}, true);
{ // the View menu lists the tours, above Browse
  const br = VMENU.querySelector('[data-browse]'), at = br && br.previousElementSibling && br.previousElementSibling.classList.contains('vsep') ? br.previousElementSibling : br;
  if (TOURS_ON && TOURS.length && at) { // Dec 18: tours sunset (TOURS_ON)
    const icon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 15.5c2.2-.4 2.6-4.6 5-5.2 2.3-.6 3.2 2.3 5.4 1.4 1.7-.7 1.6-4.2 2.6-6.2" stroke-dasharray="0"/><circle cx="3.5" cy="15.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="16.5" cy="5.5" r="1.4" fill="currentColor" stroke="none"/></svg>';
    at.insertAdjacentHTML('beforebegin', '<div class="vsep" role="separator"></div><div class="vch" id="vtours">Guided tours</div>' + TOURS.map(t => `<button role="menuitem" data-tour="${t.id}">${icon}<b>${esc(t.title)}</b><span>${tourSub(t)}</span></button>`).join(''));
    VMENU.addEventListener('click', e => { const b = e.target.closest('[data-tour]'); if (!b) return; openViews(false); const t = tourById.get(b.dataset.tour); if (t) tourGo(t, -1, 'menu'); });
  }
}
/* the ink line: a pen stroke with a slight bend and wobble, the same for a segment at any zoom */
function tourAnchor(d) { const o = geom(d) || d; return { o, x: T.applyX(o.lx), y: T.applyY(o.ly), r: o.lr * T.k }; }
function inkEnd(a, b) { // where a line from stop a toward b starts: the dish's outline once it is big on screen, else just outside its numbered mark
  if (a.r > 14 && a.o.poly) { const [x, y] = outlinePoint(a.o, b.x, b.y), dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1; return [x + dx / L * 4, y + dy / L * 4]; }
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1; return [a.x + dx / L * 10, a.y + dy / L * 10];
}
function inkPts(a, b, seed) {
  const [x1, y1] = inkEnd(a, b), [x2, y2] = inkEnd(b, a), dx = x2 - x1, dy = y2 - y1, l = Math.hypot(dx, dy);
  if (l < 8 || (dx * (b.x - a.x) + dy * (b.y - a.y)) <= 0) return null; // the two dishes touch or overlap on screen
  const L = l, nx = -dy / l, ny = dx / l;
  const bend = (seed % 2 ? 1 : -1) * Math.min(l * 0.13, 140), waves = 2 + (seed % 3), ph = seed * 1.913, N = Math.max(10, Math.min(90, Math.round(l / 10)));
  const pts = [];
  for (let j = 0; j <= N; j++) {
    const u = j / N, w = (Math.sin(u * Math.PI * waves + ph) * 1.5 + Math.sin(u * Math.PI * (waves * 2.7) + ph * 2.3) * 0.7) * Math.min(1, l / 80) * Math.sin(Math.PI * u) ** 0.3;
    const off = bend * 4 * u * (1 - u) + w;
    pts.push([x1 + dx / L * l * u + nx * off, y1 + dy / L * l * u + ny * off]);
  }
  return pts;
}
function inkStroke(pts, p, w, a, jitter) { // p: how much of the stroke is drawn so far (0..1)
  let tot = 0; const seg = []; for (let j = 1; j < pts.length; j++) { const s = Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]); seg.push(s); tot += s; }
  let left = tot * p; ctx.beginPath(); ctx.moveTo(pts[0][0] + jitter, pts[0][1] - jitter);
  for (let j = 1; j < pts.length && left > 0; j++) { const f = Math.min(1, left / (seg[j - 1] || 1)); ctx.lineTo(pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f + jitter, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f - jitter * (j % 2 ? 1 : 0.4)); left -= seg[j - 1]; }
  ctx.lineWidth = w; ctx.strokeStyle = rgba(C.ink, a); ctx.stroke();
}
function tourPaint(t) {
  const T0 = tourOn.t, i = tourOn.i, n = T0.stops.length, A = T0.stops.map(s => tourAnchor(s.dish));
  const solidTo = i < 0 ? 0 : Math.min(i, n - 1); // segments 0..solidTo-1 are inked
  let more = false;
  ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let k = 0; k < n - 1; k++) {
    const pts = inkPts(A[k], A[k + 1], k + T0.id.length); if (!pts) continue;
    if (k < solidTo) {
      let p = 1;
      if (tourSeg && tourSeg.i === k + 1 && tourSeg.t0) { p = tourSeg.ms ? easeOut((t - tourSeg.t0) / tourSeg.ms) : 1; if (p < 1) more = true; else tourSeg = null; }
      inkStroke(pts, p, 2.2, 0.8, 0); inkStroke(pts, p, 0.9, 0.32, 0.8);
    } else if (i < 0 || (k === solidTo && i < n && !(tourSeg && tourSeg.t0))) { // the route ahead: dotted, the whole of it on the opening card, the next leg at a stop
      ctx.setLineDash([1.5, 5.5]); inkStroke(pts, 1, 1.5, i < 0 ? 0.55 : 0.4, 0); ctx.setLineDash([]);
    }
  }
  ctx.restore();
  return more;
}
function tourMarks() { // numbered marks at the stops (not on the dish you are at: its outline says where you are)
  const T0 = tourOn.t, i = tourOn.i, n = T0.stops.length, A = T0.stops.map(s => tourAnchor(s.dish));
  ctx.save(); ctx.font = `600 10.5px ${FONT.sans}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const put = [];
  for (const a of A) { for (const b of put) { const dx = a.x - b.x, dy = a.y - b.y, d = Math.hypot(dx, dy); if (d < 17) { const ux = d ? dx / d : 0.8, uy = d ? dy / d : 0.6; a.x = b.x + ux * 17; a.y = b.y + uy * 17; } } put.push(a); } // two stops close together on screen: the later mark steps aside
  A.forEach((a, k) => {
    if (k === i || (i >= 0 && i < n && k > i + 1)) return;
    if (a.x < -20 || a.x > W + 20 || a.y < -20 || a.y > H + 20) return;
    const r = a.r > 40 ? 0 : 8.5; if (!r) return; // a dish big on screen has its own name
    const ahead = i < 0 || (i < n && k > i);
    ctx.beginPath(); ctx.arc(a.x, a.y, r, 0, 7);
    if (ahead) { ctx.fillStyle = rgba(C.plate, 0.92); ctx.fill(); ctx.lineWidth = 1.3; ctx.strokeStyle = rgba(C.ink, 0.7); ctx.stroke(); ctx.fillStyle = C.ink; }
    else { ctx.fillStyle = rgba(C.ink, 0.88); ctx.fill(); ctx.fillStyle = C.plate; }
    ctx.fillText(String(k + 1), a.x, a.y + 0.5);
  });
  ctx.restore();
}

let booted = false;
function applyInsets() { // phone: the sheet and the map key both take room from the bottom of the map
  const fc = document.getElementById('fchip'), kh = document.body.classList.contains('deep') ? (fc && !fc.hidden ? 44 : 0) : FOOT.querySelector('.key').offsetHeight, hn = document.getElementById('hint'), hh = hn && hn.parentElement === FOOT && !hn.hidden && !hn.classList.contains('gone') ? hn.offsetHeight + 8 : 0, pk = document.getElementById('pkey'), ph = (pk && !pk.hidden ? pk.offsetHeight + 8 : 0) + ((ck => ck && !ck.hidden ? ck.offsetHeight + 8 : 0)(document.getElementById('ckey')));
  const footRoom = mobile() ? Math.max(44, kh + hh + ph + 24) : 0; // the toolbar (and the hint above it, while it shows) take room from the bottom of the map
  if (!mobile()) PANEL.classList.remove('peek');
  if (mobile() && behind) { const sheet = PAGE.sheet(); stage.style.setProperty('--inset', sheet + 'px'); insetBottom = sheet + footRoom; } // v75
  else if (mobile() && document.body.classList.contains('nopanel')) { const tb = tbHeight(); insetBottom = footRoom + tb; stage.style.setProperty('--inset', tb + 'px'); } // v62: the bottom bar lifts the key and zoom buttons
  else if (mobile()) { PANEL.classList.toggle('peek', snap === 0); const v = snaps()[snap]; PANEL.style.setProperty('--sheet', v + 'px'); const sheet = Math.min(v, snaps()[1]); stage.style.setProperty('--inset', sheet + 'px'); insetBottom = sheet + footRoom; }
  else { insetBottom = 0; stage.style.setProperty('--inset', '0px'); }
  if (tourOn) tourInsets(); // v49: the tour card takes room from the bottom of the map
}
const pageView = () => { const b = PAGE.box(), k = b.width / (2.02 * R); return d3.zoomIdentity.translate(b.left + b.width / 2, b.top + b.height / 2).scale(k); }; // v80: the whole plate, exactly where the page's picture of it is
let lastInset = -1, lastW = 0, arriving = false; // arriving: holding the whole plate before a shared link's fly-in
new ResizeObserver(() => {
  applyInsets(); resize(); renderCrumbs();
  if (booted && (insetBottom !== lastInset || Math.abs(W - lastW) > 40)) { if (VIEW3D) { resize3(); Object.assign(G3, target3d()); draw(); } else camTo(HOME ? homeTarget() : GALAXY ? galTarget() : arriving ? (PAGE ? pageView() : fitBox(plateBox, 16)) : targetFor()); }
  lastInset = insetBottom; lastW = W;
}).observe(stage);
applyInsets(); resize(); lastInset = insetBottom; lastW = W;
for (const el of [FOOT, ZOOMEL]) el.addEventListener('transitionend', e => { if (e.target === el) { measureChrome(); draw(); } }); // the key and zoom buttons slide with the sheet: measure where they land
const faces = ['600 12px "Schibsted Grotesk"', '500 12px "Schibsted Grotesk"', '400 12px "Schibsted Grotesk"', 'italic 400 14px Newsreader', 'italic 500 14px Newsreader', '500 14px Newsreader', '400 14px Newsreader'];
Promise.all(faces.map(f => document.fonts.load(f).catch(() => {}))).then(() => draw());
document.fonts.ready.then(() => { draw(); renderCrumbs(); });
lastHash = curHash();
{ let c0 = colorOfHash(lastHash); if (c0 === 'region') { try { c0 = localStorage.getItem('recipedia.color') || 'region'; } catch (e) {} } COLOR = LENSES[c0] && (KITCHEN_ON || c0 !== 'kitchen') ? c0 : 'region'; } // a link's color wins; else the one last used here
setState(parseHash(lastHash) || { mode: 'world' }, { camera: false, history: 'none' });
/* arriving from a shared dish or recipe link: show the whole plate first, then fly down to the dish (any touch, scroll or key takes over) */
// v74: coming from a dish page, which already shows this spot on the plate, the map opens right there (a shared ?s=1 link still flies in)
const fromPage = document.referrer.startsWith(location.origin + '/') && /\/dish\/[^/?#]+\/(?:\?(?!(?:.*&)?s=1(?:&|$)).*)?$/.test(document.referrer);
const arrive = !reduceMotion && !window.HEAT_MODE && S.mode === 'dish' && !fromPage && !PAGE;
sel.call(zoom.transform, arrive ? fitBox(plateBox, 16) : targetFor());
arriving = arrive || (!!PAGE && !reduceMotion);
if (arriving) for (const ev of ['wheel', 'pointerdown', 'keydown']) addEventListener(ev, () => { if (arriving) { arriving = false; fly(); threadsStart(lastFlyMs); } }, { passive: true, capture: true, once: true }); // touching the map before the fly-in just goes straight there
booted = true;
if (COLOR !== 'region' && colorOfHash(lastHash) !== COLOR) writeHash('replace');
threadsStart(arriving ? 6e4 : 0); // a shared link holds the dotted lines back until the fly-in lands
let v0 = 'plate'; try { v0 = localStorage.getItem('recipedia.view2') || 'plate'; } catch (e) {}
const qv = new URLSearchParams(location.search).get('view'); if (VIEWS[qv]) v0 = qv;
if (tourOn || PAGE) v0 = 'plate'; // v49: a tour link opens on the plate
if (arrive && v0 !== 'plate') { arriving = false; sel.call(zoom.transform, targetFor()); threadsStart(0); } // the fly-in is a plate thing; other views start where they always did
setView(v0, { save: false }); syncColorUI();
if (arrive && VIEW === 'plate') setTimeout(() => flyInNow('Flew in from link'), 900);
{ // v43: a first visit opens with the plate setting itself and a flight to today's dish (?intro shows it again); #y-quiz opens the taste questions
  let seen = true; try { seen = !!localStorage.getItem('recipedia.seen'); localStorage.setItem('recipedia.seen', '1'); } catch (e) {}
  const force = /[?&]intro\b/.test(location.search), quizLink = QUIZ_ON && stripColor(lastHash) === 'y-quiz';
  if (!QUIZ_ON && /^y-/.test(stripColor(lastHash))) { lastHash = ''; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} } // v44: quiz links land on the plate while the quiz is off
  if (quizLink) { lastHash = ''; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} setTimeout(() => openQuiz('link'), 250); }
  else if ((force || !seen || INTRO_EVERY) && TODAY && !arrive && !tourOn && S.mode === 'world' && !reduceMotion && !window.HEAT_MODE && !TEST) { if (force && VIEW !== 'plate') setView('plate', { save: false }); if (VIEW === 'plate') startIntro(); }
}
if (TEST) window.__rp = { KITCHEN, setCook, homeModel, SG, get HT() { return HT; }, get TRAIL() { return TRAIL; }, S, cuisines, dishes, groups, dishById, cuisineById, setView, goDish, goCuisine, goWorld, setState, dives, portalFor, cuisineAt3, buildGeo, get T() { return T; }, get ZF() { return ZF; }, get G3() { return G3; }, get PJ() { return PJ; }, get PORTAL() { return PORTAL; }, get GT() { return GT; }, get VIEW() { return VIEW; }, get k0() { return k0; }, get gk0() { return gk0; } };
/* v57: Save for later, the line under the wordmark and the View menu item. The line shows on the whole plate once
   something is saved and opens the list. */
{
  const SVLINE = document.getElementById('svline');
  window.svOpen = via => { track('Opened saved list', { via, count: SAVED.length }); goLens('saved', savedRef()); };
  window.svSync = () => {
    const on = SAVED.length > 0 && booted && VIEW === 'plate' && S.mode === 'world' && !INTRO && !window.HEAT_MODE;
    if (on) SVLINE.innerHTML = `<em>Saved to cook</em><b>${SAVED.length} ${SAVED.length === 1 ? 'dish' : 'dishes'}</b>`;
    if (SVLINE.hidden !== !on) SVLINE.hidden = !on;
  };
  SVLINE.onclick = () => svOpen('line');
  document.querySelector('#vmenu [data-saved]').addEventListener('click', () => { openViews(false); svOpen('menu'); });
  svSync();
}
/* end v57 */
/* v59: the daily game gets a line under the wordmark on the whole plate, right under today's dish, until today's game
   is finished on this device (play/ keeps its state in recipedia.play: d is the local date, r the rounds played). */
{
  const GMLINE = document.getElementById('gmline'), pad = n => String(n).padStart(2, '0'), dt = new Date(), day = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  let rounds = 0; try { const g = JSON.parse(localStorage.getItem('recipedia.play') || 'null'); if (g && g.d === day && Array.isArray(g.r)) rounds = g.r.length; } catch (e) {}
  window.GMON = false;
  window.gmSync = () => {
    const on = GAME_ON && rounds < 5 && booted && VIEW === 'plate' && S.mode === 'world' && !INTRO && !window.HEAT_MODE && !tourOn;
    if (on && !GMLINE.innerHTML) GMLINE.innerHTML = rounds ? `<em>Daily game</em><b>Finish today's game</b>` : `<em>Daily game</em><b>Where are these 5 dishes from?</b>`;
    window.GMON = on; if (GMLINE.hidden !== !on) GMLINE.hidden = !on;
  };
  GMLINE.onclick = () => { track('Opened daily game', { via: 'line' }); location.href = 'play/'; };
  gmSync(); if (window.lnSync) lnSync();
}
/* end v59 */
/* v62: four doors along the bottom on a phone: Plate, Play, Tours, Your kitchen. Everything here already existed; it was
   behind the View menu. The bar shows on the whole plate and in Your kitchen while no sheet, tour or family tree is open;
   it takes its height from the bottom of the map through --inset, so the key and the zoom buttons sit above it. Surprise me
   and Filter stay in the row above it; the Your kitchen button and the daily game line under the wordmark hide while the
   bar shows, since the bar has both. Desktop is unchanged. */
function tbOn() { const b = document.body.classList; return TABBAR_ON && mobile() && b.contains('nopanel') && !b.contains('treeon') && !b.contains('touron') && !b.contains('bootfail') && !!document.getElementById('tabbar'); }
function tbHeight() { const t = document.getElementById('tabbar'); if (!tbOn() || !t) return 0; document.body.classList.add('tabon'); return t.offsetHeight; }
{
  const TB = document.getElementById('tabbar'), TBM = document.getElementById('tbmenu'), pad = n => String(n).padStart(2, '0'), dt = new Date(), day = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  let rounds = 0; try { const g = JSON.parse(localStorage.getItem('recipedia.play') || 'null'); if (g && g.d === day && Array.isArray(g.r)) rounds = g.r.length; } catch (e) {}
  const badge = TB.querySelector('[data-tab="play"] .tbn'); if (rounds < 5) { badge.textContent = `${rounds}/5`; badge.hidden = false; }
  if (!TOURS.length) TB.querySelector('[data-tab="tours"]').hidden = true;
  TBM.innerHTML = `<p class="tbmh">Guided tours</p>` + TOURS.map(t => `<button type="button" role="menuitem" data-tbtour="${t.id}"><b>${esc(t.title)}</b><span>${tourSub(t)}</span></button>`).join('');
  const menu = on => { TBM.hidden = !on; TB.querySelector('[data-tab="tours"]').setAttribute('aria-expanded', String(on)); };
  let was = null;
  window.tbSync = () => {
    const on = tbOn(); document.body.classList.toggle('tabon', on);
    if (!on) menu(false);
    TB.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-current', String((b.dataset.tab === 'kitchen' && HOME) || (b.dataset.tab === 'plate' && !HOME && VIEW === 'plate' && TBM.hidden))));
    if (was !== on) { was = on; if (booted) { applyInsets(); if (insetBottom !== lastInset && !arriving) { camTo(HOME ? homeTarget() : GALAXY ? galTarget() : targetFor()); lastInset = insetBottom; } draw(); } }
  };
  new MutationObserver(() => tbSync()).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => tbSync());
  TB.addEventListener('click', e => {
    const b = e.target.closest('[data-tab]'); if (!b) return; e.preventDefault();
    const tab = b.dataset.tab; track('Tapped tab', { tab });
    if (tab !== 'tours') menu(false);
    if (tab === 'plate') { closeSurprise(); if (HOME || VIEW !== 'plate') setView('plate'); if (S.mode !== 'world') goWorld(); else document.getElementById('zhome').click(); }
    else if (tab === 'play') { track('Opened daily game', { via: 'tab' }); location.href = 'play/'; }
    else if (tab === 'tours') menu(TBM.hidden);
    else if (tab === 'kitchen') document.getElementById('favbtn').click();
    tbSync();
  });
  TBM.addEventListener('click', e => { const b = e.target.closest('[data-tbtour]'); if (!b) return; menu(false); const t = tourById.get(b.dataset.tbtour); if (t) tourGo(t, -1, 'tab'); });
  document.addEventListener('pointerdown', e => { if (!TBM.hidden && !e.target.closest('#tbmenu,#tabbar')) menu(false); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !TBM.hidden) { menu(false); TB.querySelector('[data-tab="tours"]').focus(); } });
  tbSync();
}
/* end v62 */
/* v66: Did you make it? (mockup 9). The last recipe someone clicked out to is kept on this device (recipedia.out: dish id,
   cook, time). On a later visit (two hours to fourteen days on), the whole plate shows a small card: the dish, the cook's
   recipe and "Did you make it?". Yes adds it to Your kitchen; Not yet keeps it in Saved; the X just closes it. Each
   click-out is asked about once. Not shown for a dish already in Your kitchen, nor during the opener, a tour or with a sheet open. */
{
  const card = document.createElement('div'); card.className = 'mkcard'; card.id = 'mkcard'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-labelledby', 'mkq'); card.hidden = true;
  document.getElementById('stage').appendChild(card);
  const read = () => { try { return JSON.parse(localStorage.getItem('recipedia.out') || 'null'); } catch (e) { return null; } };
  const write = o => { try { localStorage.setItem('recipedia.out', JSON.stringify(o)); } catch (e) {} };
  let shown = null;
  window.mkNote = r => { if (r && r.dish) write({ d: r.dish.id, a: r.author, t: Date.now(), asked: 0 }); };
  const when = t => { const a = new Date(t), b = new Date(), da = Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
    return da <= 0 ? 'Earlier today you opened' : da === 1 ? 'Yesterday you opened' : da < 7 ? `On ${a.toLocaleDateString('en-US', { weekday: 'long' })} you opened` : 'Last week you opened'; };
  window.mkSync = () => {
    const o = read(), d = o && !o.asked && dishById.get(o.d), age = o ? Date.now() - o.t : 0;
    const lnc = document.getElementById('lncard');
    const on = !!d && KITCHEN_ON && !KITCHEN.has(d) && age > 2 * 36e5 && age < 14 * 864e5 && booted && VIEW === 'plate' && S.mode === 'world' && !INTRO && !tourOn && !window.HEAT_MODE && document.body.classList.contains('nopanel') && (!lnc || lnc.hidden) && document.getElementById('coach').hidden; // not over the zoom coach or the Last night card
    if (on && shown !== d) {
      shown = d; track('Asked if made', { dish: d.name, days: Math.round(age / 864e5) });
      card.innerHTML = `<div class="mkh"><span class="mkk">${when(o.t)}</span><button type="button" class="mkx" data-mk="close" aria-label="Close"><svg class="i" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
        + `<a class="mkd" href="${hD(d)}" data-d="${d.id}"><span class="g">${glyph(d, 26, rcVar(d))}</span><span><b>${esc(d.name)}</b><em>${esc(o.a || '')}${o.a ? "'s recipe" : ''}</em></span></a>`
        + `<p class="mkq" id="mkq">Did you make it?</p><div class="mkact"><button type="button" class="btn ink" data-mk="yes">${COOK_ICON}Yes, made it</button><button type="button" class="btn" data-mk="no">Not yet</button></div><p class="mkn">Yes adds it to the dishes you cook. It stays on this device.</p>`;
    }
    if (card.hidden !== !on) { card.hidden = !on; if (on) requestAnimationFrame(() => card.classList.add('on')); else card.classList.remove('on'); }
  };
  card.addEventListener('click', e => {
    const b = e.target.closest('[data-mk]'), o = read(), d = o && dishById.get(o.d); if (!b || !d) return; e.preventDefault();
    const ans = b.dataset.mk; write(Object.assign(o, { asked: 1 })); track('Answered made it', { dish: d.name, answer: ans });
    if (ans === 'yes') { setCook(d, true); card.innerHTML = `<p class="mkdone">${COOK_ICON}${esc(d.name)} is in the dishes you cook.</p>`; setTimeout(() => { card.hidden = true; card.classList.remove('on'); }, 2200); return; }
    if (ans === 'no' && !SAVED.includes(d)) setSaved(d, true);
    card.hidden = true; card.classList.remove('on');
  });
  new MutationObserver(() => mkSync()).observe(document.getElementById('coach'), { attributes: true, attributeFilter: ['hidden'] });
  mkSync();
}
/* end v66 */
/* v67: Your week (mockup 14). A log of the last fourteen days on this device (recipedia.week, keyed by local date): the
   daily game played (and its score once all five are done, read from play/'s recipedia.play), dishes opened, and dishes
   added to Your kitchen. Once two or more of the last seven days have something in them, a line under the wordmark on the
   whole plate shows seven small squares, one a day; tapping it opens a card with the week as three rows (Played, Opened,
   Cooked), a streak count, today's game if it is still open, and one line of totals. No account; it stays on this device. */
{
  const pad = n => String(n).padStart(2, '0'), dkey = dt => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`, today = dkey(new Date());
  const read = () => { try { return JSON.parse(localStorage.getItem('recipedia.week') || '{}') || {}; } catch (e) { return {}; } };
  const write = w => { const keep = dkey(new Date(Date.now() - 13 * 864e5)); for (const k of Object.keys(w)) if (k < keep) delete w[k]; try { localStorage.setItem('recipedia.week', JSON.stringify(w)); } catch (e) {} };
  const W = read();
  try { const g = JSON.parse(localStorage.getItem('recipedia.play') || 'null'); if (g && g.d && Array.isArray(g.r) && g.r.length) { const e = W[g.d] = W[g.d] || {}; e.p = 1; if (g.r.length >= 5) e.s = g.r.reduce((a, r) => a + (r.p || 0), 0); } } catch (e) {}
  write(W);
  let seen = new Set();
  window.wkNote = (k, d) => { if (k === 'o') { if (seen.has(d)) return; seen.add(d); } const e = W[today] = W[today] || {}; e[k] = (e[k] || 0) + 1; if (k === 'c' && d) e.cn = d.name; write(W); };
  const LINE = document.createElement('button'); LINE.type = 'button'; LINE.className = 'tline wkline'; LINE.id = 'wkline'; LINE.hidden = true;
  document.getElementById('under').appendChild(LINE);
  const CARD = document.createElement('div'); CARD.className = 'wkcard'; CARD.id = 'wkcard'; CARD.setAttribute('role', 'dialog'); CARD.setAttribute('aria-labelledby', 'wkt'); CARD.hidden = true;
  document.getElementById('stage').appendChild(CARD);
  const days = () => { const out = []; for (let i = 6; i >= 0; i--) { const dt = new Date(Date.now() - i * 864e5), k = dkey(dt); out.push({ k, dt, e: W[k] || {} }); } return out; };
  const any = e => !!(e.p || e.o || e.c);
  const streak = () => { let n = 0; for (let i = 0; i < 14; i++) { const e = W[dkey(new Date(Date.now() - i * 864e5))]; if (e && any(e)) n++; else if (i > 0) break; } return n; };
  const open = on => { CARD.hidden = !on; LINE.setAttribute('aria-expanded', String(on)); if (on) { draw7(); track('Opened your week', { streak: streak() }); } };
  function draw7() {
    const ds = days(), st = streak(), L = 'MTWTFSS', played = ds.filter(x => x.e.p), best = Math.max(0, ...ds.map(x => x.e.s || 0));
    const nO = ds.reduce((a, x) => a + (x.e.o || 0), 0), cooked = ds.filter(x => x.e.c), nC = ds.reduce((a, x) => a + (x.e.c || 0), 0);
    const row = (lab, f) => `<div class="wkr"><span class="wkl">${lab}</span>${ds.map(x => `<i class="${f(x.e) ? 'on' : ''}${x.k === today ? ' now' : ''}" title="${x.dt.toLocaleDateString('en-US', { weekday: 'long' })}"></i>`).join('')}</div>`;
    const gameOpen = !(W[today] && W[today].s);
    CARD.innerHTML = `<div class="wkh"><p id="wkt">Your week</p>${st > 1 ? `<span class="wks">${st} day streak</span>` : ''}<button type="button" class="mkx" data-wk="close" aria-label="Close"><svg class="i" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>`
      + `<div class="wkg"><div class="wkr wkdl"><span class="wkl"></span>${ds.map(x => `<b>${L[(x.dt.getDay() + 6) % 7]}</b>`).join('')}</div>${row('Played', e => e.p)}${row('Opened', e => e.o)}${row('Cooked', e => e.c)}</div>`
      + (gameOpen ? `<div class="wkplay"><span>${W[today] && W[today].p ? 'Finish today\'s game' : 'Today\'s game is still open'}</span><button type="button" class="btn ink" data-wk="play">Play</button></div>` : '')
      + `<p class="wksum">This week: ${played.length} ${played.length === 1 ? 'game' : 'games'}${best ? `, best <b>${NUM.format(best)}</b>` : ''} · ${nO} ${nO === 1 ? 'dish' : 'dishes'} opened · ${nC} cooked${cooked.length && cooked[cooked.length - 1].e.cn ? ` (${esc(cooked[cooked.length - 1].e.cn)})` : ''}</p>`;
  }
  window.wkSync = () => {
    const ds = days(), active = ds.filter(x => any(x.e)).length;
    const others = mobile() ? [...LINE.parentElement.children].filter(el => el !== LINE && !el.hidden && getComputedStyle(el).display !== 'none').length : 0; // a phone keeps to three lines under the wordmark
    const on = WEEK_ON && active >= 2 && others < 3 && booted && VIEW === 'plate' && S.mode === 'world' && !INTRO && !tourOn && !window.HEAT_MODE;
    if (on) LINE.innerHTML = `<em>Your week</em><span class="wkd" aria-hidden="true">${ds.map(x => `<i class="${any(x.e) ? 'on' : ''}${x.k === today ? ' now' : ''}"></i>`).join('')}</span><span class="vh">${active} of the last 7 days</span>`;
    if (LINE.hidden !== !on) LINE.hidden = !on;
    document.body.classList.toggle('wkon', on);
    if (!on && !CARD.hidden) open(false);
  };
  LINE.onclick = () => open(CARD.hidden);
  CARD.addEventListener('click', e => { const b = e.target.closest('[data-wk]'); if (!b) return; if (b.dataset.wk === 'play') { track('Opened daily game', { via: 'week' }); location.href = 'play/'; } else open(false); });
  document.addEventListener('pointerdown', e => { if (!CARD.hidden && !e.target.closest('#wkcard,#wkline')) open(false); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !CARD.hidden) { open(false); LINE.focus(); } });
  wkSync();
}
/* end v67 */
document.getElementById('boot').remove();
/* v55: data-more.json lands: titles and notes go onto the recipes (same order as Rc; your own pasted ones keep theirs),
   comparisons and Worth it fill in, and an open dish or recipe panel is drawn again where it was scrolled to */
MORE_P.then(m => {
  if (!m) return;
  for (let i = 0; i < MINE0 && i < m.t.length; i++) { recipes[i].title = m.t[i]; recipes[i].note = m.n[i]; }
  if (m.g) for (let i = 0; i < dishes.length && i < m.g.length; i++) if (!dishes[i].gloss) dishes[i].gloss = m.g[i]; // v71: glosses and histories moved here from the core
  if (m.H && !histIn) { applyHist(m.H); histIn = true; if (treeWant && S.mode === 'dish' && S.dish === treeWant && hasTree(treeWant)) { treeOn = treeWant; writeHash('replace'); syncTree(); } }
  treeWant = null;
  Object.assign(CMP, m.X || {}); Object.assign(WORTH, m.W || {});
  const typing = [...P.querySelectorAll('input,textarea')].some(x => x.value && x.type !== 'hidden') || (P.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)); // never redraw under someone typing
  if (S.mode !== 'world' && !QUIZ && !typing) { const st = P.scrollTop; renderPanel(); P.scrollTop = st; }
}).catch(() => {});
/* v75: behind a dish page, and since v80 a cook page. The camera starts exactly where the page's picture of the plate is, the page
   fades the picture away, and (v80) the camera flies from the whole plate down to the dish, or to the cook's lit dishes.
   Zooming and dragging leave the page's sheet open; picking another place, or any button but the zoom ones, hands over to the app's own sheet (leavePage). */
if (PAGE) {
  placeSearch(); applyInsets(); resize(); lastInset = insetBottom;
  let touched = false; for (const ev of ['wheel', 'pointerdown', 'keydown']) addEventListener(ev, () => { touched = true; }, { capture: true, once: true, passive: true });
  camTo(arriving ? pageView() : targetFor());
  document.addEventListener('click', e => { if (behind && e.target.closest('button,a,input') && !e.target.closest('.zoom,.pkey,.ckey')) leavePage('button'); }, true);
  const land = () => { if (arriving) { arriving = false; fly(); threadsStart(lastFlyMs); } }; // the map was taken over before the flight
  PAGE.go = id => { const x = dishById.get(id); if (x) goDish(x); };
  PAGE.close = () => { leavePage('close'); panelShut = true; syncPanel(); land(); };
  PAGE.open = () => { leavePage('sheet'); setSnap(0); land(); };
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.documentElement.classList.remove('unseen'); PAGE.ready();
    const hint = () => { if (behind && !touched) showCoach(); };
    if (!arriving) return setTimeout(hint, 600); // reduced motion, or already touched
    setTimeout(() => { if (!arriving) return; flyInNow('Flew in from page'); setTimeout(hint, lastFlyMs + 250); }, 550); // a beat on the whole plate, then down
  }));
}
{ const e = performance.getEntriesByType('resource').find(r => /\/data(-core)?\.json$/.test(r.name)); track('Map ready', { ms: Math.round(performance.now()), data_ms: e ? Math.round(e.duration) : null, data_kb: e && e.transferSize ? Math.round(e.transferSize / 1024) : null, view: VIEW, from_link: !!arrive, dish_page: !!PAGE }); } // load health
if (!PAGE) setTimeout(showCoach, 1200);
dykArm();
})().catch(e => bootFail(e.message || String(e)));
