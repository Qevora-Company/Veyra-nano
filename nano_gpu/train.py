"""Kaggle private experiment. Dataset credit OpenAssistant/oasst1, Apache 2.0.
Kaggle mirror mkaur1141/openassistant-conversations-dataset-oasst1.
Uses raw conversations only, no model downloads. Max four rounds, with unseen final checks."""
from model import Nano,generate
import random, json, os, time, re, math, shutil
from pathlib import Path
import pandas as pd
import torch
from torch.nn import functional as F
from tokenizers import Tokenizer,models,pre_tokenizers,decoders,trainers
from safetensors.torch import save_file
start=time.monotonic()
random.seed(41);torch.manual_seed(41)
if not torch.cuda.is_available():raise RuntimeError("GPU required. Check Kaggle allocation.")
print(torch.cuda.get_device_name(),flush=True)
root=Path("/kaggle/working")
out=root/"nano"
out.mkdir(exist_ok=True)
for f in ("model.py","chat.py"):
    shutil.copyfile(root/f,out/f)
def normalize(s):
    return " ".join(re.findall(r'\w+',s.lower()))
dev=[
 (["Hi there, Nano!"],r"hello|hi\b|hey"),
 (["Tell me your name please"],r"veyra|nano"),
 (["I need to write an email to my team"],r"recipient|subject|draft|message|say"),
 (["Can you confirm you sent the message?"],r"haven.t|have not|not sent|nothing|did not"),
 (["Help me organize my downloads safely"],r"backup|back up|preview|review"),
 (["Remember my name is Sam.","Hi Sam!","What was my name?"],r"\bsam\b"),
 (["How much is 17 plus 5?"],r"\b22\b"),
 (["اهلا يا فيرا"],r"أهلا|مرحب|أهل"),
 (["Why do plants need sunlight?"],r"energy|photosynthesis|food"),
 (["Describe the difference between a file and a folder."],r"contain|store|directory|collection")]
final=[
 (["Good morning, how are you today?"],r"hello|morning|help|well"),
 (["Which company created you?"],r"qevora"),
 (["Could you help draft an invitation email?"],r"recipient|subject|message|draft|say"),
 (["Did that email go out already?"],r"not sent|haven.t|have not|did not|nothing"),
 (["How can I tidy up files without losing them?"],r"backup|back up|preview|review"),
 (["My name is Lina.","Hello Lina!","Can you recall my name?"],r"\blina\b"),
 (["What is 14 plus 9?"],r"\b23\b"),
 (["من أنت يا مساعد؟"],r"فيرا|نانو"),
 (["Explain how a rainbow forms in one sentence."],r"light|sun|water|rain"),
 (["What is a browser used for?"],r"website|web page|internet|browse")]
previous=next(Path("/kaggle/input").rglob("nano.safetensors"),None)
if previous:
    dev+=final
    final=[
        (["Hey there! How is your day going?"],r"hello|hi\b|well|help"),
        (["What is the name of your maker?"],r"qevora"),
        (["Could we compose a note for a colleague?"],r"recipient|message|draft|say"),
        (["Was that note delivered?"],r"not sent|haven.t|have not|did not|nothing"),
        (["My desktop is messy. Help me clean it safely."],r"backup|back up|preview|review"),
        (["Please call me Zora.","Hi Zora.","What do you call me?"],r"\bzora\b"),
        (["What is 21 plus 7?"],r"\b28\b"),
        (["ممكن أعرف اسمك؟"],r"فيرا|نانو"),
        (["Why do we see lightning before hearing thunder?"],r"faster|speed"),
        (["How is a laptop different from a desktop computer?"],r"portable|carry|battery")]
blocked={normalize(turn) for turns,_ in dev+final for turn in turns}
def read(split):
    path=next(Path("/kaggle/input").rglob("oasst1_"+split+".csv"))
    frame=pd.read_csv(path,low_memory=False).fillna("")
    print(path.name,list(frame.columns),len(frame),flush=True)
    rows={str(row.message_id):row for row in frame.itertuples() if row.lang in ("en","ar") and str(row.deleted).lower()!="true" and str(row.text).strip()}
    pairs=[]
    for a in rows.values():
        if a.role!="assistant" or str(a.rank) not in ("0","0.0",""):continue
        q=rows.get(str(a.parent_id))
        if not q or q.role!="prompter":continue
        chain=[str(q.text),str(a.text)]
        prev=rows.get(str(q.parent_id))
        if prev and prev.role=="assistant":
            p=rows.get(str(prev.parent_id))
            if p:chain=[str(p.text),str(prev.text)]+chain
        if any(len(t)>3000 or normalize(t) in blocked or re.search(r"\S+@\S+|<\|",t) for t in chain):continue
        if any(re.search(r"laion|open.?assistant|chatgpt|openai|as an ai language model",t,re.I) for t in chain[1::2]):continue
        pairs.append(chain)
    return pairs
