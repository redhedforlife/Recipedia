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
re-tiles inside it. There it first redraws the stored tiles exactly (fit_power finds the weights
that drew them), starts each new tile as a dot at a free corner, and takes the room it needs from
the nearest tiles only. Everything outside that area keeps its exact shape:

  - a new, moved or removed dish re-tiles only its sub-group (or its family, if it has none)
  - a family's compact layout is redrawn only if its top 5 changed
  - a new cuisine/family pair re-tiles that cuisine's course, then the families inside it
  - a new course in a cuisine re-tiles the cuisine; a new cuisine re-tiles its region
  - a family crossing 12 dishes gets (or loses) its sub-group layer
  - a new region is not supported (it would redraw the whole plate)

Stored tiles keep their drawn size, even where popularity has changed since they were drawn.
--rebalance sizes every re-tiled tile by today's popularity instead (more tiles move).

Usage:
  python3 pipeline/tiler.py              # report what would change, write nothing
  python3 pipeline/tiler.py --write      # update data/source/geometry.json
  python3 pipeline/tiler.py --test 100   # check on 100 stored families: redraw them, add a dish
Try a new dish in a copy first: cp -r data/source /tmp/src, edit /tmp/src/dishes.csv, then
  python3 pipeline/tiler.py --src /tmp/src --write && python3 pipeline/build_data.py --src /tmp/src --check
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
MOVE = 0        # how far seeds drift toward their tile centres per step when re-tiling around stored tiles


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


def treemap(container, targets, sites, weights=None, iters=400, tol=0.002, move=0.5, clamp=True):
    """Weighted Voronoi cells inside a convex container with areas proportional to targets.

    sites: starting point per item; weights: optional starting power weights (from fit_power).
    Returns (cells, error, sites, weights), where error is half the summed area miss as a share
    of the container."""
    n = len(targets)
    total = area(container)
    if n == 1:
        return [list(container)], 0.0, list(sites), [0.0]
    tsum = float(sum(targets))
    want = [total * t / tsum for t in targets]
    sites = [nudge_inside(container, *s) for s in sites]
    seen = set()  # break exact ties so the diagram is defined
    for i, (x, y) in enumerate(sites):
        while (round(x, 6), round(y, 6)) in seen:
            x += 1e-3
            y += 7e-4
        seen.add((round(x, 6), round(y, 6)))
        sites[i] = (x, y)
    weights = list(weights) if weights else [0.0] * n
    best = None
    step = 0.7
    prev_err = 1.0
    for it in range(iters):
        cells = power_cells(container, sites, weights)
        areas = [area(c) for c in cells]
        err = sum(abs(a - t) for a, t in zip(areas, want)) / total / 2
        if best is None or err < best[1]:
            best = ([list(c) for c in cells], err, list(sites), list(weights))
        if err < tol:
            break
        if err > prev_err:
            step = max(0.1, step * 0.7)
        prev_err = err
        # move each seed part way to its cell's centroid: keeps tiles compact without drifting far
        # from where they were
        for i, c in enumerate(cells):
            if c and move:
                cx, cy = centroid(c)
                sites[i] = (sites[i][0] + (cx - sites[i][0]) * move, sites[i][1] + (cy - sites[i][1]) * move)
        # push each weight toward its target area. A weight change dw moves the cell's edges out by
        # about dw / (2 d), d the distance to the neighbouring seed (about 2 r), so the area grows by
        # about perimeter * dw / (4 r)
        for i in range(n):
            c = cells[i]
            a = areas[i]
            if a > 0:
                r = math.sqrt(a / math.pi)
                per = sum(math.hypot(c[k][0] - c[k - 1][0], c[k][1] - c[k - 1][1]) for k in range(len(c)))
                weights[i] += step * (want[i] - a) * 4 * r / per
            else:
                weights[i] += step * want[i] / math.pi
        # a seed must stay in its own cell: no weight may outrun a neighbour's by more than d^2.
        # Not needed (and harmful) when starting from fitted stored tiles, whose seeds can sit outside
        # their own tile
        for i in range(n if clamp else 0):
            for j in range(n):
                if i != j:
                    d2 = (sites[i][0] - sites[j][0]) ** 2 + (sites[i][1] - sites[j][1]) ** 2
                    if weights[i] - weights[j] > d2:
                        weights[i] = weights[j] + d2 * 0.999
    return best


