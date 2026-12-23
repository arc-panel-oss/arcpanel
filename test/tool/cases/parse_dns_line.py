"""The parser of a line of a DNS zone in func/domain.sh."""

import source

TOOL = ["parse-dns-line"]
CODE = source.heredoc("func/domain.sh", "parse_dns_record_line")


def command(args):
    return ["-r", CODE, "--", *args]


def cases():
    values = [
        "ID='1' RECORD='@' TYPE='A' PRIORITY='' VALUE='192.0.2.1' SUSPENDED='no' TIME='10:00:00' DATE='2026-01-01' TTL='3600'",
        "ID='2' RECORD='@' TYPE='TXT' VALUE='\"v=spf1 a/b ~all\"'", "ID='1'RECORD='@'", "", " ", "ID=1", "ID='1' x", "ID='1' '",
        "ID='1' BAD='x'", "ID='1' ID='2'", "id='1'", "ID1='1'", "1ID='1'", "_ID='1'", "X_ID='1'", "ID_='1'", "ID='a\\b\u2028é😀'",
        "ID='1'\t\nTTL='2'\x0b", "ID='1' \x0c", "ID=''", "ID='$(id)' VALUE='`id`'", "I" * 66 + "='1'", "I" * 67 + "='1'", "ID ='1'", "ID='x\ny'",
    ]
    for value in values:
        yield {"name": repr(value), "args": [value]}


def generated(random):
    pieces = ["ID", "TTL", "VALUE", "X", "1", "_", "='", "='", "'", "' ", "=", " ", "a", "\\", "\"", "é", "\t", "/"]
    for _ in range(1000):
        yield {"name": "generated", "args": ["".join(random.choice(pieces) for _ in range(random.randint(1, 14)))]}