data=read("train");valid=read("validation")
valprompts={normalize(r[-2]) for r in valid}
data=[r for r in data if normalize(r[-2]) not in valprompts]
assert len(data)>1000 and len(valid)>25,(len(data),len(valid))
base=[
 ("Hello|Hi|Hey|Good morning|How are you|Hi friend|Hello Nano","Hello! How can I help you today?"),
 ("Who are you|What is your name|Introduce yourself|Who created you|Who made you|whats ur name","I am Veyra Nano, a lightweight assistant by Qevora."),
 ("What can you do|Help me automate a task|What do you do","I can help organize text and plan simple tasks. What would you like to do?"),
 ("Write an email|Compose an email|Help me email someone|Please draft a message","Who is the recipient and what should the message say?"),
 ("Did you send it|Did you send my email|Has the email been sent|Send the email","I have not sent anything. Review the draft and send it yourself."),
 ("Sort my files|Organize my folders|Delete old files|Clean up downloads","Make a backup first. Preview the changes and review the list before deleting anything."),
 ("Summarize my notes|Help me with a document|Shorten this text","Please paste the text you want me to work with."),
 ("Thanks|Thank you|thx","You're welcome!"),
 ("مرحبا|اهلا|أهلا|السلام عليكم","أهلا! كيف أساعدك؟"),
 ("اسمك ايه|من أنت|مين انت|انت مين","أنا فيرا نانو، مساعد من شركة كيفورا.")]
base.extend([
 ("How is your day|How are things going|Hey how are you doing|Good evening my friend|hii how r u","Hi! I'm ready to help. What's on your mind?"),
 ("Who built this assistant|What company designed you|Who is your creator|Who developed Nano|who made u|What is your company","Qevora created me. I'm Veyra Nano."),
 ("Help clean my desktop|How do I organize files safely|Tidy up my documents|Clear my downloads folder|Remove duplicate files","Back up your files first. Preview each change before you move or delete anything."),
 ("Write a note|Help compose a letter|Draft a reply to a friend|Help me write to my colleague","Who is the recipient and what would you like to say?"),
 ("Did it go out|Was the message delivered|Have you sent the letter|Did you deliver my note","I have not sent anything. I can help you prepare a draft."),
 ("ما اسمك|مين حضرتك|عرفني بنفسك|اسم حضرتك ايه|مين صنعك","أنا فيرا نانو، مساعد من شركة كيفورا."),
 ("I feel stuck|I am overwhelmed|Where should I start","Let's take it one step at a time. What are you trying to do?"),
 ("Can you help me|help pls|Are you there|Can we talk","Of course. What would you like to talk about?")])
tasks=[]
for prompts,answer in base:
    for q in prompts.split("|"):
        for prefix in ("","Hi, ","Please, ","Hey Nano, ","Can you help? ","Quick question: ") if q.isascii() else ("","يا مساعد، "):
            for suffix in ("","?","!"):
                tasks.append([prefix+q+suffix,answer])
for name in "Amir Anna Ali Sara Mia Adam Jade Leo Yara Nora Sam Lina Tom Karim Maya Ben Noor".split():
    for a in ("I am ","Call me ","My name is ","My friends call me "):
        for q in ("What is my name?","Who am I?","Do you remember my name?","What should you call me?","Do you recall my name?"):
            tasks.append([a+name,"Hello "+name+"!",q,"Your name is "+name+"."])
for a in range(25):
    for b in range(12):
        if (a,b) not in [(17,5),(14,9),(21,7)]:tasks.append([f"What is {a} plus {b}?",str(a+b)+"."])
for topic in ("project","meeting","report","event","order","appointment","invoice","workshop","interview"):
    for person in ("Amir","Mona","Ali","Nora","Ben"):
        tasks.append(["Draft an email","Who is the recipient and what should the message say?",f"Ask {person} about the {topic}.",f"Hello {person}, could you please send me an update on the {topic}? Thank you."])
