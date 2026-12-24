"""lib/mail-wrapper.php: a mail of a command, through the sendmail of the system or the SMTP
account of the server. The program that sends is a stand-in: it keeps its arguments and the
message. The server of SMTP is one, too; the file `smtp` says how it answers."""

import base64
import contextlib
import email
import email.policy
import json
import os
import pathlib
import re
import socketserver
import threading

SRC = pathlib.Path(os.environ["RECORD_SRC"])
TOOL = ["mail"]
CLOCK = False
MAIL = ["message"]
SENDMAIL = '#!/bin/sh\nprintf "[%s]" "$@" > "{dir}/arguments"\ncat > "{dir}/message"\nexit '
GETENT = """#!/bin/sh
case "$1 $3" in
"ahostsv4 panel.example.com") echo "192.0.2.10     STREAM panel.example.com"; echo "192.0.2.10     DGRAM" ;;
"hosts 192.0.2.10") echo "192.0.2.10      mail.example.net panel" ;;
"ahostsv4 alone.example.com") echo "192.0.2.11     STREAM alone.example.com" ;;
"ahostsv4 self.example.com") echo "127.0.0.1     STREAM self.example.com" ;;
*) exit 2 ;;
esac
"""


def command(args):
    """The tool takes the path of sendmail as an argument, PHP from its configuration."""
    assert args[0] == b"--sendmail"
    path = b"sendmail_path=" + args[1] + b" -t -i"
    return ["-d", "log_errors=0", "-d", path, str(SRC / "lib/mail-wrapper.php"), *args[2:]]


def prepare(src):
    """The configuration and the names of the host come from the files of the case."""
    folder = 'getenv("T_DIR")'
    ask = lambda what, name: f'shell_exec("PATH=" . {folder} . "/bin getent {what} -- " . escapeshellarg({name}))'
    host = f'trim(file_get_contents({folder} . "/hostname"))'
    changes = {
        "lib/mail-wrapper.php": {
            'exec("/usr/bin/sudo /usr/local/arcpanel/bin/v-list-sys-config json", $output, $code);': f'$output = [file_get_contents({folder} . "/config.json")]; $code = 0;',
            "gethostname();": f"{host};",
            "gethostbyname($ret);": f'(explode(" ", (string) {ask("ahostsv4", "$ret")})[0] ?: $ret);',
            "gethostbyaddr($ret2);": f'(preg_split("/\\s+/", (string) {ask("hosts", "$ret2")})[1] ?? $ret2);',
        },
        "lib/vendor/phpmailer/phpmailer/src/PHPMailer.php": {"gethostname()": host},
    }
    for name, texts in changes.items():
        path = pathlib.Path(src) / name
        text = path.read_text()
        for old, new in texts.items():
            assert old in text, old
            text = text.replace(old, new)
        path.write_text(text)


class Relay(socketserver.StreamRequestHandler):
    """An SMTP server that writes down what it is told."""

    def handle(self):
        rules = dict(line.split(" ", 1) for line in self.server.rules)
        log = []
        say = lambda text: self.wfile.write(text.encode() + b"\r\n")
        read = lambda: self.rfile.readline().decode().rstrip("\r\n")
        secret = lambda text: base64.b64decode(text).decode()
        say(rules.get("greeting", "220 relay.example ESMTP"))
        while line := read():
            verb = line.split(" ")[0].upper()
            if verb == "EHLO":
                log.append(line)
                lines = ["relay.example", *filter(None, rules.get("offers", "").split(","))]
                for number, text in enumerate(lines):
                    say(f"250{' ' if number + 1 == len(lines) else '-'}{text}")
            elif verb == "AUTH":
                words = line.split(" ")
                if words[1] == "LOGIN":
                    say("334 VXNlcm5hbWU6")
                    user = secret(read())
                    say("334 UGFzc3dvcmQ6")
                    given = [user, secret(read())]
                else:
                    if len(words) < 3:
                        say("334 ")
                        words.append(read())
                    given = secret(words[2]).split("\0")[1:]
                log.append(f"AUTH {words[1]} {given}")
                say(rules.get("auth", "235 ok"))
            elif verb in ("MAIL", "RCPT"):
                log.append(line.split(">")[0] + ">")
                say(rules.get(verb.lower(), "250 ok"))
            elif verb == "DATA":
                say(rules.get("data", "354 go on"))
                if "data" in rules:
                    continue
                message = b""
                while (line := self.rfile.readline()) not in (b".\r\n", b""):
                    message += line.removeprefix(b".")
                (self.server.folder / "message").write_bytes(message)
                say(rules.get("end", "250 queued"))
            elif verb == "QUIT":
                say("221 bye")
                break
            else:
                say("250 ok")
        with open(self.server.folder / "dialog", "a") as out:
            out.write("".join(f"{line}\n" for line in log))


