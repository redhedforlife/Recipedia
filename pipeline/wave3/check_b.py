"""Check phase B batches; merge passing dishes into merged_b.jsonl as app-format X entries."""
import json, glob, os
dp='done_b.txt'; done=set(open(dp).read().split()) if os.path.exists(dp) else set()
out=[];report=[];fails=[]
for f in sorted(glob.glob('out/b*.jsonl')):
    b=os.path.basename(f).split('.')[0]
    if b in done: continue
    dishes={x['dish_id']:x for x in json.load(open(f'in/{b}.json'))}
    ok=0; seen=set()
    for line in open(f):
        line=line.strip()
        if not line: continue
        try: o=json.loads(line)
        except Exception: continue
        did=o.get('dish_id'); x=dishes.get(did)
        if not x or did in seen: continue
        ax=o.get('axes') or []; rs=o.get('recipes') or []
        urls={r['url'] for r in x['recipes']}
        prob=None
        if not (1<=len(ax)<=4) or any(not isinstance(a,str) or not a.strip() or len(a.split())>3 for a in ax): prob='axes'
        elif {r.get('url') for r in rs}!=urls or len(rs)!=len(urls): prob='urls'
        elif any(len(r.get('values') or [])!=len(ax) or any(not str(v).strip() or len(str(v).split())>5 for v in r['values']) for r in rs): prob='values'
        elif any(not (r.get('pick_this_if') or '').strip() or len(r['pick_this_if'].split())>10 for r in rs): prob='pick'
        elif len({r['pick_this_if'].strip().lower() for r in rs})<len(rs): prob='pick repeated'
        elif sum(1 for r in rs if r.get('source')=='note')>len(rs)/2: prob='mostly unopened'
        if prob: fails.append(f'{b}\t{did}\t{prob}'); continue
        num=lambda v:int(v) if isinstance(v,(int,float)) and 0<=v<100000 else 0
        e={'a':[a.strip().lower() for a in ax],'r':{r['url']:[str(v).strip() for v in r['values']]+[num(r.get('total_minutes')),num(r.get('serves')),r['pick_this_if'].strip(),'note' if r.get('source')=='note' else 'page'] for r in rs}}
        out.append(json.dumps({did:e},ensure_ascii=False)); seen.add(did); ok+=1
    for did in dishes:
        if did not in seen and not any(l.split('\t')[1]==did for l in fails): fails.append(f'{b}\t{did}\tnot returned')
    done.add(b); report.append(f'{b}: ok {ok} of {len(dishes)}')
open('merged_b.jsonl','a').write(''.join(o+'\n' for o in out))
open('failed_b.tsv','a').write(''.join(x+'\n' for x in fails))
open(dp,'w').write('\n'.join(sorted(done)))
tot=sum(1 for _ in open('merged_b.jsonl'))
print('\n'.join(report)); print(f'B: new {len(out)} | dishes compared {tot} | batches done {len(done)} | failed {len(fails)}')
