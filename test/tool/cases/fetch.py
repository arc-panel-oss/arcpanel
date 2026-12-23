"""func/fetch.php: the request, the address checks and the file name of a fetch from a URL."""

# Without the warnings PHP logs for every name that is no address
COMMAND = ["{php}", "-d", "log_errors=0", "-d", "display_errors=0", "{src}/func/fetch.php"]
TOOL = ["fetch"]
GETENT = """#!/bin/sh
for host; do :; done
case "$host" in
public.example) echo "93.184.216.34  STREAM public.example"; echo "93.184.216.34  DGRAM"; echo "2606:2800:220:1::1  STREAM" ;;
mixed.example) echo "93.184.216.34  STREAM"; echo "10.0.0.5  STREAM" ;;
local.example) echo "127.0.0.1  STREAM" ;;
six.example) echo "fe80::1%eth0  STREAM"; echo "2606:4700::1  STREAM" ;;
own.example) echo "198.41.0.4  STREAM" ;;
odd.example) echo; echo "  8.8.8.8  STREAM"; echo "nonsense" ;;
*) exit 2 ;;
esac
"""
URLS = [
    "http://public.example", "https://Public.Example:8443/a/b.zip?x=1#f", "HTTPS://public.example/", "http://mixed.example/", "http://local.example/", "http://six.example/", "http://own.example/",
    "http://odd.example/", "http://none.example/", "http://8.8.8.8/", "http://127.0.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f.1/", "http://0177.0.0.1/", "http://[::1]/", "http://[::]/",
    "http://[2606:4700::1111]:81/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[::ffff:8.8.8.8]/", "http://[64:ff9b::a00:1]/", "http://[2002:7f00:1::]/", "http://[2002:808:808::]/",
    "http://[fe80::1%25eth0]/", "http://[fd00::1]/", "http://[ff02::1]/", "http://10.1.2.3/", "http://100.64.0.1/", "http://169.254.169.254/latest/", "http://172.16.0.1/", "http://172.32.0.1/",
    "http://192.168.1.1/", "http://198.18.0.1/", "http://224.0.0.1/", "http://255.255.255.255/", "http://0.0.0.0/", "http://198.41.0.4/", "http://user@public.example/", "http://u:p@public.example/",
    "http://@public.example/", "http://public.example:0/", "http://public.example:65536/", "http://public.example:/", "ftp://public.example/", "file:///etc/passwd", "gopher://x/", "//public.example/", "public.example",
    "http://", "http:///x", "", "http://public.example/a b", "http://public.example/\t", "http://public.example/\n", "http://public.example/\u00e9", "http://p\u00fcblic.example/", "http://public.example/" + "a" * 8200,
    "http://public.example\\@127.0.0.1/", "http://127.0.0.1#@public.example/", "http://-h/", "http://--help/", "http://public.example.", "http://[8.8.8.8]/", "http://public.example?q", "http://1.1.1.1:443",
]
FILES = {"bin/getent": {"text": GETENT, "mode": "0755"}}
ENV = {"PATH": "{dir}/bin:/usr/bin:/bin"}
FULL = "url https://public.example/a?t=1\nname a.zip\nheader X-A: 1\nheader Accept:  */* \t\nbasic us\"er:p\\w:x\n"
REQUESTS = [
    FULL, "url http://public.example/\n", "url http://public.example/", "\n\nurl http://public.example/\n\n", "", "\n", "name x\n", "url http://a/\nurl http://b/\n", "url\n", "url \n", "url ftp://a/\n",
    "url http://a/\nname\n", "url http://a/\nname a/b\n", "url http://a/\nname ..\n", "url http://a/\nname a\nname b\n", "url http://a/\nname " + "a" * 255 + "\n", "url http://a/\nname " + "a" * 256 + "\n",
    "url http://a/\nname a b\n", "url http://a/\nheader Host: x\n", "url http://a/\nheader RANGE: x\n", "url http://a/\nheader X\n", "url http://a/\nheader : x\n", "url http://a/\nheader X y: z\n",
    "url http://a/\nheader X:\n", "url http://a/\nheader X:y: z\n", "url http://a/\nheader \u00e9: z\n", "url http://a/\n" + "header X: y\n" * 50, "url http://a/\n" + "header X: y\n" * 51,
    "url http://a/\nbasic x\n", "url http://a/\nbasic\n", "url http://a/\nbasic :\n", "url http://a/\nbearer\n", "url http://a/\nbearer t k\n", "url http://a/\nbearer a\nbasic a:b\n", "url http://a/\nother x\n",
    "url http://a/\r\n", "url http://a/\nname a\x00b\n", "url http://a/\nheader X: " + "y" * 8182 + "\n", "url http://a/\nheader X: " + "y" * 8183 + "\n", ("url http://a/\n" + "\n" * 70000), "url http://a/\nname \u00e9\n",
    b"url http://a/\nname \xff\n", "URL http://a/\n", " url http://a/\n",
]
DISPOSITIONS = [
    'attachment; filename="a.zip"', "attachment; filename=a.zip", "attachment; filename=a b.zip", "attachment; FILENAME = \"a b.zip\"; x=y", "attachment; filename=\"a\\\"b\\\\c.zip\"", "attachment; filename=\"../../etc/passwd\"",
    "attachment; filename=\"C:\\\\x\\\\y.txt\"", "attachment; filename*=UTF-8''%e2%82%ac%20a.txt", "attachment; filename=\"x\"; filename*=utf-8''y.txt", "attachment; filename*=UTF-8''%ff.txt; filename=z", "attachment; filename*=iso-8859-1''a",
    "attachment; filename*=UTF-8''..%2f..%2fa; filename=q", "attachment; filename=\"\"", "attachment; filename=\"..\"", "attachment; filename=\"/\"", "inline", "", "attachment; filename=\"a\tb\"", "attachment; filename=\"a\\nb\\x41\\101\\0\\9\\q\"",
    "attachment; filename=\"" + "a" * 300 + ".tar.gz\"", "attachment; filename=\"" + "\u00e9" * 200 + ".zip\"", "attachment; filename=\"" + "a" * 300 + "." + "b" * 20 + "\"", "attachment; filename=\"unclosed", "attachment; filename=\"a\\", "attachment; filename=a\\",
    "attachment; filename=\" a \"", "attachment; filename=a/", "attachment; filename=;", "attachment; xfilename=a", "attachment; filename=\"\u00e9\u4e00.txt\"", "attachment; filename=\"a/b/\"", "attachment; filename=\".htaccess\"", "attachment; filename=\"a\x7fb\"",
    b"attachment; filename=\"\xff\xfe.txt\"", b"attachment; filename=\"" + b"\xe9" * 300 + b".txt\"",
]
LOCATIONS = [
    "https://other.example/x", "HTTP://other.example/x", "//other.example/x", "/x?y", "x/y", "../x", "?q=1", "#f", "", "  /x \r\n", "ftp://x/", "javascript:x", "http://u:p@x/", "//u@x/", "http:x", "///x", "x:80/y", "1:2", "/a b",
    "http://127.0.0.1/", "\u00e9", ":x", "/\\x",
]