@contextlib.contextmanager
def around(root):
    env = {"T_DIR": str(root)}
    if not (root / "smtp").exists():
        yield env
        return
    server = socketserver.TCPServer(("127.0.0.1", 0), Relay)
    server.folder, server.rules = root, (root / "smtp").read_text().splitlines()
    names = [root / "config.json", root / "conf/arcpanel.conf"]
    before = {path: path.read_text() for path in names}
    for path, text in before.items():
        path.write_text(text.replace("{port}", str(server.server_address[1])))
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
    thread.start()
    try:
        yield env
    finally:
        server.shutdown()
        thread.join()
        server.server_close()
        for path, text in before.items():
            path.write_text(text)


def mail(name, body="Line one\nLine <b>two</b> & three\n", subject="A subject", to="alice@example.com", config=None, more=(), exits=0, host="panel.example.com", smtp=None, **rest):
    config = {"APP_NAME": "ArcPanel", "FROM_NAME": "", "FROM_EMAIL": "", "USE_SERVER_SMTP": "", **(config or {})}
    files = {
        "sendmail": {"text": f"{SENDMAIL}{exits}\n", "mode": "0755"}, "bin/getent": {"text": GETENT, "mode": "0755"}, "hostname": f"{host}\n", "bin/hostname": {"text": '#!/bin/sh\ncat "{dir}/hostname"\n', "mode": "0755"},
        "conf/arcpanel.conf": "".join(f"{key}='{value}'\n" for key, value in config.items()), "config.json": json.dumps({"config": config}),
    }
    if smtp is not None:
        files["smtp"] = smtp
    return {"name": name, "args": ["--sendmail", "{dir}/sendmail", "-s", subject, to, *more], "files": files, "env": {"PATH": "{dir}/bin:/usr/bin:/bin"}, "stdin": body, **rest}


SMTP = {"USE_SERVER_SMTP": "true", "SERVER_SMTP_HOST": "127.0.0.1", "SERVER_SMTP_PORT": "{port}", "SERVER_SMTP_SECURITY": "", "SERVER_SMTP_USER": "relay", "SERVER_SMTP_PASSWD": "a \"b\" c", "SERVER_SMTP_ADDR": "panel@example.org"}
LOGIN = "offers 8BITMIME,AUTH LOGIN PLAIN\n"
BODIES = {
    "a line": "one", "breaks": "a\nb\r\nc\rd\n\re\n\n\nf", "accents": "caf\u00e9 \U0001f600\nna\u00efve", "zero": "0", "blanks": " \n\t ", "tags only": "<br><p></p>", "a long line": "x" * 1200 + "\ny", "a long line of accents": "\u00e9" * 900,
    "a dot": ".\n..\n.x\n", "a page": "<html><head><title>T</title></head><body><p>a</p>\n<p>b</p></body></html>x", "entities": "&lt;b&gt; &amp; &quot; &#39; &#039; &apos; &eacute; &euro; &nbsp;| &#8364; &#x20AC; &#X20ac; &#xd800; &#0; &#128; &#1114112; &bogus; &amp &lt;; &Eacute; &hearts; &AMP; &#; &#x; &#38;lt; &frac12;",
    "a comparison": "a < b and c<d and e > f", "comments": "a<!-- b > c -->d<! e>f<!DOCTYPE html>g<!-- x", "quotes in tags": "a<b c=\"d>e\">f<g h='i>j'>k<l m=\"n>o", "PHP": "a<?php echo '?>'; ?>b<?= 1 ?>c<?xml version='1.0'?>d<? (>) ?>e", "nested": "a<b<c>d>e<f<g>h", "a comment in a tag": "a<b<!-- c -->d>e>f",
    "scripts": "<style>p{}</style>a<script>if (a<b) {}</script>b", "a signature": "x\n-- \ny", "from": "From a\nFrom: b\n", "many lines": "line\n" * 300, "tabs": "a\tb \t\nc", "a zero byte": "a\0b<\0c>d",
}


