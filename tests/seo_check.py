#!/usr/bin/env python3
"""Check the built dish, cuisine and cook pages against the search rules we rely on (v68).

    python3 tests/seo_check.py            # checks docs/uat/
    python3 tests/seo_check.py docs       # checks the prod pages

Checks every page's JSON-LD (parses, BreadcrumbList follows Google's rules, no Recipe markup since we host no recipes,
the preview image exists), title and description lengths, duplicate titles among dish pages, and that every link to
another page on the site points at a file that exists. Exits 1 on any error.
"""
import collections
import html
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
TITLE_MAX, DESC_MAX = 70, 160


def walk(o):
    if isinstance(o, dict):
        yield o
        for v in o.values():
            yield from walk(v)
    elif isinstance(o, list):
        for v in o:
            yield from walk(v)


def main():
    top = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'docs', 'uat'))
    docs = os.path.join(ROOT, 'docs')
    base = '/' + os.path.relpath(top, docs).strip('.').strip('/') if top != docs else ''
    base = base.rstrip('/')
    errs, warns, titles, n = [], collections.Counter(), collections.defaultdict(list), 0
    for sub in ('dish', 'cuisine', 'cook', 'dishes'):
        for dp, _, fns in os.walk(os.path.join(top, sub)):
            if 'index.html' not in fns:
                continue
            p = os.path.join(dp, 'index.html')
            rel = os.path.relpath(p, top)
            t = open(p, encoding='utf-8').read()
            n += 1
            title = html.unescape(re.search(r'<title>(.*?)</title>', t).group(1))
            desc = html.unescape(re.search(r'<meta name="description" content="([^"]*)"', t).group(1))
            if len(title) > TITLE_MAX:
                errs.append(f'{rel}: title is {len(title)} characters: {title}')
            if len(desc) > DESC_MAX:
                errs.append(f'{rel}: description is {len(desc)} characters')
            if sub == 'dish' and 'noindex, follow' not in t:
                titles[title].append(rel)
            for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', t, re.S):
                try:
                    ld = json.loads(m.group(1))
                except ValueError as e:
                    errs.append(f'{rel}: JSON-LD does not parse: {e}')
                    continue
                for o in walk(ld):
                    ty = o.get('@type')
                    if ty in ('Recipe', 'HowTo', 'AggregateRating', 'Review'):
                        errs.append(f'{rel}: {ty} markup, but the page holds no recipe or reviews of its own')
                    if ty == 'BreadcrumbList':
                        items = o.get('itemListElement', [])
                        if len(items) < 2:
                            warns['breadcrumb with fewer than 2 items'] += 1
                        for k, it in enumerate(items, 1):
                            if it.get('position') != k or not it.get('name'):
                                errs.append(f'{rel}: breadcrumb item {k} needs position {k} and a name')
                            if k < len(items) and not it.get('item'):
                                errs.append(f'{rel}: breadcrumb item {k} ({it.get("name")}) has no URL; only the last may omit it')
                    if ty == 'ImageObject':
                        u = o.get('url', '')
                        f = os.path.join(docs, u.split('tryrecipedia.com/', 1)[-1])
                        if not os.path.exists(f):
                            errs.append(f'{rel}: image {u} is not built')
            for h in re.findall(r'(?:href|src)="(/[^"#?]*)', t):
                if h.startswith('//'):
                    continue
                f = os.path.join(docs, h.lstrip('/'))
                if os.path.isdir(f):
                    f = os.path.join(f, 'index.html')
                if not os.path.exists(f):
                    errs.append(f'{rel}: link to {h} goes nowhere')
    dup = {k: v for k, v in titles.items() if len(v) > 1}
    for k, v in sorted(dup.items())[:20]:
        warns[f'same title on {len(v)} indexable dish pages: {k}'] += 1
    kinds = collections.Counter(re.sub(r"^[^:]*: |[0-9]+", "", e)[:40] for e in errs)
    for k, c in kinds.most_common(10):
        print("  ", c, k)
    for m in errs[:15]:
        print('ERROR', m)
    for k, c in sorted(warns.items()):
        print('note', k, f'({c})' if c > 1 else '')
    print(f'{n:,} pages checked under {top}: {len(errs)} errors, {len(dup)} titles shared by indexable dish pages')
    sys.exit(1 if errs else 0)


if __name__ == '__main__':
    main()
