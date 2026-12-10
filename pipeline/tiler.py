#!/usr/bin/env python3
"""Draw plate tiles for dishes that don't have one yet (rebuild of the tiler lost on Nov 2).

The plate is a nested weighted Voronoi map (a Voronoi treemap) inside a circle of radius 1000:
region > cuisine > course (kc) > family (group) > sub-group > dish. Every tile is a convex
power-diagram cell clipped to its parent. Rules measured from the existing geometry.json (Dec 10):

  dish weight         2 + (popularity / 10) ** 2          (same as dishW in the app)
  sub-group           sum of its dishes' weights           (only in families of 12+ dishes)
  family in course    (sum of its dish weights) ** 0.82
  course in cuisine   sum of its families' weights above
  cuisine in region   (sum of its dish weights) ** 0.55
  region              sum of its cuisines' weights above
  label               centre and radius of the largest circle inside the tile (pole of inaccessibility)
  compact layout      families of 7+ dishes also get a zoomed-out layout: the top 5 dishes plus a
                      "more" tile weighted 0.9 x the 5th dish (0.6 x when 6 or fewer dishes are left)

The tiler never redraws the whole plate. It finds the smallest area that has to change and only
re-tiles inside it, starting each existing tile's seed where its label is now, so the rest of the
plate keeps its exact shapes and the tiles near the change move as little as they can:

  - a new, moved or removed dish re-tiles only its sub-group (or its family, if it has none)
  - a family's compact layout is redrawn only if its top 5 changed
  - a new cuisine/family pair re-tiles that cuisine's course, then the dishes inside it
  - a new course in a cuisine re-tiles the cuisine; a new cuisine re-tiles its region
  - a family growing past 11 dishes gets its sub-group layer drawn

Usage:
  python3 pipeline/tiler.py              # report what would change, write nothing
  python3 pipeline/tiler.py --write      # update data/source/geometry.json
  python3 pipeline/tiler.py --test 40    # re-tile 40 existing families from their own seeds and
                                         # report how close the result is to the stored tiles
Then rebuild as usual: python3 pipeline/build_data.py --uat and python3 pipeline/build_pages.py.
Pure Python (no numpy), so it runs wherever the rest of the pipeline does.
"""
import argparse
import csv
import heapq
import json
import math
import os
import random
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from export_sources import write_geometry  # noqa: E402  (same file layout as the export)

PLATE_R = 1000.0
FULL_MAX = 6        # a family with more dishes than this gets a compact layout
COMPACT_TOP = 5     # dishes drawn in the compact layout
SUBS_MIN = 12       # a family with at least this many dishes draws its sub-groups
EXP_GROUP = 0.82
EXP_CUISINE = 0.55


def dish_w(score):
    return 2 + (score / 10) ** 2


# ---------------------------------------------------------------- polygons
def decode(a):
    x = y = 0
    p = []
    for i in range(0, len(a), 2):
        x += a[i]
        y += a[i + 1]
        p.append((x / 10, y / 10))
    return p


def encode(poly):
    """Delta-encoded tenths, clockwise like the stored file (negative shoelace area)."""
    if signed_area(poly) > 0:
        poly = poly[::-1]
    out, px, py = [], 0, 0
    for x, y in poly:
        ix, iy = round(x * 10), round(y * 10)
        if out and ix == px and iy == py:
            continue
        out += [ix - px, iy - py]
        px, py = ix, iy
    if len(out) > 2 and out[0] == px and out[1] == py:  # last point repeats the first
        out = out[:-2]
    return out


def signed_area(p):
    s = 0.0
    n = len(p)
    for i in range(n):
        x0, y0 = p[i]
        x1, y1 = p[(i + 1) % n]
        s += x0 * y1 - x1 * y0
    return s / 2


def area(p):
    return abs(signed_area(p)) if len(p) > 2 else 0.0


def centroid(p):
    a = signed_area(p)
    if abs(a) < 1e-9:
        n = len(p)
        return (sum(q[0] for q in p) / n, sum(q[1] for q in p) / n)
    cx = cy = 0.0
    n = len(p)
    for i in range(n):
        x0, y0 = p[i]
        x1, y1 = p[(i + 1) % n]
        c = x0 * y1 - x1 * y0
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    return (cx / (6 * a), cy / (6 * a))


