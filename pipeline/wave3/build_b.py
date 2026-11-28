"""Phase B queue: popular dishes that now reach 3+ recipes and have no comparison. Incremental."""
import json, csv, os, glob, sys
d=json.load(open('/home/claude/Recipedia/docs/data.json'))
D=d['D']; X=d['X']; idx={x[0]:i for i,x in enumerate(D)}
by={}
for r in d['Rc']: by.setdefault(D[r[0]][0],[]).append({'url':r[4],'cook':r[2],'source':r[3],'title':r[1],'note':r[5]})
if os.path.exists('merged_a.csv'):
    for r in csv.DictReader(open('merged_a.csv')):
        by.setdefault(r['dish_id'],[]).append({'url':r['url'],'cook':r['cook'],'source':r['source'],'title':r['recipe_title'],'note':r['note']})
done=set(open('done_a.txt').read().split()) if os.path.exists('done_a.txt') else set()
ready=[]
for b in sorted(done):
    for x in json.load(open(f'in/{b}.json')):
        if x.get('pop',0)>=50: ready.append(x)
assigned=set(open('assigned_b.txt').read().split()) if os.path.exists('assigned_b.txt') else set()
# give each failed dish one retry
retried=set(open('retried_b.txt').read().split()) if os.path.exists('retried_b.txt') else set()
if os.path.exists('failed_b.tsv'):
    again={l.split('\t')[1] for l in open('failed_b.tsv') if l.strip()}-retried
    if again:
        assigned-=again
        open('assigned_b.txt','w').write(''.join(a+'\n' for a in sorted(assigned)))
        open('retried_b.txt','a').write(''.join(a+'\n' for a in sorted(again)))
todo=[x for x in ready if x['dish_id'] not in assigned and x['dish_id'] not in X and len(by.get(x['dish_id'],[]))>=3]
a_all=[os.path.basename(f)[:-5] for f in glob.glob('in/a0*.json')]
a_finished=all(b in done for b in a_all)
n=len(glob.glob('in/b*.json')); made=0
while len(todo)>=8 or (a_finished and todo):
    chunk,todo=todo[:8],todo[8:]
    n+=1; made+=1
    json.dump([{'dish_id':x['dish_id'],'dish':x['dish'],'cuisine':x['cuisine'],'description':x['description'],'recipes':by[x['dish_id']]} for x in chunk],
              open(f'in/b{n:03d}.json','w'),ensure_ascii=False,indent=0)
    open('assigned_b.txt','a').write(''.join(x['dish_id']+'\n' for x in chunk))
print(f'B: made {made} batches, {n} total, waiting {len(todo)}')
