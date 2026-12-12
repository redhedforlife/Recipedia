"""Worth it bulk jobs: make worker batches, check a worker's output, merge it into data/source.

  python3 pipeline/worth/tools.py examples            # work/worth/examples.jsonl from 6 existing dishes
  python3 pipeline/worth/tools.py batches [--size 20] [--limit N]   # work/worth/in/bNNN.json, best known first
  python3 pipeline/worth/tools.py check bNNN          # checks work/worth/out/bNNN.jsonl
  python3 pipeline/worth/tools.py merge               # appends every checked batch to the three CSVs

A worker writes one JSON object per dish (see pipeline/worth/BRIEF.md). Rules match build_data.py's.
"""
import csv, json, os, sys, glob, collections

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, 'data', 'source')
WORK = os.path.join(ROOT, 'work', 'worth')
EXAMPLES = ['chili-con-carne', 'caesar-salad', 'naan', 'pancakes', 'pho', 'mapo-tofu']
SKIP_FAMILIES = {'sauce', 'pickle'}  # condiments: left out, as in the 40-dish wave


def rd(name):
    return list(csv.DictReader(open(os.path.join(SRC, name), encoding='utf-8')))


def num(v):
    v = float(v)
    return int(v) if v == int(v) else v


def num_str(v):
    return str(int(v)) if float(v) == int(v) else repr(float(v))


def existing():
    F = {r['dish_id']: r for r in rd('worth-floors.csv')}
    U = collections.defaultdict(list)
    for r in rd('upgrades.csv'):
        U[r['dish_id']].append(r)
    R = collections.defaultdict(dict)
    for r in rd('worth-recipes.csv'):
        R[r['dish_id']][r['url']] = [p.strip() for p in r['picks'].split(';') if p.strip()]
    return F, U, R


def to_json(did, F, U, R):
    f = F[did]
    o = {'dish_id': did, 'floor': num(f['floor']), 'stove_min': int(f['stove_min']), 'total_min': int(f['total_min']),
         'money_usd': num(f['money_usd']), 'shortcut': f['shortcut'], 'axes': []}
    for r in U[did]:
        if r['is_shortcut'] == 'yes':
            o['axes'].append({'axis': r['axis'], 'shortcut': r['option'], 'options': []})
        else:
            o['axes'][-1]['options'].append({'option': r['option'], 'stove_min': int(r['stove_min']),
                'total_min': int(r['total_min']), 'money_usd': num(r['money_usd']), 'skill': int(r['skill']),
                'gear': r['gear'], 'needs_plan': r['needs_plan'], 'payoff': num(r['payoff']), 'what_changes': r['what_changes']})
    o['recipes'] = R.get(did, {})
    return o


def comps():
    return {j['dish_id']: j for j in map(json.loads, open(os.path.join(SRC, 'comparisons.jsonl'), encoding='utf-8'))}


def cmd_examples():
    F, U, R = existing()
    os.makedirs(WORK, exist_ok=True)
    C = comps()
    with open(os.path.join(WORK, 'examples.jsonl'), 'w', encoding='utf-8') as fh:
        for d in EXAMPLES:
            fh.write(json.dumps({'input_comparison': C.get(d), 'output': to_json(d, F, U, R)}, ensure_ascii=False) + '\n')
    print('wrote', len(EXAMPLES), 'examples')


