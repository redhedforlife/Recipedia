#!/usr/bin/env python3
"""Build data.json from the editable source files in data/source/.

    python3 pipeline/build_data.py --out /tmp/data.json   # any path
    python3 pipeline/build_data.py --uat                  # docs/uat/data.json
    python3 pipeline/build_data.py --prod                 # docs/data.json (only after UAT is approved)
    python3 pipeline/build_data.py --check                # validate only, write nothing

Validation runs first; any error stops the build before anything is written.
Warnings are printed but do not stop it (add --strict to make them errors).
"""
import argparse
import csv
import json
import os
import re
import sys
from urllib.parse import urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEP = '; '
LINK_KINDS = {'cousin', 'origin', 'variant', 'version', 'sibling', 'pairs', 'shares', 'cook'}  # KIND in index.html
BASIS = {'page', 'note'}
PROFILE_COLS = ['dish_id', 'dish', 'cuisine', 'form', 'base', 'protein', 'flavor', 'technique',
                'heat_0_3', 'richness_0_3', 'effort_1_3']
SCALES = {'heat_0_3': (0, 3), 'richness_0_3': (0, 3), 'effort_1_3': (1, 3)}
HISTORY_COLS = ['dish_id', 'dish', 'year', 'when', 'confidence', 'parents', 'story']  # dish-history.csv (optional)
CONFIDENCE = ['high', 'medium', 'low']


class Problems:
    def __init__(self):
        self.errors, self.warnings = [], []

    def err(self, msg):
        self.errors.append(msg)

    def warn(self, msg):
        self.warnings.append(msg)


def read_csv(path, header):
    with open(path, newline='', encoding='utf-8') as f:
        r = csv.reader(f)
        got = next(r)
        if got != header:
            raise SystemExit(f'{path}: header is {got}, expected {header}')
        rows = []
        for n, row in enumerate(r, start=2):
            if not row:
                continue
            if len(row) != len(header):
                raise SystemExit(f'{path} line {n}: {len(row)} cells, expected {len(header)}')
            rows.append((n, dict(zip(header, row))))
        return rows


def split(s):
    return [x.strip() for x in s.split(SEP.strip())] if s.strip() else []


def to_int(s, where, pr):
    try:
        if not re.fullmatch(r'-?\d+', s.strip()):
            raise ValueError
        return int(s)
    except ValueError:
        pr.err(f'{where}: {s!r} is not a whole number')
        return 0


def url_ok(u):
    if not u or u != u.strip() or re.search(r'\s', u):
        return False
    p = urlparse(u)
    return p.scheme in ('http', 'https') and '.' in p.netloc


