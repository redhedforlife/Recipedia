"""Related-dish links for dishes that have none (Dec 12 2026): every dish with popularity 35+ and no link.

  python3 pipeline/links/tools.py batches [--size 50]   # work/links/in/bNN.csv
  python3 pipeline/links/tools.py check bNN             # checks work/links/out/bNN.csv
  python3 pipeline/links/tools.py merge                 # appends every clean batch to data/source/dish-links.csv
"""
import csv, os, sys, glob
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'data', 'source')
WORK = os.path.join(ROOT, 'work', 'links')
H = ['dish_a_id', 'dish_a', 'dish_b_id', 'dish_b', 'why', 'kind']
KINDS = {'cousin', 'origin', 'sibling', 'pairs', 'shares', 'version'}
MIN_POP = 35


def rd(p):
    return list(csv.DictReader(open(p, encoding='utf-8')))


def state():
    D = {r['dish_id']: r for r in rd(os.path.join(SRC, 'dishes.csv'))}
    L = rd(os.path.join(SRC, 'dish-links.csv'))
    pairs = {frozenset((r['dish_a_id'], r['dish_b_id'])) for r in L}
    linked = {x for r in L for x in (r['dish_a_id'], r['dish_b_id'])}
    return D, pairs, linked


def batches(size):
    D, _, linked = state()
    cu = {r['cuisine_id']: r['name'] for r in rd(os.path.join(SRC, 'cuisines.csv'))}
    fa = {r['family_id']: r['name'] for r in rd(os.path.join(SRC, 'families.csv'))}
    todo = [d for d in D.values() if d['dish_id'] not in linked and int(d['popularity_1_100']) >= MIN_POP]
    todo.sort(key=lambda d: (d['family_id'], -int(d['popularity_1_100'])))  # a batch holds neighbours
    os.makedirs(os.path.join(WORK, 'in'), exist_ok=True)
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    for k in range(0, len(todo), size):
        with open(os.path.join(WORK, 'in', f'b{k // size + 1:02d}.csv'), 'w', encoding='utf-8', newline='') as fh:
            w = csv.writer(fh, lineterminator='\n')
            w.writerow(['dish_id', 'dish', 'cuisine', 'family', 'popularity_1_100', 'description'])
            for d in todo[k:k + size]:
                w.writerow([d['dish_id'], d['dish'], cu.get(d['cuisine_id'], ''), fa.get(d['family_id'], ''), d['popularity_1_100'], d['description']])
    print(f'{len(todo)} dishes in {-(-len(todo) // size)} batches')


def check(name):
    D, pairs, _ = state()
    inp = [r['dish_id'] for r in rd(os.path.join(WORK, 'in', name + '.csv'))]
    p = os.path.join(WORK, 'out', name + '.csv')
    if not os.path.exists(p):
        return ['no output file yet'], []
    rdr = csv.reader(open(p, encoding='utf-8'))
    head = next(rdr, None)
    if head != H:
        return [f'header is {head}, expected {H}'], []
    errs, rows, seen, per = [], [], set(), {}
    for n, row in enumerate(rdr, start=2):
        if not row:
            continue
        if len(row) != len(H):
            errs.append(f'line {n}: {len(row)} cells, expected {len(H)} (quote cells that hold commas)'); continue
        r = dict(zip(H, row)); a, b = r['dish_a_id'], r['dish_b_id']
        w = f'line {n} ({a} > {b})'
        if a not in inp: errs.append(f'{w}: dish_a_id must be a dish from your input'); continue
        if b not in D: errs.append(f'{w}: dish_b_id {b!r} is not a dish_id'); continue
        if a == b: errs.append(f'{w}: links a dish to itself'); continue
        if r['dish_a'] != D[a]['dish']: errs.append(f'{w}: dish_a should be {D[a]["dish"]!r}')
        if r['dish_b'] != D[b]['dish']: errs.append(f'{w}: dish_b should be {D[b]["dish"]!r}')
        if r['kind'] not in KINDS: errs.append(f'{w}: kind must be one of {sorted(KINDS)}')
        key = frozenset((a, b))
        if key in pairs: errs.append(f'{w}: these two are already linked in dish-links.csv')
        if key in seen: errs.append(f'{w}: this pair appears twice')
        seen.add(key)
        why = r['why'].strip()
        if not why: errs.append(f'{w}: why is empty')
        if len(why) > 45: errs.append(f'{w}: why is {len(why)} characters, at most 45')
        if '—' in why or '–' in why: errs.append(f'{w}: no dashes in why')
        if r['kind'] == 'cousin' and D[a]['cuisine_id'] == D[b]['cuisine_id']: errs.append(f'{w}: a cousin is from another cuisine (same cuisine: sibling)')
        per[a] = per.get(a, 0) + 1
        rows.append([r[k] for k in H])
    for i in inp:
        if not 1 <= per.get(i, 0) <= 5:
            errs.append(f'{i}: has {per.get(i, 0)} links, want 2 to 4 (1 only when nothing else is close; 5 at most)')
    return errs, rows


def merge():
    names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(WORK, 'out', 'b*.csv')))
    D, pairs, _ = state()
    out = []
    for nm in names:
        errs, rows = check(nm)
        errs = [e for e in errs if 'already linked' not in e]
        if errs:
            print(f'{nm}: {len(errs)} problems, not merged'); continue
        for r in rows:
            k = frozenset((r[0], r[2]))
            if k not in pairs:
                pairs.add(k); out.append(r)
    with open(os.path.join(SRC, 'dish-links.csv'), 'a', encoding='utf-8', newline='') as fh:
        csv.writer(fh, lineterminator='\n').writerows(out)
    print(f'merged {len(out)} links')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'batches': batches(int(a[a.index('--size') + 1]) if '--size' in a else 50)
    elif a[0] == 'check':
        e, rows = check(a[1]); print('\n'.join(e) if e else f'ok: {len(rows)} links')
    elif a[0] == 'merge': merge()
