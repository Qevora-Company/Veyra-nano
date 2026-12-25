"""Internet access: search, read pages as text, and save pages you choose as training material.

Only public https addresses. robots.txt is respected. Search uses Wikipedia's public API;
it is not a whole-web search. You are responsible for having the right to train on a page.
"""
import datetime
import json
import re
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from pathlib import Path

from .agent.browse import _NoRedirect, _Text, check_url
from .util import atomic_write, sha256_bytes

AGENT = "VeyraKestrel/0.1 (personal learning tool)"


def http_get(url, limit=2_000_000):
    """Returns (status, headers, text) without following redirects."""
    check_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": AGENT})
    try:
        with urllib.request.build_opener(_NoRedirect).open(request, timeout=20) as response:
            return response.status, response.headers, response.read(limit).decode("utf-8", errors="replace")
    except urllib.error.HTTPError as error:
        return error.code, error.headers, ""


def allowed_by_robots(url, get):
    parts = urllib.parse.urlsplit(url)
    status, _, text = get(f"{parts.scheme}://{parts.netloc}/robots.txt")
    if status in (401, 403) or status >= 500:
        return False
    if status != 200:
        return True
    parser = urllib.robotparser.RobotFileParser()
    parser.parse(text.splitlines())
    return parser.can_fetch(AGENT, url)


def read_page(url, get=http_get):
    for _ in range(5):
        if not allowed_by_robots(url, get):
            raise PermissionError("this site asks automated tools not to read that page")
        status, headers, body = get(url)
        if status in (301, 302, 303, 307, 308) and headers.get("Location"):
            url = urllib.parse.urljoin(url, headers["Location"])  # checked again on the next pass
            continue
        if status != 200:
            raise OSError(f"the site answered with status {status}")
        kind = headers.get("Content-Type", "text/html")
        if not any(t in kind for t in ("text/", "json", "xml")):
            raise ValueError(f"not a text page: {kind}")
        if "html" in kind:
            title = re.search(r"<title[^>]*>(.*?)</title>", body, re.S | re.I)
            parser = _Text()
            parser.feed(re.sub(r"<(nav|header|footer|aside)\b.*?</\1>", " ", body, flags=re.S | re.I))
            text = "\n".join(parser.parts)
        else:
            title, text = None, body
        return {"url": url, "title": title.group(1).strip() if title else url, "text": text}
    raise OSError("too many redirects")


def search(query, get=http_get, language="en"):
    if not re.fullmatch(r"[a-z]{2,3}", language):
        raise ValueError("bad language code")
    parameters = urllib.parse.urlencode({"action": "query", "list": "search", "srsearch": query, "format": "json", "srlimit": 8})
    status, _, body = get(f"https://{language}.wikipedia.org/w/api.php?{parameters}")
    if status != 200:
        raise OSError(f"search failed with status {status}")
    return [{"title": r["title"], "snippet": re.sub(r"<[^>]+>", "", r["snippet"]),
             "url": f"https://{language}.wikipedia.org/wiki/{urllib.parse.quote(r['title'].replace(' ', '_'))}"}
            for r in json.loads(body)["query"]["search"]]


def learn_page(url, folder="learn_this", get=http_get):
    """Save one page's text into the learning folder, with its address and date."""
    page = read_page(url, get)
    if len(page["text"]) < 200:
        raise ValueError("there is too little text on that page to learn from")
    day = datetime.date.today().isoformat()
    text = page["text"][:900_000].encode("utf-8")[:950_000].decode("utf-8", errors="ignore")
    path = Path(folder) / "web" / f"{sha256_bytes(page['url'].encode())[:16]}.txt"
    atomic_write(path, f"{page['title']}\n{text}\n".encode())
    with open(path.parent / "sources.jsonl", "a", encoding="utf-8") as log:
        log.write(json.dumps({"url": page["url"], "title": page["title"], "date": day, "file": path.name}) + "\n")
    return {"title": page["title"], "characters": len(text), "file": str(path)}


def learn_list(list_file, folder="learn_this", get=http_get, pause=1.0):
    import time

    saved = 0
    for line in Path(list_file).read_text(encoding="utf-8-sig").splitlines():
        url = line.strip()
        if not url or url.startswith("#"):
            continue
        try:
            result = learn_page(url, folder, get)
            saved += 1
            print(f"saved {result['title'][:60]} ({result['characters']} characters)")
        except (OSError, ValueError, PermissionError) as error:
            print(f"skipped {url}: {error}")
        time.sleep(pause)  # be gentle with websites
    return saved