def load_sources(src, pr):
    P = lambda *p: os.path.join(src, *p)
    d = {}

    regions = read_csv(P('regions.csv'), ['region_id', 'name'])
    courses = read_csv(P('courses.csv'), ['course_id', 'name'])
    families = read_csv(P('families.csv'), ['family_id', 'name', 'course_id', 'sub_groups'])
    cuisines = read_csv(P('cuisines.csv'), ['cuisine_id', 'name', 'region_id', 'regional_styles'])
    with open(P('geometry.json'), encoding='utf-8') as f:
        geo = json.load(f)

    def index(rows, key, what):
        out = {}
        for n, r in rows:
            k = r[key]
            if k in out:
                pr.err(f'{what} line {n}: duplicate id {k!r}')
            out[k] = len(out)
        return out

    ri = index(regions, 'region_id', 'regions.csv')
    ki = index(courses, 'course_id', 'courses.csv')
    fi = index(families, 'family_id', 'families.csv')
    ci = index(cuisines, 'cuisine_id', 'cuisines.csv')

    # R, K, F, C
    d['R'] = [[r['region_id'], r['name']] for _, r in regions]
    d['K'] = [[r['course_id'], r['name']] for _, r in courses]
    fam_subs, fam_course = [], []
    d['F'] = []
    for n, r in families:
        subs = split(r['sub_groups'])
        if len(set(subs)) != len(subs):
            pr.err(f'families.csv line {n}: repeated sub_group in {r["family_id"]}')
        if r['course_id'] not in ki:
            pr.err(f'families.csv line {n}: unknown course_id {r["course_id"]!r}')
        fam_subs.append(subs)
        fam_course.append(ki.get(r['course_id'], 0))
        d['F'].append([r['family_id'], r['name'], ki.get(r['course_id'], 0), subs])
    cui_tags = []
    C = []
    for n, r in cuisines:
        if r['region_id'] not in ri:
            pr.err(f'cuisines.csv line {n}: unknown region_id {r["region_id"]!r}')
        tags = split(r['regional_styles'])
        cui_tags.append(set(tags))
        cell = geo['cuisines'].get(r['cuisine_id'])
        if cell is None:
            pr.err(f'geometry.json: no cell for cuisine {r["cuisine_id"]!r}')
        C.append([r['cuisine_id'], r['name'], ri.get(r['region_id'], 0), tags, cell])
    d['C'] = C
    Rg = []
    for rid, _ in d['R']:
        if rid not in geo['regions']:
            pr.err(f'geometry.json: no cell for region {rid!r}')
        Rg.append(geo['regions'].get(rid))
    for k in geo['regions']:
        if k not in ri:
            pr.err(f'geometry.json: region {k!r} is not in regions.csv')
    for k in geo['cuisines']:
        if k not in ci:
            pr.err(f'geometry.json: cuisine {k!r} is not in cuisines.csv')

    # KC and G come straight from the geometry file, in its order
    KC, kc_at = [], {}
    for cid, kid, cell in geo['kc']:
        if cid not in ci or kid not in ki:
            pr.err(f'geometry.json kc: unknown cuisine/course {cid}/{kid}')
            continue
        if (cid, kid) in kc_at:
            pr.err(f'geometry.json kc: duplicate {cid}/{kid}')
        kc_at[(cid, kid)] = len(KC)
        KC.append([ci[cid], ki[kid], cell])
    G, g_at, g_subs = [], {}, []
    for cid, fid, cell, more, subs in geo['groups']:
        if fid not in fi:
            pr.err(f'geometry.json groups: unknown family {fid!r}')
            continue
        f = fi[fid]
        kc = kc_at.get((cid, d['K'][fam_course[f]][0]))
        if kc is None:
            pr.err(f'geometry.json groups: no kc cell for {cid}/{fid}')
            continue
        if (cid, fid) in g_at:
            pr.err(f'geometry.json groups: duplicate {cid}/{fid}')
        sg, names = 0, []
        if subs:
            sg = []
            for name, sc in subs:
                if name not in fam_subs[f]:
                    pr.err(f'geometry.json groups {cid}/{fid}: sub-group {name!r} not in families.csv')
                    continue
                sg.append([fam_subs[f].index(name), sc])
                names.append(name)
        g_at[(cid, fid)] = len(G)
        g_subs.append(names)
        G.append([kc, f, cell, more if more else 0, sg])
    d['Rg'], d['KC'], d['G'] = Rg, KC, G

    # D
    dishes = read_csv(P('dishes.csv'), ['dish_id', 'dish', 'cuisine_id', 'family_id', 'popularity_1_100',
                                        'description', 'also_cooked_in', 'regional_style', 'sub_group'])
    di, D = {}, []
    for n, r in dishes:
        w = f'dishes.csv line {n} ({r["dish_id"]})'
        did = r['dish_id']
        if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', did):
            pr.err(f'{w}: dish_id should be lowercase letters, digits and hyphens')
        if did in di:
            pr.err(f'{w}: duplicate dish_id')
        if not r['dish'].strip():
            pr.err(f'{w}: empty dish name')
        cid, fid = r['cuisine_id'], r['family_id']
        if cid not in ci:
            pr.err(f'{w}: unknown cuisine_id {cid!r}')
        if fid not in fi:
            pr.err(f'{w}: unknown family_id {fid!r}')
        gi = g_at.get((cid, fid))
        if gi is None and cid in ci and fid in fi:
            pr.err(f'{w}: no map area for {cid}/{fid} in geometry.json (the tiler is lost, so a dish can '
                   f'only go into a cuisine/family pair that is already on the map)')
        score = to_int(r['popularity_1_100'], w, pr)
        if not 1 <= score <= 100:
            pr.err(f'{w}: popularity {score} not in 1-100')
        also = []
        for x in split(r['also_cooked_in']):
            if x not in ci:
                pr.err(f'{w}: also_cooked_in has unknown cuisine {x!r}')
            else:
                also.append(ci[x])
        tag = r['regional_style']
        if tag and cid in ci and tag not in cui_tags[ci[cid]]:
            pr.err(f'{w}: regional_style {tag!r} is not one of {cid}\'s regional_styles')
        sv = 0
        if fid in fi:
            if r['sub_group'] in fam_subs[fi[fid]]:
                sv = fam_subs[fi[fid]].index(r['sub_group'])
            else:
                pr.err(f'{w}: sub_group {r["sub_group"]!r} is not in family {fid}')
        g = geo['dishes'].get(did)
        cell, comp, si = None, 0, -1
        if g is None:
            pr.err(f'{w}: no cell in geometry.json')
        else:
            cell, comp, map_sub = g
            comp = comp if comp else 0
            if map_sub is not None and gi is not None:
                if map_sub in g_subs[gi]:
                    si = g_subs[gi].index(map_sub)
                else:
                    pr.err(f'{w}: geometry map sub-group {map_sub!r} is not drawn in {cid}/{fid}')
        di[did] = len(D)
        D.append([did, r['dish'], gi if gi is not None else 0, score, r['description'], also, tag, cell, comp, si, sv])
    for k in geo['dishes']:
        if k not in di:
            pr.warn(f'geometry.json: cell for {k!r} but no such dish in dishes.csv (unused)')
    d['D'] = D
    names = {did: D[i][1] for did, i in di.items()}

    def dish_ref(did, name, w, col='dish_id'):
        if did not in di:
            pr.err(f'{w}: {col} {did!r} is not a dish')
            return None
        if name and name != names[did]:
            pr.warn(f'{w}: says {name!r} but {did} is {names[did]!r} (name column is ignored)')
        return di[did]

    # L
    d['L'], seen = [], set()
    for n, r in read_csv(P('dish-links.csv'), ['dish_a_id', 'dish_a', 'dish_b_id', 'dish_b', 'why', 'kind']):
        w = f'dish-links.csv line {n}'
        a = dish_ref(r['dish_a_id'], r['dish_a'], w, 'dish_a_id')
        b = dish_ref(r['dish_b_id'], r['dish_b'], w, 'dish_b_id')
        if r['kind'] not in LINK_KINDS:
            pr.err(f'{w}: kind {r["kind"]!r} not one of {sorted(LINK_KINDS)}')
        if a is not None and a == b:
            pr.err(f'{w}: links a dish to itself')
        pair = frozenset((r['dish_a_id'], r['dish_b_id']))
        if pair in seen:
            pr.warn(f'{w}: {r["dish_a_id"]} and {r["dish_b_id"]} are already linked')
        seen.add(pair)
        d['L'].append([a, b, r['why'], r['kind']])

    # Rc
    d['Rc'], seen, recipe_urls = [], set(), {}
    for n, r in read_csv(P('recipes.csv'), ['dish_id', 'dish', 'title', 'cook', 'source', 'url', 'note']):
        w = f'recipes.csv line {n}'
        x = dish_ref(r['dish_id'], r['dish'], w)
        if not url_ok(r['url']):
            pr.err(f'{w}: bad url {r["url"]!r}')
        for c in ('title', 'cook', 'source'):
            if not r[c].strip():
                pr.warn(f'{w}: empty {c}')
        if (r['dish_id'], r['url']) in seen:
            pr.err(f'{w}: {r["dish_id"]} already has {r["url"]}')
        seen.add((r['dish_id'], r['url']))
        recipe_urls.setdefault(r['dish_id'], set()).add(r['url'])
        d['Rc'].append([x, r['title'], r['cook'], r['source'], r['url'], r['note']])

    # B
    d['B'] = []
    for n, r in read_csv(P('cookbooks.csv'), ['title', 'author', 'year', 'why', 'cuisines', 'families',
                                               'dishes', 'regional_style']):
        w = f'cookbooks.csv line {n}'
        cs = []
        for x in split(r['cuisines']):
            if x == 'general':
                cs.append(-1)
            elif x in ci:
                cs.append(ci[x])
            else:
                pr.err(f'{w}: unknown cuisine {x!r}')
        fs = []
        for x in split(r['families']):
            if x in fi:
                fs.append(fi[x])
            else:
                pr.err(f'{w}: unknown family {x!r}')
        ds = []
        for x in split(r['dishes']):
            if x in di:
                ds.append(di[x])
            else:
                pr.err(f'{w}: unknown dish {x!r}')
        d['B'].append([r['title'], r['author'], to_int(r['year'], w, pr), r['why'], cs, fs, ds, r['regional_style']])

    # P
    with open(P('profile-vocab.json'), encoding='utf-8') as f:
        vocab = {k: set(v) for k, v in json.load(f).items()}
    d['P'], seen = [], set()
    for n, r in read_csv(P('flavor-profiles.csv'), PROFILE_COLS):
        w = f'flavor-profiles.csv line {n} ({r["dish_id"]})'
        x = dish_ref(r['dish_id'], r['dish'], w)
        if r['dish_id'] in seen:
            pr.err(f'{w}: second profile for this dish')
        seen.add(r['dish_id'])
        if r['form'] not in vocab['form']:
            pr.err(f'{w}: form {r["form"]!r} not in profile-vocab.json')
        lists = []
        for k in ('base', 'protein', 'flavor', 'technique'):
            vals = split(r[k])
            for v in vals:
                if v not in vocab[k]:
                    pr.err(f'{w}: {k} {v!r} not in profile-vocab.json')
            lists.append(vals)
        nums = []
        for k, (lo, hi) in SCALES.items():
            v = to_int(r[k], w, pr)
            if not lo <= v <= hi:
                pr.err(f'{w}: {k} = {v}, must be {lo}-{hi}')
            nums.append(v)
        d['P'].append([x, r['form'], *lists, *nums])

    # H: dish histories for the family tree (optional file). [dish, year, when, confidence 0-2, [parent dishes], story]
    d['H'] = []
    hp = P('dish-history.csv')
    if os.path.exists(hp):
        rows, hist = read_csv(hp, HISTORY_COLS), {}
        for n, r in rows:
            w = f'dish-history.csv line {n} ({r["dish_id"]})'
            x = dish_ref(r['dish_id'], r['dish'], w)
            if r['dish_id'] in hist:
                pr.err(f'{w}: second history for this dish')
            if r['confidence'] not in CONFIDENCE:
                pr.err(f'{w}: confidence {r["confidence"]!r} must be high, medium or low')
            if not r['when'].strip() or not r['story'].strip():
                pr.err(f'{w}: when and story must not be empty')
            if len(r['story']) > 160:
                pr.warn(f'{w}: story is {len(r["story"])} characters')
            hist[r['dish_id']] = (n, r, x, to_int(r['year'], w, pr), split(r['parents']))
        for did, (n, r, x, year, ps) in hist.items():
            w = f'dish-history.csv line {n} ({did})'
            if len(ps) > 2:
                pr.err(f'{w}: more than 2 parents')
            for p in ps:
                if p not in hist:
                    pr.err(f'{w}: parent {p!r} has no history row')
                elif hist[p][3] is not None and year is not None and hist[p][3] > year:
                    pr.err(f'{w}: older ({year}) than its parent {p} ({hist[p][3]})')
            def loops(i, seen):
                return i in seen or any(loops(p, seen | {i}) for p in hist.get(i, (0, 0, 0, 0, []))[4])
            if loops(did, set()):
                pr.err(f'{w}: its parents loop back to it')
            d['H'].append([x, year, r['when'], CONFIDENCE.index(r['confidence']) if r['confidence'] in CONFIDENCE else 2,
                           [hist[p][2] for p in ps if p in hist], r['story']])

    # X
    d['X'] = {}
    with open(P('comparisons.jsonl'), encoding='utf-8') as f:
        for n, line in enumerate(f, start=1):
            if not line.strip():
                continue
            w = f'comparisons.jsonl line {n}'
            e = json.loads(line)
            did = e['dish_id']
            if did not in di:
                pr.err(f'{w}: {did!r} is not a dish')
            if did in d['X']:
                pr.err(f'{w}: second comparison for {did}')
            axes = e['axes']
            rows = {}
            for rec in e['recipes']:
                u = rec['url']
                if not url_ok(u):
                    pr.err(f'{w}: bad url {u!r}')
                elif u not in recipe_urls.get(did, ()):
                    pr.warn(f'{w}: {did} has no recipe with url {u} (the app will not show this row)')
                if len(rec['values']) != len(axes):
                    pr.err(f'{w} {u}: {len(rec["values"])} values for {len(axes)} axes')
                for k in ('minutes', 'serves'):
                    if not isinstance(rec[k], int) or rec[k] < 0:
                        pr.err(f'{w} {u}: {k} must be a whole number >= 0')
                if rec['basis'] not in BASIS:
                    pr.err(f'{w} {u}: basis {rec["basis"]!r} not one of {sorted(BASIS)}')
                if u in rows:
                    pr.err(f'{w}: {u} listed twice')
                rows[u] = [*rec['values'], rec['minutes'], rec['serves'], rec['pick'], rec['basis']]
            d['X'][did] = {'a': axes, 'r': rows}

    # same key order as the app's data.json
    return {k: d[k] for k in ['Rg', 'R', 'K', 'F', 'C', 'KC', 'G', 'D', 'L', 'Rc', 'B', 'P', 'X', 'H']}


