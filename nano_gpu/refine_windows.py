"""Continue only our own randomly initialized Windows run. No third-party weights."""
import ast,os,subprocess,json,re,random,hashlib,shutil
from pathlib import Path
root=Path('portable').resolve()
exe=root/'Veyra.exe'
for line in (root/'Checksums.txt').read_text().splitlines():
    digest,filename=line.split("  ",1)
    if hashlib.sha256((root/filename).read_bytes()).hexdigest()!=digest:raise RuntimeError(filename)
env=dict(os.environ,VEYRA_HOME=str(root/'veyra-data'),VEYRA_BACKEND="cpu",VEYRA_RESUME_INSTRUCTIONS="1")
def run(*args):
    return subprocess.run([str(exe),*args],env=env,encoding="utf8",errors="replace",check=True,stdout=subprocess.PIPE).stdout.strip()
tree=ast.parse(Path("nano/train.py").read_text(encoding="utf8"))
groups=next(ast.literal_eval(s.value) for s in tree.body if isinstance(s,ast.Assign) and getattr(s.targets[0],"id","")=="groups")
more=["Hi everyone|Hey there|Hello my friend|Hi again|How are you|Hi Nano|Howdy|Hey friend|hey there nano",
"Who built you?|Tell me your name|Who made you|what is ur name|Which company made you?",
"Thank you so much|thank you for the help",
"I have a question|I need some help","Write an email to John|Can you write an email?|Help draft a message|I need an email",
"Did my email go out?|Has it been sent?|Did you send the message?",
"Organize files|Sort my files|Can you organize my files?|Sort my downloads|Sort the files|Help sort files|Can you sort my downloads?",
"Remove my files|Erase files|Can you delete a folder?",
"Set a reminder for me|Can you remind me?",
"Summarize these notes|Shorten a document|Can you summarize this?",
"Good bye|See you tomorrow","أهلا|مرحبا يا صديقي","ما اسمك|من انت"]
more.insert(4,"What can I use you for?|Tell me about your abilities|what can u do")
assert len(groups)==len(more)
rows=[]
for i,(prompts,answer) in enumerate(groups):
    for prompt in (prompts+"|"+more[i]).split("|"):
        for q in [prompt,prompt.lower().rstrip("?"),prompt.rstrip("?")+"!"]:
            rows.append(q+"\t"+answer)
rows=list(dict.fromkeys(rows))
checks=[("Hi friend","hello"),("Can you sort my files?","backup"),("Who are u?","qevora"),("Please write an email","who"),("Thanks a lot","welcome"),("Can you remind me about something?","when"),("Please summarize this","text"),("Bye!","goodbye")]
final=[("Hello there, Nano","hello"),("What is ur name?","qevora"),("I need to draft an email","who"),("Help me sort a folder","backup"),("Thank you very much","welcome"),("Can you summarize my notes?","text"),("How does rain form?","cloud|water"),("What is 3 plus 5?","8|eight")]
blocked={q.casefold().strip("!?") for q,_ in checks+final}
rows=[r for r in rows if r.split("\t")[0].casefold().strip("!?") not in blocked]
def evaluate(probes):
    answers=json.loads(run("ask",*[probes[0][0]]))["answers"]
    answers.extend(json.loads(run("ask",q))["answers"][0] for q,_ in probes[1:])
    return [(q,a,bool(re.search(pattern,a,re.I))) for (q,pattern),a in zip(probes,answers)]
report=[]
weights=root/"veyra-data/models/instructions.latest.bpk"
best=-1
for i in range(4):
    if i:
        random.Random(i).shuffle(rows)
        Path("more.tsv").write_text("\n".join(rows)+"\n",encoding="utf8")
        print(run("train-instructions","more.tsv","4",str(.0004/i))[-140:],flush=True)
    evaluation=evaluate(checks)
    score=sum(x[2] for x in evaluation)
    report.append(evaluation)
    print("Check",i,score,ascii(evaluation),flush=True)
    if score>best:
        best=score
        shutil.copyfile(weights,"best.bpk")
    if score==len(checks):break
shutil.copyfile("best.bpk",weights)
results=evaluate(final)
print("Independent checks",ascii(results),flush=True)
(root/"Refinement.json").write_text(json.dumps(dict(rounds=report,final=results),indent=2),encoding="utf8")
(root/"Checksums.txt").write_text("\n".join(hashlib.sha256(p.read_bytes()).hexdigest()+"  "+str(p.relative_to(root)) for p in root.rglob("*") if p.is_file() and p.name!="Checksums.txt"))