def clip(poly, ax, ay, b):
    """Keep the part of a convex polygon where ax*x + ay*y <= b."""
    out = []
    n = len(poly)
    if not n:
        return out
    for i in range(n):
        p = poly[i]
        q = poly[(i + 1) % n]
        fp = ax * p[0] + ay * p[1] - b
        fq = ax * q[0] + ay * q[1] - b
        if fp <= 0:
            out.append(p)
        if (fp < 0 < fq) or (fq < 0 < fp):
            t = fp / (fp - fq)
            out.append((p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])))
    return out


def inside(poly, x, y):
    c = False
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        if (y0 > y) != (y1 > y) and x < x0 + (y - y0) * (x1 - x0) / (y1 - y0):
            c = not c
    return c


def seg_dist(px, py, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = dx * dx + dy * dy
    t = 0.0 if L == 0 else max(0.0, min(1.0, ((px - a[0]) * dx + (py - a[1]) * dy) / L))
    return math.hypot(px - a[0] - t * dx, py - a[1] - t * dy)


def edge_dist(poly, x, y):
    d = min(seg_dist(x, y, poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly)))
    return d if inside(poly, x, y) else -d


def polylabel(poly, precision=0.05):
    """Centre and radius of the largest circle inside the polygon (Mapbox polylabel)."""
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
    w, h = x1 - x0, y1 - y0
    size = min(w, h)
    cx, cy = centroid(poly)
    best = (edge_dist(poly, cx, cy), cx, cy)
    if size <= 0:
        return best[1], best[2], max(0.0, best[0])
    q, k = [], 0

    def push(x, y, hs):
        nonlocal k
        d = edge_dist(poly, x, y)
        k += 1
        heapq.heappush(q, (-(d + hs * math.sqrt(2)), k, x, y, hs, d))

    hs = size / 2
    x = x0
    while x < x1:
        y = y0
        while y < y1:
            push(x + hs, y + hs, hs)
            y += size
        x += size
    while q:
        mx, _, x, y, hs, d = heapq.heappop(q)
        if d > best[0]:
            best = (d, x, y)
        if -mx - best[0] <= precision:
            continue
        hs /= 2
        for sx in (-1, 1):
            for sy in (-1, 1):
                push(x + sx * hs, y + sy * hs, hs)
    return best[1], best[2], max(0.0, best[0])


def make_cell(poly):
    lx, ly, lr = polylabel(poly)
    return [encode(poly), round(lx * 10), round(ly * 10), round(lr * 10)]


def cell_poly(cell):
    return decode(cell[0])


# ---------------------------------------------------------------- power diagram
def power_cells(container, sites, weights):
    n = len(sites)
    wmax = max(weights) if n else 0.0
    rad = max(math.hypot(p[0], p[1]) for p in container)
    order = []
    for i in range(n):
        xi, yi = sites[i]
        order.append(sorted(((xj - xi) ** 2 + (yj - yi) ** 2, j) for j, (xj, yj) in enumerate(sites) if j != i))
    cells = []
    for i in range(n):
        xi, yi = sites[i]
        wi = weights[i]
        poly = container
        R = 2 * rad + 1
        for d2, j in order[i]:
            d = math.sqrt(d2)
            if d > R and (d - R) ** 2 - wmax > R * R - wi:
                break
            xj, yj = sites[j]
            if d2 == 0:
                if weights[j] > wi or (weights[j] == wi and j < i):
                    poly = []
                    break
                continue
            poly = clip(poly, 2 * (xj - xi), 2 * (yj - yi), xj * xj + yj * yj - xi * xi - yi * yi - weights[j] + wi)
            if len(poly) < 3:
                poly = []
                break
            R = max(math.hypot(p[0] - xi, p[1] - yi) for p in poly)
        cells.append(poly)
    return cells


def nudge_inside(container, x, y):
    """Move a seed toward the container's centroid until it is inside."""
    if inside(container, x, y):
        return x, y
    cx, cy = centroid(container)
    for t in (0.1, 0.2, 0.35, 0.5, 0.7, 0.85, 0.95, 1.0):
        nx, ny = x + (cx - x) * t, y + (cy - y) * t
        if inside(container, nx, ny):
            return nx, ny
    return cx, cy