# v49: Guided tours (data/source/tours.json, optional). Adds d['T'] after the other keys:
# [[tour_id, title, blurb, [[dish index, text], ...]], ...]. The app's link is #t-<tour_id>, so an id has no dot
# and is not a cuisine id (#t-<cuisine>.<tag> is a regional style).
def load_tours(src, d, pr):
    tp = os.path.join(src, 'tours.json')
    if not os.path.exists(tp):
        return
    with open(tp, encoding='utf-8') as f:
        tours = json.load(f)
    di = {row[0]: i for i, row in enumerate(d['D'])}
    cuisine_ids = {c[0] for c in d['C']}
    d['T'], ids = [], set()
    for n, t in enumerate(tours, start=1):
        tid = t.get('tour_id', '')
        w = f'tours.json tour {n} ({tid})'
        if list(t) != ['tour_id', 'title', 'blurb', 'stops']:
            pr.err(f'{w}: keys must be tour_id, title, blurb, stops')
            continue
        if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', tid) or tid in cuisine_ids:
            pr.err(f'{w}: tour_id must be lowercase letters, digits and hyphens, and not a cuisine id')
        if tid in ids:
            pr.err(f'{w}: duplicate tour_id')
        ids.add(tid)
        if not t['title'].strip() or not t['blurb'].strip():
            pr.err(f'{w}: empty title or blurb')
        if not 2 <= len(t['stops']) <= 12:
            pr.err(f'{w}: {len(t["stops"])} stops (2 to 12 allowed)')
        elif not 5 <= len(t['stops']) <= 8:
            pr.warn(f'{w}: {len(t["stops"])} stops (5 to 8 is the aim)')
        stops, seen = [], set()
        for k, s in enumerate(t['stops'], start=1):
            ws = f'{w} stop {k}'
            if list(s) != ['dish_id', 'dish', 'text']:
                pr.err(f'{ws}: keys must be dish_id, dish, text')
                continue
            if s['dish_id'] not in di:
                pr.err(f'{ws}: dish_id {s["dish_id"]!r} is not a dish')
                continue
            if s['dish'] and s['dish'] != d['D'][di[s['dish_id']]][1]:
                pr.warn(f'{ws}: says {s["dish"]!r} but {s["dish_id"]} is {d["D"][di[s["dish_id"]]][1]!r} (name is ignored)')
            if s['dish_id'] in seen:
                pr.err(f'{ws}: {s["dish_id"]} is already a stop')
            seen.add(s['dish_id'])
            if not s['text'].strip():
                pr.err(f'{ws}: empty text')
            elif len(s['text']) > 280:
                pr.warn(f'{ws}: text is {len(s["text"])} characters')
            stops.append([di[s['dish_id']], s['text']])
        d['T'].append([tid, t['title'], t['blurb'], stops])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', default=os.path.join(ROOT, 'data', 'source'))
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--out', help='write data.json here')
    g.add_argument('--uat', action='store_true', help='write docs/uat/data.json')
    g.add_argument('--prod', action='store_true', help='write docs/data.json (the live site)')
    g.add_argument('--check', action='store_true', help='validate only')
    ap.add_argument('--strict', action='store_true', help='treat warnings as errors')
    a = ap.parse_args()

    pr = Problems()
    d = load_sources(a.src, pr)
    load_tours(a.src, d, pr)  # v49: Guided tours
    for m in pr.warnings[:30]:
        print('WARNING', m)
    if len(pr.warnings) > 30:
        print(f'... and {len(pr.warnings) - 30} more warnings')
    if pr.errors or (a.strict and pr.warnings):
        for m in pr.errors[:50]:
            print('ERROR', m, file=sys.stderr)
        if len(pr.errors) > 50:
            print(f'... and {len(pr.errors) - 50} more errors', file=sys.stderr)
        print(f'BUILD FAILED: {len(pr.errors)} errors, {len(pr.warnings)} warnings. Nothing written.', file=sys.stderr)
        sys.exit(1)

    with_recipe = len({r[0] for r in d['Rc']})
    print(f'dishes {len(d["D"]):,} | recipes {len(d["Rc"]):,} | dishes with a recipe {with_recipe:,} | '
          f'profiles {len(d["P"]):,} | links {len(d["L"]):,} | comparisons {len(d["X"]):,} | '
          f'cookbooks {len(d["B"]):,} | histories {len(d["H"]):,} | warnings {len(pr.warnings)}')
    if d.get('T'):  # v49: Guided tours
        print(f'tours {len(d["T"])} | tour stops {sum(len(t[3]) for t in d["T"])}')
    if a.check:
        return
    out = a.out or os.path.join(ROOT, 'docs', 'uat' if a.uat else '', 'data.json')
    tmp = out + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(d, f, separators=(',', ':'), ensure_ascii=False)
    os.replace(tmp, out)
    print(f'wrote {out}')


if __name__ == '__main__':
    main()
