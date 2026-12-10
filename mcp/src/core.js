// Recipedia MCP server core. Pure ES module, no dependencies, standard Request/Response only,
// so the same file runs on Cloudflare Workers, Supabase Edge Functions (Deno) and Node 22.
//
//   import * as data from './index-data.js';           // made by mcp/build_index.py
//   const app = createRecipedia(data);
//   const response = await app.handleRequest(request, { clientKey: ip });

const VERSION = '1.0.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const HEAT = ['Mild', 'Warm', 'Hot', 'Fiery'];
const RICH = ['Light', 'Some richness', 'Rich', 'Heavy'];
const EFFORT = ['Weeknight', 'Some time', 'A project'];
const HEAT_WORDS = ['mild', 'warm', 'hot', 'fiery'];
const EFFORT_WORDS = ['weeknight', 'some time', 'project'];
const MEATLESS = new Set(['veg', 'egg', 'cheese', 'legume', 'tofu']);
const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'with', 'in', 'from', 'for', 'to', 'dish', 'dishes', 'recipe', 'recipes', 'food', 'something', 'like', 'style']);
const REGION_ALIASES = {
  'west africa': ['nigerian', 'westafrican'], 'western africa': ['nigerian', 'westafrican'],
  'east africa': ['ethiopian', 'eastafrican'], 'eastern africa': ['ethiopian', 'eastafrican'],
  'north africa': ['northafrican', 'egyptian'], 'southern africa': ['southafrican'], 'south africa': ['southafrican'],
  'central africa': ['centralafrican'], 'africa': ['ssa', 'northafrican', 'egyptian'],
  'latin america': ['latam'], 'south america': ['colombian', 'peruvian', 'brazilian', 'argentine', 'chilean'],
  'caribbean': ['caribbean', 'cuban', 'puertorican'], 'middle east': ['mena'], 'middle eastern': ['mena'],
  'asia': ['sa', 'ea', 'sea'], 'south asia': ['sa'], 'southeast asia': ['sea'], 'south east asia': ['sea'], 'east asia': ['ea'],
  'europe': ['eu'], 'mediterranean': ['italian', 'greek', 'spanish', 'levantine', 'turkish', 'northafrican', 'french', 'portuguese'],
  'scandinavian': ['nordic'], 'uk': ['british', 'irish'], 'usa': ['american'], 'us': ['american'], 'america': ['american'],
  'south indian': ['indian'], 'north indian': ['indian'], 'cantonese': ['chinese'], 'sichuan': ['chinese'], 'szechuan': ['chinese'],
  'tex mex': ['american', 'mexican'], 'cajun': ['american'], 'creole': ['american'], 'pacific': ['oce'], 'polynesian': ['hawaiian'],
};

const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const popcount = x => { x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
const clampInt = (v, lo, hi, dflt) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt; };

