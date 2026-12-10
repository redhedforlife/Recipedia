#!/usr/bin/env python3
"""Export docs/uat/data.json into editable source files under data/source/.

Re-runnable: it overwrites data/source/ from whatever data.json you point it at.
After the first export, edit data/source/ and rebuild with pipeline/build_data.py;
only re-export if data.json was changed by some other route.

    python3 pipeline/export_sources.py                 # from docs/uat/data.json
    python3 pipeline/export_sources.py --src X.json --dst /tmp/source
"""
import argparse
import csv
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEP = '; '
PROFILE_COLS = ['dish_id', 'dish', 'cuisine', 'form', 'base', 'protein', 'flavor', 'technique',
                'heat_0_3', 'richness_0_3', 'effort_1_3']


def write_csv(path, header, rows):
    with open(path, 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(header)
        w.writerows(rows)


def join(vals):
    for v in vals:
        if ';' in v or v != v.strip() or v == '':
            raise SystemExit(f'cannot join value {v!r} with {SEP!r}')
    return SEP.join(vals)


def j(x):
    return json.dumps(x, separators=(',', ':'), ensure_ascii=False)


def write_geometry(path, sections):
    """One entry per line so git diffs stay readable. sections: list of (name, dict|list)."""
    out = ['{']
    for si, (name, val) in enumerate(sections):
        last_sec = si == len(sections) - 1
        if isinstance(val, dict):
            out.append(f'{j(name)}:{{')
            items = list(val.items())
            for k, (key, v) in enumerate(items):
                out.append(f'{j(key)}:{j(v)}' + (',' if k < len(items) - 1 else ''))
            out.append('}' + ('' if last_sec else ','))
        else:
            out.append(f'{j(name)}:[')
            for k, v in enumerate(val):
                out.append(j(v) + (',' if k < len(val) - 1 else ''))
            out.append(']' + ('' if last_sec else ','))
    out.append('}')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(out) + '\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', default=os.path.join(ROOT, 'docs', 'uat', 'data.json'))
    ap.add_argument('--dst', default=os.path.join(ROOT, 'data', 'source'))
    a = ap.parse_args()
    with open(a.src, encoding='utf-8') as f:
        d = json.load(f)
    expected = ['Rg', 'R', 'K', 'F', 'C', 'KC', 'G', 'D', 'L', 'Rc', 'B', 'P', 'X', 'H', 'W']
    if [k for k in d if k != 'T'] not in (expected, expected[:-1], expected[:-2]):  # H (histories) v45, W (Worth it) v48; T (tours, v49) is optional and last
        raise SystemExit(f'unexpected keys {list(d)}; update export/build for the new shape')
    os.makedirs(a.dst, exist_ok=True)
    P = lambda *p: os.path.join(a.dst, *p)

    R, K, F, C, KC, G, D = d['R'], d['K'], d['F'], d['C'], d['KC'], d['G'], d['D']

    # lookup tables
    write_csv(P('regions.csv'), ['region_id', 'name'], [[i, n] for i, n in R])
    write_csv(P('courses.csv'), ['course_id', 'name'], [[i, n] for i, n in K])
    write_csv(P('families.csv'), ['family_id', 'name', 'course_id', 'sub_groups'],
              [[fid, name, K[ki][0], join(subs)] for fid, name, ki, subs in F])
    write_csv(P('cuisines.csv'), ['cuisine_id', 'name', 'region_id', 'regional_styles'],
              [[cid, name, R[ri][0], join(tags)] for cid, name, ri, tags, _c in C])

    # dishes: D row = [id, name, group_index, score, gloss, also, tag, cell, compact, map_sub_index, sub_index]
    dish_rows, geo_dishes = [], {}
    for did, name, gi, score, gloss, also, tag, cell, comp, si, sv in D:
        g = G[gi]
        ci, ki = KC[g[0]][0], KC[g[0]][1]
        fam = F[g[1]]
        if fam[2] != ki:
            raise SystemExit(f'{did}: group course differs from family course')
        dish_rows.append([did, name, C[ci][0], fam[0], score, gloss, join([C[x][0] for x in also]), tag, fam[3][sv]])
        map_sub = fam[3][g[4][si][0]] if si >= 0 else None
        geo_dishes[did] = [cell, comp if comp else None, map_sub]
    write_csv(P('dishes.csv'),
              ['dish_id', 'dish', 'cuisine_id', 'family_id', 'popularity_1_100', 'description',
               'also_cooked_in', 'regional_style', 'sub_group'], dish_rows)

    # recipes, in data.json order
    write_csv(P('recipes.csv'), ['dish_id', 'dish', 'title', 'cook', 'source', 'url', 'note'],
              [[D[di][0], D[di][1], t, a_, s, u, n] for di, t, a_, s, u, n in d['Rc']])

    # links
    write_csv(P('dish-links.csv'), ['dish_a_id', 'dish_a', 'dish_b_id', 'dish_b', 'why', 'kind'],
              [[D[x][0], D[x][1], D[y][0], D[y][1], why, kind] for x, y, why, kind in d['L']])

    # cookbooks
    write_csv(P('cookbooks.csv'),
              ['title', 'author', 'year', 'why', 'cuisines', 'families', 'dishes', 'regional_style'],
              [[t, au, yr, why, join(['general' if x == -1 else C[x][0] for x in cs]),
                join([F[x][0] for x in fs]), join([D[x][0] for x in ds]), tag]
               for t, au, yr, why, cs, fs, ds, tag in d['B']])

    # flavor profiles + vocabulary
    vocab = {k: set() for k in ('form', 'base', 'protein', 'flavor', 'technique')}
    prof_rows = []
    cuisine_of = {}
    for did, _n, gi, *_ in D:
        cuisine_of[did] = C[KC[G[gi][0]][0]][1]
    for di, form, base, prot, flav, tech, heat, rich, effort in d['P']:
        vocab['form'].add(form)
        for k, v in (('base', base), ('protein', prot), ('flavor', flav), ('technique', tech)):
            vocab[k].update(v)
        prof_rows.append([D[di][0], D[di][1], cuisine_of[D[di][0]], form, join(base), join(prot), join(flav),
                          join(tech), heat, rich, effort])
    write_csv(P('flavor-profiles.csv'), PROFILE_COLS, prof_rows)
    if d.get('H'):  # v45: dish histories for the family tree
        write_csv(P('dish-history.csv'), ['dish_id', 'dish', 'year', 'when', 'confidence', 'parents', 'story'],
                  [[D[di][0], D[di][1], year, when, ['high', 'medium', 'low'][conf], join([D[p][0] for p in ps]), story]
                   for di, year, when, conf, ps, story in d['H']])
    if d.get('W'):  # v48: Worth it, cost against payoff
        names = {x[0]: x[1] for x in D}
        num = lambda v: str(int(v)) if float(v) == int(v) else repr(float(v))
        write_csv(P('worth-floors.csv'), ['dish_id', 'dish', 'floor', 'stove_min', 'total_min', 'money_usd', 'shortcut'],
                  [[did, names[did], num(e['f']), e['b'][0], e['b'][1], num(e['b'][2]), e['s']] for did, e in d['W'].items()])
        up = []
        for did, e in d['W'].items():
            for axis, opts in e['a']:
                for k, (o, st, tt, mo, sk, gear, plan, pay, what) in enumerate(opts):
                    up.append([did, axis, o, 'no' if k else 'yes', st, tt, num(mo), sk, gear, 'yes' if plan else 'no', num(pay), what])
        write_csv(P('upgrades.csv'), ['dish_id', 'axis', 'option', 'is_shortcut', 'stove_min', 'total_min', 'money_usd',
                                      'skill', 'gear', 'needs_plan', 'payoff', 'what_changes'], up)
        write_csv(P('worth-recipes.csv'), ['dish_id', 'url', 'picks'],
                  [[did, u, join(p)] for did, e in d['W'].items() for u, p in e['r'].items()])
    with open(P('profile-vocab.json'), 'w', encoding='utf-8') as f:
        json.dump({k: sorted(v) for k, v in vocab.items()}, f, ensure_ascii=False, indent=1)
        f.write('\n')

    # comparisons: one line per dish, recipes in their data.json order
    with open(P('comparisons.jsonl'), 'w', encoding='utf-8') as f:
        for did, e in d['X'].items():
            if list(e) != ['a', 'r']:
                raise SystemExit(f'comparison {did}: unexpected keys {list(e)}')
            n = len(e['a'])
            recs = []
            for url, row in e['r'].items():
                if len(row) != n + 4:
                    raise SystemExit(f'comparison {did} {url}: row length {len(row)}, expected {n + 4}')
                recs.append({'url': url, 'values': row[:n], 'minutes': row[n], 'serves': row[n + 1],
                             'pick': row[n + 2], 'basis': row[n + 3]})
            f.write(j({'dish_id': did, 'axes': e['a'], 'recipes': recs}) + '\n')

    # geometry: everything the lost tiler made, keyed by ids
    write_geometry(P('geometry.json'), [
        ('regions', {R[i][0]: cell for i, cell in enumerate(d['Rg'])}),
        ('cuisines', {c[0]: c[4] for c in C}),
        ('kc', [[C[ci][0], K[ki][0], cell] for ci, ki, cell in KC]),
        ('groups', [[C[KC[kci][0]][0], F[fi][0], cell, more if more else None,
                     [[F[fi][3][ni], sc] for ni, sc in sg] if sg else None]
                    for kci, fi, cell, more, sg in G]),
        ('dishes', geo_dishes),
    ])

    if d.get('T'):  # v49: Guided tours, one entry per tour with its stops in order
        with open(P('tours.json'), 'w', encoding='utf-8') as f:
            json.dump([{'tour_id': tid, 'title': title, 'blurb': blurb,
                        'stops': [{'dish_id': D[di][0], 'dish': D[di][1], 'text': text} for di, text in stops]}
                       for tid, title, blurb, stops in d['T']], f, ensure_ascii=False, indent=1)
            f.write('\n')

    print(f'exported {a.src} -> {a.dst}:{len(D)} dishes, {len(d["Rc"])} recipes, {len(d["P"])} profiles, '
          f'{len(d["L"])} links, {len(d["X"])} comparisons, {len(d["B"])} cookbooks')


if __name__ == '__main__':
    main()
