"""Kestrel in the command window: live thinking, its own web lookups, and teaching by correction."""
import json
import os
import re
import sys
from pathlib import Path

from . import chat, synth, web
from .learn import encode_pair
from .tokenizer import Tokenizer
from .train import load_model
from .ui import find_model

LOGO = r"""
 _  __  _____   ____  _____  ____   _____  _
| |/ / | ____| / ___||_   _||  _ \\ | ____|| |
| ' /  |  _|   \\___ \\  | |  | |_) ||  _|  | |
| . \\  | |___   ___) | | |  |  _ < | |___ | |___
|_|\\_\\ |_____| |____/  |_|  |_| \\_\\|_____||_____|
"""
HELP = """  /think        show or hide how it thinks
  /web          let Kestrel search Wikipedia by itself (on/off)
  /search words look something up now
  /read address read a web page; it is used for your next question
  /learn address save a web page to learn at the next training
  /good         keep the last answer for training
  /teach        give a better answer: paste it, then a line with only .
  /add          paste a question and a good answer (for example copied from a website you may use)
  /clear        forget this conversation
  /exit         quit"""
SUM = re.compile(r"\d\s*[-+*/x^=]\s*\d")


def pick_model():
    """Your trained model, or the small starter model that comes with the download."""
    found = find_model()
    if found:
        return found
    model, tokenizer = Path("checkpoints/kestrel-chat.pt"), Path("checkpoints/tokenizer.json")
    if model.exists() and tokenizer.exists():
        return "Veyra Kestrel (small starter model)", load_model(model), Tokenizer.load(tokenizer), Path("my-kestrel")
    return None


class Live:
    """Prints an answer as it grows: thinking in grey, then the answer."""

    def __init__(self, out, show_thinking, colour):
        self.out, self.show, self.colour, self.done = out, show_thinking, colour, {}

    def paint(self, code, text):
        return f"\033[{code}m{text}\033[0m" if self.colour else text

    def __call__(self, raw, final=False):
        if not final:
            raw = raw.rstrip("\ufffd")  # half of a multi-byte character; the rest is coming
        head, opened, rest = raw.partition("<think>")
        thought, closed, after = rest.partition("</think>")
        if opened and self.show:
            self.emit("thinking", thought, "90")
        answer = head + (after if closed else "")
        if answer:
            self.emit("Kestrel", answer, "0")

    def emit(self, label, text, code):
        if label not in self.done:
            self.out.write(("\n" if self.done else "") + self.paint("36", f"{label}: "))
            self.done[label] = 0
        self.out.write(self.paint(code, text[self.done[label]:]))
        self.done[label] = len(text)
        self.out.flush()


