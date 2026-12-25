import json
import threading
import urllib.error
import urllib.request

import pytest

from kestrel import datasets_get, evaluate, identity, ui, web

HTML = "<html><head><title>T</title><script>bad()</script></head><body><nav>menu</nav><p>" + "word " * 100 + "</p></body></html>"


def fake(pages):
    def get(url):
        status, headers, body = pages.get(url, (404, {}, ""))
        return status, headers, body
    return get


PAGES = {"https://a.test/p": (200, {"Content-Type": "text/html"}, HTML),
         "https://a.test/r": (302, {"Location": "/p"}, ""),
         "https://b.test/robots.txt": (200, {}, "User-agent: *\nDisallow: /"),
         "https://b.test/p": (200, {"Content-Type": "text/html"}, HTML)}


def test_read_follows_redirects_strips_scripts_and_obeys_robots():
    page = web.read_page("https://a.test/r", fake(PAGES))
    assert page["title"] == "T" and "word" in page["text"] and "bad()" not in page["text"] and "menu" not in page["text"]
    with pytest.raises(PermissionError):
        web.read_page("https://b.test/p", fake(PAGES))


def test_real_fetcher_refuses_private_addresses():
    for url in ("https://127.0.0.1/", "http://example.com/"):
        with pytest.raises(PermissionError):
            web.http_get(url)


def test_learn_page_records_its_source(tmp_path):
    result = web.learn_page("https://a.test/p", tmp_path, fake(PAGES))
    assert "word" in open(result["file"], encoding="utf-8").read()
    assert json.loads((tmp_path / "web" / "sources.jsonl").read_text())["url"] == "https://a.test/p"


def test_download_converts_and_survives_a_failed_source(tmp_path):
    def fetch(url):
        if "dolly" in url:
            raise OSError("offline")
        return json.dumps({"question": "2+3?", "answer": "2+3 = <<2+3=5>>5\n#### 5"})

    assert datasets_get.get_data(tmp_path, fetch=fetch) == 1
    row = json.loads((tmp_path / "downloaded.jsonl").read_text())
    assert row["answer"] == "<think>2+3 = 5</think>5"
    assert (tmp_path / "corpus" / "talk-000.txt").exists()
    assert evaluate.last_number("it is 1,200.") == "1200"


def test_identity_names_the_company():
    answers = {c["question"]: c["answer"] for c in identity.conversations("Veyra Kestrel Plus")}
    assert "Veyra Kestrel Plus" in answers["Who are you?"] and "Qevora" in answers["Who made you?"]


def test_browser_server_requires_token_and_local_host(tmp_path):
    server = ui.make_server(ui.App(None, tmp_path, fake(PAGES)), port=0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def post(path, body, **headers):
        request = urllib.request.Request(base + path, json.dumps(body).encode(), headers)
        try:
            with opener.open(request, timeout=10) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    try:
        good = {"X-Token": server.token}
        assert server.token in opener.open(base + "/", timeout=10).read().decode()
        assert post("/api/read", {"url": "https://a.test/p"})[0] == 403
        assert post("/api/read", {"url": "https://a.test/p"}, **good, Host="evil.example")[0] == 403
        assert post("/api/read", {"url": "https://a.test/p"}, **good)[1]["title"] == "T"
        assert "train.bat" in post("/api/chat", {"messages": [{"role": "user", "content": "hi"}]}, **good)[1]["reply"]
    finally:
        server.shutdown()
        server.server_close()


def test_unicode_line_separators_stay_inside_a_record(tmp_path):
    from kestrel.learn import user_examples
    from kestrel.tokenizer import Tokenizer

    raw = json.dumps({"instruction": "a\u2028b", "response": "c\x85d"}, ensure_ascii=False)
    datasets_get.get_data(tmp_path, names=["dolly"], fetch=lambda url: raw)
    assert len(user_examples(tmp_path / "downloaded.jsonl", Tokenizer(), 500)) == 1
