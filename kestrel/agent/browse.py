"""Fetch one public https page as text, with its source recorded. Content is untrusted data."""
import datetime
import html.parser
import ipaddress
import socket
import urllib.parse
import urllib.request


class _Text(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        self.skip += tag in ("script", "style")

    def handle_endtag(self, tag):
        self.skip -= tag in ("script", "style") and self.skip > 0

    def handle_data(self, data):
        if not self.skip and data.strip():
            self.parts.append(data.strip())


def check_url(url, resolve=socket.getaddrinfo):
    """https only, and every resolved address must be public."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        raise PermissionError("only plain https URLs are allowed")
    for info in resolve(parts.hostname, parts.port or 443):
        if not ipaddress.ip_address(info[4][0].split("%")[0]).is_global:
            raise PermissionError(f"{parts.hostname} resolves to a non-public address")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(url, limit=200_000):
    # The name is resolved again when connecting, so DNS rebinding is not fully prevented.
    check_url(url)
    with urllib.request.build_opener(_NoRedirect).open(url, timeout=20) as response:
        body = response.read(limit).decode("utf-8", errors="replace")
    parser = _Text()
    parser.feed(body)
    return {"url": url, "retrieved": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "text": "\n".join(parser.parts)[:8000]}
