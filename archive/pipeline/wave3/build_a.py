"""Phase A queue: popular dishes (50+) with 1 or 2 recipes -> bring to 3."""
import json
from urllib.parse import urlparse
d=json.load(open('/home/claude/Recipedia/docs/data.json'))
D=d['D']
import csv
CU={r['dish_id']:r['cuisine'] for r in csv.DictReader(open('/home/claude/Recipedia/data/dishes.csv',encoding='utf-8-sig'))}
by={}
for r in d['Rc']: by.setdefault(r[0],[]).append(r)
open('data/known_urls.txt','w').write('\n'.join(r[4] for r in d['Rc'])+'\n')
todo=[]
for i,x in enumerate(D):
    n=len(by.get(i,[]))
    if x[3]>=50 and n in (1,2):
        todo.append({'dish_id':x[0],'dish':x[1],'cuisine':CU.get(x[0],''), 'description':x[4],'need':3-n,'pop':x[3],
                     'have':[{'cook':r[2],'source':r[3],'site':urlparse(r[4]).netloc.replace('www.','')} for r in by[i]]})
todo.sort(key=lambda t:(-t['pop'],t['dish_id']))
json.dump(todo,open('data/queue_a.json','w'),ensure_ascii=False)
for n,i in enumerate(range(0,len(todo),12),1):
    json.dump(todo[i:i+12],open(f'in/a{n:03d}.json','w'),ensure_ascii=False,indent=0)
print(len(todo),'dishes', sum(t['need'] for t in todo),'recipes wanted', n,'batches')