def fit_power(polys):
    """Sites and weights whose power diagram redraws the given convex tiling (the stored tiles).

    A power diagram is the top of one plane per cell, z_i(x) = 2 p_i.x - |p_i|^2 + w_i. Across each
    shared edge the two planes meet on the edge's line, so a_j = a_i + l n and c_j = c_i - l h
    (a = 2p, c = w - |p|^2, edge line n.x = h, n from i to j, l > 0). Where three cells meet, the
    three l's must close up (l1 n1 + l2 n2 + l3 n3 = 0), which fixes their ratios. Solve the l's,
    walk the planes out from one cell, then pick the scale and shift that keep each site near its
    tile's centre. Returns (sites, weights) or None if the tiles don't form one connected piece."""
    n = len(polys)
    key = lambda p: (round(p[0] * 10), round(p[1] * 10))
    cen = [centroid(p) for p in polys]
    edges = {}
    for i, p in enumerate(polys):
        for k in range(len(p)):
            u, v = key(p[k - 1]), key(p[k])
            if u != v:
                edges.setdefault(frozenset((u, v)), []).append((i, p[k - 1], p[k]))
    adj = {}  # (i, j) i < j -> (n from i to j, h, endpoints)
    for e, lst in edges.items():
        if len(lst) != 2:
            continue
        (i, P, Q), (j, _, _) = lst
        if i == j:
            continue
        if i > j:
            i, j = j, i
        dx, dy = Q[0] - P[0], Q[1] - P[1]
        L = math.hypot(dx, dy)
        nx, ny = dy / L, -dx / L
        if nx * (cen[j][0] - cen[i][0]) + ny * (cen[j][1] - cen[i][1]) < 0:
            nx, ny = -nx, -ny
        adj[(i, j)] = ((nx, ny), nx * P[0] + ny * P[1], tuple(e))
    if n > 1 and not adj:
        return None
    # ratios of l where three cells meet
    at_vertex = {}
    for ij, (_, _, ends) in adj.items():
        for v in ends:
            at_vertex.setdefault(v, []).append(ij)
    logl = {ij: math.log(2 * math.hypot(cen[ij[1]][0] - cen[ij[0]][0], cen[ij[1]][1] - cen[ij[0]][1]) + 1e-9) for ij in adj}
    prior = dict(logl)
    cons = []  # (vertex, [(edge, log c)])
    for v, es in at_vertex.items():
        if len(es) != 3:
            continue
        cells = set(x for e in es for x in e)
        if len(cells) != 3:
            continue
        # orient each edge around the cycle: the sum of signed l n is zero in any orientation where
        # each normal points from the cell before to the cell after; use the cross products of the
        # other two normals (law of sines)
        ns = [adj[e][0] for e in es]
        cs = []
        for k in range(3):
            a, b = ns[(k + 1) % 3], ns[(k + 2) % 3]
            cr = abs(a[0] * b[1] - a[1] * b[0])
            cs.append(math.log(cr + 1e-12))
        cons.append(list(zip(es, cs)))
    for _ in range(200):
        mu = [sum(logl[e] - c for e, c in con) / 3 for con in cons]
        acc = {e: [prior[e] * 1e-3, 1e-3] for e in adj}
        for m, con in zip(mu, cons):
            for e, c in con:
                acc[e][0] += m + c
                acc[e][1] += 1
        logl = {e: s / w for e, (s, w) in acc.items()}
    # walk the planes out from cell 0, then smooth over every path
    a = [None] * n
    cc = [None] * n
    nb = {}
    for (i, j), ((nx, ny), h, _) in adj.items():
        l = math.exp(logl[(i, j)])
        nb.setdefault(i, []).append((j, l * nx, l * ny, -l * h))
        nb.setdefault(j, []).append((i, -l * nx, -l * ny, l * h))
    a[0], cc[0] = (0.0, 0.0), 0.0
    queue = [0]
    while queue:
        i = queue.pop()
        for j, ax, ay, dc in nb.get(i, []):
            if a[j] is None:
                a[j] = (a[i][0] + ax, a[i][1] + ay)
                cc[j] = cc[i] + dc
                queue.append(j)
    if any(x is None for x in a):
        return None
    for _ in range(50):
        for j in range(1, n):
            lst = nb[j]
            a[j] = (sum(a[i][0] - ax for i, ax, ay, dc in lst) / len(lst), sum(a[i][1] - ay for i, ax, ay, dc in lst) / len(lst))
            cc[j] = sum(cc[i] - dc for i, ax, ay, dc in lst) / len(lst)
    # gauge: planes s z + 2 t.x + c0 draw the same diagram. Choose s, t so sites s a/2 + t sit near
    # the tile centres
    q = [(x / 2, y / 2) for x, y in a]
    mqx, mqy = sum(x for x, _ in q) / n, sum(y for _, y in q) / n
    mgx, mgy = sum(x for x, _ in cen) / n, sum(y for _, y in cen) / n
    num = sum((q[i][0] - mqx) * (cen[i][0] - mgx) + (q[i][1] - mqy) * (cen[i][1] - mgy) for i in range(n))
    den = sum((q[i][0] - mqx) ** 2 + (q[i][1] - mqy) ** 2 for i in range(n))
    if den <= 0 or num <= 0:
        return None
    sc = num / den
    tx, ty = mgx - sc * mqx, mgy - sc * mqy
    sites = [(sc * x + tx, sc * y + ty) for x, y in q]
    # c' = s c + 2... (the shift adds 2 t.x to every plane, which leaves c alone) ; w = c' + |p'|^2
    weights = [sc * cc[i] + sites[i][0] ** 2 + sites[i][1] ** 2 for i in range(n)]
    m = min(weights)
    weights = [w - m for w in weights]
    return sites, weights


