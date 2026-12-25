"""Dish page intros: make worker batches, check a worker's output, merge it into data/source/dish-intros.csv.

  python3 pipeline/intros/tools.py batches [--size 50] [--limit N] [--with-recipe]   # work/intros/in/bNNN.json; --with-recipe leaves out dishes with no recipe
  python3 pipeline/intros/tools.py check bNNN                         # checks work/intros/out/bNNN.jsonl
  python3 pipeline/intros/tools.py merge                              # adds every checked batch to the CSV, then applies fix*.jsonl rewrites
  python3 pipeline/intros/tools.py global                             # 7-word runs repeated across dishes
  python3 pipeline/intros/tools.py sample N                           # N random merged intros, to read

Order: dishes with 2 or more recipes (the ones in the sitemap) by popularity, then the rest by popularity.
Dishes that already have an intro are left out of new batches. The brief is pipeline/intros/BRIEF.md.
"""
import csv, json, os, sys, glob, re, random, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'data', 'source')
WORK = os.path.join(ROOT, 'work', 'intros')
OUT_CSV = os.path.join(SRC, 'dish-intros.csv')
FIELDS = ['dish_id', 'dish', 'intro']

BANNED = ['perfect', 'amazing', 'delicious', 'delectable', 'mouthwatering', 'mouth-watering', 'irresistible',
          'iconic', 'beloved', 'ultimate', 'elevate', 'culinary', 'symphony', 'tapestry', 'journey', 'delight',
          'burst of flavor', 'bursting', 'game-changer', 'game changer', 'must-try', 'nestled', 'boasts',
          'indulgent', 'next level', 'next-level', 'restaurant-quality', 'heavenly', 'divine', 'scrumptious',
          'quintessential', 'testament', 'elevated', 'unforgettable', 'treasure', 'star of the show', 'beautifully']
HISTORY = [r'\b1\d{3}s?\b', r'\b20\d{2}s?\b', r'\bcentur', r'\binvent', r'\boriginat', r'\bdates? (back|from|to)\b',
           r'\bnamed (after|for)\b', r'\blegend', r'\bhistor', r'\bancient', r'\bcreated by\b', r'\bfirst (made|served|appeared|recorded|cooked|created)\b',
           r'\bmonks?\b', r'\bemperor', r'\bdynasty\b', r'\bcolonial', r'\bimmigrant', r'\bbrought (to|by|over)\b',
           r'\bstory goes\b', r'\bsaid to (be|have)\b', r'\bin the (19|18|17|16)']
RECIPE = [r'\b\d+\s*(cups?|tbsp|tsp|tablespoons?|teaspoons?|grams?|g|kg|ml|oz|ounces?|pounds?|lbs?|minutes?|mins?|hours?|hrs?|degrees?)\b',
          r'°', r'\b\d+\s*(f|c)\b', r'\bstep \d', r'\brecipe\b', r'\bchef\b', r'\bblog']
DASHES = ['—', '–', ' - ', '--']


def rd(name):
    return list(csv.DictReader(open(os.path.join(SRC, name), encoding='utf-8')))


def existing():
    if not os.path.exists(OUT_CSV):
        return {}
    return {r['dish_id']: r for r in csv.DictReader(open(OUT_CSV, encoding='utf-8'))}


def tables():
    D = {r['dish_id']: r for r in rd('dishes.csv')}
    cu = {r['cuisine_id']: r for r in rd('cuisines.csv')}
    rg = {r['region_id']: r['name'] for r in rd('regions.csv')}
    fa = {r['family_id']: r['name'] for r in rd('families.csv')}
    prof = {r['dish_id']: r for r in rd('flavor-profiles.csv')}
    rec = collections.defaultdict(list)
    for r in rd('recipes.csv'):
        rec[r['dish_id']].append(r)
    links = collections.defaultdict(list)
    for r in rd('dish-links.csv'):
        links[r['dish_a_id']].append((r['dish_b'], r['kind'], r['why']))
        links[r['dish_b_id']].append((r['dish_a'], r['kind'], r['why']))
    return D, cu, rg, fa, prof, rec, links


def order(D, rec):
    two = [d for d in D.values() if len(rec.get(d['dish_id'], [])) >= 2]
    rest = [d for d in D.values() if len(rec.get(d['dish_id'], [])) < 2]
    k = lambda d: (-int(d['popularity_1_100']), d['dish_id'])
    return sorted(two, key=k) + sorted(rest, key=k)


