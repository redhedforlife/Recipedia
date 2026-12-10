"""Check phase A batches and merge passing rows into merged_a.csv."""
import json, glob, os, csv
from urllib.parse import urlparse
BAD = ['pinterest.','youtube.','youtu.be','tiktok.','instagram.','facebook.','reddit.','quora.','yummly.',
       'wikipedia.','food52.com/recipes/community','amazon.','tasteatlas.','slurrp.','flavor365.','corriecooks.',
       'simplechinesefood.','/tag/','/category/','/amp','/print/','travelfoodatlas.','tablejourney.']
FIELDS=['dish_id','cook','source','recipe_title','note','url']
norm=lambda u:u.strip().rstrip('/').lower()
host=lambda u:urlparse(u).netloc.lower().replace('www.','')
known=set(norm(u) for u in open('data/known_urls.txt') if u.strip())
mp,dp,sp='merged_a.csv','done_a.txt','short_a.tsv'
done=set(open(dp).read().split()) if os.path.exists(dp) else set()
seen=set(); got={}
if os.path.exists(mp):
    for r in csv.DictReader(open(mp)):
        seen.add(norm(r['url'])); got.setdefault(r['dish_id'],[]).append(host(r['url']))
new,report,redo,shorts=[],[],[],[]
for f in sorted(glob.glob('out/a*.jsonl')):
    b=os.path.basename(f).split('.')[0]
    if b in done: continue
    dishes={x['dish_id']:x for x in json.load(open(f'in/{b}.json'))}
    rows,errs,limit=[],0,0
    for line in open(f):
        line=line.strip()
        if not line: continue
        try: o=json.loads(line)
        except Exception: errs+=1; continue
        did=o.get('dish_id')
        if did not in dishes: errs+=1; continue
        if 'skip' in o:
            if any(w in o['skip'].lower() for w in ['limit','budget','rate','not performed','not searched']): limit+=1
            continue
        u=(o.get('url') or '').strip(); h=host(u); x=dishes[did]
        have=[s['site'].lower() for s in x['have']]+got.get(did,[])
        if not u.startswith('http') or not h: continue
        if any(z in u.lower() for z in BAD): continue
        if norm(u) in known or norm(u) in seen: continue
        if h in have: continue
        if len(got.get(did,[]))>=x['need']: continue
        if not all((o.get(k) or '').strip() for k in ['cook','source','recipe_title','note']): continue
        if not (3<=len(o['note'].split())<=16): continue
        seen.add(norm(u)); got.setdefault(did,[]).append(h)
        rows.append({k:(o.get(k) or '').strip() for k in FIELDS})
    if limit>=3:
        os.remove(f); redo.append(b)
        st=[z for z in open('started.txt').read().split() if z!=b]; open('started.txt','w').write('\n'.join(st)+'\n')
        report.append(f'{b}: REQUEUED (limit)'); continue
    if errs>3: report.append(f'{b}: REDO errs {errs}'); redo.append(b); continue
    new+=rows; done.add(b)
    for did,x in dishes.items():
        k=len(got.get(did,[]))
        if k<x['need']: shorts.append(f"{b}\t{did}\t{x['need']-k}")
    report.append(f'{b}: kept {len(rows)} of {sum(x["need"] for x in dishes.values())}')
wh=not os.path.exists(mp)
with open(mp,'a',newline='') as fh:
    w=csv.DictWriter(fh,FIELDS)
    if wh: w.writeheader()
    w.writerows(new)
open(sp,'a').write(''.join(s+'\n' for s in shorts))
open(dp,'w').write('\n'.join(sorted(done)))
tot=sum(1 for _ in csv.DictReader(open(mp)))
print('\n'.join(report))
nb=len(glob.glob('in/a*.json'))
print(f'A: new {len(new)} | merged {tot} | batches done {len(done)} of {nb} | redo {redo}')