def new_site(container, sites, weights, cells, edge=False, retry=True):
    """Where to start a new tile: the tile corner farthest from any seed, with a weight that makes
    its cell start as a dot there. edge=True picks a corner on the container's rim (small dishes sit
    along the rim in the stored layouts, big ones inside)."""
    best, bd = None, -1.0
    for c in cells:
        for x, y in c:
            on_rim = abs(edge_dist(container, x, y)) < 0.05
            if on_rim != edge:
                continue
            d = min(math.hypot(x - a, y - b) for a, b in sites)
            if d > bd:
                best, bd = (x, y), d
    if best is None:
        if retry:
            return new_site(container, sites, weights, cells, not edge, False)
        best = centroid(container)
    cx, cy = centroid(container)
    x, y = best[0] + (cx - best[0]) * 0.02, best[1] + (cy - best[1]) * 0.02  # just inside the rim
    # power of the point to the diagram, minus a little: the new cell is tiny around the point
    pw = min((x - a) ** 2 + (y - b) ** 2 - w for (a, b), w in zip(sites, weights))
    return best, -pw - 1e-3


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
        self.rebalance = False  # True: size every re-tiled tile by today's popularity
        self.before = dict(geo['dishes'])  # dish tiles as stored, before any change
        self.reshaped = set()  # families whose own tile was redrawn

    # weights
    def gw(self, key):
        return sum(dish_w(int(r['popularity_1_100'])) for r in self.by_group.get(key, []))

    def cuisine_w(self, c):
        return sum(self.gw(k) for k in self.by_group if k[0] == c) ** EXP_CUISINE

    def run_treemap(self, what, container, items, holes=()):
        """items: list of (key, weight, old_cell or None); holes: labels of stored tiles that are
        going away. Returns {key: poly}.

        Stored tiles inside the container are first redrawn exactly (fit_power). New tiles start as
        dots at free corners. Unless --rebalance is given, stored tiles keep their drawn sizes and
        only the tiles nearest a change give up (or take) area, so the rest barely move. Then every
        weight is nudged until the areas are right; seeds stay put (MOVE)."""
        t0 = time.time()
        n = len(items)
        tw = float(sum(w for _, w, _ in items))
        share = [w / tw for _, w, _ in items]
        olds = [i for i, (_, _, old) in enumerate(items) if old is not None and inside(container, old[1] / 10, old[2] / 10)]
        hinted = any(items[i][2][0] is None for i in olds)  # seed-only hints, no stored tile
        fit = None if hinted else fit_power([cell_poly(items[i][2]) for i in olds]) if len(olds) >= 2 else None
        if fit:
            sites, weights = [None] * n, [0.0] * n
            for k, i in enumerate(olds):
                sites[i], weights[i] = fit[0][k], fit[1][k]
            placed = list(olds)
            mid = sorted(share[j] for j in olds)[len(olds) // 2]
            for i in range(n):
                if sites[i] is None:
                    cells = power_cells(container, [sites[j] for j in placed], [weights[j] for j in placed])
                    sites[i], weights[i] = new_site(container, [sites[j] for j in placed], [weights[j] for j in placed],
                                                    cells, edge=share[i] < mid)
                    placed.append(i)
            how = 'kept stored tiles'
        else:
            taken, sites = [], []
            for i, (_, _, old) in enumerate(items):
                s = (old[1] / 10, old[2] / 10) if i in olds else None
                if s:
                    taken.append(s)
                sites.append(s)
            for i, s in enumerate(sites):
                if s is None:
                    sites[i] = free_spot(container, taken, self.rng)
                    taken.append(sites[i])
            weights = None
            how = 'new layout'
        targets = share
        if fit and not self.rebalance:
            targets = self.local_targets(container, items, olds, share, sites, holes)
        cells, err, _, _ = treemap(container, targets, sites, weights, move=MOVE if fit else 0.5, clamp=not fit)
        self.worst = max(self.worst, err)
        self.log(f'  tiled {what}: {n} tiles ({how}), area off by {err * 100:.2f}%, {time.time() - t0:.1f}s')
        bad = [items[i][0] for i, c in enumerate(cells) if len(c) < 3]
        if bad:
            raise SystemExit(f'tiler: no room for {bad} in {what}; try again with --seed')
        return {items[i][0]: c for i, c in enumerate(cells)}

    def holes(self, container, keep, layer):
        """Labels of stored dish tiles (layer 0 full, 1 compact) in the container that are not in keep."""
        keep = set(keep)
        out = []
        for d, e in self.before.items():
            cell = e[layer]
            if d not in keep and cell and inside(container, cell[1] / 10, cell[2] / 10):
                out.append((cell[1] / 10, cell[2] / 10))
        return out

    @staticmethod
    def local_targets(container, items, olds, share, sites, holes):
        """Area targets that keep stored tiles at their drawn size, except near a change.

        New tiles get their true share of the container. The room they need (or the room a removed
        tile frees) is taken from (or given to) the stored tiles nearest the change, so tiles far
        away keep their exact shape. If the container itself changed size, every tile scales."""
        C = area(container)
        stored = {i: area(cell_poly(items[i][2])) for i in olds}
        new = [i for i in range(len(items)) if i not in stored]
        if not new and not holes:
            # nothing added or removed here: the container was reshaped, so scale every tile
            ssum = sum(stored.values())
            return [stored[i] / ssum * C for i in range(len(items))]
        want = {i: share[i] * C for i in new}
        delta = C - sum(stored.values()) - sum(want.values())   # < 0: stored tiles must give room
        spots = [sites[i] for i in new] + list(holes)
        near = sorted(olds, key=lambda i: min(math.hypot(sites[i][0] - x, sites[i][1] - y) for x, y in spots))
        donors, got = [], 0.0
        for i in near:
            donors.append(i)
            got += stored[i]
            if len(donors) >= 3 and got >= 4 * abs(delta):
                break
        t = dict(stored)
        for i in donors:
            t[i] = stored[i] + delta * stored[i] / got
        t.update(want)
        return [t[i] for i in range(len(items))]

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
                self.reshaped.add((c, f))
        for key in pl['dead_groups']:
            geo['groups'] = [e for e in geo['groups'] if (e[0], e[1]) != key]
        self.g_at = {(c, f): i for i, (c, f, *_) in enumerate(geo['groups'])}
        pl['groups'] -= pl['dead_groups']
        for did in pl['gone']:
            geo['dishes'].pop(did, None)
        # families -> sub-groups -> dishes
        for key in sorted(pl['groups']):
            self.tile_group(key, full_redraw=key in self.reshaped)
        # dishes.csv order for the dish entries
        geo['dishes'] = {r['dish_id']: geo['dishes'][r['dish_id']] for r in self.rows if r['dish_id'] in geo['dishes']}

    def tile_group(self, key, full_redraw=False):
        geo = self.geo
        c, f = key
        entry = geo['groups'][self.g_at[key]]
        gpoly = cell_poly(entry[2])
        ds = self.by_group[key]
        W = {r['dish_id']: dish_w(int(r['popularity_1_100'])) for r in ds}
        prev = {r['dish_id']: geo['dishes'][r['dish_id']] for r in ds if r['dish_id'] in geo['dishes']}
        old = {d: e[0] for d, e in prev.items()}            # stored full-layout tile
        old_comp = {d: e[1] for d, e in prev.items() if e[1]}  # stored compact tile
        # keep a family's sub-group layer as it is (some big families are drawn without one) unless
        # the family crosses SUBS_MIN dishes now
        n_before = sum(1 for e in self.before.values() if self._in(gpoly, e[0]))
        if old and (n_before >= SUBS_MIN) == (len(ds) >= SUBS_MIN) and not full_redraw:
            want_subs = bool(entry[4])
        else:
            want_subs = len(ds) >= SUBS_MIN and len({r['sub_group'] for r in ds}) > 1
        old_subs = dict((n, sc) for n, sc in (entry[4] or []))
        # which sub-group each dish is drawn in: keep the drawn one unless the sub-group layer is new
        sub_of = {}
        if want_subs:
            for r in ds:
                d = r['dish_id']
                drawn = prev[d][2] if d in prev else None
                sub_of[d] = drawn if (drawn in old_subs and not full_redraw and d in old) else r['sub_group']
        changed_subs = None   # None = every container
        if want_subs and old_subs and not full_redraw and set(sub_of.values()) <= set(old_subs):
            # stable path: keep the sub-group tiles, redraw dishes only in sub-groups whose dish set changed
            changed_subs = set()
            for n in old_subs:
                now = {d for d, s in sub_of.items() if s == n}
                was = {d for d, (cell, comp, s) in self.before.items() if s == n and self._in(gpoly, cell)}
                if now != was:
                    changed_subs.add(n)
            subs_cells = {n: cell_poly(sc) for n, sc in old_subs.items() if any(s == n for s in sub_of.values())}
            new_subs_entry = [[n, sc] for n, sc in entry[4] if n in subs_cells]
            if len(subs_cells) != len(old_subs):
                changed_subs = None  # a sub-group emptied out: redraw the layer
        if want_subs and changed_subs is None:
            names = [n for n in self.fams[f]['sub_groups'].split('; ') if n in set(sub_of.values())]
            def hint(n):  # a new sub-group starts where its dishes are now
                pts = [(old[d][1], old[d][2], W[d]) for d, s in sub_of.items() if s == n and d in old and self._in(gpoly, old[d])]
                if not pts:
                    return None
                tw = sum(w for _, _, w in pts)
                return [None, sum(x * w for x, _, w in pts) / tw, sum(y * w for _, y, w in pts) / tw, 0]
            res = self.run_treemap(f'sub-groups of {c}/{f}', gpoly,
                                   [(n, sum(W[d] for d, s in sub_of.items() if s == n), old_subs.get(n) or hint(n)) for n in names])
            subs_cells = res
            new_subs_entry = [[n, make_cell(res[n])] for n in names]
            changed_subs = set(names)
        if want_subs:
            entry[4] = new_subs_entry
            for n in changed_subs:
                mine = [d for d, s in sub_of.items() if s == n]
                res = self.run_treemap(f'{c}/{f} > {n}', subs_cells[n], [(d, W[d], old.get(d)) for d in mine],
                                       self.holes(subs_cells[n], mine, 0))
                for d in mine:
                    geo['dishes'][d] = [make_cell(res[d]), None, n]
        else:
            entry[4] = None
            res = self.run_treemap(f'family {c}/{f}', gpoly, [(r['dish_id'], W[r['dish_id']], old.get(r['dish_id'])) for r in ds],
                                   self.holes(gpoly, [r['dish_id'] for r in ds], 0))
            for r in ds:
                geo['dishes'][r['dish_id']] = [make_cell(res[r['dish_id']]), None, None]
        # compact layout
        if len(ds) > FULL_MAX:
            top = sorted(ds, key=lambda r: -int(r['popularity_1_100']))[:COMPACT_TOP]
            ids = [r['dish_id'] for r in top]
            had = list(old_comp)
            if set(had) == set(ids) and entry[3] and not full_redraw:
                for d in ids:
                    geo['dishes'][d][1] = old_comp[d]
            else:
                rest = [W[r['dish_id']] for r in ds if r['dish_id'] not in ids]
                mw = W[ids[-1]] * (0.9 if len(rest) > FULL_MAX else 0.6)
                items = [(d, W[d], old_comp.get(d)) for d in ids]
                items.append(('\0more', mw, entry[3]))
                res = self.run_treemap(f'compact {c}/{f}', gpoly, items, self.holes(gpoly, ids, 1))
                entry[3] = make_cell(res['\0more'])
                for d in ids:
                    geo['dishes'][d][1] = make_cell(res[d])
        else:
            ids = []
            entry[3] = None
        for r in ds:
            if r['dish_id'] not in ids:
                geo['dishes'][r['dish_id']][1] = None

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
    """Two checks on n random families or sub-groups (8+ dishes), writing nothing:
    1. redraw: fit the stored tiles and redraw them; how close is that to what is stored?
    2. insert: add a made-up dish with the family's median popularity; how much do the stored
       tiles move, and how close are the areas?"""
    t = Tiler(geo, cuis, fams, dishes, seed=seed, log=lambda *a: None)
    rng = random.Random(seed)
    boxes = []  # (container polygon, its dishes): families without sub-groups, and sub-groups
    for key, ds in t.by_group.items():
        e = geo['groups'][t.g_at[key]]
        if not e[4]:
            boxes.append((cell_poly(e[2]), ds))
            continue
        for name, sc in e[4]:
            sp = cell_poly(sc)
            boxes.append((sp, [r for r in ds if geo['dishes'][r['dish_id']][2] == name and Tiler._in(sp, geo['dishes'][r['dish_id']][0])]))
    boxes = [b for b in boxes if len(b[1]) >= 8]
    rng.shuffle(boxes)
    keys = boxes[:n]
    fit_s, ins_s, ins_w, far = [], [], [], []
    t0 = time.time()
    for container, ds in keys:
        cells = [geo['dishes'][r['dish_id']][0] for r in ds]
        polys = [cell_poly(c) for c in cells]
        f = fit_power(polys)
        if f:
            fit_s += [iou(a, b) if len(a) > 2 else 0.0 for a, b in zip(power_cells(container, *f), polys)]
        ws = sorted(dish_w(int(r['popularity_1_100'])) for r in ds)
        items = [(r['dish_id'], dish_w(int(r['popularity_1_100'])), c) for r, c in zip(ds, cells)]
        items.append(('\0new', ws[len(ws) // 2], None))
        res = t.run_treemap('test', container, items)
        lx, ly = centroid(res['\0new'])
        for (d, _, c), p in zip(items, polys):
            s = iou(res[d], p)
            ins_s.append(s)
            ins_w.append(area(p))
            far.append((math.hypot(c[1] / 10 - lx, c[2] / 10 - ly) / math.sqrt(area(container)), s))
    q = lambda v, f: sorted(v)[min(len(v) - 1, int(len(v) * f))]
    print(f'self-test on {len(keys)} families or sub-groups of 8+ dishes, {time.time() - t0:.1f}s (1 = identical to the stored tile)')
    print(f'  redraw: {len(fit_s)} tiles, mean overlap {sum(fit_s) / len(fit_s):.3f}, '
          f'1st percentile {q(fit_s, .01):.3f}')
    near = [s for d, s in far if d < 0.35]
    away = [s for d, s in far if d >= 0.35]
    print(f'  insert: other tiles keep {sum(s * w for s, w in zip(ins_s, ins_w)) / sum(ins_w):.3f} overlap (area-weighted); '
          f'near the new tile {sum(near) / max(1, len(near)):.3f}, farther away {sum(away) / max(1, len(away)):.3f}')
    print(f'  worst area miss in any family: {t.worst * 100:.2f}%')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--src', default=os.path.join(ROOT, 'data', 'source'))
    ap.add_argument('--write', action='store_true', help='update geometry.json')
    ap.add_argument('--test', type=int, metavar='N', help='re-tile N existing families and compare')
    ap.add_argument('--seed', type=int, default=1, help='random seed for where brand-new tiles start')
    ap.add_argument('--rebalance', action='store_true',
                    help='size every re-tiled tile by today\'s popularity (moves more tiles; default keeps drawn sizes)')
    a = ap.parse_args()
    geo, cuis, fams, dishes = load(a.src)
    if a.test:
        self_test(geo, cuis, fams, dishes, a.test, a.seed)
        return
    t = Tiler(geo, cuis, fams, dishes, seed=a.seed)
    t.rebalance = a.rebalance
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
