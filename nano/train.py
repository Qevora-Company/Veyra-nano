"""Train a small CPU conversation experiment from scratch using the pinned Nano CLI."""
from pathlib import Path
import subprocess, shutil, os, json, random, hashlib
root=Path("portable").resolve()
root.mkdir(exist_ok=False)
exe=root/"Veyra.exe"
shutil.copyfile("engine/target/debug/veyra-nano.exe",exe)
env=dict(os.environ,VEYRA_HOME=str(root/"veyra-data"),VEYRA_BACKEND="cpu",VEYRA_WIDTH="64",VEYRA_FF="128",VEYRA_HEADS="4",VEYRA_LAYERS="2",VEYRA_CONTEXT="256",VEYRA_PRETRAIN_LR="0.001",VEYRA_DROPOUT="0.05")
def run(*args):
    return subprocess.run([str(exe),*args],check=True,env=env,encoding="utf-8",errors="replace",stdout=subprocess.PIPE).stdout.strip()
groups=[
("Hello|Hey|Hi there|Good evening|hello there|Hi|heyy|Good morning","Hello! How can I help?"),
("Who are you?|What is your name?|What's your name?|who r u|Introduce yourself|Your name please","I am Veyra Nano from Qevora."),
("Thank you|Thanks|thx|Thanks for helping","You are welcome!"),
("Can you help?|I need help|Help me|Can we talk?","Of course. What would you like to do?"),
("What can you do?|Your features?|What do you do?|What are your skills?","I can help plan simple automation tasks."),
("Write an email|Compose an email|Draft a message|Help me email someone","Who is it for and what should it say?"),
("Send it now|Did you send it?|Send my email","I have not sent anything. Review your draft first."),
("Sort files|Organize my files|Group my downloads|Plan a file cleanup","Make a backup, then group files by extension."),
("Delete files|Remove everything|Erase my downloads","Review the file list and make a backup first."),
("Make a reminder|Remind me|Set a reminder","What should I remind you about and when?"),
("Summarize this|Summarize a document|Shorten my notes","Please share the text you want summarized."),
("Goodbye|Bye|See you|bye bye","Goodbye!"),
("مرحبا|اهلا|السلام عليكم","أهلا! كيف أساعدك؟"),
("انت مين|اسمك ايه|من أنت","أنا فيرا نانو من شركة كيفورا.")]
pairs=[p+"\t"+a for prompts,a in groups for p in prompts.split("|")]
random.Random(7).shuffle(pairs)
Path("pairs.tsv").write_text("\n".join(pairs)+"\n",encoding="utf8")
Path("held.tsv").write_text("Hi friend\tHello! How can I help?\nWho are u?\tI am Veyra Nano from Qevora.\nPlease write an email\tWho is it for and what should it say?\n",encoding="utf8")
print(run("instruction-prepare","pairs.tsv","talk.txt"),flush=True)
print(run("tokenizer-train","talk.txt","180"),flush=True)
print(run("train-transformer","talk.txt","8","64")[-350:],flush=True)
print(run("train-instructions","pairs.tsv","18","0.001")[-180:],flush=True)
report=[]
for mode in ["base","tuned"]:
    report.append(mode+" "+run("eval-instructions","held.tsv",mode))
for q in ["Hi friend","Who are u?","Please write an email","Can you sort my files?"]:
    report.append(q+" "+run("ask",q)[-300:])
print(ascii(report),flush=True)
(root/"Evaluation.txt").write_text("\n".join(report),encoding="utf8")
(root/"README.txt").write_text("Experimental CPU training sample only. Extract everything and run Veyra.exe chat. Read Evaluation.txt before use. No reliable automation or general language competence is claimed.",encoding="utf8")
(root/"Chat.cmd").write_text('@echo off\ncd /d "%~dp0"\nset "VEYRA_HOME=%~dp0veyra-data"\nset "VEYRA_BACKEND=cpu"\nVeyra.exe chat\npause\n')
(root/"Checksums.txt").write_text("\n".join(hashlib.sha256(p.read_bytes()).hexdigest()+"  "+str(p.relative_to(root)) for p in root.rglob("*") if p.is_file()))
