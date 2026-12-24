import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from kestrel.agent.local_model import LocalServerPolicy


def test_only_loopback_is_allowed():
    with pytest.raises(ValueError):
        LocalServerPolicy("m", url="http://example.com/v1/chat/completions")


def test_request_and_reply_against_a_fake_server():
    seen = []

    class Fake(BaseHTTPRequestHandler):
        def do_POST(self):
            seen.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            body = json.dumps({"choices": [{"message": {"content": "ok"}}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        policy = LocalServerPolicy("some-model", url=f"http://127.0.0.1:{server.server_port}/v1/chat/completions")
        assert policy([{"role": "tool", "content": "data"}]) == "ok"
    finally:
        server.shutdown()
        server.server_close()
    assert seen[0]["model"] == "some-model" and seen[0]["messages"][0]["role"] == "user"