def cases():
    for url in dict.fromkeys(URLS):
        case = {"files": FILES, "env": {**ENV, "FETCH_URL": url}}
        yield {"name": f"check {url[:60]!r}", "args": ["check", "no", "127.0.0.1/8", "198.41.0.4/24", "x", "fe80::1/64"], **case}
        yield {"name": f"check private {url[:60]!r}", "args": ["check", "yes"], **case}
        yield {"name": f"display {url[:60]!r}", "args": ["display"], "env": {"FETCH_URL": url}}
        yield {"name": f"config {url[:60]!r}", "args": ["config", "{dir}/request"], "files": {"request": FULL}, "env": {"FETCH_URL": url}}
    for i, text in enumerate(REQUESTS):
        files = {"request": {"text": text}}
        yield {"name": f"request {i}", "args": ["validate", "{dir}/request"], "files": files}
        for key in ("url", "name", "basic", "bearer", "other"):
            if i < 2 or b"name" in (text if isinstance(text, bytes) else text.encode()) and key == "name":
                yield {"name": f"request {i} {key}", "args": ["get", "{dir}/request", key], "files": files}
        yield {"name": f"request {i} config", "args": ["config", "{dir}/request"], "files": files, "env": {"FETCH_URL": "http://A/x"}}
    yield {"name": "missing request", "args": ["validate", "{dir}/none"]}
    yield {"name": "a folder as request", "args": ["validate", "{dir}"]}
    yield {"name": "get without key", "args": ["get", "{dir}/request"], "files": {"request": FULL}}
    for url in ("HTTPS://PUBLIC.example/z", "https://public.example:443/z", "http://public.example/z", "https://x.public.example/z"):
        yield {"name": f"config of another place {url}", "args": ["config", "{dir}/request"], "files": {"request": FULL}, "env": {"FETCH_URL": url}}
    for base in ("https://Host.example:81/a/b?c=/d", "http://host.example", "http://[::1]/a/"):
        for location in LOCATIONS:
            yield {"name": f"location {location!r} of {base}", "args": ["location"], "env": {"FETCH_URL": base, "FETCH_LOCATION": location}}
    for i, value in enumerate(DISPOSITIONS):
        head = b"HTTP/1.1 200 OK\r\nContent-Type: x\r\ncontent-Disposition: "
        raw = value if isinstance(value, bytes) else value.encode()
        yield {"name": f"name {i}", "args": ["name", "{dir}/headers"], "files": {"headers": head + raw + b"\r\n\r\n"}, "env": {"FETCH_URL": "http://a/x/y%20z.txt?q"}}
    yield {"name": "last disposition", "args": ["name", "{dir}/headers"], "files": {"headers": "content-disposition: x; filename=a\ncontent-disposition:\t\x0cx; filename=b\n"}, "env": {"FETCH_URL": "http://a/"}}
    for url in ("http://a", "http://a/", "http://a/b/", "http://a/b", "http://a/%2e%2e", "http://a/%2f", "http://a/a%2Fb", "http://a/%00x", "http://a/%ff", "http://a/" + "%c3%a9" * 200, "http://a/x;y=1", "", "x/y", "xyz", "http://a/a%5cb"):
        yield {"name": f"name of {url[:50]!r}", "args": ["name", "{dir}/none"], "env": {"FETCH_URL": url}}
    yield {"name": "no command", "args": []}
    yield {"name": "unknown command", "args": ["x"]}


