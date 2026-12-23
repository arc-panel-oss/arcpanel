"""bin/v-generate-password-hash: the hashes of crypt."""

COMMAND = ["{php}", "{src}/bin/v-generate-password-hash"]
TOOL = ["password-hash"]
METHODS = ["md5", "sha-512", "htpasswd", "des"]
PASSWORDS = ["pa55word", "x", "h\u00e9llo w\u00f6rld", "a" * 80, "00", " a ", "$1$", "\u4e00", "\x01", b"\xff\xfe\x80", "a\nb", "\u00f8x", "~~~"]
SALTS = ["abcdefgh", "Xy7./zZ", "1234567890123456", "12345678901234567890", "ab", "a"]


def cases():
    for method in METHODS:
        for password in PASSWORDS:
            yield {"name": f"{method} {password[:20]!r}", "args": [method, "Ab3dEf9h", password]}
        for salt in SALTS:
            yield {"name": f"{method} salt {salt!r}", "args": [method, salt, "pa55word"]}
        for text in ("", "0", "pa55word", "pa55word\n", "a\n\nb\n", "0\n"):
            yield {"name": f"{method} stdin {text!r}", "args": [method, "Ab3dEf9h"], "stdin": text}
    yield {"name": "password 0", "args": ["md5", "abcdefgh", "0"], "stdin": "from stdin"}
    yield {"name": "empty password", "args": ["md5", "abcdefgh", ""], "stdin": "from stdin"}
    for args in ([], ["md5"], ["md5", ""], ["md5", "0", "x"], ["0", "ab", "x"], ["", "ab", "x"], ["sha-256", "ab", "x"], ["MD5", "ab", "x"], ["yescrypt", "ab", "x"]):
        yield {"name": f"arguments {args}", "args": args}


def generated(random):
    letters = "./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
    for _ in range(800):
        method = random.choice(METHODS)
        length = 2 if method == "des" else random.randint(1, 18)
        password = bytes(random.randint(1, 255) for _ in range(random.randint(1, 40)))
        yield {"name": "generated", "args": [method, "".join(random.choice(letters) for _ in range(length)), password]}
