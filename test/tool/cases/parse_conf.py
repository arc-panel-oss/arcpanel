"""The strict parser of KEY='value' lines in func/main.sh."""

import source

TOOL = ["parse-conf"]
CODE = source.heredoc("func/main.sh", "_parse_object_kv_list_php")
RESERVED = "PATH HOME  IFS BIN\tARCPANEL user"
EXCEPTIONS = "HOME"


def command(args):
    return ["-r", CODE, "--", *args]


def cases():
    values = [
        "KEY1='value1' KEY2='value with spaces' KEY3=''", "KEY=value", "KEY=value\\ with\\ spaces", "KEY=ab\\ c'de f'ghi",
        "KEY=", "KEY= KEY2=value", "KEY='abc'def", "KEY=abc''", "KEY=\\'", "KEY=\\\\", "", "   ", "\t A=1 \n", "KEY='", "KEY='value",
        "KEY='a'b'", "KEY=foo\\", "KEY=\\", "KEY", "=x", "1KEY=x", "_KEY=x", "K-Y=x", "K=1 bad", "eval(code)=123", "K='$(id)' L=`id`",
        "K=\"a b\"", "K=\"a\"", "K='a\"b'", "K=a;b", "K='a\\b'", "K='%quote%'", "K='x'L='y'", "K='x' 'L'='y'",
        "PATH='/evil' K='1'", "HOME='/x'", "IFS=x", "user=root", "User=root", "BASH_FUNC_a=1 K=2", "BASH_FUNC_a%%=1", "BASH_FUNCa=1",
        "PATH='unclosed", "A=1 A=1", "A=1 A=2", "A='it'\\''s' A='a\\b'", "A=1 B=2 A=3", "A=æøå\\æ\\😀x", "A='é' B=\\é\\ é", "A=a\u00a0b\u2003c",
        "A=a\x0bB=2", "A=1\x0cB=2", "A=1 \x0cB=2", "A=1\x85", "a" * 300 + "=1", "A='line\tTab'", "A=\x01\x7f", "A='1'  B='2'",
        b"A='\xff' B=2", b"A=\xff\\ b B=2", b"A=x B=\xffy C='z'", b"A='x\xff'y B='a'", b"A=\xc3\\'", "A==b", "A='='", "A= ' '",
    ]
    for value in values:
        yield {"name": repr(value), "args": [value, RESERVED, EXCEPTIONS]}
    for args in (["PATH=1"], ["PATH=1", "PATH"], ["PATH=1", "PATH", "PATH"], ["PATH=1", "", ""], ["PATH=1", " \n PATH ", " "]):
        yield {"name": f"lists {args}", "args": args}


def generated(random):
    pieces = [
        "A", "B", "PATH", "HOME", "BASH_FUNC_x", "=", "=", "=", "='", "'", "'", "\\", " ", " ", "x", "é", "😀", "\t", "$(id)", "\"", ";", "\n", "\x0c", "_",
    ]
    for _ in range(1500):
        if random.random() < 0.5:
            text = "".join(random.choice(pieces) for _ in range(random.randint(1, 14)))
        else:
            def value():
                return "".join(random.choice(["'a b'", "x", "\\ ", "\\'", "''", "\\\\", "é", "\\é", "'\\'", "\""]) for _ in range(random.randint(0, 4)))
            text = random.choice([" ", "  ", "\n"]).join(
                f"{random.choice(['A', 'B', 'C1', 'PATH', 'HOME'])}={value()}" for _ in range(random.randint(1, 5)))
        yield {"name": "generated", "args": [text, RESERVED, EXCEPTIONS]}
