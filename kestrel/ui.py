"""Kestrel Browser: chat, search and reading in your web browser, served only to this computer."""
import json
import secrets
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import chat, synth, web
from .tokenizer import Tokenizer
from .train import load_model

PAGE = Path(__file__).with_name("ui.html")


def find_model(root="."):
    """Returns (name, model, tokenizer, home) for the best trained model, or None."""
    for home, name in (("my-kestrel-plus", "Veyra Kestrel Plus"), ("my-kestrel", "Veyra Kestrel")):
        model, tokenizer = Path(root, home, "chat.pt"), Path(root, home, "tokenizer.json")
        if model.exists() and tokenizer.exists():
            return name, load_model(model), Tokenizer.load(tokenizer), Path(root, home)
    return None


class App:
    def __init__(self, loaded=None, folder="learn_this", get=web.http_get):
        self.loaded, self.folder, self.get = loaded, folder, get
        self.lock = threading.Lock()

    def status(self, _):
        return {"model": self.loaded[0] if self.loaded else None}

    def chat(self, body):
        if not self.loaded:
            return {"reply": "There is no trained model yet. Run train.bat first. Search and reading already work."}
        model, tok = self.loaded[1], self.loaded[2]
        history = [{"role": m["role"], "content": str(m["content"])} for m in body["messages"] if m.get("role") in ("user", "assistant")]
        if not history:
            raise ValueError("no message")
        room = min(256, model.config.max_seq_len // 2)
        sources = []
        if body.get("web"):
            question = history[-1]["content"]
            try:
                found = web.search(question[:200], self.get)[:2]
            except (OSError, ValueError, KeyError) as error:
                found = []
                sources = [{"title": f"web search failed: {error}", "url": ""}]
            if found:
                facts = " ".join(f"{r['title']}: {r['snippet']}" for r in found)[:400]
                history[-1] = {"role": "user", "content": f"Facts from Wikipedia: {facts}\nQuestion: {question}"}
                sources = [{"title": r["title"], "url": r["url"]} for r in found]
        messages = [{"role": "system", "content": synth.SYSTEM}, *history]
        while len(chat.encode_prompt(tok, messages)) > model.config.max_seq_len - room and len(messages) > 2:
            del messages[1]
        if len(chat.encode_prompt(tok, messages)) > model.config.max_seq_len - room:
            return {"reply": "That message is too long for me.", "sources": sources}
        with self.lock:
            return {"reply": chat.reply(model, tok, messages, room), "sources": sources}

    def feedback(self, body):
        """Keep an answer the person approved or corrected, to be learned at the next training."""
        question, answer = str(body["question"]).strip(), str(body["answer"]).strip()
        if not question or not answer:
            raise ValueError("both a question and an answer are needed")
        if not self.loaded:
            raise ValueError("there is no trained model yet")
        with self.lock, open(self.loaded[3] / "examples.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"question": question, "answer": answer}) + "\n")
        return {"saved": True}

    def search(self, body):
        return {"results": web.search(str(body["query"]), self.get)}

    def read(self, body):
        page = web.read_page(str(body["url"]), self.get)
        return {**page, "text": page["text"][:40_000]}

    def learn(self, body):
        return web.learn_page(str(body["url"]), self.folder, self.get)


def make_server(app, port=8765):
    token = secrets.token_urlsafe(24)
    routes = {"/api/status": app.status, "/api/chat": app.chat, "/api/search": app.search,
              "/api/read": app.read, "/api/feedback": app.feedback, "/api/learn": app.learn}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def send(self, status, body, kind="application/json"):
            self.send_response(status)
            self.send_header("Content-Type", f"{kind}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Security-Policy", "default-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def local(self):
            # Rejects other host names, so a website cannot reach this server by pointing DNS at 127.0.0.1.
            host = self.headers.get("Host", "")
            port = self.server.server_port
            return host in (f"127.0.0.1:{port}", f"localhost:{port}")

        def do_GET(self):
            if not self.local() or self.path != "/":
                return self.send(404, b"{}")
            self.send(200, PAGE.read_text(encoding="utf-8").replace("__TOKEN__", token).encode(), "text/html")

        def do_POST(self):
            if not self.local() or not secrets.compare_digest(self.headers.get("X-Token", ""), token):
                return self.send(403, b'{"error":"forbidden"}')
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 <= length <= 200_000 or self.path not in routes:
                    raise ValueError("bad request")
                result, status = routes[self.path](json.loads(self.rfile.read(length) or b"{}")), 200
            except Exception as error:  # shown to the person in the page
                result, status = {"error": str(error)}, 400
            self.send(status, json.dumps(result).encode())

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.token = token
    return server


def serve(port=8765, open_browser=True):
    print("loading model...")
    server = make_server(App(find_model()), port)
    address = f"http://127.0.0.1:{server.server_port}/"
    print(f"Kestrel Browser is at {address} (close this window to stop it)")
    if open_browser:
        webbrowser.open(address)
    server.serve_forever()
