"""Fact-check pass over existing dish histories (Dec 12 2026). Brief: pipeline/history/REVIEW.md.

  python3 pipeline/history/review.py batches --new [--size 45]       # rows added in PR 9, low first
  python3 pipeline/history/review.py batches --old [--size 45] [--limit N] [--skip-top 300]
                                                                  # older rows, low first, most popular first
  python3 pipeline/history/review.py check <batch>                # checks work/history/review/out/<batch>.csv
  python3 pipeline/history/review.py merge                        # applies every clean batch to dish-history.csv
                                                                  # and logs verdicts to pipeline/history/reviewed.csv
  python3 pipeline/history/review.py report                       # counts from the log
"""
import csv, os, sys, glob, collections, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'data', 'source')
HIST = os.path.join(SRC, 'dish-history.csv')
WORK = os.path.join(ROOT, 'work', 'history', 'review')
LOG = os.path.join(ROOT, 'pipeline', 'history', 'reviewed.csv')
H = ['dish_id', 'dish', 'year', 'when', 'confidence', 'parents', 'story']
OUT = ['dish_id', 'verdict', 'year', 'when', 'confidence', 'parents', 'story', 'note']
VERDICTS = ('ok', 'fixed', 'softened', 'uncertain')
LOGH = ['dish_id', 'batch', 'verdict', 'conf_before', 'conf_after', 'changed', 'note']


def rd(p):
    return list(csv.DictReader(open(p, encoding='utf-8')))


def dishes():
    return {r['dish_id']: r for r in rd(os.path.join(SRC, 'dishes.csv'))}


def hist():
    return {r['dish_id']: r for r in rd(HIST)}


def split(s):
    return [x.strip() for x in s.split(';') if x.strip()]


def logged():
    return {r['dish_id'] for r in rd(LOG)} if os.path.exists(LOG) else set()


