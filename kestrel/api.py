"""A small OpenAI-style API for Kestrel Q, reachable only from this computer and only with its key."""
import hmac
import json
import os
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from . import qwen


def api_key(folder):
    path = Path(folder, "api-key.txt")
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(secrets.token_urlsafe(24), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


def make_server(answer, key, port=8001):
    """answer(messages, max_tokens) -> text."""
    lock = threading.Lock()  # one answer at a time

    class Handler(BaseHTTPRequestHandler):
        def send(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            if self.path != "/v1/chat/completions":
                return self.send(404, {"error": "unknown address"})
            given = self.headers.get("Authorization", "").encode("latin-1", "replace")
            if not hmac.compare_digest(given, f"Bearer {key}".encode()):
                return self.send(401, {"error": "missing or wrong key"})
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 1_000_000:
                    return self.send(413, {"error": "request too large or empty"})
                request = json.loads(self.rfile.read(length))
                messages = [{"role": str(m["role"]), "content": str(m["content"])} for m in request["messages"]]
                limit = max(1, min(int(request.get("max_tokens") or 400), 1024))
                if not messages:
                    raise ValueError("no messages")
                with lock:
                    text = answer(messages, limit)
            except (ValueError, KeyError, TypeError) as error:
                return self.send(400, {"error": str(error)})
            self.send(200, {"object": "chat.completion", "model": "kestrel-q",
                            "choices": [{"index": 0, "message": {"role": "assistant", "content": text},
                                         "finish_reason": "stop"}]})

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def keep_awake():
    if os.name == "nt":
        import ctypes

        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)


def serve(size="0.5b", port=8001):
    model, tok, folder = qwen.load(size)
    key = api_key(folder.parent)
    server = make_server(lambda messages, limit: qwen.reply(model, tok, messages, limit), key, port)
    keep_awake()
    print(f"API ready at http://127.0.0.1:{port}/v1/chat/completions\nkey is in {folder.parent / 'api-key.txt'}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
