"""lib/2fa/check.php: codes of an authenticator app. The secrets are made up."""

import base64
import hashlib
import hmac
import struct

COMMAND = ["{php}", "{src}/lib/2fa/check.php"]
TOOL = ["totp"]
SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
THROWS = "the library throws; the tool answers with one line and no trace"


def code(secret, now, step=0):
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    mac = hmac.new(key, struct.pack(">Q", now // 30 + step), hashlib.sha1).digest()
    at = mac[-1] & 15
    return f"{(struct.unpack('>I', mac[at:at + 4])[0] & 0x7FFFFFFF) % 1000000:06d}"


def cases():
    def case(name, text, **more):
        return {"name": name, "args": [], "stdin": text, **more}

    for step in (-2, -1, 0, 1, 2):
        yield case(f"step {step}", lambda now, step=step: f"{SECRET}\n{code(SECRET, now, step)}\n0\n")
        for last in (-2, -1, 0, 1):
            yield case(
                f"step {step}, last {last}",
                lambda now, step=step, last=last: f"{SECRET}\n{code(SECRET, now, step)}\n{now // 30 + last}\n",
            )
    good = lambda now: code(SECRET, now)
    yield case("two lines", lambda now: f"{SECRET}\n{good(now)}")
    yield case("blanks", lambda now: f"  {SECRET}\t\r\n {good(now)} \r\n 0 ")
    yield case("empty last", lambda now: f"{SECRET}\n{good(now)}\n\n")
    yield case("last is no number", lambda now: f"{SECRET}\n{good(now)}\n-1\n")
    yield case("huge last", lambda now: f"{SECRET}\n{good(now)}\n99999999999999999999\n")
    yield case("short last", lambda now: f"{SECRET}\n{good(now)}\n007\n")
    yield case("padding", lambda now: f"GEZDGNBV====\n{code('GEZDGNBV', now)}\n0\n")
    yield case("16 characters", lambda now: f"JBSWY3DPEHPK3PXP\n{code('JBSWY3DPEHPK3PXP', now)}\n0\n")
    for secret in ("A", "AB", "ABC", "=", "ABCDEFGHI", "ABCDEFGHIJ"):
        # The whole bytes of the secret; the rest of its bits is dropped
        letters = secret.rstrip("=")
        bits = "".join(f"{'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.index(c):05b}" for c in letters)
        whole = bytes(int(bits[at:at + 8], 2) for at in range(0, len(bits) // 8 * 8, 8))
        short = base64.b32encode(whole).decode().rstrip("=")
        yield case(f"odd secret {secret}", lambda now, secret=secret, short=short: f"{secret}\n{code(short, now)}\n0\n")
    for text in ("", "\n", f"{SECRET}\n", f"{SECRET}\n12345\n0", f"{SECRET}\n1234567\n0", f"{SECRET}\nabcdef\n0", f"{SECRET}\n\u0661\u0662\u0663\n0", "\n123456\n0"):
        yield case(f"input {text!r}", text)
    for secret in (SECRET.lower(), "GEZ DGN", "GEZ1", "\u00e9"):
        yield case(f"invalid secret {secret!r}", f"{secret}\n123456\n0\n", differs={"stdout": THROWS, "stderr": THROWS})


def generated(random):
    for _ in range(600):
        secret = "".join(random.choice("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567") for _ in range(8 * random.randint(1, 8)))
        step, last = random.randint(-2, 2), random.randint(-3, 2)
        yield {"name": "generated", "args": [], "stdin": lambda now, s=secret, step=step, last=last: f"{s}\n{code(s, now, step)}\n{now // 30 + last}\n"}