class Terminal:
    def __init__(self, loaded, out=sys.stdout, get=web.http_get, folder="learn_this", colour=False):
        self.name, self.model, self.tok, self.home = loaded
        self.out, self.get, self.folder, self.colour = out, get, folder, colour
        self.thinking, self.web = True, False
        self.history, self.page, self.last = [], "", None

    def say(self, text):
        self.out.write(text + "\n")
        self.out.flush()

    def look_up(self, query):
        self.say(f"[browsing] searching Wikipedia: {query[:80]}")
        found = web.search(query[:200], self.get)[:2]
        for r in found:
            self.say(f"[browsing] found {r['title']} - {r['url']}")
        if not found:
            self.say("[browsing] nothing found")
        return " ".join(f"{r['title']}: {r['snippet']}" for r in found)[:400]

    def ask(self, question):
        facts, self.page = self.page, ""
        if not facts and self.web and not SUM.search(question):
            try:
                facts = self.look_up(question)
            except (OSError, ValueError, KeyError) as error:
                self.say(f"[browsing] failed: {error}")
        content = f"Facts from the web: {facts}\nQuestion: {question}" if facts else question
        limit = self.model.config.max_seq_len
        room = min(256, limit // 2)
        messages = [{"role": "system", "content": synth.SYSTEM}, *self.history, {"role": "user", "content": content}]
        if not chat.fit(self.tok, messages, limit - room):
            self.say("That message is too long for me.")
            return
        live = Live(self.out, self.thinking, self.colour)
        try:
            answer = chat.reply(self.model, self.tok, messages, room, on_text=live)
        except KeyboardInterrupt:
            self.say("\n[stopped]")
            return
        live(answer, final=True)
        self.say("" if live.done else "(no answer)")
        self.history = [*messages[1:], {"role": "assistant", "content": answer}]
        self.last = (question, answer)

    def keep(self, answer):
        item = {"question": self.last[0], "answer": answer}
        if len(encode_pair(self.tok, item)[0]) - 1 > self.model.config.max_seq_len:
            self.say(f"Too long: a question and answer must fit in {self.model.config.max_seq_len} tokens. Paste a shorter one.")
            return
        self.home.mkdir(parents=True, exist_ok=True)
        with open(self.home / "examples.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(item) + "\n")
        self.say("Saved. Run train.bat to learn it.")

    def paste(self, read_line, what):
        self.say(f"Type or paste the {what}. Finish with a line that has only a dot.")
        lines = []
        while (text := read_line()) is not None and text != ".":
            lines.append(text)
        return "\n".join(lines).strip()

    def command(self, line, read_line):
        name, _, argument = line.partition(" ")
        argument = argument.strip()
        if name == "/help":
            self.say(HELP)
        elif name == "/think":
            self.thinking = not self.thinking
            self.say(f"thinking is {'shown' if self.thinking else 'hidden'}")
        elif name == "/web":
            self.web = not self.web
            self.say(f"web search is {'on' if self.web else 'off'}")
        elif name == "/clear":
            self.history, self.page, self.last = [], "", None
            self.say("cleared")
        elif name in ("/search", "/read", "/learn") and argument:
            try:
                if name == "/search":
                    self.page = self.look_up(argument)
                elif name == "/read":
                    page = web.read_page(argument, self.get)
                    self.page = " ".join(page["text"].split())[:400]
                    self.say(f"{page['title']}\n{page['text'][:1500]}\n[the start of this page goes with your next question]")
                else:
                    saved = web.learn_page(argument, self.folder, self.get)
                    self.say(f"saved {saved['title']}. Run train.bat to learn it.")
            except (OSError, ValueError, KeyError, PermissionError) as error:
                self.say(f"failed: {error}")
        elif name in ("/good", "/teach") and not self.last:
            self.say("Ask a question first.")
        elif name == "/add":
            question = self.paste(read_line, "question")
            answer = question and self.paste(read_line, "answer")
            if answer:
                self.last = (question, answer)
                self.keep(answer)
        elif name == "/good":
            self.keep(self.last[1])
        elif name == "/teach":
            answer = self.paste(read_line, "better answer")
            if answer:
                self.keep(answer)
        else:
            self.say("Unknown command. Type /help")

    def run(self, read_line):
        def paint(code, text):
            return f"\033[{code}m{text}\033[0m" if self.colour else text

        size = sum(p.numel() for p in self.model.parameters()) / 1e6
        self.say(paint("96", LOGO))
        self.say(paint("1", f"{self.name} 0.1.0") + f"  |  {size:.1f} million parameters  |  runs on this PC")
        self.say(paint("90", "experimental, expect wrong answers. /help for commands, /exit to leave."))
        while True:
            self.out.write("\n" + paint("92;1", "you > "))
            self.out.flush()
            line = read_line()
            if line is None or line.strip() == "/exit":
                return
            line = line.strip()
            if line.startswith("/"):
                self.command(line, read_line)
            elif line:
                self.ask(line)


def talk():
    loaded = pick_model()
    if not loaded:
        raise SystemExit("no model found; run train.bat first")
    if os.name == "nt":
        os.system("")  # turns on colours in the Windows console
    sys.stdout.reconfigure(errors="replace")

    def read_line():
        try:
            return input()
        except (EOFError, KeyboardInterrupt):
            return None

    Terminal(loaded, colour=sys.stdout.isatty()).run(read_line)
