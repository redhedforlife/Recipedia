import csv, sys
fam = sys.argv[1]
H = ['dish_id', 'dish', 'year', 'when', 'confidence', 'parents', 'story']
dishes = {r['dish_id']: r for r in csv.DictReader(open('data/source/dishes.csv', encoding='utf-8'))}
inp = [r['dish_id'] for r in csv.DictReader(open(f'work/history/in/{fam}.csv', encoding='utf-8'))]
errs = []
try:
    rd = csv.reader(open(f'work/history/out/{fam}.csv', encoding='utf-8'))
    head = next(rd)
except FileNotFoundError:
    sys.exit('no output file yet')
if head != H:
    sys.exit(f'header is {head}, expected {H}')
rows = {}
for n, row in enumerate(rd, start=2):
    if not row:
        continue
    if len(row) != len(H):
        errs.append(f'line {n}: {len(row)} cells, expected {len(H)} (quote cells that hold commas)'); continue
    r = dict(zip(H, row)); i = r['dish_id']
    if i not in dishes: errs.append(f'line {n}: unknown dish_id {i!r}'); continue
    if r['dish'] != dishes[i]['dish']: errs.append(f'line {n}: dish should be {dishes[i]["dish"]!r}')
    if i in rows: errs.append(f'line {n}: {i} appears twice')
    try: r['y'] = int(r['year'])
    except ValueError: errs.append(f'line {n} ({i}): year {r["year"]!r} is not an integer'); continue
    if not -10000 <= r['y'] <= 2026: errs.append(f'line {n} ({i}): year {r["y"]} out of range')
    if r['confidence'] not in ('high', 'medium', 'low'): errs.append(f'line {n} ({i}): confidence must be high, medium or low')
    if not r['when'].strip(): errs.append(f'line {n} ({i}): when is empty')
    ps = [p.strip() for p in r['parents'].split(';')] if r['parents'].strip() else []
    if len(ps) > 2: errs.append(f'line {n} ({i}): more than 2 parents')
    for p in ps:
        if p not in dishes: errs.append(f'line {n} ({i}): parent {p!r} is not a dish_id')
        if p == i: errs.append(f'line {n} ({i}): its own parent')
    if r['parents'].strip() and '; ' not in r['parents'] and ';' in r['parents']: errs.append(f'line {n} ({i}): separate parents with "; "')
    r['ps'] = ps
    s = r['story']
    if not s.strip(): errs.append(f'line {n} ({i}): story is empty')
    if len(s) > 140: errs.append(f'line {n} ({i}): story is {len(s)} characters, at most 140')
    if '—' in s or '–' in s: errs.append(f'line {n} ({i}): story has a dash; use a comma or a full stop')
    rows[i] = r
for i in inp:
    if i not in rows: errs.append(f'missing a row for {i}')
for i, r in rows.items():
    for p in r['ps']:
        if p not in rows: errs.append(f'{i}: parent {p} has no row of its own; add one')
        elif rows[p]['y'] > r['y']: errs.append(f'{i} ({r["y"]}) is older than its parent {p} ({rows[p]["y"]})')
def cyc(i, seen):
    if i in seen: return True
    return any(cyc(p, seen | {i}) for p in rows.get(i, {}).get('ps', []) if p in rows)
for i in rows:
    if cyc(i, set()): errs.append(f'{i}: its parents loop back to it'); break
print('\n'.join(errs) if errs else f'ok: {len(rows)} rows, {sum(1 for r in rows.values() if r["ps"])} with parents, {sum(1 for r in rows.values() if r["confidence"] == "low")} low')
