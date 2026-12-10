"""Put back any batch that was handed out but has no output file (worker died or hit a limit)."""
import os
st=open('started.txt').read().split()
keep=[b for b in st if os.path.exists(f'out/{b}.jsonl')]
back=[b for b in st if b not in keep]
open('started.txt','w').write(''.join(b+'\n' for b in keep))
print('unstuck:',' '.join(back) if back else 'none')
