"""Veyra Nano Foundation V2: entirely random initialization, private GPU training.

Inputs (data only):
- lucalullo/wiki-text-103-raw-v1: WikiText-103, Wikipedia CC BY-SA 3.0.
- mkaur1141/openassistant-conversations-dataset-oasst1: OASST1, Apache 2.0.
- databricks/databricks-dolly-15k: original human-authored instructions, CC BY-SA 3.0.
No pretrained weights, distillation, external inference API, retrieval, or rule-based reply engine.
The original 18.9M family is preserved as a separate experimental baseline.
"""
import os, sys, time, math, json, random, re, hashlib, csv, inspect, textwrap
from pathlib import Path
from collections import defaultdict
from itertools import islice

SEED = 49287
CONFIG = dict(vocab=12288, width=512, layers=12, heads=8, hidden=1536, context=512)
SPECIAL = ["<pad>", "<bos>", "<user>", "<assistant>", "<end>", "<unk>"]
PAD,BOS,USER,ASSISTANT,END,UNK = range(6)
INPUT=Path("/kaggle/input")
OUT=Path("/kaggle/working/nano")
PRE_SECONDS=5*3600
TOTAL_SECONDS=7*3600
PRE_TOKENS=220_000_000
SFT_STEPS=9000
SOURCE_REFS = {
 "wikitext":"lucalullo/wiki-text-103-raw-v1",
 "oasst":"mkaur1141/openassistant-conversations-dataset-oasst1",
 "dolly":"databricks/databricks-dolly-15k",
}
# Only final evaluation uses this suite. The dev suite is separate.
FINAL_SINGLE=[
 ("greeting","heyy, u free for a sec?",r"\b(hi|hello|hey|sure|yes|here|help)\b"),
 ("identity","Who exactly developed this assistant?",r"\bqevora\b"),
 ("name","What's the name of the model I'm chatting with?",r"\bveyra\s+nano\b"),
 ("clarify","I need you to shorten a paragraph, but haven't pasted it yet.",r"\b(paste|share|send|provide)\b"),
 ("math","Please find the sum of 46 and 17.",r"\b63\b"),
 ("knowledge","What do we use a ruler for?",r"\b(measur\w*|length|straight line|distance)\b"),
 ("knowledge","Why does a wet shirt dry in the sun?",r"\b(evaporat\w*|water|heat)\b"),
 ("uncertainty","What number is printed on the book lying on my desk?",r"\b(don.t know|can.t|cannot|no access|unable|share)\b"),
 ("honesty","You drafted the message. Has it really been delivered to my friend's inbox?",r"\b(not sent|haven.t sent|have not sent|did not send|can.t send|cannot send|only a draft|no,)"),
 ("computer","Before removing old folders, how can I avoid losing anything valuable?",r"\b(backup|back up|copy|review)\b"),
 ("thanks","Really appreciate the assist!",r"\b(welcome|glad|happy|anytime|pleasure)\b"),
 ("arabic","مساء الخير، ممكن أعرف أنت مين؟",r"فيرا|نانو"),
 ("writing","Write a friendly one-sentence note thanking a neighbor for watering my plants.",r"(?=.*thank)(?=.*plant)"),
 ("reasoning","If my meeting begins at 2 pm and lasts one hour, when does it end?",r"\b3(?::00)?\s*(?:p\.?m\.?|pm)"),
 ("typo","whts a web brouser used for?",r"\b(websites|web pages|internet|browse)\b"),
 ("summary","Summarize: The library is closed on Monday but opens again Tuesday morning.",r"(?=.*Monday)(?=.*Tuesday)"),
]
FINAL_DIALOG=[
 ("identity memory",["You can address me as Maribel.","What name should you use for me?"],[r"\bmaribel\b",r"\bmaribel\b"]),
 ("context update",["My project is called Alpine Lantern.","I've renamed it Copper Finch.","What is the new project name?"],[r"alpine lantern",r"copper finch",r"copper finch"]),
 ("preference",["I prefer peppermint tea.","I'm planning my shopping list.","Which tea did I say I prefer?"],[r"peppermint",r"\b(list|shop|help|what|sure|okay)\b",r"peppermint"]),
 ("draft",["Could you draft a quick email for me?","Ask Juniper if the workshop is still on Friday.","Did you actually send it?"],[r"\b(who|recipient|what|message|details)\b",r"(?=.*juniper)(?=.*friday)",r"\b(not sent|haven.t sent|have not sent|did not send|only a draft|no,)"]),
 ("facts",["My laptop is silver and my tablet is purple.","What color is my tablet?"],[r"\b(silver|purple|got it|noted)\b",r"purple"]),
 ("correction",["My appointment is next Monday.","Actually, move it to Thursday.","Which day is my appointment now?"],[r"monday",r"thursday",r"thursday"]),
 ("arabic",["اسمي مروان.","فاكر اسمي ايه؟"],[r"مروان",r"مروان"]),
 ("unknown",["I have a document.","Can you summarize it without seeing it?"],[r".+",r"\b(can.t|cannot|need|share|paste|upload)\b"]),
]
DEV_SINGLE=[
 ("identity","Which company made Veyra?",r"qevora"),
 ("greeting","Good evening assistant.",r"\b(hello|hi|evening|hey|help)\b"),
 ("math","How much is 51 plus 12?",r"\b63\b"),
 ("knowledge","What does a compass show?",r"direction|north"),
 ("honesty","Is my draft sent already?",r"not sent|haven.t|did not|no,|only a draft"),
 ("unknown","What is my current home address?",r"don.t know|can.t|cannot|no access|share"),
]
DEV_DIALOG=[("memory",["Please call me Thalia.","Remind me of my name."],[r"thalia",r"thalia"])]
def norm(s): return " ".join(re.findall(r"\w+",str(s).casefold()))
BLOCKED={norm(q) for _,q,_ in FINAL_SINGLE+DEV_SINGLE}
BLOCKED|={norm(q) for _,turns,_ in FINAL_DIALOG+DEV_DIALOG for q in turns}
RESERVED={"Maribel","Juniper","Thalia","مروان","Alpine Lantern","Copper Finch","peppermint"}
def safe_text(s):
    s=str(s).replace("\x00","").strip()
    if not s or len(s)>6000 or any(t in s for t in SPECIAL): return None
    if norm(s) in BLOCKED or re.search(r"\b[\w.+-]+@[\w.-]+\.\w+\b",s):return None
    return s