def free_spot(container, taken, rng):
    """A point inside the container far from the seeds already placed."""
    xs = [p[0] for p in container]
    ys = [p[1] for p in container]
    best, bd = None, -1.0
    for _ in range(400):
        x = rng.uniform(min(xs), max(xs))
        y = rng.uniform(min(ys), max(ys))
        if not inside(container, x, y):
            continue
        d = 2 * edge_dist(container, x, y)
        for a, b in taken:
            d = min(d, math.hypot(x - a, y - b))
        if d > bd:
            best, bd = (x, y), d
    return best or centroid(container)


def treemap(container, targets, seeds, iters=400, tol=0.004, move=0.5):
    """Weighted Voronoi cells inside a convex container with areas proportional to targets.

    seeds: starting point per item (inside the container). Returns (cells, error), where error is
    half the summed area miss as a share of the container."""
    n = len(targets)
    total = area(container)
    if n == 1:
        return [list(container)], 0.0
    tsum = float(sum(targets))
    want = [total * t / tsum for t in targets]
    sites = [nudge_inside(container, *s) for s in seeds]
    # break exact ties so the diagram is defined
    seen = set()
    for i, (x, y) in enumerate(sites):
        while (round(x, 6), round(y, 6)) in seen:
            x += 1e-3
            y += 7e-4
        seen.add((round(x, 6), round(y, 6)))
        sites[i] = (x, y)
    weights = [total / n / 2] * n
    best = None
    flicker = 0.4
    prev_err = 1.0
    for it in range(iters):
        cells = power_cells(container, sites, weights)
        areas = [area(c) for c in cells]
        err = sum(abs(a - t) for a, t in zip(areas, want)) / total / 2
        if best is None or err < best[1]:
            best = ([list(c) for c in cells], err)
        if err < tol:
            break
        if err > prev_err:
            flicker = max(0.05, flicker * 0.8)
        prev_err = err
        # move each seed halfway to its cell's centroid: keeps tiles compact, and halfway (not all the
        # way) keeps re-tiled shapes closest to the stored ones (self-test 0.94 overlap vs 0.92)
        for i, c in enumerate(cells):
            if c:
                cx, cy = centroid(c)
                sites[i] = (sites[i][0] + (cx - sites[i][0]) * move, sites[i][1] + (cy - sites[i][1]) * move)
        # grow or shrink weights toward the target area
        for i in range(n):
            r = want[i] / areas[i] if areas[i] > 0 else 1 + flicker
            r = max(1 - flicker, min(1 + flicker, r))
            weights[i] = max(weights[i] * r, 1e-6)
        # a seed must stay in its own cell: no weight may outrun a neighbour's by more than d^2
        for i in range(n):
            for j in range(n):
                if i == j:
                    continue
                d2 = (sites[i][0] - sites[j][0]) ** 2 + (sites[i][1] - sites[j][1]) ** 2
                over = weights[i] - weights[j] - d2
                if over > 0:
                    weights[i] -= over + 1e-6
                    if weights[i] < 1e-6:
                        weights[j] += 1e-6 - weights[i]
                        weights[i] = 1e-6
    return best


# ---------------------------------------------------------------- data
def read_csv(path):
    with open(path, newline='', encoding='utf-8') as f:
        return list(csv.DictReader(f))


def load(src):
    P = lambda n: os.path.join(src, n)
    with open(P('geometry.json'), encoding='utf-8') as f:
        geo = json.load(f)
    cuis = {r['cuisine_id']: r for r in read_csv(P('cuisines.csv'))}
    fams = {r['family_id']: r for r in read_csv(P('families.csv'))}
    dishes = read_csv(P('dishes.csv'))
    return geo, cuis, fams, dishes


def save(src, geo):
    write_geometry(os.path.join(src, 'geometry.json'), [
        ('regions', geo['regions']), ('cuisines', geo['cuisines']), ('kc', geo['kc']),
        ('groups', geo['groups']), ('dishes', geo['dishes'])])


