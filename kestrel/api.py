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


def make_server(answer, key, port=8001, *, detailed=None):
    """answer(messages, max_tokens) -> text."""
    if not key.strip():
        raise ValueError("Missing local API key")
    lock = threading.Lock()  # one answer at a time

    class Handler(BaseHTTPRequestHandler):
        def send(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def valid_host(self):
            host = f"127.0.0.1:{self.server.server_port}"
            return self.headers.get("Host") == host and self.headers.get("Origin", "http://" + host) == "http://" + host

        def do_GET(self):
            from .local_page import PAGE
            if not self.valid_host() or self.path != "/":
                return self.send(404, {"error": "Unknown address"})
            nonce = secrets.token_hex(16)
            page = PAGE.replace("NONCE", nonce).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", f"default-src 'none'; connect-src 'self'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)

        def do_POST(self):
            if not self.valid_host():
                return self.send(403, {"error": "Invalid origin"})
            if self.path not in ("/v1/chat/completions", "/unlock"):
                return self.send(404, {"error": "unknown address"})
            given = self.headers.get("Authorization", "").encode("latin-1", "replace")
            if not hmac.compare_digest(given, f"Bearer {key}".encode()):
                return self.send(401, {"error": "missing or wrong key"})
            if self.path == "/unlock":
                return self.send(200, {"ok": True})
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 1_000_000:
                    return self.send(413, {"error": "request too large or empty"})
                request = json.loads(self.rfile.read(length))
                messages = [{"role": str(m["role"]), "content": str(m["content"])} for m in request["messages"]]
                limit = max(1, min(int(request.get("max_tokens") or qwen.OUTPUT), qwen.CONTEXT - 1))
                thinking = request.get("thinking", False)
                if type(thinking) is not bool or any(m["role"] not in ("system","user","assistant") for m in messages):
                    raise ValueError("Invalid thinking flag or message role")
                if not messages:
                    raise ValueError("no messages")
                with lock:
                    result = detailed(messages, limit, thinking) if detailed else {
                        "content": answer(messages, limit), "finish_reason": "stop"}
                    message = {"role": "assistant", "content": result["content"]}
                    if thinking and result.get("thinking"):
                        message["thinking"] = result["thinking"]
            except (ValueError, KeyError, TypeError) as error:
                return self.send(400, {"error": str(error)})
            self.send(200, {"object": "chat.completion", "model": "kestrel-uncensored",
                            "choices": [{"index": 0, "message": message,
                                         "finish_reason": result["finish_reason"]}]})

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def keep_awake():
    if os.name == "nt":
        import ctypes

        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)


def serve(size="1.7b", port=8001):
    model, tok, folder = qwen.load(size)
    key = api_key(folder.parent)
    server = make_server(None, key, port, detailed=lambda msgs, n, think: qwen.completion(model, tok, msgs, n, thinking=think))
    keep_awake()
    print(f"Chat ready at http://127.0.0.1:{server.server_port}/\nkey is in {folder.parent / 'api-key.txt'}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
