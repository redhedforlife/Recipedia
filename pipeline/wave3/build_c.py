"""Phase C queue: dishes scoring 30 to 49 that have exactly one recipe -> add a second. Run once, after A is fully started.
Only dishes that already have a recipe, so it never overlaps with the other agent filling dishes that have none."""
import json, csv, glob, sys
from urllib.parse import urlparse
if glob.glob('in/a2*.json'): print('C: already built'); sys.exit()
d=json.load(open('/home/claude/Recipedia/docs/data.json'))
D=d['D']
CU={r['dish_id']:r['cuisine'] for r in csv.DictReader(open('/home/claude/Recipedia/data/dishes.csv',encoding='utf-8-sig'))}
by={}
for r in d['Rc']: by.setdefault(r[0],[]).append(r)
todo=[]
for i,x in enumerate(D):
    if 30<=x[3]<50 and len(by.get(i,[]))==1:
        todo.append({'dish_id':x[0],'dish':x[1],'cuisine':CU.get(x[0],''),'description':x[4],'need':1,'pop':x[3],
                     'have':[{'cook':r[2],'source':r[3],'site':urlparse(r[4]).netloc.replace('www.','')} for r in by[i]]})
todo.sort(key=lambda t:(-t['pop'],t['dish_id']))
for n,i in enumerate(range(0,len(todo),12),200):
    json.dump(todo[i:i+12],open(f'in/a{n:03d}.json','w'),ensure_ascii=False,indent=0)
print('C: built',len(todo),'dishes')