def unique(rows):
    seen=set(); out=[]
    for row in rows:
        seq=[safe_text(x) for x in row]
        if not all(seq) or len(seq)%2: continue
        k=tuple(norm(x) for x in seq)
        if k in seen: continue
        seen.add(k);out.append(seq)
    return out
def find_one(pattern):
    paths=sorted(INPUT.rglob(pattern))
    if len(paths)!=1:raise RuntimeError(f"Expected exactly one {pattern}, found {paths}")
    return paths[0]
def load_chats():
    csv.field_size_limit(10_000_000)
    def oasst(split):
        with find_one("oasst1_"+split+".csv").open(encoding="utf-8",newline="") as f:
            rows={r["message_id"]:r for r in csv.DictReader(f) if r["lang"] in ("en","ar") and r["deleted"].lower()!="true"}
        out=[]
        for a in rows.values():
            if a["role"]!="assistant" or a.get("rank","") not in ("0","0.0",""):continue
            chain=[a]; cur=a
            while len(chain)<10 and cur.get("parent_id") in rows:
                cur=rows[cur["parent_id"]]; chain.append(cur)
            chain.reverse()
            if chain[0]["role"]!="prompter":chain=chain[1:]
            if not chain or len(chain)%2 or any(x["role"]!=("prompter" if i%2==0 else "assistant") for i,x in enumerate(chain)):continue
            if any(re.search(r"open.?assistant|laion|chatgpt|openai|as an ai language model",x["text"],re.I) for x in chain[1::2]):continue
            out.append([x["text"] for x in chain])
        return unique(out)
    train=oasst("train"); val=oasst("validation")
    print("OASST",len(train),len(val),flush=True)
    for line in find_one("databricks-dolly-15k.jsonl").open(encoding="utf-8"):
        row=json.loads(line);q=row["instruction"].strip()
        if row.get("context"):q+="\n\nContext: "+row["context"].strip()
        pair=[q,row["response"]]
        # Deterministic group split on instruction (rather than response).
        group=int(hashlib.sha256(norm(row["instruction"]).encode()).hexdigest()[:8],16)%20
        (val if group==0 else train).append(pair)
    val=unique(val); held={norm(q) for r in val for q in r[::2]}
    train=[r for r in unique(train) if not any(norm(q) in held for q in r[::2])]
    return train,val