def cmd_batches(size=50, limit=None, with_recipe=False):
    D, cu, rg, fa, prof, rec, links = tables()
    have = existing()
    os.makedirs(os.path.join(WORK, 'in'), exist_ok=True)
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    taken = set()
    for f in glob.glob(os.path.join(WORK, 'in', 'b*.json')):
        taken |= {x['dish_id'] for x in json.load(open(f, encoding='utf-8'))}
    cand = [d for d in order(D, rec) if d['dish_id'] not in have and d['dish_id'] not in taken
            and (rec.get(d['dish_id']) or not with_recipe)]
    if limit:
        cand = cand[:limit]
    n0 = len(glob.glob(os.path.join(WORK, 'in', 'b*.json')))
    for b in range(0, len(cand), size):
        out = []
        for d in cand[b:b + size]:
            c = cu[d['cuisine_id']]
            p = prof.get(d['dish_id'])
            out.append({
                'dish_id': d['dish_id'], 'dish': d['dish'], 'cuisine': c['name'], 'region': rg.get(c['region_id'], ''),
                'family': fa.get(d['family_id'], d['family_id']), 'group': d['sub_group'], 'description': d['description'],
                'profile': p and {k: p[k] for k in ['form', 'base', 'protein', 'flavor', 'technique', 'heat_0_3', 'richness_0_3', 'effort_1_3']},
                'also_cooked_in': d['also_cooked_in'], 'style': d['regional_style'],
                'related': [f'{n} ({k}: {w})' for n, k, w in links.get(d['dish_id'], [])[:6]],
            })
        name = f'b{n0 + b // size + 1:03d}'
        json.dump(out, open(os.path.join(WORK, 'in', name + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'{len(cand)} dishes in {-(-len(cand) // size)} batches from b{n0 + 1:03d}')


def ngrams(text, n):
    w = re.findall(r"[a-z0-9']+", text.lower())
    return {' '.join(w[i:i + n]) for i in range(len(w) - n + 1)}


def check_row(o, d, recs):
    """Problems with one intro, as a list of strings."""
    errs = []
    t = o.get('intro', '')
    if not isinstance(t, str) or not t.strip():
        return ['empty intro']
    if t != t.strip() or '\n' in t or '  ' in t:
        errs.append('stray whitespace or line break')
    words = len(t.split())
    if not 45 <= words <= 95:
        errs.append(f'{words} words (45 to 95)')
    sents = len(re.findall(r'[.!?](\s|$)', t))
    if not 2 <= sents <= 4:
        errs.append(f'{sents} sentences (2 to 4)')
    if not t[0].isupper() or t[-1] not in '.!?':
        errs.append('must start with a capital and end with a period')
    low = t.lower()
    for b in BANNED:
        if re.search(r'\b' + re.escape(b) + r'\b', low):
            errs.append(f'banned word {b!r}')
    for p in HISTORY:
        m = re.search(p, low)
        if m:
            errs.append(f'history claim {m.group(0)!r}')
    for p in RECIPE:
        m = re.search(p, low)
        if m:
            errs.append(f'recipe detail {m.group(0)!r}')
    for s in DASHES:
        if s in t:
            errs.append('dash (use a comma or period)')
            break
    if '!' in t:
        errs.append('no exclamation marks')
    if re.match(re.escape(d['dish']) + r"\s+(is|are)\s+(a|an|the)\b", t, re.I):
        errs.append('starts with "<dish> is a"')
    for r in recs:
        for who in {r['cook'].strip(), r['source'].strip()}:
            if len(who) > 3 and who.lower() in low:
                errs.append(f'names a cook or site {who!r}')
        src = ngrams(r['title'] + ' . ' + r['note'], 5)
        hit = ngrams(t, 5) & src
        if hit:
            errs.append(f'shares words with a recipe note or title: {sorted(hit)[0]!r}')
    hit = ngrams(t, 6) & ngrams(d['description'], 6)
    if hit:
        errs.append(f'repeats the one-line description: {sorted(hit)[0]!r}')
    return errs


def cmd_check(name):
    D, cu, rg, fa, prof, rec, links = tables()
    inp = json.load(open(os.path.join(WORK, 'in', name + '.json'), encoding='utf-8'))
    path = os.path.join(WORK, 'out', name + '.jsonl')
    if not os.path.exists(path):
        print(f'missing {path}')
        return False
    want = [x['dish_id'] for x in inp]
    rows, errs = [], []
    for n, line in enumerate(open(path, encoding='utf-8'), 1):
        if not line.strip():
            continue
        try:
            o = json.loads(line)
        except Exception as e:
            errs.append(f'line {n}: not JSON ({e})')
            continue
        rows.append(o)
    got = [o.get('dish_id') for o in rows]
    if got != want:
        miss = [x for x in want if x not in got]
        extra = [x for x in got if x not in want]
        dup = [x for x, c in collections.Counter(got).items() if c > 1]
        errs.append(f'dish ids must match the input, in order. missing {miss[:5]} extra {extra[:5]} repeated {dup[:5]}')
    grams = collections.defaultdict(set)
    for o in rows:
        did = o.get('dish_id')
        if did not in D:
            continue
        keys = set(o) - {'dish_id'}
        if keys == {'skip'}:
            if not str(o['skip']).strip():
                errs.append(f'{did}: skip needs a reason')
            continue
        if keys != {'intro'}:
            errs.append(f'{did}: fields must be dish_id and intro (or skip), got {sorted(keys)}')
            continue
        for e in check_row(o, D[did], rec.get(did, [])):
            errs.append(f'{did}: {e}')
        for g in ngrams(o['intro'], 7):
            grams[g].add(did)
        near = next((x.get('too_close_to') for x in inp if x['dish_id'] == did), None)
        if near:  # a fix batch: the rewrite must not share 7 words with the dish it was too close to
            hit = ngrams(o['intro'], 7) & ngrams(near['intro'], 7)
            if hit:
                errs.append(f'{did}: still shares words with {near["dish"]}: {sorted(hit)[0]!r}')
    for g, ids in grams.items():
        if len(ids) > 1:
            errs.append(f'same 7 words in {sorted(ids)}: {g!r} (write each intro for its own dish)')
    if errs:
        print('\n'.join(errs))
        return False
    kept = sum(1 for o in rows if 'intro' in o)
    print(f'ok: {kept} kept, {len(rows) - kept} skipped')
    return True


def cmd_merge():
    D, *_ = tables()
    have = existing()
    added = 0
    for f in sorted(glob.glob(os.path.join(WORK, 'out', 'b*.jsonl'))):
        name = os.path.basename(f)[:-6]
        print(name, end=' ')
        if not cmd_check(name):
            print(f'  {name} not merged')
            continue
        for line in open(f, encoding='utf-8'):
            if not line.strip():
                continue
            o = json.loads(line)
            if 'intro' in o and o['dish_id'] not in have:
                have[o['dish_id']] = {'dish_id': o['dish_id'], 'dish': D[o['dish_id']]['dish'], 'intro': o['intro']}
                added += 1
    for f in sorted(glob.glob(os.path.join(WORK, 'out', 'fix*.jsonl'))):  # rewrites replace what is there
        name = os.path.basename(f)[:-6]
        print(name, end=' ')
        if not cmd_check(name):
            print(f'  {name} not merged')
            continue
        for line in open(f, encoding='utf-8'):
            o = json.loads(line) if line.strip() else {}
            if 'intro' in o and o['dish_id'] in have:
                have[o['dish_id']]['intro'] = o['intro']
    # one file in dishes.csv order, so diffs stay small
    pos = {d: i for i, d in enumerate(D)}
    rows = sorted(have.values(), key=lambda r: pos.get(r['dish_id'], 10 ** 9))
    with open(OUT_CSV, 'w', encoding='utf-8', newline='') as fh:
        w = csv.DictWriter(fh, FIELDS, lineterminator='\n')
        w.writeheader()
        w.writerows(rows)
    print(f'added {added}, {len(rows)} intros in {os.path.relpath(OUT_CSV, ROOT)}')


def cmd_global():
    """Repeated 7-word runs across every merged intro (templated text)."""
    have = existing()
    grams = collections.defaultdict(set)
    for r in have.values():
        for g in ngrams(r['intro'], 7):
            grams[g].add(r['dish_id'])
    bad = sorted(((g, ids) for g, ids in grams.items() if len(ids) > 1), key=lambda x: -len(x[1]))
    for g, ids in bad[:40]:
        print(len(ids), repr(g), sorted(ids)[:6])
    print(f'{len(bad)} repeated 7-word runs across {len(have)} intros')


def cmd_sample(n):
    have = list(existing().values())
    random.seed(n)
    for r in random.sample(have, min(n, len(have))):
        print(f"{r['dish']} ({r['dish_id']})\n  {r['intro']}\n")


if __name__ == '__main__':
    a = sys.argv[1:]
    if not a:
        print(__doc__)
    elif a[0] == 'batches':
        size = int(a[a.index('--size') + 1]) if '--size' in a else 50
        limit = int(a[a.index('--limit') + 1]) if '--limit' in a else None
        cmd_batches(size, limit, '--with-recipe' in a)
    elif a[0] == 'check':
        sys.exit(0 if cmd_check(a[1]) else 1)
    elif a[0] == 'merge':
        cmd_merge()
    elif a[0] == 'global':
        cmd_global()
    elif a[0] == 'sample':
        cmd_sample(int(a[1]) if len(a) > 1 else 20)
    else:
        print(__doc__)
