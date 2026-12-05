#!/usr/bin/env python3
"""Fold new flavor profiles into data/source/flavor-profiles.csv.

Input: JSONL, one profile per line:
  {"id":"dish_id","form":"soup","base":["broth","noodles"],"protein":["beef"],
   "flavor":["savory","aromatic"],"technique":["simmer"],"heat":0,"rich":1,"effort":3}

    python3 pipeline/add_profiles.py new.jsonl              # add profiles for dishes that have none
    python3 pipeline/add_profiles.py new.jsonl --replace    # also overwrite existing profiles
    python3 pipeline/add_profiles.py new.jsonl --dry-run    # report only
    python3 pipeline/add_profiles.py new.jsonl --add-vocab  # accept new words and add them to profile-vocab.json

Lines with an unknown dish, a word outside profile-vocab.json (without --add-vocab) or a scale out of range
are rejected and listed; the rest are applied. Then run pipeline/build_data.py --uat.
"""
import argparse
import csv
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COLS = ['dish_id', 'dish', 'cuisine', 'form', 'base', 'protein', 'flavor', 'technique',
        'heat_0_3', 'richness_0_3', 'effort_1_3']
LISTS = ('base', 'protein', 'flavor', 'technique')
SCALES = (('heat', 0, 3), ('rich', 0, 3), ('effort', 1, 3))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('jsonl')
    ap.add_argument('--src', default=os.path.join(ROOT, 'data', 'source'))
    ap.add_argument('--replace', action='store_true', help='overwrite dishes that already have a profile')
    ap.add_argument('--add-vocab', action='store_true', help='add unknown words to profile-vocab.json')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args()
    P = lambda f: os.path.join(a.src, f)

    with open(P('cuisines.csv'), newline='', encoding='utf-8') as f:
        cname = {r['cuisine_id']: r['name'] for r in csv.DictReader(f)}
    with open(P('dishes.csv'), newline='', encoding='utf-8') as f:
        dish = {r['dish_id']: (r['dish'], cname.get(r['cuisine_id'], '')) for r in csv.DictReader(f)}
    with open(P('profile-vocab.json'), encoding='utf-8') as f:
        vocab = {k: set(v) for k, v in json.load(f).items()}
    with open(P('flavor-profiles.csv'), newline='', encoding='utf-8') as f:
        r = csv.reader(f)
        if next(r) != COLS:
            sys.exit('flavor-profiles.csv has unexpected columns')
        rows = [row for row in r if row]
    at = {row[0]: i for i, row in enumerate(rows)}

    added = replaced = skipped = 0
    rejected, new_words, seen = [], {}, set()
    with open(a.jsonl, encoding='utf-8') as f:
        for n, line in enumerate(f, start=1):
            if not line.strip():
                continue
            try:
                p = json.loads(line)
            except json.JSONDecodeError as e:
                rejected.append(f'line {n}: not JSON ({e})')
                continue
            did = p.get('id')
            problems = []
            if did not in dish:
                problems.append(f'unknown dish {did!r}')
            if did in seen:
                problems.append('dish appears twice in this file (first one kept)')
            words = {'form': [p.get('form')]} | {k: p.get(k) for k in LISTS}
            for k, vals in words.items():
                if not isinstance(vals, list) or not all(isinstance(v, str) and v.strip() and ';' not in v for v in vals):
                    problems.append(f'{k} must be a list of words')
                    continue
                if k == 'form' and not vals[0]:
                    problems.append('form is empty')
                for v in vals:
                    if v not in vocab[k]:
                        if a.add_vocab:
                            new_words.setdefault(k, set()).add(v)
                        else:
                            problems.append(f'{k} {v!r} not in vocabulary')
            for k, lo, hi in SCALES:
                v = p.get(k)
                if not isinstance(v, int) or isinstance(v, bool) or not lo <= v <= hi:
                    problems.append(f'{k}={v!r} must be {lo}-{hi}')
            if problems:
                rejected.append(f'line {n} ({did}): ' + '; '.join(problems))
                continue
            seen.add(did)
            row = [did, dish[did][0], dish[did][1], p['form'], *('; '.join(p[k]) for k in LISTS),
                   str(p['heat']), str(p['rich']), str(p['effort'])]
            if did in at:
                if not a.replace:
                    skipped += 1
                    continue
                rows[at[did]] = row
                replaced += 1
            else:
                at[did] = len(rows)
                rows.append(row)
                added += 1

    print(f'added {added}, replaced {replaced}, skipped {skipped} (already profiled), rejected {len(rejected)}; '
          f'profiles now {len(rows)}')
    for m in rejected[:40]:
        print('REJECTED', m)
    if len(rejected) > 40:
        print(f'... and {len(rejected) - 40} more rejected')
    for k, v in new_words.items():
        print(f'new {k} words: {", ".join(sorted(v))}')
    if a.dry_run:
        print('dry run: nothing written')
        return
    with open(P('flavor-profiles.csv'), 'w', newline='', encoding='utf-8') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(COLS)
        w.writerows(rows)
    if new_words:
        for k, v in new_words.items():
            vocab[k] |= v
        with open(P('profile-vocab.json'), 'w', encoding='utf-8') as f:
            json.dump({k: sorted(v) for k, v in vocab.items()}, f, ensure_ascii=False, indent=1)
            f.write('\n')
    print('written; now run: python3 pipeline/build_data.py --uat')


if __name__ == '__main__':
    main()
