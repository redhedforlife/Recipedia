import sys,os,glob
p=sys.argv[1]; n=int(sys.argv[2])
started=set(open('started.txt').read().split()) if os.path.exists('started.txt') else set()
allb=sorted(os.path.basename(f)[:-5] for f in glob.glob(f'in/{p}*.json'))
nxt=[b for b in allb if b not in started][:n]
open('started.txt','a').write(''.join(b+'\n' for b in nxt))
print(' '.join(nxt))
