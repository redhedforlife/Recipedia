"""Add wave 3 recipes and comparisons to a data.json (default docs/uat/data.json). Adds only; never removes or edits existing rows.
Usage: python3 pipeline/wave3/apply_to_uat.py [path]"""
import csv, json, sys
path = sys.argv[1] if len(sys.argv) > 1 else 'docs/uat/data.json'
FIXES = {'Ciao Italia': 'Mary Ann Esposito', 'Emeril Live': 'Emeril Lagasse', 'Emerils.com': 'Emeril Lagasse',
         'Chinese Cooking Demystified': 'Steph Li and Chris Thompson', 'Dimitra Khan': 'Dimitra Alexandrakis'}
BLOCK = ['pinterest.', 'youtube.', 'youtu.be', 'tiktok.', 'instagram.', 'facebook.', 'reddit.', 'quora.', 'yummly.',
         'wikipedia.', 'food52.com/recipes/community', 'amazon.', 'tasteatlas.', 'slurrp.', 'flavor365.', '/tag/',
         '/category/', 'tablejourney.', 'simplechinesefood.', 'corriecooks.']
d = json.load(open(path))
idx = {x[0]: i for i, x in enumerate(d['D'])}
norm = lambda u: u.strip().rstrip('/').lower()
have = {norm(r[4]) for r in d['Rc']}
n0 = len(d['Rc']); skip = {'unknown dish': 0, 'duplicate url': 0, 'blocked site': 0}
for r in csv.DictReader(open('data/wave3/recipes.csv', encoding='utf-8')):
    u = r['url'].strip(); cook = r['cook'].strip(); src = r['source'].strip()
    if r['dish_id'] not in idx: skip['unknown dish'] += 1; continue
    if any(b in u.lower() for b in BLOCK): skip['blocked site'] += 1; continue
    if norm(u) in have: skip['duplicate url'] += 1; continue
    if 'justonecookbook.com' in u: cook, src = 'Namiko Chen', 'Just One Cookbook'
    if 'thewoksoflife.com' in u and cook in ('Judy', 'Bill', 'Sarah', 'Kaitlin'): cook += ' Leung'
    cook = FIXES.get(cook, cook) or src
    have.add(norm(u))
    d['Rc'].append([idx[r['dish_id']], r['recipe_title'].strip(), cook, src, u, r['note'].strip()])
by = {}
for r in d['Rc']: by.setdefault(d['D'][r[0]][0], set()).add(r[4])
xa = xs = 0
for line in open('data/wave3/comparisons.jsonl', encoding='utf-8'):
    for did, e in json.loads(line).items():
        if did in d['X'] or did not in idx or not set(e['r']) <= by.get(did, set()) or len(e['r']) < 3: xs += 1; continue
        d['X'][did] = e; xa += 1
json.dump(d, open(path, 'w'), separators=(',', ':'), ensure_ascii=False)
c = {}
for r in d['Rc']: c[r[0]] = c.get(r[0], 0) + 1
print(f"recipes added {len(d['Rc'])-n0} (skipped {skip}); recipes now {len(d['Rc'])}; dishes with a recipe {len(c)} of {len(d['D'])}; dishes with 3+ {sum(1 for v in c.values() if v>=3)}")
print(f"comparisons added {xa} (skipped {xs}); comparisons now {len(d['X'])}")