def cmd_batches(size=20, limit=None):
    F, _, _ = existing()
    C = comps()
    D = rd('dishes.csv')
    cu = {r['cuisine_id']: r['name'] for r in rd('cuisines.csv')}
    fa = {r['family_id']: r['name'] for r in rd('families.csv')}
    prof = {r['dish_id']: r for r in rd('flavor-profiles.csv')}
    rec = collections.defaultdict(list)
    for r in rd('recipes.csv'):
        rec[r['dish_id']].append({'url': r['url'], 'title': r['title'], 'cook': r['cook'], 'note': r['note']})
    done = set(F)
    for p in glob.glob(os.path.join(WORK, 'in', '*.json')):
        done |= {d['dish_id'] for d in json.load(open(p))}
    cand = [d for d in D if d['dish_id'] in C and d['dish_id'] not in done and d['family_id'] not in SKIP_FAMILIES]
    cand.sort(key=lambda d: -int(d['popularity_1_100']))
    if limit:
        cand = cand[:limit]
    os.makedirs(os.path.join(WORK, 'in'), exist_ok=True)
    n0 = len(glob.glob(os.path.join(WORK, 'in', 'b*.json')))
    for k in range(0, len(cand), size):
        out = []
        for d in cand[k:k + size]:
            i = d['dish_id']
            p = prof.get(i, {})
            out.append({'dish_id': i, 'dish': d['dish'], 'cuisine': cu.get(d['cuisine_id']), 'family': fa.get(d['family_id']),
                        'description': d['description'],
                        'profile': {x: p.get(x) for x in ('form', 'base', 'protein', 'technique', 'effort_1_3')},
                        'comparison': {'axes': C[i]['axes'], 'recipes': [{x: r.get(x) for x in ('url', 'values', 'minutes', 'pick')} for r in C[i]['recipes']]},
                        'recipes': rec[i]})
        name = f'b{n0 + k // size + 1:03d}'
        json.dump(out, open(os.path.join(WORK, 'in', name + '.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'{len(cand)} dishes in {-(-len(cand) // size)} batches from b{n0 + 1:03d}')


def check(name):
    """Returns (errors, kept objects, skipped)."""
    inp = json.load(open(os.path.join(WORK, 'in', name + '.json'), encoding='utf-8'))
    urls = {d['dish_id']: {r['url'] for r in d['recipes']} for d in inp}
    errs, kept, skipped, seen = [], [], [], set()
    p = os.path.join(WORK, 'out', name + '.jsonl')
    if not os.path.exists(p):
        return ['no output file yet'], [], []
    for n, line in enumerate(open(p, encoding='utf-8'), 1):
        if not line.strip():
            continue
        w = f'line {n}'
        try:
            o = json.loads(line)
        except ValueError as e:
            errs.append(f'{w}: not JSON ({e})'); continue
        did = o.get('dish_id')
        w = f'line {n} ({did})'
        if did not in urls:
            errs.append(f'{w}: not a dish in this batch'); continue
        if did in seen:
            errs.append(f'{w}: dish appears twice')
        seen.add(did)
        if 'skip' in o:
            if not str(o['skip']).strip():
                errs.append(f'{w}: give a skip reason')
            skipped.append(o); continue
        e0 = len(errs)
        def isnum(v, lo, hi, what, whole=False):
            if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi or (whole and v != int(v)):
                errs.append(f'{w}: {what} {v!r} must be a {"whole " if whole else ""}number {lo}-{hi}')
                return False
            return True
        isnum(o.get('floor'), 0, 10, 'floor')
        isnum(o.get('stove_min'), 0, 2000, 'stove_min', True)
        isnum(o.get('total_min'), 0, 5000, 'total_min', True)
        isnum(o.get('money_usd'), 0, 500, 'money_usd')
        if not str(o.get('shortcut', '')).strip():
            errs.append(f'{w}: say what the shortcut version is')
        axes = o.get('axes') or []
        if not 4 <= len(axes) <= 7:
            errs.append(f'{w}: {len(axes)} axes, want 4 to 7')
        opts, top = {}, float(o.get('floor') or 0)
        for a in axes:
            an = str(a.get('axis', '')).strip()
            if not an:
                errs.append(f'{w}: an axis has no name'); continue
            if not str(a.get('shortcut', '')).strip() or ';' in a.get('shortcut', ''):
                errs.append(f'{w}: axis {an!r} needs a shortcut option with no ";"')
            os_ = a.get('options') or []
            if not 1 <= len(os_) <= 3:
                errs.append(f'{w}: axis {an!r} has {len(os_)} upgrade options, want 1 to 3')
            best = 0
            for u in os_:
                on = str(u.get('option', '')).strip()
                if not on or ';' in on:
                    errs.append(f'{w}: axis {an!r}: option must be set and have no ";"'); continue
                if on in opts or on == a.get('shortcut'):
                    errs.append(f'{w}: option {on!r} is used twice in this dish')
                opts[on] = an
                if isnum(u.get('stove_min'), 0, 2000, f'{on!r} stove_min', True) and isnum(u.get('total_min'), 0, 5000, f'{on!r} total_min', True):
                    if u['total_min'] < u['stove_min']:
                        errs.append(f'{w}: {on!r} total_min must be at least stove_min')
                isnum(u.get('money_usd'), 0, 500, f'{on!r} money_usd')
                if u.get('skill') not in (0, 1, 2):
                    errs.append(f'{w}: {on!r} skill must be 0, 1 or 2')
                if u.get('needs_plan') not in ('yes', 'no'):
                    errs.append(f'{w}: {on!r} needs_plan must be "yes" or "no"')
                if not isinstance(u.get('gear', ''), str):
                    errs.append(f'{w}: {on!r} gear must be text ("" for none)')
                if isnum(u.get('payoff'), 0.1, 4, f'{on!r} payoff'):
                    best = max(best, u['payoff'])
                    if round(u['payoff'], 1) != u['payoff']:
                        errs.append(f'{w}: {on!r} payoff {u["payoff"]} has more than one decimal')
                wc = str(u.get('what_changes', '')).strip()
                if not wc:
                    errs.append(f'{w}: {on!r} what_changes is empty')
                elif len(wc.split()) > 8:
                    errs.append(f'{w}: {on!r} what_changes is over 8 words')
                for t in (on, wc, a.get('shortcut', '')):
                    if '—' in t or '–' in t:
                        errs.append(f'{w}: no dashes in {t!r}')
            top += best
        if len({a.get('axis') for a in axes}) != len(axes):
            errs.append(f'{w}: two axes with the same name')
        if top > 10:
            errs.append(f'{w}: goes above 10 with every upgrade ({top:.1f})')
        elif top < 7.5:
            errs.append(f'{w}: every upgrade only reaches {top:.1f}; the scale expects about 8.5 to 9.5')
        for u, picks in (o.get('recipes') or {}).items():
            if u not in urls[did]:
                errs.append(f'{w}: {u} is not one of this dish\'s recipe urls'); continue
            hit = set()
            for pk in picks:
                if pk not in opts:
                    errs.append(f'{w}: recipe pick {pk!r} is not an upgrade option')
                elif opts[pk] in hit:
                    errs.append(f'{w}: two picks on axis {opts[pk]!r} for {u}')
                else:
                    hit.add(opts[pk])
        if len(errs) == e0:
            kept.append(o)
    for d in urls:
        if d not in seen:
            errs.append(f'missing a line for {d}')
    return errs, kept, skipped


def cmd_check(name):
    errs, kept, skipped = check(name)
    print('\n'.join(errs) if errs else f'ok: {len(kept)} kept, {len(skipped)} skipped')


def cmd_merge():
    names = sorted(os.path.basename(p)[:-6] for p in glob.glob(os.path.join(WORK, 'out', 'b*.jsonl')))
    F, _, _ = existing()
    dn = {r['dish_id']: r['dish'] for r in rd('dishes.csv')}
    fl, up, rr, skips = [], [], [], []
    for nm in names:
        errs, kept, skipped = check(nm)
        if errs:
            print(f'{nm}: {len(errs)} problems, not merged'); continue
        skips += [(nm, s['dish_id'], s['skip']) for s in skipped]
        for o in kept:
            if o['dish_id'] in F:
                continue
            F[o['dish_id']] = 1
            fl.append([o['dish_id'], dn[o['dish_id']], num_str(o['floor']), o['stove_min'], o['total_min'], num_str(o['money_usd']), o['shortcut']])
            for a in o['axes']:
                up.append([o['dish_id'], a['axis'], a['shortcut'], 'yes', 0, 0, 0, 0, '', 'no', 0, ''])
                for u in a['options']:
                    up.append([o['dish_id'], a['axis'], u['option'], 'no', u['stove_min'], u['total_min'], num_str(u['money_usd']),
                               u['skill'], u['gear'], u['needs_plan'], num_str(u['payoff']), u['what_changes'].strip()])
            for u, picks in o.get('recipes', {}).items():
                if picks:
                    rr.append([o['dish_id'], u, '; '.join(picks)])
    for name, rows in (('worth-floors.csv', fl), ('upgrades.csv', up), ('worth-recipes.csv', rr)):
        with open(os.path.join(SRC, name), 'a', encoding='utf-8', newline='') as fh:
            csv.writer(fh, lineterminator='\n').writerows(rows)
    with open(os.path.join(WORK, 'skipped.tsv'), 'w', encoding='utf-8') as fh:
        fh.writelines(f'{a}\t{b}\t{c}\n' for a, b, c in skips)
    print(f'merged {len(fl)} dishes ({len(up)} upgrade rows, {len(rr)} recipe rows); {len(skips)} skipped')


if __name__ == '__main__':
    a = sys.argv[1:]
    if a[0] == 'examples':
        cmd_examples()
    elif a[0] == 'batches':
        cmd_batches(int(a[a.index('--size') + 1]) if '--size' in a else 20, int(a[a.index('--limit') + 1]) if '--limit' in a else None)
    elif a[0] == 'check':
        cmd_check(a[1])
    elif a[0] == 'merge':
        cmd_merge()
