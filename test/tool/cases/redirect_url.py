"""The calls of parse_url and filter_var in bin/v-add-web-domain-redirect."""

import pathlib
import re

import source

TOOL = ["redirect-url"]
TEXT = (pathlib.Path(source.SRC) / "bin/v-add-web-domain-redirect").read_text()
CODE = dict(re.findall(r'(scheme|host|path|port|isValidUrl)=\$\(\S*(?:PHP|php) -r \'(.*?)\' -- "', TEXT))
CODE["valid"] = CODE.pop("isValidUrl")
PARTS = ["scheme", "host", "path", "port", "valid"]
URLS = [
    "http://example.com", "https://example.com/", "HTTPS://Example.com/a?b#c", "http://example.com:8080/x", "http://example.com:0", "http://example.com:",
    "http://example.com:65535", "http://example.com:65536", "http://example.com:123456", "http://example.com:8a", "http://example.com:-1",
    "http://example.com:+1", "http://example.com: 1", "http://example.com:a", "http://user:pa%20ss@example.com/", "http://us er@example.com", "http://a@b@c.com",
    "http://u:p:q@h.com", "http://:p@h.com", "http://@h.com", "http://u%zz@h.com", "http://", "http:///x", "http:/x", "http:x", "http:", ":", ":80", "//h.com/x", "//h.com:80/x",
    "/x:80", "/x:80/y", "x:80", "x:80/y", "x:80a", "x:123456", "example.com", "example.com/a", "example.com/a:1", "example.com?a:1", "", "0", "/0", "http://h.com/0",
    "http://h.com?x", "http://h.com#x", "http://h.com/a#b?c", "http://[::1]/", "http://[::1]:80/", "http://[::g]/", "http://[1.2.3.4]/", "http://[::1", "http://::1/",
    "http://a_b.com", "http://-a.com", "http://a-.com", "http://a..com", "http://a.com.", "http://bücher.de/", "http://h.com/é", "http://h.com/a b", "http://h.com/\x01",
    "http://h\x01.com/", "http://h.com/\"'<>`{}|\\^", "mailto:a@b.c", "news:x", "file:///etc/passwd", "file:///c:/x", "file:x", "ftp://a_b/", "ftp:x", "javascript:alert(1)",
    "java script:alert(1)", "http://192.0.2.1/", "http://1/", "http://h.com//x", "http://h.com\\@evil.com/", "http://h.com:80:90/", "a+b-c.d://x", "1http://x", "$request_uri",
    "http://h.com/$host;", b"http://h\xff.com/\xff", "-dmemory_limit=1", "http://" + "a." * 126 + "com", "http://" + "a" * 64 + ".com", "http://h.com:80@x/", "x@y:80/", "//",
]


def command(args):
    return ["-d", "display_errors=0", "-d", "log_errors=0", "-r", CODE[args[0].decode()], "--", *args[1:]]


def cases():
    for url in URLS:
        for part in PARTS:
            yield {"name": f"{part} {url!r}", "args": [part, url]}


def generated(random):
    pieces = [
        "http", "https", "file", "ftp", ":", ":", "/", "/", "//", "//", "?", "#", "@", "80", "0", "99999", "h.com", "a", "-", ".", "[", "]", "[::1]", "%20", " ", "é", "_", "://", "\\",
    ]
    for _ in range(2400):
        text = "".join(random.choice(pieces) for _ in range(random.randint(1, 9)))
        if random.random() < 0.5:
            text = "http://" + text
        yield {"name": "generated", "args": [random.choice(PARTS), text]}