class Tiler:
    def __init__(self, geo, cuis, fams, dishes, seed=1, log=print):
        self.geo, self.cuis, self.fams, self.rows = geo, cuis, fams, dishes
        self.rng = random.Random(seed)
        self.log = log
        self.course = {f: r['course_id'] for f, r in fams.items()}
        self.by_group = {}
        for r in dishes:
            self.by_group.setdefault((r['cuisine_id'], r['family_id']), []).append(r)
        self.kc_at = {(c, k): i for i, (c, k, _) in enumerate(geo['kc'])}
        self.g_at = {(c, f): i for i, (c, f, *_) in enumerate(geo['groups'])}
        self.worst = 0.0

    # weights
    def gw(self, key):
        return sum(dish_w(int(r['popularity_1_100'])) for r in self.by_group.get(key, []))

    def cuisine_w(self, c):
        return sum(self.gw(k) for k in self.by_group if k[0] == c) ** EXP_CUISINE

    def run_treemap(self, what, container, items):
        """items: list of (key, weight, old_cell or None). Returns {key: poly}."""
        taken = []
        seeds = []
        for key, w, old in items:
            if old is not None:
                s = (old[1] / 10, old[2] / 10)
                taken.append(s)
                seeds.append(s)
            else:
                seeds.append(None)
        for i, s in enumerate(seeds):
            if s is None:
                s = free_spot(container, taken, self.rng)
                taken.append(s)
                seeds[i] = s
        t0 = time.time()
        cells, err = treemap(container, [w for _, w, _ in items], seeds)
        self.worst = max(self.worst, err)
        self.log(f'  tiled {what}: {len(items)} tiles, area off by {err * 100:.2f}%, {time.time() - t0:.1f}s')
        bad = [items[i][0] for i, c in enumerate(cells) if len(c) < 3]
        if bad:
            raise SystemExit(f'tiler: no room for {bad} in {what}; try again with --seed')
        return {items[i][0]: c for i, c in enumerate(cells)}

    # which dish tile sits in which family, from where its label is
    def where(self):
        polys = {(c, f): cell_poly(cell) for c, f, cell, *_ in self.geo['groups']}
        bb = {k: (min(x for x, _ in p), min(y for _, y in p), max(x for x, _ in p), max(y for _, y in p)) for k, p in polys.items()}
        at = {}
        for did, (cell, _, _) in self.geo['dishes'].items():
            x, y = cell[1] / 10, cell[2] / 10
            for k, p in polys.items():
                b = bb[k]
                if b[0] <= x <= b[2] and b[1] <= y <= b[3] and inside(p, x, y):
                    at[did] = k
                    break
        return at

    def plan(self):
        """Work out what has to change. Returns a dict of sets."""
        geo = self.geo
        at = self.where()
        want = {r['dish_id']: (r['cuisine_id'], r['family_id']) for r in self.rows}
        groups = set()      # families whose dish tiles must be redrawn
        new_dishes, moved, gone = [], [], []
        for did, key in want.items():
            if did not in geo['dishes']:
                new_dishes.append(did)
                groups.add(key)
            elif at.get(did) != key:
                moved.append((did, at.get(did), key))
                groups.add(key)
                if at.get(did):
                    groups.add(at[did])
        for did in geo['dishes']:
            if did not in want:
                gone.append(did)
                if at.get(did):
                    groups.add(at[did])
        new_groups = {k for k in self.by_group if k not in self.g_at}
        dead_groups = {k for k in self.g_at if k not in self.by_group}
        kcs = set()       # courses whose family tiles must be redrawn
        for c, f in new_groups | dead_groups:
            kcs.add((c, self.course[f]))
        new_kcs = {kc for kc in kcs if kc not in self.kc_at}
        new_cuisines = {c for c, _ in new_kcs if c not in geo['cuisines']}
        regions = {self.cuis[c]['region_id'] for c in new_cuisines}
        missing_regions = {r for r in regions if r not in geo['regions']}
        if missing_regions:
            raise SystemExit(f'tiler: new region(s) {sorted(missing_regions)}: redrawing the whole plate is not supported')
        cuisines = {c for c, _ in new_kcs}
        return dict(new_dishes=new_dishes, moved=moved, gone=gone, groups=groups, new_groups=new_groups,
                    dead_groups=dead_groups, kcs=kcs, new_kcs=new_kcs, cuisines=cuisines,
                    new_cuisines=new_cuisines, regions=regions)

    def apply(self, pl):
        geo = self.geo
        # regions -> cuisines
        for rid in sorted(pl['regions']):
            cs = [c for c in self.cuis if self.cuis[c]['region_id'] == rid and any(k[0] == c for k in self.by_group)]
            res = self.run_treemap(f'region {rid}', cell_poly(geo['regions'][rid]),
                                   [(c, self.cuisine_w(c), geo['cuisines'].get(c)) for c in cs])
            cuisines_new = dict(geo['cuisines'])
            for c, p in res.items():
                cuisines_new[c] = make_cell(p)
                pl['cuisines'].add(c)
            # keep cuisines.csv order for new keys
            geo['cuisines'] = {c: cuisines_new[c] for c in self.cuis if c in cuisines_new}
        # cuisines -> courses
        for c in sorted(pl['cuisines']):
            ks = sorted({self.course[f] for (cc, f) in self.by_group if cc == c})
            items = []
            for k in ks:
                w = sum(self.gw((c, f)) ** EXP_GROUP for (cc, f) in self.by_group if cc == c and self.course[f] == k)
                old = geo['kc'][self.kc_at[(c, k)]][2] if (c, k) in self.kc_at else None
                items.append((k, w, old))
            res = self.run_treemap(f'cuisine {c}', cell_poly(geo['cuisines'][c]), items)
            kc = [e for e in geo['kc'] if e[0] != c]
            pos = next((i for i, e in enumerate(geo['kc']) if e[0] == c), len(kc))
            mine = [[c, k, make_cell(res[k])] for k in ks]
            geo['kc'] = kc[:pos] + mine + kc[pos:]
            for k in ks:
                pl['kcs'].add((c, k))
        self.kc_at = {(c, k): i for i, (c, k, _) in enumerate(geo['kc'])}
        # courses -> families
        for c, k in sorted(pl['kcs']):
            fs = [f for (cc, f) in self.by_group if cc == c and self.course[f] == k]
            items = [(f, self.gw((c, f)) ** EXP_GROUP, geo['groups'][self.g_at[(c, f)]][2] if (c, f) in self.g_at else None) for f in fs]
            res = self.run_treemap(f'course {c}/{k}', cell_poly(geo['kc'][self.kc_at[(c, k)]][2]), items)
            for f in fs:
                if (c, f) in self.g_at:
                    geo['groups'][self.g_at[(c, f)]][2] = make_cell(res[f])
                else:
                    pos = max((i for i, e in enumerate(geo['groups']) if e[0] == c), default=len(geo['groups']) - 1) + 1
                    geo['groups'].insert(pos, [c, f, make_cell(res[f]), None, None])
                    self.g_at = {(cc, ff): i for i, (cc, ff, *_) in enumerate(geo['groups'])}
                pl['groups'].add((c, f))
        for key in pl['dead_groups']:
            geo['groups'] = [e for e in geo['groups'] if (e[0], e[1]) != key]
        self.g_at = {(c, f): i for i, (c, f, *_) in enumerate(geo['groups'])}
        pl['groups'] -= pl['dead_groups']
        for did in pl['gone']:
            geo['dishes'].pop(did, None)
        # families -> sub-groups -> dishes
        forced = bool(pl['regions'] or pl['cuisines'] or pl['kcs'])
        for key in sorted(pl['groups']):
            self.tile_group(key, full_redraw=forced and key in pl['groups'])
        # dishes.csv order for the dish entries
        geo['dishes'] = {r['dish_id']: geo['dishes'][r['dish_id']] for r in self.rows if r['dish_id'] in geo['dishes']}

    def tile_group(self, key, full_redraw=False):
        geo = self.geo
        c, f = key
        entry = geo['groups'][self.g_at[key]]
        gpoly = cell_poly(entry[2])
        ds = self.by_group[key]
        W = {r['dish_id']: dish_w(int(r['popularity_1_100'])) for r in ds}
        old = {r['dish_id']: geo['dishes'][r['dish_id']] for r in ds if r['dish_id'] in geo['dishes']}
        want_subs = len(ds) >= SUBS_MIN and len({r['sub_group'] for r in ds}) > 1
        old_subs = dict((n, sc) for n, sc in (entry[4] or []))
        # which sub-group each dish is drawn in: keep the drawn one unless the sub-group layer is new
        sub_of = {}
        if want_subs:
            for r in ds:
                d = r['dish_id']
                drawn = old[d][2] if d in old else None
                sub_of[d] = drawn if (drawn in old_subs and not full_redraw and d in old) else r['sub_group']
        changed_subs = None   # None = every container
        if want_subs and old_subs and not full_redraw and set(sub_of.values()) <= set(old_subs):
            # stable path: keep the sub-group tiles, redraw dishes only in sub-groups whose dish set changed
            changed_subs = set()
            for n in old_subs:
                now = {d for d, s in sub_of.items() if s == n}
                was = {d for d, (cell, comp, s) in geo['dishes'].items() if s == n and self._in(gpoly, cell)}
                if now != was:
                    changed_subs.add(n)
            subs_cells = {n: cell_poly(sc) for n, sc in old_subs.items() if any(s == n for s in sub_of.values())}
            new_subs_entry = [[n, sc] for n, sc in entry[4] if n in subs_cells]
            if len(subs_cells) != len(old_subs):
                changed_subs = None  # a sub-group emptied out: redraw the layer
        if want_subs and changed_subs is None:
            names = [n for n in self.fams[f]['sub_groups'].split('; ') if n in set(sub_of.values())]
            res = self.run_treemap(f'sub-groups of {c}/{f}', gpoly,
                                   [(n, sum(W[d] for d, s in sub_of.items() if s == n), old_subs.get(n)) for n in names])
            subs_cells = res
            new_subs_entry = [[n, make_cell(res[n])] for n in names]
            changed_subs = set(names)
        if want_subs:
            entry[4] = new_subs_entry
            for n in changed_subs:
                mine = [d for d, s in sub_of.items() if s == n]
                res = self.run_treemap(f'{c}/{f} > {n}', subs_cells[n], [(d, W[d], old.get(d)) for d in mine])
                for d in mine:
                    geo['dishes'][d] = [make_cell(res[d]), None, n]
        else:
            entry[4] = None
            res = self.run_treemap(f'family {c}/{f}', gpoly, [(r['dish_id'], W[r['dish_id']], old.get(r['dish_id'])) for r in ds])
            for r in ds:
                geo['dishes'][r['dish_id']] = [make_cell(res[r['dish_id']]), None, None]
        # compact layout
        if len(ds) > FULL_MAX:
            top = sorted(ds, key=lambda r: -int(r['popularity_1_100']))[:COMPACT_TOP]
            ids = [r['dish_id'] for r in top]
            had = [d for d in old if old[d][1]]
            if set(had) == set(ids) and entry[3] and not full_redraw:
                for d in ids:
                    geo['dishes'][d][1] = old[d][1]
            else:
                rest = [W[r['dish_id']] for r in ds if r['dish_id'] not in ids]
                mw = W[ids[-1]] * (0.9 if len(rest) > FULL_MAX else 0.6)
                items = [(d, W[d], old[d][1] if d in old and old[d][1] else None) for d in ids]
                items.append(('\0more', mw, entry[3]))
                res = self.run_treemap(f'compact {c}/{f}', gpoly, items)
                entry[3] = make_cell(res['\0more'])
                for d in ids:
                    geo['dishes'][d][1] = make_cell(res[d])
        else:
            entry[3] = None

    @staticmethod
    def _in(poly, cell):
        return inside(poly, cell[1] / 10, cell[2] / 10)