def new_ids():
    """Rows added by PR 9 (not in the history file before that merge)."""
    old = subprocess.run(['git', 'show', '8f1f1a964^1:data/source/dish-history.csv'], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    before = {r['dish_id'] for r in csv.DictReader(old.splitlines())}
    return [i for i in hist() if i not in before]


def batches(which, size, limit, skip_top):
    D, HV, done = dishes(), hist(), logged()
    cu = {r['cuisine_id']: r['name'] for r in rd(os.path.join(SRC, 'cuisines.csv'))}
    rank = {'low': 0, 'medium': 1, 'high': 2}
    pop = lambda i: -int(D[i]['popularity_1_100'])
    if which == 'new':
        ids = new_ids()
    else:
        nw = set(new_ids())
        old = sorted((i for i in HV if i not in nw), key=pop)
        ids = old[skip_top:]  # the top 300 were source-checked on Dec 10
    queued = {r['dish_id'] for f in glob.glob(os.path.join(WORK, 'in', '*.csv')) for r in rd(f)}
    ids = [i for i in ids if i not in done and i not in queued]
    ids.sort(key=lambda i: (rank[HV[i]['confidence']], D[i]['family_id'], pop(i)))
    if limit:
        ids = ids[:limit]
    os.makedirs(os.path.join(WORK, 'in'), exist_ok=True)
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    have = glob.glob(os.path.join(WORK, 'in', f'{which}-*.csv'))
    start = len(have) + 1
    names = []
    for j in range(0, len(ids), size):
        name = f'{which}-{start + j // size:02d}'
        with open(os.path.join(WORK, 'in', name + '.csv'), 'w', encoding='utf-8', newline='') as fh:
            w = csv.writer(fh, lineterminator='\n')
            w.writerow(['dish_id', 'dish', 'cuisine', 'description', 'year', 'when', 'confidence', 'parents', 'parent_info', 'story'])
            for i in ids[j:j + size]:
                r, d = HV[i], D[i]
                pi = '; '.join(f'{p} ({HV[p]["year"]}, {HV[p]["when"]})' for p in split(r['parents']) if p in HV)
                w.writerow([i, d['dish'], cu.get(d['cuisine_id'], ''), d['description'], r['year'], r['when'],
                            r['confidence'], r['parents'], pi, r['story']])
        names.append(name)
    print(f'{len(ids)} rows in {len(names)} batches: {", ".join(names)}')


def check(name, HV=None):
    D = dishes()
    HV = HV or hist()
    inp = [r['dish_id'] for r in rd(os.path.join(WORK, 'in', name + '.csv'))]
    p = os.path.join(WORK, 'out', name + '.csv')
    if not os.path.exists(p):
        return ['no output file yet'], {}
    rdr = csv.reader(open(p, encoding='utf-8'))
    head = next(rdr, None)
    if head != OUT:
        return [f'header is {head}, expected {OUT}'], {}
    errs, rows = [], {}
    for n, row in enumerate(rdr, start=2):
        if not row:
            continue
        if len(row) != len(OUT):
            errs.append(f'line {n}: {len(row)} cells, expected {len(OUT)} (quote cells that hold commas)'); continue
        r = dict(zip(OUT, row)); i = r['dish_id']
        if i not in inp: errs.append(f'line {n}: {i!r} is not in this batch'); continue
        if i in rows: errs.append(f'line {n}: {i} appears twice')
        if r['verdict'] not in VERDICTS: errs.append(f'line {n} ({i}): verdict must be one of {", ".join(VERDICTS)}')
        try: r['y'] = int(r['year'])
        except ValueError: errs.append(f'line {n} ({i}): year {r["year"]!r} is not an integer'); continue
        if not -10000 <= r['y'] <= 2026: errs.append(f'line {n} ({i}): year out of range')
        if r['confidence'] not in ('high', 'medium', 'low'): errs.append(f'line {n} ({i}): confidence must be high, medium or low')
        if not r['when'].strip(): errs.append(f'line {n} ({i}): when is empty')
        ps = split(r['parents'])
        if len(ps) > 2: errs.append(f'line {n} ({i}): more than 2 parents')
        if r['parents'].strip() and ';' in r['parents'] and '; ' not in r['parents']: errs.append(f'line {n} ({i}): separate parents with "; "')
        for x in ps:
            if x not in D: errs.append(f'line {n} ({i}): parent {x!r} is not a dish_id')
            elif x not in HV: errs.append(f'line {n} ({i}): parent {x!r} has no history row; leave it out')
            if x == i: errs.append(f'line {n} ({i}): its own parent')
        r['ps'] = ps
        s = r['story']
        if not s.strip(): errs.append(f'line {n} ({i}): story is empty')
        if len(s) > 140: errs.append(f'line {n} ({i}): story is {len(s)} characters, at most 140')
        for t in (s, r['when'], r['note']):
            if '—' in t or '–' in t: errs.append(f'line {n} ({i}): has a dash; use a comma or a full stop')
        old = HV.get(i, {})
        same = all(str(r[k]) == old.get(k) for k in ('year', 'when', 'confidence', 'parents', 'story'))
        if r['verdict'] == 'ok' and not same: errs.append(f'line {n} ({i}): verdict ok but fields changed; use fixed or softened')
        if r['verdict'] in ('fixed', 'softened') and same: errs.append(f'line {n} ({i}): verdict {r["verdict"]} but nothing changed')
        if r['verdict'] != 'ok' and not r['note'].strip(): errs.append(f'line {n} ({i}): add a short note')
        rows[i] = r
    for i in inp:
        if i not in rows: errs.append(f'missing a row for {i}')
    # years against parents and children, using this batch's values over the file's
    yr = {k: int(v['year']) for k, v in HV.items()}
    pa = {k: split(v['parents']) for k, v in HV.items()}
    for i, r in rows.items():
        if 'y' in r: yr[i] = r['y']; pa[i] = r['ps']
    for i in rows:
        for x in pa[i]:
            if x in yr and yr[x] > yr[i]: errs.append(f'{i} ({yr[i]}) is older than its parent {x} ({yr[x]})')
        for c, cps in pa.items():
            if i in cps and c not in rows and yr[c] < yr[i]:
                errs.append(f'{i} ({yr[i]}) is now later than its child {c} ({yr[c]}); keep it at or before {yr[c]}')
    def cyc(i, seen):
        return i in seen or any(cyc(x, seen | {i}) for x in pa.get(i, []))
    for i in rows:
        if cyc(i, set()): errs.append(f'{i}: its parents loop back to it'); break
    return errs, rows


def merge():
    names = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(WORK, 'out', '*.csv')))
    done = logged()
    HV = hist()
    order = list(HV)
    log = rd(LOG) if os.path.exists(LOG) else []
    n = 0
    for nm in names:
        if all(r['dish_id'] in done for r in rd(os.path.join(WORK, 'in', nm + '.csv'))):
            continue
        errs, rows = check(nm, HV)
        if errs:
            print(f'{nm}: {len(errs)} problems, not merged'); print('  ' + '\n  '.join(errs[:8])); continue
        if all(i in done for i in rows):
            continue
        for i, r in rows.items():
            old = HV[i]
            changed = [k for k in ('year', 'when', 'confidence', 'parents', 'story') if str(r[k]) != old[k]]
            HV[i] = {**old, **{k: r[k] for k in ('year', 'when', 'confidence', 'parents', 'story')}}
            log.append({'dish_id': i, 'batch': nm, 'verdict': r['verdict'], 'conf_before': old['confidence'],
                        'conf_after': r['confidence'], 'changed': ' '.join(changed), 'note': r['note']})
            done.add(i)
        n += len(rows)
        print(f'{nm}: merged {len(rows)}')
    with open(HIST, 'w', encoding='utf-8', newline='') as fh:
        w = csv.writer(fh, lineterminator='\n'); w.writerow(H)
        w.writerows([HV[i][k] for k in H] for i in order)
    with open(LOG, 'w', encoding='utf-8', newline='') as fh:
        w = csv.DictWriter(fh, LOGH, lineterminator='\n'); w.writeheader(); w.writerows(log)
    print(f'merged {n} rows; log has {len(log)}')


def report():
    log = rd(LOG)
    print(f'reviewed {len(log)}')
    print('verdicts', dict(collections.Counter(r['verdict'] for r in log)))
    up = sum(1 for r in log if ['low', 'medium', 'high'].index(r['conf_after']) > ['low', 'medium', 'high'].index(r['conf_before']))
    dn = sum(1 for r in log if ['low', 'medium', 'high'].index(r['conf_after']) < ['low', 'medium', 'high'].index(r['conf_before']))
    print(f'confidence up {up}, down {dn}')
    print('fields changed', dict(collections.Counter(k for r in log for k in r['changed'].split())))
    print('confidence after', dict(collections.Counter(r['conf_after'] for r in log)))


if __name__ == '__main__':
    a = sys.argv[1:]
    arg = lambda k, d: int(a[a.index(k) + 1]) if k in a else d
    if a[0] == 'batches':
        batches('new' if '--new' in a else 'old', arg('--size', 45), arg('--limit', 0), arg('--skip-top', 300))
    elif a[0] == 'check':
        e, rows = check(a[1])
        print('\n'.join(e) if e else f'ok: {len(rows)} rows, ' + ', '.join(f'{k} {v}' for k, v in collections.Counter(r['verdict'] for r in rows.values()).items()))
    elif a[0] == 'merge': merge()
    elif a[0] == 'report': report()
