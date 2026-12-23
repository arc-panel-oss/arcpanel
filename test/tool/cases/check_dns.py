"""func/internal/dns_record_validator.php: the value of a DNS record."""

COMMAND = ["{php}", "{src}/func/internal/dns_record_validator.php"]
TOOL = ["check-dns"]
KEY = "AwEAAag/8Vqb1Q=="
HEX40, HEX64, HEX96, HEX128 = "ab" * 20, "0F" * 32, "12" * 48, "cd" * 64
NAMES = [
    "example.com", "example.com.", "example.com..", "-a.com", "a-.com", "a_b.com", "a..b", "", ".", "0", "0.", "xn--bcher-kva.example",
    "bücher.example", "a" * 63 + ".com", "a" * 64 + ".com", ".".join(["a" * 49] * 5) + ".abc", ".".join(["a" * 49] * 5) + ".abcd",
    "192.0.2.1", "a b", "*.example.com", ".com", "a.-b",
]
VALUES = {
    "A": ["192.0.2.1", "192.0.2.01", "::1", "x", ""],
    "AAAA": ["2001:db8::1", "::ffff:192.0.2.1", "192.0.2.1", ""],
    "NS": NAMES, "PTR": NAMES, "CNAME": NAMES, "MX": NAMES,
    "TXT": ["v=spf1 -all", "", " ", "a" * 65535, "a" * 65536, "é", "a\tb", "\"a\\\"b\"", "0"],
    "SPF": ["v=spf1", "", "é"],
    "SRV": [
        "10 20 5060 sip.example.com", "sip.example.com 5060 20", "20 5060 sip.example.com", "0 0 0 .", ". 0 0", "0 0 0", "1 2",
        "1 2 3 4 5", "", "65536 1 1 a", "1 65536 1 a", "1 1 -1 a", "1 1 1 -a", "+1 +2 +3 a.b.", "01 1 1 a", " 1\t2  3 a ", "1 1 1 0", "\x0c1 1 1 a",
        "a b c", "1 1 _x", "1.5 1 1 a", "-0 1 1 a",
    ],
    "DNSKEY": [f"257 3 13 {KEY}", f"257 4 13 {KEY}", f"257 +3 13 {KEY}", "257 3 13", "257 3", f"65536 3 13 {KEY}", "257 3 13 a b", "257 3 13 é", ""],
    "KEY": [f"257 4 13 {KEY}", "257 3 0", f"257 3 0 {KEY}", "257 3 +0", "257 3 13", "257 256 13 AAAA", "257 3 13 A", "257 3 13 AA", "257 3 13 AAA=",
            "257 3 13 AA=", "257 3 13 A===", "257 3 13 =", "257 3 13 AA==AA==", "257 3 13 AAAA====", "257 3 13 AAAA="],
    "IPSECKEY": [f"10 0 2 . {KEY}", f"10 0 2 a {KEY}", f"10 1 2 192.0.2.1 {KEY}", f"10 1 2 ::1 {KEY}", f"10 2 2 ::1 {KEY}", f"10 2 2 1.1.1.1 {KEY}",
                 f"10 3 2 a.example {KEY}", f"10 3 2 0 {KEY}", f"10 3 2 -a {KEY}", f"10 4 2 . {KEY}", "10 0 0 .", f"10 0 0 . {KEY}", "10 0 2 .", "10 0 2",
                 f"10 +0 2 . {KEY}", f"10 +0 2 a {KEY}", "10 0 2 . !", "256 0 0 ."],
    "TLSA": [f"3 1 1 {HEX64}", f"3 1 2 {HEX128}", f"3 1 1 {HEX40}", f"3 1 2 {HEX64}", "3 1 0 ab", "3 1 0 abc", "3 1 0 xy", "3 1 0", f"4 1 1 {HEX64}",
             f"3 2 1 {HEX64}", f"3 1 3 {HEX64}", f"3 1 +1 {HEX64}", f"3 1 +1 {HEX40}", "3 1 0 ab cd", ""],
    "CAA": ["0 issue \"letsencrypt.org\"", "0 issue", "256 issue x", "0 is_sue x", "0 " + "a" * 63 + " x", "0 " + "a" * 64 + " x", "0 iodef mailto:a b  c",
            "0 issue \x0c", "-0 issue ;", ""],
    "DS": [f"1 13 1 {HEX40}", f"1 13 2 {HEX64}", f"1 13 3 {HEX64}", f"1 13 4 {HEX96}", f"1 13 1 {HEX64}", f"1 13 +4 {HEX64}", "1 13 5 ab", "1 13 0 ab",
           "1 13 5 abc", "1 13 5 zz", "1 13 5", f"1 256 1 {HEX40}", f"65536 13 1 {HEX40}", "1 13 5 ab cd"],
    "NSEC": ["x"], "a": ["192.0.2.1"], "": ["x"], "É": ["x"],
}


def cases():
    for rtype, values in VALUES.items():
        for value in values:
            yield {"name": f"{rtype} {value[:80]!r} {len(value)}", "args": [value, rtype, "10"]}
    for priority in ("", "0", "65535", "65536", "-1", "+5", "05", " 5 ", "5.0", "a", "\x0b5", "\x0c5", "-0", "+0", "--1", "99999999999999999999"):
        yield {"name": f"MX priority {priority!r}", "args": ["mail.example.com", "MX", priority]}
        yield {"name": f"SRV priority {priority!r}", "args": ["sip.example.com 5060 1", "SRV", priority]}
    for args in ([], ["a"], ["a", "NS"]):
        yield {"name": f"arguments {args}", "args": args}


def generated(random):
    words = [
        "0", "1", "2", "3", "4", "13", "255", "256", "65535", "65536", "+1", "-1", ".", "a.example", "a.example.", "0.", "-a", "::1", "192.0.2.1", KEY,
        "AA", "AAA", "AAAA", HEX40, HEX64, HEX96, HEX128, "ab", "issue", "é", "*",
    ]
    for _ in range(1500):
        rtype = random.choice([*VALUES, "SRV", "SRV", "IPSECKEY", "DS", "TLSA"])
        count = random.choice([1, 3, 4, 4, 5]) if rtype not in ("A", "AAAA", "NS", "PTR", "CNAME", "MX") else 1
        value = random.choice([" ", " ", "  ", "\t"]).join(random.choice(words) for _ in range(count))
        yield {"name": "generated", "args": [value, rtype, random.choice(["", "0", "10", "x"])]}
