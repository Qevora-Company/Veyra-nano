"""Veyra Nano GPU research build. Random-init causal Transformer. No pretrained imports."""
import math, torch
from torch import nn
from torch.nn import functional as F
class Block(nn.Module):
    def __init__(self,w,heads):
        super().__init__()
        self.h=heads
        self.n1=nn.LayerNorm(w)
        self.qkv=nn.Linear(w,w*3,bias=False)
        self.out=nn.Linear(w,w,bias=False)
        self.n2=nn.LayerNorm(w)
        self.ff=nn.Sequential(nn.Linear(w,w*4),nn.GELU(),nn.Linear(w*4,w),nn.Dropout(.1))
    def forward(self,x):
        b,t,w=x.shape
        q,k,v=self.qkv(self.n1(x)).reshape(b,t,3,self.h,w//self.h).permute(2,0,3,1,4).unbind(0)
        a=F.scaled_dot_product_attention(q,k,v,is_causal=True,dropout_p=.08 if self.training else 0.)
        x=x+self.out(a.transpose(1,2).reshape(b,t,w))
        return x+self.ff(self.n2(x))
class Nano(nn.Module):
    def __init__(self,vocab,width=384,heads=6,layers=8,context=256):
        super().__init__()
        self.context=context
        self.emb=nn.Embedding(vocab,width)
        t=torch.arange(context)[:,None]*torch.exp(torch.arange(0,width,2)*(-math.log(10000)/width))
        self.register_buffer("position",torch.stack((t.sin(),t.cos()),-1).reshape(1,context,width)*.04)
        self.blocks=nn.Sequential(*(Block(width,heads) for _ in range(layers)))
        self.norm=nn.LayerNorm(width)
        self.head=nn.Linear(width,vocab,bias=False)
        for m in self.modules():
            if isinstance(m,(nn.Embedding,nn.Linear)):
                nn.init.normal_(m.weight,std=.02)
                if getattr(m,"bias",None) is not None:nn.init.zeros_(m.bias)
    def forward(self,x,last=False):
        h=self.blocks(self.emb(x)+self.position[:,:x.size(1)])
        return self.head(self.norm(h[:,-1:] if last else h))
@torch.no_grad()
def generate(model,tok,turns,n=52):
    model.eval()
    context=[]
    for i,s in enumerate(turns):
        context+=[1 if i%2==0 else 2]+tok.encode(s).ids
        if i%2:context+=[3]
    context.append(2)
    answer=[]
    for _ in range(n):
        x=torch.tensor([context[-model.context:]],device=model.emb.weight.device)
        logits=model(x,last=True)[0,0]
        nxt=int(logits.argmax())
        if nxt in (0,1,2,3):break
        answer.append(nxt)
        context.append(nxt)
    return tok.decode(answer).strip()