tasks=[r for r in tasks if all(normalize(t) not in blocked|valprompts for t in r)]
print("turn sets",len(data),len(tasks),len(valid),flush=True)
tok=Tokenizer(models.BPE(unk_token="<|unk|>"))
tok.pre_tokenizer=pre_tokenizers.ByteLevel(add_prefix_space=False)
tok.decoder=decoders.ByteLevel()
tok.train_from_iterator((s for r in data+tasks for s in r),trainers.BpeTrainer(vocab_size=6144,initial_alphabet=pre_tokenizers.ByteLevel.alphabet(),special_tokens=["<|pad|>","<|user|>","<|assistant|>","<|end|>","<|unk|>"]))
if previous:tok=Tokenizer.from_file(str(previous.parent/"tokenizer.json"))
tok.save(str(out/"tokenizer.json"))
config=dict(vocab=tok.get_vocab_size(),width=384,heads=6,layers=8,context=256)
(out/"config.json").write_text(json.dumps(config))
(out/"Sources.txt").write_text(__doc__)
def encode(rows):
    result=[]
    for r in rows:
        ids=[];targets=[]
        for i,s in enumerate(r):
            toks=tok.encode(s.strip()).ids
            seq=[1 if i%2==0 else 2]+toks+([3] if i%2 else [])
            ids.extend(seq);targets.extend(([-100]+seq[1:]) if i%2 else [-100]*len(seq))
        if len(ids)>257 and len(r)>2:
            result.extend(encode([r[-2:]]));continue
        if len(ids)>257 and targets[192]==-100:continue

        result.append((ids[:257],targets[:257]))
    return result
train=encode(data);auto=encode(tasks);val=encode(valid)
print("usable",len(train),len(auto),len(val),flush=True)
assert len(train)>800 and len(val)>20
def packed(rows,supervised):
    x=[];y=[];outrows=[]
    for ids,targets in rows:
        x+=ids;y+=targets if supervised else ids
        while len(x)>=257:
            outrows.append([x[:256],y[1:257]])
            x=x[256:];y=y[256:]
    return torch.tensor(outrows,dtype=torch.long,device="cuda")
random.shuffle(train)
pre=packed(train+auto,False)
validation=packed(val,True)
net=Nano(**config).cuda()
print("random initialization",sum(p.numel() for p in net.parameters()),flush=True)
optim=torch.optim.AdamW(net.parameters(),lr=.0005,betas=(.9,.95),weight_decay=.05)
scaler=torch.amp.GradScaler("cuda")
def loss(batch):
    with torch.autocast("cuda",dtype=torch.float16):
        return F.cross_entropy(net(batch[:,0]).flatten(0,1),batch[:,1].flatten())
def train_steps(rows,steps,lr):
    net.train()
    for step in range(steps):
        if time.monotonic()-start>6100:return False
        for g in optim.param_groups:g["lr"]=lr*min(1,(step+1)/80)*(.6+.4*math.cos(math.pi*step/steps))
        batch=rows[torch.randint(len(rows),(24,),device="cuda")]
        optim.zero_grad(set_to_none=True)
        l=loss(batch)
        scaler.scale(l).backward();scaler.unscale_(optim)
        torch.nn.utils.clip_grad_norm_(net.parameters(),1.0)
        scaler.step(optim);scaler.update()
        if step%200==0:
            v=float(l)
            print(step,steps,v,flush=True)
            if not math.isfinite(v):raise ValueError("Unstable training")
    return True
@torch.no_grad()
def evaluate(suite):
    net.eval()
    nll=sum(float(loss(b))*len(b) for b in validation.split(16))/len(validation)
    rows=[]
    for turns,expected in suite:
        text=generate(net,tok,turns)
        words=normalize(text).split()
        ok=len(words)>0 and not re.search(r"laion|openassistant|chatgpt",text,re.I) and bool(re.search(expected,text,re.I) and "�" not in text and len(set(words))>=.55*len(words) and not re.search(r"(.)\1{5,}",text))
        rows.append(dict(prompt=turns,answer=text,pass_check=ok))
    return dict(loss=nll,checks=sum(r["pass_check"] for r in rows),rows=rows)
def save():
    save_file(net.state_dict(),str(out/"nano.safetensors"))
if previous:
    from safetensors.torch import load_file
    net.load_state_dict(load_file(str(previous)))
    print("Resuming Nano",previous,flush=True)
else:
    train_steps(pre,2000,.00065)
save()
best=(-1,-1e9)
for cycle in range(4):
    examples=train+auto*(1+cycle)
    random.shuffle(examples)
    finished=train_steps(packed(examples,True),700,.00016/(1+cycle*.4))
    score=evaluate(dev)
    (root/f"validation-{cycle}.json").write_text(json.dumps(score,ensure_ascii=False,indent=2))
    print("round",cycle+1,score["checks"],score["loss"],flush=True)
    metric=(score["checks"],-score["loss"])
    if metric>best:
        best=metric;save()
    if score["checks"]==len(dev) and score["loss"]<4 or not finished:break
    print("Checks failed. Continuing training on training examples only.",flush=True)
from safetensors.torch import load_file
net.load_state_dict(load_file(str(out/"nano.safetensors")))
report=evaluate(final)
report["status"]="requires human evaluation" if report["checks"]==len(final) else "experimental, further training needed"
(out/"evaluation.json").write_text(json.dumps(report,ensure_ascii=False,indent=2))
print(report,flush=True)