def cases():
    dies = {"differs": dict.fromkeys(["code", "message", "arguments"], "PHP stops at a zero byte; the tool leaves it out")}
    for name, body in BODIES.items():
        yield mail(f"body: {name}", body, **(dies if "zero byte" in name else {}))
    yield mail("to a mailbox with an accent", to="caf\u00e9@example.com")
    yield mail("body: none", "")
    for subject in ("caf\u00e9", "\u00e9" * 120, "x " * 100, "x" * 300, " a ", "a\nb", "a\r\nBcc: x@example.com", "=?utf-8?Q?x?=", "\U0001f600 done", "[server] user: \"a\" <b>", "a\tb", "\u00e9\u00e9\"<,,a<\"bb?\u4e00\t,_\u4e00=\"?_??b_\t\t\t?<=  \u00e9\u4e00\u4e00=\t \u00e9?b_=?\"\"=ab_b=\u00e9a", ""):
        yield mail(f"subject {subject[:30]!r} {len(subject)}", subject=subject)
    for to in ("a@b.example", " alice@example.com ", "alice", "alice@", "@example.com", "alice@localhost", "a@example.com,b@example.com", "Alice <alice@example.com>", "\"a b\"@example.com", "a+b@example.com", "a@[192.0.2.1]", "-f@example.com", "o'neil@example.com", "", "a@example.com\nBcc: b@example.com", "x" * 65 + "@example.com", "a@\u00e9.example"):
        yield mail(f"to {to[:40]!r}", to=to)
    for more in (["no"], ["yes"], [""], ["No"], ["no", "x"]):
        yield mail(f"notify {more}", more=more)
    for code in (1, 75, 127):
        yield mail(f"sendmail ends with {code}", exits=code)
    for name, config in {
        "a sender": {"FROM_EMAIL": "boss@example.org"}, "a sender with a name": {"FROM_EMAIL": "boss@example.org", "FROM_NAME": "The Boss"}, "a name": {"FROM_NAME": "Caf\u00e9, Inc."}, "a name with quotes": {"FROM_NAME": "a \"b\" \\c <d>"}, "a long name": {"FROM_NAME": "\u00e9 \u4e00" * 30},
        "a name with a dot": {"FROM_NAME": "A. B"}, "no name": {"APP_NAME": ""}, "0 as a name": {"FROM_NAME": "0"}, "another product name": {"APP_NAME": "My Panel"}, "SMTP that is off": {**SMTP, "USE_SERVER_SMTP": "false"}, "SMTP with another word": {**SMTP, "USE_SERVER_SMTP": "yes"},
    }.items():
        yield mail(f"config: {name}", config=config)
    for name, more in {"accents": {"body": BODIES["accents"], "subject": "caf\u00e9"}, "a dot": {"body": BODIES["a dot"]}, "a long line": {"body": BODIES["a long line"]}, "a name": {"config": {**SMTP, "FROM_NAME": "Caf\u00e9"}}, "a sender": {"config": {**SMTP, "SERVER_SMTP_ADDR": "", "FROM_EMAIL": "boss@example.org"}},
                       "an address that is none": {"config": {**SMTP, "SERVER_SMTP_ADDR": "x"}}, "a host with a port": {"config": {**SMTP, "SERVER_SMTP_HOST": "127.0.0.1:{port}", "SERVER_SMTP_PORT": "1"}}, "two hosts": {"config": {**SMTP, "SERVER_SMTP_HOST": "127.0.0.1:1; 127.0.0.1", "SERVER_SMTP_PORT": "{port}"}},
                       "another host name": {"host": "a_b"}, "no accents in 8BITMIME": {"body": "caf\u00e9", "smtp": "offers AUTH LOGIN\n"}, "PLAIN only": {"smtp": "offers AUTH PLAIN\n"}, "no user": {"config": {**SMTP, "SERVER_SMTP_USER": "", "SERVER_SMTP_PASSWD": ""}}}.items():
        yield mail(f"SMTP: {name}", **{"config": SMTP, "smtp": LOGIN, **more})
    words = {"differs": {"stderr": "the reason has the words of another library"}}
    for name, more in {"no AUTH": {"smtp": "offers 8BITMIME\n"}, "refused password": {"smtp": LOGIN + "auth 535 5.7.8 no\n"}, "refused sender": {"smtp": LOGIN + "mail 550 no\n"}, "refused recipient": {"smtp": LOGIN + "rcpt 550 5.1.1 no such user\n"}, "refused message": {"smtp": LOGIN + "end 554 spam\n"},
                       "refused data": {"smtp": LOGIN + "data 554 no\n"}, "refused connection": {"smtp": "greeting 554 go away\n"}, "nobody listens": {"config": {**SMTP, "SERVER_SMTP_PORT": "1"}}, "no host": {"config": {**SMTP, "SERVER_SMTP_HOST": ""}}, "TLS that is not offered": {"config": {**SMTP, "SERVER_SMTP_SECURITY": "tls"}, "smtp": LOGIN}}.items():
        yield mail(f"SMTP: {name}", **{"config": SMTP, **more}, **words)
    yield mail("a recipient that is none through SMTP", to="x", config=SMTP, smtp=LOGIN)
    yield mail("no body through SMTP", "", config=SMTP, smtp=LOGIN)
    sender = {"differs": dict.fromkeys(["message", "arguments", "stderr", "stdout", "code"], "PHP sends without a sender, or not at all")}
    yield mail("host: without a name for its address", host="alone.example.com", **sender)
    yield mail("host: without an address", host="gone.example.com")
    yield mail("host: that is its own address", host="self.example.com")
    yield mail("host: without a domain", host="server1", **sender)
    yield mail("host: localhost", host="localhost", **sender)
    yield mail("a sender that is none", config={"FROM_EMAIL": "boss"}, **sender)
    for number, args in enumerate(([], ["-s"], ["-s", "x"], ["0"], ["", "x", "a@example.com"])):
        case = mail(f"arguments {args}")
        yield {**case, "args": [*case["args"][:2], *args]}


