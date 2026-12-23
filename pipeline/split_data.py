"""Split data.json into the two files the app loads (v55).

    python3 pipeline/split_data.py docs/uat/data.json   # writes data-core.json and data-more.json beside it

data-core.json is what the plate needs to show: every key of data.json, except that X (recipe comparisons),
W (Worth it) and H (dish histories, v71) are left out, each recipe row keeps its shape with an empty title
and note, and each dish row keeps its shape with an empty gloss (v71).
data-more.json holds what only a dish or recipe panel shows: {"t": titles, "n": notes, "g": glosses,
"X": ..., "W": ..., "H": ...}, with t and n in the same order as Rc and g in the same order as D. The app
fetches data-more.json once the core is in (v71) and draws the plate as soon as the core arrives. data.json itself stays the full record for the pipeline, the dish pages and the MCP index.

build_data.py --uat / --prod runs this after writing data.json. Never edit the split files by hand.
"""
import json
import os
import sys

DEFERRED = ('X', 'W', 'H')  # v71: H moved out, to make the core smaller


def dump(obj, path):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(obj, f, separators=(',', ':'), ensure_ascii=False)
    os.replace(tmp, path)


def split(data_path):
    with open(data_path, encoding='utf-8') as f:
        d = json.load(f)
    rc = d['Rc']
    more = {'t': [r[1] for r in rc], 'n': [r[5] for r in rc], 'g': [x[4] for x in d['D']]}
    for k in DEFERRED:
        if k in d:
            more[k] = d[k]
    core = {k: v for k, v in d.items() if k not in DEFERRED}
    core['Rc'] = [[r[0], '', r[2], r[3], r[4], ''] for r in rc]
    core['D'] = [x[:4] + [''] + x[5:] for x in d['D']]  # v71: glosses ride in data-more.json
    here = os.path.dirname(os.path.abspath(data_path))
    dump(core, os.path.join(here, 'data-core.json'))
    dump(more, os.path.join(here, 'data-more.json'))
    return os.path.join(here, 'data-core.json'), os.path.join(here, 'data-more.json')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    for p in split(sys.argv[1]):
        print(f'wrote {p} ({os.path.getsize(p) // 1024:,} KB)')
