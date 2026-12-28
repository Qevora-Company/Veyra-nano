"""Train and quantize Nano Local's neural intent router with NumPy.
Run in the repo root. Browser answers use reviewed text and explicit tools."""
import numpy as np, re, json, base64, unicodedata
from pathlib import Path
rng=np.random.default_rng(320)
data=json.loads(Path('platform/tests/intent-data.json').read_text())
def feature(s):
    s=' '+' '.join(re.findall(r'[^\W_]+',unicodedata.normalize('NFKC',s).lower()))+' '
    return {s[i:i+3] for i in range(len(s)-2)}
rows=[]
for c,(_,texts,*_) in enumerate(data):
    for s in texts:
        for prefix in ('','please ','can you ','could you ','hey please '):
            rows.append((feature(prefix+s),c))
        for i,char in enumerate(s):
            if char!=' ' and len(s)>5:
                rows.append((feature(s[:i]+s[i+1:]),c))
from collections import Counter
freq=Counter(t for f,_ in rows for t in f)
vocab=sorted(k for k,v in freq.items() if v>=4)
idx={t:i for i,t in enumerate(vocab)}
x=np.zeros((len(rows),len(vocab)),np.float32)
for i,(f,_) in enumerate(rows):
    for t in f:
        if t in idx:x[i,idx[t]]=1
x/=np.maximum(1,np.linalg.norm(x,axis=1,keepdims=True))
y=np.eye(len(data),dtype=np.float32)[[c for _,c in rows]]
a=rng.normal(0,.08,(len(vocab),24)).astype('f')
b=rng.normal(0,.08,(24,len(data))).astype('f')
for step in range(1300):
    batch=rng.choice(len(x),64)
    h=np.tanh(x[batch]@a)
    p=np.exp(h@b)
    d=p/p.sum(1,keepdims=True)-y[batch]
    a-=.018*x[batch].T@((d@b.T)*(1-h*h))
    b-=.018*h.T@d
def pack(w):
    scale=float(np.abs(w).max()/127)
    return [scale,base64.b64encode(np.rint(w/scale).astype('int8').tobytes()).decode()]
model=dict(vocab=vocab,a=pack(a),b=pack(b),actions=[[text,tool[0] if tool else None] for text,_,*tool in data])
Path('platform/public/router.js').write_text('export default '+json.dumps(model,ensure_ascii=False)+';\n')
print('examples',len(rows),'parameters',a.size+b.size)