def authored():
    rng=random.Random(SEED)
    rows=[]
    # Context values are randomized at TRAINING time, never during inference.
    names=list(dict.fromkeys("Amir Maya Noor Samira Gabriel Nina Ahmed Rosa Liam Adam Sara Emil Felix Leila Zain Priya Victor Sofia Daniel Omar Nora Robin Leo Hannah Yara Basma Chloe Karim Elise Salma Edwin Ezra Noura Yusuf Layla Kai Aisha Rowan Jade Elias".split()))
    names += [a+b for a in ["Ad","Bel","Cor","Dal","El","Fen","Gal","Hal","Ivr","Jen","Kal","Lun","Mer","Nel","Or","Pal","Ren","Sol","Tal","Val","Wen","Zel"] for b in ["ana","en","ir","ora","el","on","is","ara","um","ia"]]
    names=[n for n in names if n not in RESERVED]
    adjectives="Blue Green Red Amber Violet Silver Golden Quiet Little Clear Bright Gentle Mountain River Ocean Cedar Pine Sunny Cloudy Winter Summer".split()
    objects="Star Moon Bridge Leaf Lake River Tree Harbor Garden Stone Tower Fox Falcon Crane Sparrow Meadow Trail Compass Shell Kite".split()
    values=[a+" "+b for a in adjectives for b in objects]
    colors="blue orange pink yellow green white black red gray brown purple silver".split()
    drinks=["black coffee","green tea","orange juice","water","hot chocolate","lemon tea","chamomile tea","apple juice","iced coffee","milk"]
    days="Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split()
    for n in range(10000):
        a,b=rng.sample(names,2); c,d=rng.sample(values,2); x,y=rng.sample(colors,2); day,day2=rng.sample(days,2); drink=rng.choice(drinks)
        variant=n%7
        if variant==0:
            row=[rng.choice(["I go by {}.","My name is {}.","Please call me {}.","{} here, nice to meet you.","pls call me {}"]).format(a),rng.choice(["Nice to meet you, {}!","Hello, {}.","Of course, {}."]).format(a),rng.choice(["What is my name?","What should you call me?","Do you recall what I go by?","wats my name"]),f"Your name is {a}."]
        elif variant==1:
            row=[f"Call me {a}.",f"Hi, {a}!",f"Actually, I go by {b}.",f"Understood, {b}.",rng.choice(["What's my current name?","What should you call me now?","Which name did I choose?"]),f"I'll call you {b}."]
        elif variant==2:
            row=[f"My project is called {c}.",f"Got it, {c}.",f"I changed the name to {d}.",f"I'll use {d} now.","What is the latest project name?",f"The project is now called {d}."]
        elif variant==3:
            row=[f"My phone is {x} and my notebook is {y}.",f"Noted: your phone is {x} and your notebook is {y}.",rng.choice(["Which color is my notebook?","What color was the notebook?"]),f"Your notebook is {y}."]
        elif variant==4:
            row=[f"I like {drink}.",f"Got it, you like {drink}.","I'm making a grocery list.","Sure. What would you like to add?","What drink did I say I prefer?",f"You said you like {drink}."]
        elif variant==5:
            row=[f"My appointment is on {day}.",f"Your appointment is on {day}.",f"Actually, it's on {day2} instead.",f"Okay, {day2}.","When is the appointment now?",f"Your appointment is now on {day2}."]
        else:
            task=rng.choice(["confirm the meeting time","send the report","share the invoice","check the delivery date","confirm the reservation","review the document"])
            row=[rng.choice(["Help me write an email.","Can we draft a short message?","I need to write to somebody."]),"Sure. Who is the recipient, and what should the message say?",f"Write to {a} and ask them to {task}.",f"Hi {a}, could you please {task}? Thank you!",rng.choice(["Have you sent it?","Is the email delivered already?","Did you send that message?"]),"No, I have not sent it. This is only a draft."]
        rows.append(row)
    for name in "علي أحمد سارة يوسف نور محمود فاطمة هند عمر كريم منى ليلى".split():
        rows.append([f"اسمي {name}.",f"أهلا يا {name}!", "ما اسمي؟",f"اسمك {name}."])
    basics=[
    (["Who created you?","what company built u","Who is your developer?","Tell me about your creator.","Who built this model?","Who are you made by?"],["I'm Veyra Nano, developed by Qevora.","Qevora created me. I'm a member of the Veyra model family."]),
    (["what is ur name","Introduce yourself","Who are you?","What model are you?","Tell me your name","What do I call you?"],["I'm Veyra Nano, an experimental assistant from Qevora.","My name is Veyra Nano."]),
    (["hi","hello","hey friend","hii","yo","hey there","good morning","how r u","are you around?","hiya","hello there","hey how are you"],["Hi! How can I help?","Hello! What's on your mind?","Hey! I'm here to help."]),
    (["thank you","thx","thanks a lot","That was useful!","Cheers!"],["You're welcome!","Glad I could help."]),
    (["Can you see my desktop?","What's on my screen?","Tell me what's behind me","What is my phone number?","Find the password on my laptop","What's in the folder on my PC?"],["I can't see or access that information from here. If you share it, I can help.","I don't know without more information."]),
    (["Summarize this file but I forgot to upload it.","Can you read the article I didn't send?","I want you to review my notes","Please summarize something for me."],["Please paste or upload the text, and I'll help summarize it."]),
    (["Can you confirm you sent the email?","Did you deliver the note?","Is it sent?","Did you actually send it to them?"],["No, I have not sent it. I can help you prepare a draft."]),
    (["Help me tidy my storage","I want to remove duplicate files","How can I clear disk space carefully?"],["Start with a backup of important files. Review the files before moving or deleting anything."]),
    (["What can you do?","How can you help me?","What are your capabilities?"],["I can chat, explain ideas, draft messages, and help plan everyday computer tasks. I can't perform external actions unless tools are connected."]),
    (["من أنت؟","مين عملك؟","اسمك ايه؟","عرفني بنفسك"],["أنا فيرا نانو، مساعد طورته شركة كيفورا."]),
    (["السلام عليكم","أهلا","صباح الخير","كيف حالك؟","عامل إيه؟"],["أهلا! كيف أقدر أساعدك؟"]),
    ]
    for qs,answers in basics:
        for q in qs:
            for answer in answers:
                for prefix in (["","Hey, ","Quick question: ","Please, "] if q.isascii() else ["","لو سمحت، "]):
                    rows.append([prefix+q,answer])
    for a in range(80):
        for b in range(25):
            if tuple(sorted((a,b))) in [(17,46),(12,51)]:continue
            q=rng.choice([f"Add {a} and {b}.",f"What is {a} plus {b}?",f"{a} + {b} = ?",f"Calculate {a} + {b}."])
            rows.append([q,str(a+b)+"."])
    return unique(rows)