export function createRecipedia({ CORE, SHARDS, SHARD }, opts = {}) {
  const t0 = Date.now();
  const c = JSON.parse(CORE);
  const N = c.dishes.length;
  const site = opts.site || c.site || 'https://tryrecipedia.com/';
  const R = c.regions, K = c.courses, CU = c.cuisines, FA = c.families, V = c.vocab, DR = c.dishes;

  // ---- lookups
  const idIndex = new Map(), nameIndex = new Map();
  DR.forEach((r, i) => {
    idIndex.set(r[0], i);
    const n = c.search[i][0]; const prev = nameIndex.get(n);
    if (prev === undefined || DR[prev][5] < r[5]) nameIndex.set(n, i);
  });
  const adj = new Map();
  for (const [a, b, why, kind] of c.links) {
    const k = kind || 'shares';
    (adj.get(a) || adj.set(a, []).get(a)).push({ to: b, why, kind: k });
    (adj.get(b) || adj.set(b, []).get(b)).push({ to: a, why, kind: k });
  }
  const hist = new Map(), kids = new Map();
  for (const h of c.hist || []) {
    hist.set(h[0], { year: h[1], when: h[2], conf: ['high', 'medium', 'low'][h[3]] || 'low', parents: h[4], story: h[5] });
    for (const p of h[4]) (kids.get(p) || kids.set(p, []).get(p)).push(h[0]);
  }

  // ---- search text, vegetarian flag, profile bitmasks (built once at start-up)
  const nameN = new Array(N), hay = new Array(N), veg = new Uint8Array(N);
  const W = 7, masks = new Int32Array(N * W), heat = new Int8Array(N).fill(-1), rich = new Int8Array(N), eff = new Int8Array(N), form = new Int16Array(N).fill(-1);
  const baseIx = Object.fromEntries(V.base.map((w, i) => [w, i]));
  const vn = a => a.map(w => w.replace(/-/g, ' ')), formN = vn(V.form), baseN = vn(V.base), protN = vn(V.protein), flavN = vn(V.flavor), techN = vn(V.technique);
  const meatless = V.protein.map(w => MEATLESS.has(w)), noVeg0 = baseIx['fish-sauce'], noVeg1 = baseIx['shrimp-paste'];
  const cuN = CU.map(x => norm(x[1]) + ' ' + norm(R[x[2]][1])), faN = FA.map(x => norm(x[1]));
  for (let i = 0; i < N; i++) {
    const r = DR[i], p = r[10];
    nameN[i] = c.search[i][0];
    let extra = '';
    if (p) {
      const [f, b, pr, fl, te, h, ri, ef] = p;
      form[i] = f; heat[i] = h; rich[i] = ri; eff[i] = ef;
      const o = i * W;
      for (const x of b) masks[o + (x >> 5)] |= 1 << (x & 31);
      for (const x of pr) masks[o + 3] |= 1 << x;
      for (const x of fl) masks[o + 4] |= 1 << x;
      for (const x of te) masks[o + 5 + (x >> 5)] |= 1 << (x & 31);
      let v = 1; for (const x of pr) if (!meatless[x]) { v = 0; break; }
      if (v) for (const x of b) if (x === noVeg0 || x === noVeg1) { v = 0; break; }
      veg[i] = v;
      extra = ' ' + formN[f];
      for (const x of b) extra += ' ' + baseN[x];
      for (const x of pr) extra += ' ' + protN[x];
      for (const x of fl) extra += ' ' + flavN[x];
      for (const x of te) extra += ' ' + techN[x];
    }
    hay[i] = c.search[i][1] + ' ' + cuN[r[2]] + ' ' + faN[r[4]] + extra;
  }
  const initMs = Date.now() - t0;

  // ---- recipe shards (parsed on demand)
  const shardCache = new Map();
  const recipesOf = i => {
    const s = Math.floor(i / SHARD);
    let m = shardCache.get(s);
    if (!m) shardCache.set(s, m = JSON.parse(SHARDS[s]));
    return m[i] || [];
  };

  // ---- helpers
  const link = i => `${site}?source=mcp#d-${DR[i][0]}`;
  const cuisineOf = i => CU[DR[i][2]];
  const regionOf = i => R[cuisineOf(i)[2]];
  const hasRecipe = i => DR[i][11] > 0;
  const shortCard = i => {
    const r = DR[i];
    const o = {
      id: r[0], name: r[1], cuisine: CU[r[2]][1], region: R[CU[r[2]][2]][1], course: K[r[3]][1], family: FA[r[4]][1],
      summary: r[6], popularity: r[5], recipes: r[11], url: link(i),
    };
    if (r[7]) o.style = r[7];
    if (r[10]) {
      o.heat = HEAT[r[10][5]]; o.richness = RICH[r[10][6]]; o.effort = EFFORT[r[10][7] - 1];
      o.flavors = r[10][3].map(x => V.flavor[x]);
      o.vegetarian = !!veg[i];
    }
    return o;
  };
  const recipeObjs = (i, max) => recipesOf(i).slice(0, max).map(([title, cook, source, url, note]) => ({ title, cook, site: source, url, note }));
  const cardLine = (o, n) => `${n ? n + '. ' : '- '}${o.name} (${o.cuisine}, ${o.course})${o.summary ? ': ' + o.summary : ''}${o.heat ? `. Heat: ${o.heat}; richness: ${o.richness}; effort: ${o.effort}` : ''}${o.vegetarian ? '; vegetarian' : ''}. ${o.recipes} recipe${o.recipes === 1 ? '' : 's'}. ${o.url}`;
  const recipeLines = (list) => list.map(r => `    * ${r.title} by ${r.cook}${r.cook === r.site ? '' : ` (${r.site})`}: ${r.url}${r.note ? ' - ' + r.note : ''}`).join('\n');

  const cuisineSet = text => {
    const q = norm(text); if (!q) return null;
    const out = new Set();
    const addRegion = ri => CU.forEach((cu, i) => { if (cu[2] === ri) out.add(i); });
    const tryKey = key => {
      const ri = R.findIndex(r => r[0] === key);
      if (ri >= 0) { addRegion(ri); return true; }
      const ci = CU.findIndex(cu => cu[0] === key); if (ci >= 0) { out.add(ci); return true; } return false;
    };
    if (REGION_ALIASES[q]) { REGION_ALIASES[q].forEach(tryKey); return out; }
    CU.forEach((cu, i) => { const n = norm(cu[1]); if (cu[0] === q.replace(/ /g, '') || n === q || n.split(' ').includes(q) || (q.length > 3 && n.includes(q))) out.add(i); });
    R.forEach((r, i) => { const n = norm(r[1]); if (n === q || (q.length > 3 && n.includes(q))) addRegion(i); });
    return out;
  };
  const courseIdx = text => { const q = norm(text); if (!q) return -1; return K.findIndex(k => k[0] === q || norm(k[1]) === q || norm(k[1]).split(' ')[0] === q.split(' ')[0] || (q.length > 3 && norm(k[1]).includes(q))); };
  const heatIdx = (v) => { if (v == null || v === '') return null; const n = typeof v === 'number' ? v : HEAT_WORDS.indexOf(norm(v)); return n >= 0 && n <= 3 ? n : null; };
  const effortIdx = (v) => { if (v == null || v === '') return null; const q = norm(v); const n = q.startsWith('week') || q === 'quick' || q === 'easy' ? 1 : q.startsWith('some') ? 2 : q.startsWith('proj') || q.startsWith('a proj') ? 3 : null; return n; };

  class ArgError extends Error {}
  // one predicate for search, surprise and similar
  function makeFilter(a, { forceRecipe } = {}) {
    const conds = [];
    if (a.cuisine) {
      const set = cuisineSet(a.cuisine);
      if (!set || !set.size) throw new ArgError(`Unknown cuisine or region "${a.cuisine}". Valid cuisines: ${CU.map(x => x[1]).join(', ')}. Valid regions: ${R.map(x => x[1]).join(', ')}.`);
      conds.push(i => set.has(DR[i][2]));
    }
    if (a.course) {
      const ki = courseIdx(a.course);
      if (ki < 0) throw new ArgError(`Unknown course "${a.course}". Valid courses: ${K.map(x => x[1]).join('; ')}.`);
      conds.push(i => DR[i][3] === ki);
    }
    if (a.vegetarian === true) conds.push(i => veg[i] === 1);
    const hmin = heatIdx(a.min_heat), hmax = heatIdx(a.max_heat);
    if (a.min_heat != null && hmin === null) throw new ArgError(`min_heat must be one of ${HEAT_WORDS.join(', ')}.`);
    if (a.max_heat != null && hmax === null) throw new ArgError(`max_heat must be one of ${HEAT_WORDS.join(', ')}.`);
    if (hmin !== null) conds.push(i => heat[i] >= hmin);
    if (hmax !== null) conds.push(i => heat[i] >= 0 && heat[i] <= hmax);
    const emax = effortIdx(a.max_effort);
    if (a.max_effort != null && emax === null) throw new ArgError(`max_effort must be one of ${EFFORT_WORDS.join(', ')}.`);
    if (emax !== null) conds.push(i => eff[i] > 0 && eff[i] <= emax);
    if (forceRecipe || a.only_with_recipes !== false) conds.push(hasRecipe);
    return i => { for (const f of conds) if (!f(i)) return false; return true; };
  }

  function tokens(q) {
    return norm(q).split(' ').filter(t => t && !STOP.has(t)).map(t => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
  }
  const hasWord = (s, t) => s === t || s.startsWith(t + ' ') || s.endsWith(' ' + t) || s.includes(' ' + t + ' ');

  function searchIdx(query, pred, limit) {
    const toks = tokens(query), nt = toks.length;
    const exact = nameIndex.get(norm(query));
    const scored = [];
    for (let i = 0; i < N; i++) {
      // cheap native substring pass first; the closer look and the filters only run on survivors
      let miss = 0;
      const h = hay[i];
      for (let k = 0; k < nt; k++) if (!h.includes(toks[k])) miss++;
      if (miss && !(nt > 2 && miss === 1)) continue;
      if (!pred(i)) continue;
      let s = miss ? -2 : 0;
      const nm = nameN[i];
      for (let k = 0; k < nt; k++) {
        const t = toks[k];
        if (hasWord(nm, t)) s += nm === t ? 8 : 4;
        else if (nm.includes(t)) s += 2.5;
        else if (hasWord(h, t)) s += 1.5;
        else if (h.includes(t)) s += 0.8;
      }
      if (!nt) s = 1;
      if (i === exact) s += 10;
      scored.push([s * 20 + DR[i][5] / 5, i]);
    }
    scored.sort((x, y) => y[0] - x[0]);
    return scored.slice(0, limit).map(x => x[1]);
  }

  function resolveDish(ref) {
    const q = String(ref == null ? '' : ref).trim();
    if (!q) throw new ArgError('Give a dish id or name.');
    if (idIndex.has(q)) return { i: idIndex.get(q) };
    const ex = nameIndex.get(norm(q)); if (ex !== undefined) return { i: ex };
    const hits = searchIdx(q, () => true, 5);
    if (!hits.length) throw new ArgError(`No dish found for "${q}". Try search_dishes first.`);
    return { i: hits[0], guessed: true, others: hits.slice(1, 4).map(h => DR[h][1]) };
  }

  // ---- similarity
  const jac = (i, j, o, n) => { let a = 0, u = 0; for (let k = 0; k < n; k++) { const x = masks[i * W + o + k], y = masks[j * W + o + k]; a += popcount(x & y); u += popcount(x | y); } return u ? a / u : 0; };
  const shared = (i, j, key) => { const A = DR[i][10], B = DR[j][10]; if (!A || !B) return []; return A[key].filter(x => B[key].includes(x)); };
  function similarity(i, j) {
    if (heat[i] < 0 || heat[j] < 0) return 0;
    return (1.5 * (form[i] === form[j] ? 1 : 0) + jac(i, j, 0, 3) + jac(i, j, 3, 1) + jac(i, j, 4, 1) + 0.5 * jac(i, j, 5, 2)
      + (1 - Math.abs(heat[i] - heat[j]) / 3) + 0.7 * (1 - Math.abs(rich[i] - rich[j]) / 3) + 0.4 * (1 - Math.abs(eff[i] - eff[j]) / 2)) / 6.1;
  }

  // ---- today's dish: same algorithm as docs/uat/index.html (TODAY)
  const todayPool = (() => {
    const sidesIdx = K.findIndex(k => k[0] === 'sides');
    const ids = []; for (let i = 0; i < N; i++) if (hasRecipe(i) && DR[i][5] >= 60 && DR[i][3] !== sidesIdx) ids.push(i);
    return ids.sort((a, b) => DR[a][0] < DR[b][0] ? -1 : DR[a][0] > DR[b][0] ? 1 : 0);
  })();
  function todayFor(y, m, d) { // m is 1-12
    const day = Math.round(Date.UTC(y, m - 1, d) / 864e5);
    const gcd = (a, b) => b ? gcd(b, a % b) : a; let step = 7919; while (gcd(step, todayPool.length) !== 1) step += 2;
    return todayPool[(day * step) % todayPool.length];
  }
  function dateParts(a) {
    if (a.date) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a.date)); if (!m) throw new ArgError('date must look like 2026-12-10.'); return [+m[1], +m[2], +m[3]]; }
    const now = new Date();
    if (a.timezone) {
      try {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: String(a.timezone), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(x => [x.type, x.value]));
        return [+p.year, +p.month, +p.day];
      } catch (e) { throw new ArgError(`Unknown timezone "${a.timezone}". Use an IANA name like America/Chicago.`); }
    }
    return [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()];
  }

  // ---- tools
  const filterProps = {
    cuisine: { type: 'string', description: 'A cuisine ("Thai", "Nigerian") or a region ("West Africa", "Southeast Asia", "Latin America").' },
    course: { type: 'string', description: 'Course: Mains, Street food & handhelds, Rice, noodles & pasta, Soups & salads, Vegetables & sides, Breads & breakfast, Desserts & sweets.' },
    vegetarian: { type: 'boolean', description: 'True for dishes with no meat, fish or shrimp/fish sauce (eggs and dairy allowed). Taken from the dish profile; check the recipe for details.' },
    min_heat: { type: 'string', enum: HEAT_WORDS, description: 'At least this hot.' },
    max_heat: { type: 'string', enum: HEAT_WORDS, description: 'No hotter than this. "mild" means no chili heat.' },
    max_effort: { type: 'string', enum: EFFORT_WORDS, description: 'weeknight = quick and simple; some time; project = a big cook.' },
  };
  const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
  const tools = [
    {
      name: 'search_dishes', title: 'Search dishes',
      description: 'Search Recipedia, a map of 11,500 dishes from 66 world cuisines with flavor profiles and links to recipes by named cooks. Call this when someone wants to find a dish or idea to cook by name, ingredient, cuisine or region ("lamb stew", "a vegetarian dish from West Africa", "quick weeknight noodles"). Returns ranked dishes with a one-line summary, heat/richness/effort and a tryrecipedia.com link. Use get_dish for recipes.',
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Dish name, ingredient or idea, e.g. "peanut stew", "smoky chickpea". Optional if you filter.' }, ...filterProps, only_with_recipes: { type: 'boolean', description: 'Default true: only dishes that have at least one recipe link. Set false to include unlinked dishes.' }, limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Default 8.' } }, additionalProperties: false },
      annotations: { ...ro, title: 'Search dishes' },
      run(a) {
        if (!a.query && !a.cuisine && !a.course) throw new ArgError('Give a query or at least a cuisine or course.');
        const limit = clampInt(a.limit, 1, 20, 8);
        // words that mean a filter rather than a dish name
        let q = a.query || ''; const fa = { ...a };
        if (/\b(vegetarian|veggie|meatless|vegan)\b/i.test(q)) { fa.vegetarian = true; q = q.replace(/\b(vegetarian|veggie|meatless|vegan)\b/gi, ' '); }
        if (/\b(quick|easy|weeknight)\b/i.test(q) && fa.max_effort == null) { fa.max_effort = 'weeknight'; q = q.replace(/\b(quick|easy|weeknight)\b/gi, ' '); }
        const pred = makeFilter(fa);
        const hits = searchIdx(q, pred, limit);
        const dishes = hits.map(shortCard);
        const text = dishes.length ? `${dishes.length} dish${dishes.length === 1 ? '' : 'es'} from Recipedia:\n${dishes.map((o, k) => cardLine(o, k + 1)).join('\n')}\nCall get_dish for recipes and related dishes.` : 'No Recipedia dishes matched. Try fewer words, a different cuisine, or only_with_recipes=false.';
        return { text, data: { dishes } };
      },
    },
    {
      name: 'get_dish', title: 'Get a dish with recipes',
      description: 'Full Recipedia entry for one dish: description, cuisine, region, family, flavor profile (heat, richness, effort, flavors, ingredients, techniques), history if known, related dishes, and recipe links with the cook and site. Call this after search_dishes or similar_dishes when the person picks a dish or asks how to cook it. Always credit each cook and site and give the recipe link; Recipedia links to the original recipes and does not copy them.',
      inputSchema: { type: 'object', properties: { dish: { type: 'string', description: 'Dish id (from other results) or name, e.g. "jollof-rice" or "Jollof rice".' }, max_recipes: { type: 'integer', minimum: 1, maximum: 8, description: 'Default 5.' } }, required: ['dish'], additionalProperties: false },
      annotations: { ...ro, title: 'Get a dish with recipes' },
      run(a) {
        const { i, guessed, others } = resolveDish(a.dish);
        const o = shortCard(i), r = DR[i], p = r[10];
        if (r[8]) o.group = r[8];
        const also = r[9].map(x => CU[x][1]); if (also.length) o.also_cooked_in = also;
        if (p) o.profile = { form: V.form[p[0]], base: p[1].map(x => V.base[x]), protein: p[2].map(x => V.protein[x]), flavor: p[3].map(x => V.flavor[x]), technique: p[4].map(x => V.technique[x]) };
        const h = hist.get(i);
        if (h) o.history = { when: h.when, year: h.year, confidence: h.conf, story: h.story, came_from: h.parents.map(x => ({ id: DR[x][0], name: DR[x][1], url: link(x) })), led_to: (kids.get(i) || []).slice(0, 8).map(x => ({ id: DR[x][0], name: DR[x][1], url: link(x) })) };
        o.related = (adj.get(i) || []).slice(0, 12).map(l => ({ id: DR[l.to][0], name: DR[l.to][1], cuisine: cuisineOf(l.to)[1], relation: l.kind, why: l.why, url: link(l.to) }));
        o.recipe_links = recipeObjs(i, clampInt(a.max_recipes, 1, 8, 5));
        o.credit = 'Recipes belong to the cooks and sites named. Credit them and link to the original page.';
        let t = `${o.name} (${o.cuisine}, ${o.region}; ${o.course}, ${o.family})${guessed ? ` [matched from "${a.dish}"; other possibilities: ${others.join(', ') || 'none'}]` : ''}\n${o.summary}${o.style ? ' Style: ' + o.style + '.' : ''}`;
        if (o.heat) t += `\nProfile: heat ${o.heat}, richness ${o.richness}, effort ${o.effort}; flavors ${o.flavors.join(', ') || 'n/a'}; ingredients ${[...o.profile.protein, ...o.profile.base].join(', ')}; techniques ${o.profile.technique.join(', ') || 'n/a'}${o.vegetarian ? '; vegetarian' : ''}.`;
        if (also.length) t += `\nAlso cooked in: ${also.join(', ')}.`;
        if (o.history) t += `\nHistory (${o.history.confidence} confidence, ${o.history.when}): ${o.history.story}${o.history.came_from.length ? ' Came from: ' + o.history.came_from.map(x => x.name).join(', ') + '.' : ''}${o.history.led_to.length ? ' Led to: ' + o.history.led_to.map(x => x.name).join(', ') + '.' : ''}`;
        if (o.related.length) t += `\nRelated: ${o.related.map(x => `${x.name} (${x.cuisine}; ${x.relation}: ${x.why})`).join('; ')}.`;
        t += o.recipe_links.length ? `\nRecipes (credit the cook and site, link to the original):\n${recipeLines(o.recipe_links)}` : '\nNo recipe links yet for this dish.';
        t += `\nOn the plate: ${o.url}`;
        return { text: t, data: o };
      },
    },
    {
      name: 'similar_dishes', title: 'Similar dishes by flavor',
      description: 'Find dishes with a similar flavor profile (form, ingredients, flavors, techniques, heat, richness, effort) plus Recipedia\'s own related-dish links. Call this for "something like my chili", "what else tastes like this" or "a new dish in the same spirit". scope controls the jump: same_cuisine for close cousins, other_cuisines for a leap to a different cuisine with a similar taste, anywhere for the best matches overall.',
      inputSchema: { type: 'object', properties: { dish: { type: 'string', description: 'Dish id or name to start from, e.g. "chili con carne".' }, scope: { type: 'string', enum: ['same_cuisine', 'other_cuisines', 'anywhere'], description: 'Default anywhere.' }, ...filterProps, only_with_recipes: { type: 'boolean', description: 'Default true.' }, limit: { type: 'integer', minimum: 1, maximum: 15, description: 'Default 8.' } }, required: ['dish'], additionalProperties: false },
      annotations: { ...ro, title: 'Similar dishes by flavor' },
      run(a) {
        const { i, guessed } = resolveDish(a.dish);
        const scope = a.scope || 'anywhere';
        if (!['same_cuisine', 'other_cuisines', 'anywhere'].includes(scope)) throw new ArgError('scope must be same_cuisine, other_cuisines or anywhere.');
        const limit = clampInt(a.limit, 1, 15, 8);
        const pred = makeFilter(a);
        const links = new Map((adj.get(i) || []).map(l => [l.to, l]));
        const cu = DR[i][2], res = [], pre = [], bucket = new Int32Array(121), cand = [];
        const hi = heat[i], ri = rich[i], ei = eff[i], fi = form[i], o = i * W;
        for (let j = 0; j < N; j++) {
          if (j === i || heat[j] < 0 || !pred(j)) continue;
          if (scope !== 'anywhere' && (scope === 'same_cuisine') !== (DR[j][2] === cu)) continue;
          // stage 1: a cheap score on form, protein, flavors and heat; the full measure runs on the best few hundred
          const q = j * W, pu = popcount(masks[o + 3] | masks[q + 3]), fu = popcount(masks[o + 4] | masks[q + 4]);
          const s1 = (fi === form[j] ? 1.5 : 0) + (pu ? popcount(masks[o + 3] & masks[q + 3]) / pu : 0) + (fu ? popcount(masks[o + 4] & masks[q + 4]) / fu : 0) + 1 - Math.abs(hi - heat[j]) / 3;
          const b = Math.min(120, Math.floor((s1 + (links.has(j) ? 3 : 0)) * 20)); bucket[b]++; cand.push(j); pre.push(b);
        }
        // keep the best ~250 by stage-1 score (counting buckets, no sort of thousands)
        let cut = 120, kept = 0; while (cut > 0 && kept + bucket[cut] < 250) kept += bucket[cut--];
        for (let k = 0; k < cand.length; k++) {
          if (pre[k] < cut) continue;
          const j = cand[k], l = links.get(j);
          const s = similarity(i, j) + (l && l.kind !== 'pairs' ? 0.1 : 0) + DR[j][5] / 5000;
          if (s < 0.3 && !l) continue;
          res.push([s, j]);
        }
        res.sort((x, y) => y[0] - x[0]);
        const dishes = res.slice(0, limit).map(([s, j]) => {
          const o = shortCard(j); o.match = Math.round(Math.min(1, s) * 100);
          const sf = shared(i, j, 3).map(x => V.flavor[x]), sb = shared(i, j, 1).map(x => V.base[x]);
          const why = []; if (sf.length) why.push('both ' + sf.slice(0, 3).join(', ')); if (sb.length) why.push('shared ' + sb.slice(0, 3).join(', '));
          if (form[i] === form[j]) why.push('same kind of dish (' + V.form[form[i]] + ')');
          const l = links.get(j); if (l) why.push(`Recipedia ${l.kind}: ${l.why}`);
          o.why = why.join('; '); return o;
        });
        const from = shortCard(i);
        const text = `Dishes similar to ${from.name} (${from.cuisine}${from.heat ? '; heat ' + from.heat + ', ' + from.richness.toLowerCase() : ''})${guessed ? ` [matched from "${a.dish}"]` : ''}, scope ${scope.replace('_', ' ')}:\n${dishes.map((o, k) => cardLine(o, k + 1) + `\n    why: ${o.why}`).join('\n') || 'None found with these filters.'}\nCall get_dish for recipes.`;
        return { text, data: { from: { id: from.id, name: from.name, cuisine: from.cuisine, url: from.url }, scope, dishes } };
      },
    },
    {
      name: 'surprise_me', title: 'Surprise me',
      description: 'Pick a random well-liked dish that has recipes, to answer "I don\'t know what to cook" or "surprise me". Optionally narrow by cuisine/region, course, vegetarian, heat or effort. Weighted toward popular dishes like the Recipedia site\'s Surprise me button. Returns the dish with up to 3 recipe links; credit the cooks.',
      inputSchema: { type: 'object', properties: { ...filterProps, exclude: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'Dish ids already suggested, to avoid repeats when asking again.' } }, additionalProperties: false },
      annotations: { ...ro, idempotentHint: false, title: 'Surprise me' },
      run(a) {
        const pred = makeFilter(a, { forceRecipe: true });
        const ex = new Set((Array.isArray(a.exclude) ? a.exclude : []).map(x => idIndex.get(x)).filter(x => x !== undefined));
        const pool = []; let tot = 0;
        for (let i = 0; i < N; i++) if (!ex.has(i) && pred(i)) { const w = Math.sqrt(DR[i][5] + 4); pool.push([i, w]); tot += w; }
        if (!pool.length) return { text: 'No dish matches those filters. Loosen one of them.', data: { dish: null } };
        let r = Math.random() * tot, k = 0;
        while (k < pool.length - 1 && (r -= pool[k][1]) > 0) k++;
        const i = pool[k][0], o = shortCard(i);
        o.recipe_links = recipeObjs(i, 3);
        return { text: `Surprise: ${cardLine(o)}\nRecipes (credit the cook and site):\n${recipeLines(o.recipe_links)}\n(${pool.length} dishes matched your filters. Call again for another.)`, data: { dish: o, matched: pool.length } };
      },
    },
    {
      name: 'todays_dish', title: "Today's dish",
      description: 'The Recipedia dish of the day: one well-known dish with recipes, the same for everyone on a given day and the same as on tryrecipedia.com. Call this for "what should I cook today", "dish of the day" or as a gentle default suggestion. The site uses each visitor\'s local date; pass timezone (for example America/Chicago) to match the person\'s day, otherwise UTC is used.',
      inputSchema: { type: 'object', properties: { timezone: { type: 'string', description: 'IANA timezone, e.g. "America/New_York". Default UTC.' }, date: { type: 'string', description: 'Optional YYYY-MM-DD to look up another day.' } }, additionalProperties: false },
      annotations: { ...ro, title: "Today's dish" },
      run(a) {
        const [y, m, d] = dateParts(a);
        const i = todayFor(y, m, d), o = shortCard(i);
        o.recipe_links = recipeObjs(i, 3);
        o.date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        return { text: `Today's dish (${o.date}): ${cardLine(o)}\nRecipes (credit the cook and site):\n${recipeLines(o.recipe_links)}`, data: { dish: o } };
      },
    },
  ];
  const toolMap = new Map(tools.map(t => [t.name, t]));
  const publicTools = tools.map(({ run, ...t }) => t);

  const instructions = `Recipedia (tryrecipedia.com) is a map of ${N.toLocaleString('en-US')} dishes from ${CU.length} world cuisines, each with a flavor profile (heat, richness, effort, flavors, ingredients), related dishes, some histories, and links to recipes by named cooks on their own sites. Use it when someone wants something new to cook, a dish like one they already love, or a way to explore a cuisine. Typical flow: search_dishes or similar_dishes or surprise_me or todays_dish, then get_dish for recipe links. Recipedia does not host recipes: always name the cook and the site and give the original recipe link, and share the tryrecipedia.com link so the person can explore the dish on the plate. Vegetarian and heat filters come from the dish profile, so tell people to check the recipe for their own dietary needs. Cuisines: ${CU.map(x => x[1]).join(', ')}.`;

  // ---- JSON-RPC
  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id == null ? null : id, error: { code, message } });
  async function rpc(msg) {
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg && msg.id, -32600, 'Invalid request');
    const { id, method } = msg, params = msg.params || {};
    const isNote = id === undefined;
    if (method.startsWith('notifications/')) return null;
    const ok = result => (isNote ? null : { jsonrpc: '2.0', id, result });
    switch (method) {
      case 'initialize': {
        const want = params.protocolVersion;
        return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[1], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'recipedia', title: 'Recipedia', version: VERSION, websiteUrl: site }, instructions });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: publicTools });
      case 'tools/call': {
        const tool = toolMap.get(params.name);
        if (!tool) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
        try {
          const out = tool.run(params.arguments && typeof params.arguments === 'object' ? params.arguments : {});
          return ok({ content: [{ type: 'text', text: out.text }], structuredContent: out.data, isError: false });
        } catch (e) {
          if (e instanceof ArgError) return ok({ content: [{ type: 'text', text: e.message }], isError: true });
          return ok({ content: [{ type: 'text', text: 'Recipedia hit an unexpected error. Please try again.' }], isError: true });
        }
      }
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      default: return isNote ? null : rpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  // ---- in-memory rate limit (per isolate / instance; see README for the platform-level options)
  const limit = opts.rateLimit === false ? null : { max: (opts.rateLimit && opts.rateLimit.max) || 60, windowMs: (opts.rateLimit && opts.rateLimit.windowMs) || 60000 };
  const buckets = new Map();
  function limited(key) {
    if (!limit || !key) return 0;
    const now = Date.now();
    if (buckets.size > 5000) for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k);
    let b = buckets.get(key);
    if (!b || b.reset < now) buckets.set(key, b = { n: 0, reset: now + limit.windowMs });
    return ++b.n > limit.max ? Math.ceil((b.reset - now) / 1000) : 0;
  }

  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, GET, OPTIONS', 'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id', 'access-control-expose-headers': 'mcp-session-id', 'access-control-max-age': '86400' };
  const json = (body, status = 200, extra = {}) => new Response(body == null ? null : JSON.stringify(body), { status, headers: { ...cors, ...(body == null ? {} : { 'content-type': 'application/json' }), ...extra } });

  async function handleRequest(request, ctx = {}) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const path = url.pathname.replace(/\/+$/, '');
    const isMcp = path === '' || path.endsWith('/mcp') || path.endsWith('/recipedia-mcp');
    if (method === 'GET' && !request.headers.get('accept')?.includes('text/event-stream') && (path === '' || path === '/health' || path.endsWith('/health'))) {
      return json({ name: 'recipedia', version: VERSION, mcp: 'POST /mcp (Streamable HTTP, stateless)', dishes: N, built: c.built, site });
    }
    if (!isMcp) return json({ error: 'Not found. The MCP endpoint is /mcp.' }, 404);
    if (method !== 'POST') return json({ error: 'This server is stateless: send JSON-RPC with POST.' }, 405, { allow: 'POST, OPTIONS' });
    const wait = limited(ctx.clientKey);
    if (wait) return json(rpcError(null, -32000, 'Too many requests. Please slow down.'), 429, { 'retry-after': String(wait) });
    let body;
    try { body = await request.json(); } catch (e) { return json(rpcError(null, -32700, 'Parse error'), 400); }
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return json(rpcError(null, -32600, 'Invalid batch'), 400);
      const out = (await Promise.all(body.map(rpc))).filter(Boolean);
      return out.length ? json(out) : json(null, 202);
    }
    const res = await rpc(body);
    return res ? json(res) : json(null, 202);
  }

  // Warm the hot paths at start-up so the first real request does not pay for lazy compilation.
  if (opts.warm !== false) {
    try { for (const w of [['search_dishes', { query: 'chicken stew' }], ['similar_dishes', { dish: DR[0][0], scope: 'other_cuisines' }], ['similar_dishes', { dish: DR[1][0] }], ['surprise_me', {}], ['todays_dish', {}], ['get_dish', { dish: DR[0][0] }]]) toolMap.get(w[0]).run(w[1]); shardCache.clear(); } catch (e) { /* warming is best effort */ }
  }
  const startMs = Date.now() - t0;

  return { handleRequest, rpc, tools: publicTools, instructions, stats: { dishes: N, initMs, startMs, todayPool: todayPool.length }, _internal: { todayFor, resolveDish } };
}