def generated(random):
    pieces = ["http", "https", "HTTP", "://", "://", ":", "/", "//", "?", "#", "@", "a", "public.example", "127.0.0.1", "8.8.8.8", "[::1]", "[::ffff:10.0.0.1]", "80", ".", "\\", "%2f", "\u00e9", " ", "0"]
    names = ["filename", "FileName", "*", "=", "=", "\"", "\"", "\\", "\\n", "\\x4", "\\12", ";", " ", "UTF-8''", "%41", "%ff", "%2f", "a", "b.txt", "/", "..", "\u00e9", "\t"]
    for _ in range(1500):
        kind = random.randrange(5)
        text = "".join(random.choice(pieces) for _ in range(random.randint(1, 7)))
        if random.random() < 0.6:
            text = random.choice(["http://", "https://"]) + text
        if kind == 0:
            yield {"name": "generated", "args": ["check", random.choice(["yes", "no"]), "8.8.8.8/32"], "files": FILES, "env": {**ENV, "FETCH_URL": text}}
        elif kind == 1:
            yield {"name": "generated", "args": ["display"], "env": {"FETCH_URL": text}}
        elif kind == 2:
            yield {"name": "generated", "args": ["location"], "env": {"FETCH_URL": "http://h.example/a/b", "FETCH_LOCATION": text[random.randint(0, 7):]}}
        elif kind == 3:
            yield {"name": "generated", "args": ["config", "{dir}/request"], "files": {"request": f"url http://8.8.8.8/\nheader {text}\n"}, "env": {"FETCH_URL": text}}
        else:
            value = "attachment; " + "".join(random.choice(names) for _ in range(random.randint(1, 10)))
            yield {"name": "generated", "args": ["name", "{dir}/headers"], "files": {"headers": f"Content-Disposition: {value}\r\n"}, "env": {"FETCH_URL": text}}