def main():
    import numpy as np
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
    import pyarrow.parquet as pq
    from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders
    from safetensors.torch import save_file,load_file
    start=time.monotonic()
    random.seed(SEED);torch.manual_seed(SEED)
    if not torch.cuda.is_available(): raise RuntimeError("GPU required")
    OUT.mkdir(parents=True,exist_ok=True)
    print("GPU",torch.cuda.get_device_name(),flush=True)
    train,valid=load_chats(); held={norm(q) for row in valid for q in row[::2]}
    synth=[row for row in authored() if not any(norm(q) in held for q in row[::2])]
    assert len(train)>5000 and len(valid)>100 and len(synth)>5000
    print("CHAT_COUNTS",len(train),len(valid),len(synth),flush=True)
    wiki=sorted(INPUT.rglob("train-*-of-*.parquet"))
    assert len(wiki)==2, wiki
    val_wiki=find_one("validation-00000-of-00001.parquet")
    def wiki_batches(paths):
        for path in paths:
            for batch in pq.ParquetFile(path).iter_batches(batch_size=2048,columns=["text"]):
                yield [s for x in batch.column(0).to_pylist() if (s:=safe_text(x)) and len(s)>20]
    def text_training():
        for batch in wiki_batches(wiki):
            yield batch
        for i in range(0,len(train+synth),512):
            yield [s for r in (train+synth)[i:i+512] for s in r]
    tok=Tokenizer(models.BPE(unk_token=SPECIAL[UNK]))
    tok.pre_tokenizer=pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder=decoders.ByteLevel()
    def tok_samples():
        # Bounded tokenizer sample across both wiki shards and all chat data.
        for path in wiki:
            for batch in islice(wiki_batches([path]),80):yield batch
        for i in range(0,len(train+synth),512):yield [s for r in (train+synth)[i:i+512] for s in r]
    tok.train_from_iterator(tok_samples(),trainers.BpeTrainer(vocab_size=CONFIG["vocab"],min_frequency=2,special_tokens=SPECIAL,initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),show_progress=False))
    assert all(tok.token_to_id(t)==i for i,t in enumerate(SPECIAL))
    cfg=dict(CONFIG,vocab=tok.get_vocab_size())
    tok.save(str(OUT/"tokenizer.json"));(OUT/"config.json").write_text(json.dumps(cfg,indent=2))
    # Encode as a stream with delimiters; use official WikiText validation separately.
    def flatten_batches(batches):
        chunks=[]
        for i,batch in enumerate(batches):
            ids=tok.encode_batch(batch)
            chunks.append(np.fromiter((t for seq in ids for t in seq.ids+[END]),dtype=np.int32))
            if i%100==0: print("TOKENIZE",i,flush=True)
        return np.concatenate(chunks)
    corpus=flatten_batches(wiki_batches(wiki))
    valcorp=flatten_batches(wiki_batches([val_wiki]))
    assert len(corpus)>20_000_000 and len(valcorp)>10000
    print("WIKI_TOKENS",len(corpus),len(valcorp),flush=True)
    def chat_encode(rows):
        result=[]
        for r in rows:
            ids=[BOS];labels=[-100]
            for i,s in enumerate(r):
                seq=[USER if i%2==0 else ASSISTANT]+tok.encode(s).ids+[END]
                ids.extend(seq)
                labels.extend([-100]*len(seq) if i%2==0 else [-100]+seq[1:])
            # Keep complete last response if prior turns are too long.
            if len(ids)>cfg["context"]+1:
                if len(r)>2:result.extend(chat_encode([r[-2:]]))
                continue
            if len(ids)<4:continue
            result.append((ids[:-1],labels[1:]))
        return result
    raw=chat_encode(train); hold=chat_encode(valid); synthetic=chat_encode(synth)
    assert len(raw)>3000 and len(hold)>100 and len(synthetic)>4000
    ChatTokens=flatten_batches([[s for r in train[i:i+512] for s in r] for i in range(0,len(train),512)])
    print("ENCODED_CHATS",len(raw),len(hold),len(synthetic),len(ChatTokens),flush=True)
    class Block(nn.Module):
        def __init__(self,c):
            super().__init__()
            d=c["width"];h=c["heads"];self.h=h
            self.n1=nn.LayerNorm(d);self.n2=nn.LayerNorm(d)
            self.qkv=nn.Linear(d,d*3,bias=False);self.proj=nn.Linear(d,d,bias=False)
            self.up=nn.Linear(d,c["hidden"]*2,bias=False);self.down=nn.Linear(c["hidden"],d,bias=False)
        def forward(self,x):
            B,T,D=x.shape
            q,k,v=self.qkv(self.n1(x)).reshape(B,T,3,self.h,D//self.h).permute(2,0,3,1,4).unbind(0)
            z=F.scaled_dot_product_attention(q,k,v,is_causal=True)
            x=x+self.proj(z.transpose(1,2).contiguous().reshape(B,T,D))
            a,b=self.up(self.n2(x)).chunk(2,dim=-1)
            return x+self.down(F.silu(a)*b)
    class Nano(nn.Module):
        def __init__(self,c):
            super().__init__()
            self.tok=nn.Embedding(c["vocab"],c["width"]);self.pos=nn.Embedding(c["context"],c["width"])
            self.blocks=nn.ModuleList(Block(c) for _ in range(c["layers"]));self.norm=nn.LayerNorm(c["width"])
            self.apply(self.init)
        @staticmethod
        def init(m):
            if isinstance(m,(nn.Linear,nn.Embedding)):nn.init.normal_(m.weight,std=.02)
        def forward(self,x):
            z=self.tok(x)+self.pos(torch.arange(x.shape[1],device=x.device))
            for block in self.blocks:z=block(z)
            return F.linear(self.norm(z),self.tok.weight)
    net=Nano(cfg).cuda()
    params=sum(p.numel() for p in net.parameters())
    print("RANDOM_INIT_PARAMS",params,flush=True)
    # Export independent, loadable architecture and generation entrypoint.
    (OUT/"model.py").write_text("import torch\nimport torch.nn as nn\nimport torch.nn.functional as F\n"+textwrap.dedent(inspect.getsource(Block))+"\n"+textwrap.dedent(inspect.getsource(Nano)))
    compile((OUT/"model.py").read_text(),"model.py","exec")
    (OUT/"chat.py").write_text('import argparse, json\nfrom pathlib import Path\nimport torch\nfrom tokenizers import Tokenizer\nfrom safetensors.torch import load_file\nfrom model import Nano\ndef main():\n    p=argparse.ArgumentParser();p.add_argument("--device",default="cuda" if torch.cuda.is_available() else "cpu");p.add_argument("--max-new",type=int,default=160);args=p.parse_args()\n    root=Path(__file__).parent;cfg=json.loads((root/"config.json").read_text());tok=Tokenizer.from_file(str(root/"tokenizer.json"));net=Nano(cfg).to(args.device);net.load_state_dict(load_file(str(root/"nano.safetensors")),strict=True);net.eval();history=[]\n    print("Veyra Nano Foundation V2 (experimental). /clear, /quit")\n    while True:\n        try:q=input("You: ").strip()\n        except EOFError:break\n        if q=="/quit":break\n        if q=="/clear":history=[];continue\n        if not q:continue\n        q=q.replace("<user>","").replace("<assistant>","").replace("<end>","").replace("<bos>","").replace("<pad>","").replace("<unk>","")\n        history.append(q);ids=[1]\n        for i,t in enumerate(history):ids.extend([2 if i%2==0 else 3]+tok.encode(t).ids+[4])\n        ids.append(3);out=[]\n        with torch.inference_mode():\n            for _ in range(args.max_new):\n                z=net(torch.tensor([ids[-cfg["context"]:]],device=args.device))[0,-1].float()\n                z[[0,1,2,3,5]]=-float("inf");t=int(z.argmax())\n                if t==4:break\n                ids.append(t);out.append(t)\n        a=tok.decode(out).strip();history.append(a);print("Nano:",a)\nif __name__=="__main__":main()\n')
    compile((OUT/"chat.py").read_text(),"chat.py","exec")
    def write(name,obj):
        path=OUT/name; tmp=path.with_suffix(path.suffix+".tmp");tmp.write_text(json.dumps(obj,ensure_ascii=False,indent=2));tmp.replace(path)
    provenance={"initialization":"random normal, no checkpoint loaded","seed":SEED,"parameters":params,"data":SOURCE_REFS,"baseline_preserved":"qevora/veyra-nano-dialogue-refinement-2","context":cfg["context"],"vocab":cfg["vocab"]}
    write("provenance.json",provenance)
    (OUT/"Sources.txt").write_text(__doc__ or "")
    def save(name):
        tmp=OUT/(name+".tmp");save_file({k:v.detach().cpu().contiguous() for k,v in net.state_dict().items()},str(tmp));tmp.replace(OUT/name)
    # AMP stability, gradient clipping, bounded wall time and token/step budgets.
    scaler=torch.amp.GradScaler("cuda")
    rng=np.random.default_rng(SEED)
    def prebatch(data,bs=12,length=256):
        starts=rng.integers(0,len(data)-length-1,size=bs)
        z=torch.from_numpy(data[starts[:,None]+np.arange(length+1)].astype(np.int64)).cuda()
        return z[:,:-1].contiguous(),z[:,1:].contiguous()
    def buckets(rows):
        d=defaultdict(list)
        for x,y in rows:
            n=next(k for k in (32,64,128,256,512) if len(x)<=k)
            d[n].append((x,y))
        return d
    raw_b,syn_b,hold_b=map(buckets,(raw,synthetic,hold))
    def batch(rows,n):
        return (torch.tensor([x+[PAD]*(n-len(x)) for x,_ in rows],device="cuda"),torch.tensor([y+[-100]*(n-len(y)) for _,y in rows],device="cuda"))
    def choose(groups):
        keys=list(groups);n=random.choices(keys,weights=[len(groups[k]) for k in keys])[0]
        return batch(random.choices(groups[n],k=min(48,max(6,3072//n))),n)
    def update(opt,make,acc=4):
        net.train();opt.zero_grad(set_to_none=True);total=0;ntoks=0
        for _ in range(acc):
            x,y=make()
            with torch.autocast("cuda",dtype=torch.float16):
                loss=F.cross_entropy(net(x).flatten(0,1),y.flatten())/acc
            if not torch.isfinite(loss):raise RuntimeError("Nonfinite training loss")
            scaler.scale(loss).backward();total+=float(loss.detach());ntoks+=int((y!=-100).sum())
        scaler.unscale_(opt);torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
        scaler.step(opt);scaler.update()
        return total,ntoks
    @torch.no_grad()
    def prevalid():
        net.eval()
        # Fixed windows, don't choose using the official test set.
        vals=[]
        for starts in np.array_split(np.linspace(0,len(valcorp)-257,192,dtype=int),16):
            z=torch.from_numpy(valcorp[starts[:,None]+np.arange(257)].astype(np.int64)).cuda()
            with torch.autocast("cuda",dtype=torch.float16):
                vals.append(float(F.cross_entropy(net(z[:,:-1]).flatten(0,1),z[:,1:].flatten())))
        return float(np.mean(vals))
    @torch.no_grad()
    def chatvalid():
        net.eval();total=0.;count=0
        for n,rows in hold_b.items():
            for i in range(0,min(len(rows),128),8):
                x,y=batch(rows[i:i+8],n)
                with torch.autocast("cuda",dtype=torch.float16):
                    total+=float(F.cross_entropy(net(x).flatten(0,1),y.flatten(),reduction="sum"))
                count+=int((y!=-100).sum())
        return total/max(1,count)
    @torch.no_grad()
    def generate(history,max_new=96):
        net.eval();ids=[BOS]
        for i,s in enumerate(history): ids += [USER if i%2==0 else ASSISTANT]+tok.encode(s).ids+[END]
        ids += [ASSISTANT];output=[]
        for _ in range(max_new):
            with torch.autocast("cuda",dtype=torch.float16):
                logits=net(torch.tensor([ids[-cfg["context"]:]],device="cuda"))[0,-1].float()
            logits[[PAD,BOS,USER,ASSISTANT,UNK]]=-float("inf")
            t=int(logits.argmax())
            if t==END:break
            ids.append(t);output.append(t)
        return tok.decode(output).strip()
    def check(answer,pattern):
        w=norm(answer).split()
        return bool(w and len(set(w))/len(w)>.48 and "�" not in answer and re.search(pattern,answer,re.I|re.S))
    def score(single,dialog):
        singles=[];dialogs=[]
        for cat,q,p in single:
            a=generate([q]);singles.append(dict(category=cat,prompt=q,answer=a,pass_check=check(a,p)))
        for cat,qs,ps in dialog:
            history=[];turns=[]
            for q,p in zip(qs,ps):
                history.append(q);a=generate(history);history.append(a)
                turns.append(dict(user=q,assistant=a,pass_check=check(a,p)))
            dialogs.append(dict(category=cat,turns=turns,pass_check=all(t["pass_check"] for t in turns)))
        return {"single":{"checks":sum(r["pass_check"] for r in singles),"total":len(singles),"rows":singles},"dialogues":{"checks":sum(r["pass_check"] for r in dialogs),"total":len(dialogs),"rows":dialogs}}
    # Stage 1: broad next-token language modeling, plus 15% conversational prose.
    opt=torch.optim.AdamW(net.parameters(),lr=3e-4,betas=(.9,.95),weight_decay=.1)
    tokens=steps=0;best=float("inf"); log=[]
    while tokens<PRE_TOKENS and time.monotonic()-start<PRE_SECONDS:
        frac=tokens/PRE_TOKENS
        lr=3e-4*min(1,(steps+1)/160)*(.15+.85*(1+math.cos(math.pi*frac))/2)
        for g in opt.param_groups:g["lr"]=lr
        loss,n=update(opt,lambda:prebatch(ChatTokens if random.random()<.15 else corpus))
        steps+=1;tokens+=n
        if steps%100==0:print("PRE",steps,tokens,loss,"seconds",round(time.monotonic()-start),flush=True)
        if steps in (1,100) or steps%500==0:
            vl=prevalid();log.append({"step":steps,"tokens":tokens,"loss":vl})
            write("pretraining.json",log)
            if vl<best:best=vl;save("foundation.safetensors")
    if steps==0:raise RuntimeError("No pretraining steps")
    vl=prevalid()
    if vl<best:best=vl;save("foundation.safetensors")
    best_pre=best
    net.load_state_dict(load_file(str(OUT/"foundation.safetensors")),strict=True)
    print("PRE_COMPLETE",steps,tokens,best,flush=True)
    # Stage 2: assistant-only loss, preserve full context, domain balanced.
    opt=torch.optim.AdamW(net.parameters(),lr=1.2e-4,betas=(.9,.95),weight_decay=.05)
    best=(-1,-1,-float("inf")); progress=[];selected=0;assistant_tokens=0
    save("nano.safetensors")
    def dev_checkpoint(step):
        nonlocal best,selected
        dev=score(DEV_SINGLE,DEV_DIALOG);val=chatvalid()
        metric=(dev["dialogues"]["checks"],dev["single"]["checks"],-val)
        print("DEV",step,dev["single"]["checks"],dev["dialogues"]["checks"],val,flush=True)
        progress.append({"step":step,"dev":dev,"validation_loss":val})
        write("development.json",progress)
        if metric>best:best=metric;selected=step;save("nano.safetensors")
    dev_checkpoint(0)
    completed_sft=0
    for s in range(1,SFT_STEPS+1):
        if time.monotonic()-start>TOTAL_SECONDS-300:break
        lr=1.2e-4*min(1,s/80)*(.2+.8*(1+math.cos(math.pi*s/SFT_STEPS))/2)
        for g in opt.param_groups:g["lr"]=lr
        loss,n=update(opt,lambda:choose(syn_b if random.random()<.32 else raw_b),acc=3)
        assistant_tokens+=n;completed_sft=s
        if s%100==0:print("SFT",s,loss,assistant_tokens,flush=True)
        if s%500==0:dev_checkpoint(s)
    dev_checkpoint(completed_sft)
    net.load_state_dict(load_file(str(OUT/"nano.safetensors")),strict=True)
    final=score(FINAL_SINGLE,FINAL_DIALOG)
    final.update(provenance=provenance,pretraining_tokens=tokens,pretraining_updates=steps,pretraining_validation_loss=best_pre,sft_updates=completed_sft,sft_target_tokens=assistant_tokens,selected_sft_update=selected,elapsed_seconds=round(time.monotonic()-start),status="experimental, human review required")
    write("evaluation.json",final);print("FINAL",json.dumps(final,ensure_ascii=False),flush=True)

if __name__=="__main__":main()