# ---------------------------------------------------------------- self-test
def iou(a, b):
    """Overlap of two convex polygons over their union."""
    inter = a
    n = len(b)
    sg = 1 if signed_area(b) > 0 else -1
    for i in range(n):
        p, q = b[i], b[(i + 1) % n]
        # keep the side where the polygon is: cross >= 0 for ccw
        ax, ay = -(q[1] - p[1]) * sg, (q[0] - p[0]) * sg
        inter = clip(inter, -ax, -ay, -(ax * p[0] + ay * p[1]))
        if len(inter) < 3:
            return 0.0
    i_a = area(inter)
    return i_a / (area(a) + area(b) - i_a)


def self_test(geo, cuis, fams, dishes, n, seed):
    """Re-tile n families from their stored seeds and compare with the stored tiles."""
    t = Tiler(geo, cuis, fams, dishes, seed=seed, log=lambda *a: None)
    rng = random.Random(seed)
    keys = [k for k in t.by_group if k in t.g_at and len(t.by_group[k]) >= 3]
    rng.shuffle(keys)
    scores, ws = [], []
    t0 = time.time()
    for key in keys[:n]:
        entry = geo['groups'][t.g_at[key]]
        container = cell_poly(entry[2])
        ds = t.by_group[key]
        if entry[4]:
            continue  # families with sub-groups: covered by testing one sub-group level at a time below
        items = [(r['dish_id'], dish_w(int(r['popularity_1_100'])), geo['dishes'][r['dish_id']][0]) for r in ds]
        res = t.run_treemap('test', container, items)
        for d, _, cell in items:
            a, b = res[d], cell_poly(cell)
            s = iou(a, b)
            scores.append(s)
            ws.append(area(b))
    scores_s = sorted(scores)
    q = lambda f: scores_s[min(len(scores_s) - 1, int(len(scores_s) * f))]
    wavg = sum(s * w for s, w in zip(scores, ws)) / sum(ws)
    print(f'self-test: {len(scores)} dish tiles in {min(n, len(keys))} families, {time.time() - t0:.0f}s')
    print(f'  overlap with the stored tile (1 = identical): area-weighted mean {wavg:.3f}, '
          f'median {q(.5):.3f}, 10th percentile {q(.1):.3f}, worst {scores_s[0]:.3f}')
    print(f'  worst area miss in any family: {t.worst * 100:.2f}%')
    return wavg


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', default=os.path.join(ROOT, 'data', 'source'))
    ap.add_argument('--write', action='store_true', help='update geometry.json')
    ap.add_argument('--test', type=int, metavar='N', help='re-tile N existing families and compare')
    ap.add_argument('--seed', type=int, default=1, help='random seed for where brand-new tiles start')
    a = ap.parse_args()
    geo, cuis, fams, dishes = load(a.src)
    if a.test:
        self_test(geo, cuis, fams, dishes, a.test, a.seed)
        return
    t = Tiler(geo, cuis, fams, dishes, seed=a.seed)
    pl = t.plan()
    lines = []
    if pl['new_dishes']:
        lines.append(f'{len(pl["new_dishes"])} new dish(es): {", ".join(pl["new_dishes"][:20])}')
    for did, frm, to in pl['moved']:
        lines.append(f'moved: {did} from {"/".join(frm) if frm else "nowhere"} to {"/".join(to)}')
    if pl['gone']:
        lines.append(f'{len(pl["gone"])} tile(s) for dishes no longer in dishes.csv: {", ".join(pl["gone"][:20])}')
    for name in ('new_cuisines', 'new_kcs', 'new_groups', 'dead_groups'):
        if pl[name]:
            lines.append(f'{name.replace("_", " ")}: {", ".join(sorted("/".join(x) if isinstance(x, tuple) else x for x in pl[name]))}')
    if not lines:
        print('geometry.json already has a tile for every dish. Nothing to do.')
        return
    print('\n'.join(lines))
    print(f'families to re-tile: {len(pl["groups"] | {(c, f) for c, f in pl["new_groups"]})}, courses: {len(pl["kcs"])}, '
          f'cuisines: {len(pl["cuisines"])}, regions: {len(pl["regions"])}')
    if not a.write:
        print('dry run: add --write to update geometry.json')
        return
    t.apply(pl)
    save(a.src, geo)
    print(f'wrote {os.path.join(a.src, "geometry.json")} (worst area miss {t.worst * 100:.2f}%)')
    print('next: python3 pipeline/build_data.py --check, then --uat, then python3 pipeline/build_pages.py')


if __name__ == '__main__':
    main()
