"""Histories for dishes that have none yet (Dec 12 2026): every dish with popularity 30+, and each family's top 100.

  python3 pipeline/history/more.py batches [--size 60]   # work/history/more/in/<family>-N.csv
  python3 pipeline/history/more.py check <batch>         # checks work/history/more/out/<batch>.csv
  python3 pipeline/history/more.py merge                 # appends every clean batch to data/source/dish-history.csv

Same output format and rules as BRIEF.md, with one change: a parent that already has a history row
(data/source/dish-history.csv) is used as it is and gets no new row.
"""
import csv, os, sys, glob, collections
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'data', 'source')
WORK = os.path.join(ROOT, 'work', 'history', 'more')
H = ['dish_id', 'dish', 'year', 'when', 'confidence', 'parents', 'story']


def rd(p):
    return list(csv.DictReader(open(p, encoding='utf-8')))


def dishes():
    return {r['dish_id']: r for r in rd(os.path.join(SRC, 'dishes.csv'))}


def have():
    return {r['dish_id']: r for r in rd(os.path.join(SRC, 'dish-history.csv'))}


def batches(size):
    D, HV = dishes(), have()
    cu = {r['cuisine_id']: r['name'] for r in rd(os.path.join(SRC, 'cuisines.csv'))}
    byf = collections.defaultdict(list)
    for d in D.values():
        byf[d['family_id']].append(d)
    os.makedirs(os.path.join(WORK, 'in'), exist_ok=True)
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    total = nb = 0
    for f, ds in sorted(byf.items()):
        ds.sort(key=lambda d: -int(d['popularity_1_100']))
        top = {d['dish_id'] for d in ds[:100]}
        todo = [d for d in ds if d['dish_id'] not in HV and (int(d['popularity_1_100']) >= 30 or d['dish_id'] in top)]
        k = max(1, -(-len(todo) // size)) if todo else 0
        for j in range(k):
            part = todo[j::k]  # spread popularity evenly
            name = f'{f}-{j + 1}'
            with open(os.path.join(WORK, 'in', name + '.csv'), 'w', encoding='utf-8', newline='') as fh:
                w = csv.writer(fh, lineterminator='\n')
                w.writerow(['dish_id', 'dish', 'cuisine', 'popularity_1_100', 'description'])
                for d in part:
                    w.writerow([d['dish_id'], d['dish'], cu.get(d['cuisine_id'], ''), d['popularity_1_100'], d['description']])
            total += len(part); nb += 1
    print(f'{total} dishes in {nb} batches')


def check(name):
    D, HV = dishes(), have()
    inp = [r['dish_id'] for r in rd(os.path.join(WORK, 'in', name + '.csv'))]
    p = os.path.join(WORK, 'out', name + '.csv')
    if not os.path.exists(p):
        return ['no output file yet'], {}
    rdr = csv.reader(open(p, encoding='utf-8'))
    head = next(rdr, None)
    if head != H:
        return [f'header is {head}, expected {H}'], {}
    errs, rows = [], {}
    for n, row in enumerate(rdr, start=2):
        if not row:
            continue
        if len(row) != len(H):
            errs.append(f'line {n}: {len(row)} cells, expected {len(H)} (quote cells that hold commas)'); continue
        r = dict(zip(H, row)); i = r['dish_id']
        if i not in D: errs.append(f'line {n}: unknown dish_id {i!r}'); continue
        if i in HV: errs.append(f'line {n}: {i} already has a history row; do not write it again'); continue
        if r['dish'] != D[i]['dish']: errs.append(f'line {n}: dish should be {D[i]["dish"]!r}')
        if i in rows: errs.append(f'line {n}: {i} appears twice')
        try: r['y'] = int(r['year'])
        except ValueError: errs.append(f'line {n} ({i}): year {r["year"]!r} is not an integer'); continue
        if not -10000 <= r['y'] <= 2026: errs.append(f'line {n} ({i}): year out of range')
        if r['confidence'] not in ('high', 'medium', 'low'): errs.append(f'line {n} ({i}): confidence must be high, medium or low')
        if not r['when'].strip(): errs.append(f'line {n} ({i}): when is empty')
        ps = [x.strip() for x in r['parents'].split(';')] if r['parents'].strip() else []
        if len(ps) > 2: errs.append(f'line {n} ({i}): more than 2 parents')
        for x in ps:
            if x not in D: errs.append(f'line {n} ({i}): parent {x!r} is not a dish_id')
            if x == i: errs.append(f'line {n} ({i}): its own parent')
        if r['parents'].strip() and ';' in r['parents'] and '; ' not in r['parents']: errs.append(f'line {n} ({i}): separate parents with "; "')
        r['ps'] = ps
        s = r['story']
        if not s.strip(): errs.append(f'line {n} ({i}): story is empty')
        if len(s) > 140: errs.append(f'line {n} ({i}): story is {len(s)} characters, at most 140')
        for t in (s, r['when']):
            if '—' in t or '–' in t: errs.append(f'line {n} ({i}): has a dash; use a comma or a full stop')
        rows[i] = r
    for i in inp:
        if i not in rows and i not in HV: errs.append(f'missing a row for {i}')
    def year(x):
        if x in rows: return rows[x]['y']
        if x in HV: return int(HV[x]['year'])
        return None
    for i, r in rows.items():
        for x in r['ps']:
            y = year(x)
            if y is None: errs.append(f'{i}: parent {x} has no history row yet; add one')
            elif y > r['y']: errs.append(f'{i} ({r["y"]}) is older than its parent {x} ({y})')
    def cyc(i, seen):
        if i in seen: return True
        ps = rows[i]['ps'] if i in rows else ([x.strip() for x in HV[i]['parents'].split(';') if x.strip()] if i in HV else [])
        return any(cyc(x, seen | {i}) for x in ps)
    for i in rows:
        if cyc(i, set()): errs.append(f'{i}: its parents loop back to it'); break
    return errs, rows


def merge():
    names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(WORK, 'out', '*.csv')))
    n = 0
    for nm in names:  # one batch at a time, so a later batch can use an earlier one's rows as parents
        errs, rows = check(nm)
        if errs:
            print(f'{nm}: {len(errs)} problems, not merged'); print('  ' + '\n  '.join(errs[:5])); continue
        with open(os.path.join(SRC, 'dish-history.csv'), 'a', encoding='utf-8', newline='') as fh:
            csv.writer(fh, lineterminator='\n').writerows([r[k] for k in H] for r in rows.values())
        n += len(rows)
    print(f'merged {n} rows')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'batches': batches(int(a[a.index('--size') + 1]) if '--size' in a else 60)
    elif a[0] == 'check':
        e, rows = check(a[1])
        print('\n'.join(e) if e else f'ok: {len(rows)} rows, {sum(1 for r in rows.values() if r["ps"])} with parents, {sum(1 for r in rows.values() if r["confidence"] == "low")} low')
    elif a[0] == 'merge': merge()