def canonical(result):
    """What the tests compare of a message."""
    files = result["after"]
    if "message" not in files:
        return None, files.get("arguments", {}).get("text"), files.get("dialog")
    text = files["message"]
    raw = text["text"].encode() if "text" in text else bytes.fromhex(text["hex"])
    message = email.message_from_bytes(raw, policy=email.policy.default)
    shown = lambda value: [(one.display_name, one.addr_spec) for one in value.addresses] if hasattr(value, "addresses") else " ".join(str(value).split())
    left_out = ("date", "message-id", "x-mailer", "content-type", "content-transfer-encoding")
    heads = sorted((name.lower(), shown(value)) for name, value in message.items() if name.lower() not in left_out)
    parts = [(part.get_content_type(), part.get_payload(decode=True).decode(errors="replace").rstrip("\r\n")) for part in message.walk() if not part.is_multipart()]
    return heads, message.get_content_type(), parts, files["arguments"]["text"]


def generated(shift):
    pieces = ["<", ">", "<b>", "</b>", "<!--", "-->", "<!", "<?", "?>", "<?xml ", "\"", "'", "(", ")", "-", "a", " ", "\n", "\r", "&", "&lt;", "&#39;", "&#x41;", "&eacute;", ";", "&amp;", "\u00e9", "=", "!", "?", "l", "doctype", "</head>", "</BODY>", "\\", "/", "\t", "&#", "x", "9"]
    for number in range(700):
        body = "".join(shift.choices(pieces, k=shift.randrange(1, 40)))
        if "src" not in body:
            yield mail(f"body {number}", body)
    for number in range(200):
        yield mail(f"subject {number}", subject="".join(shift.choices("ab \u00e9\u4e00\"<=?_\t,", k=shift.randrange(1, 90))).strip() or "x")
    for number in range(400):
        to = "".join(shift.choices(["a", "1", ".", "-", "_", "@", "@", "example", ".com", "\"", " ", "+", "[", "]", "xn--"], k=shift.randrange(3, 9))) + shift.choice(["", "@example.com", ".org"])
        # A quoted part beside an unquoted one ("a".b@example.com) is valid for PHP and refused by
        # the library of the tool (E54 spec, 7.3)
        if not re.search(r'"\.[^"]|[^"@]\."', to):
            yield mail(f"to {number}", to=to)
