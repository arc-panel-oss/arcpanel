"""func/audit.php: the audit log, a chain of SHA-256 over JSON lines."""

import datetime
import hashlib
import json
import pathlib
import random

COMMAND = ["{php}", "{src}/func/audit.php"]
TOOL = ["audit"]
ZERO = "0" * 64
TODAY = datetime.datetime.now(datetime.timezone.utc).date()
ID = "01HQXW5P7R8S9T0V1W2X3Y4Z5A"


def prepare(src):
    """A run keeps the second only, and the random bytes of the replay are a counter."""
    path = pathlib.Path(src) / "func/audit.php"
    text = path.read_text()
    for old, new in (
        ("microtime(true)", "(float) time()"),
        ("random_bytes(10)", 'implode("", array_map("chr", range(0, 9)))'),
    ):
        assert old in text, old
        text = text.replace(old, new)
    path.write_text(text)


def day(ago):
    return (TODAY - datetime.timedelta(days=ago)).isoformat()


def event(**more):
    actor = {"user": "alice", "role": "user", "ip": "192.0.2.7", "key": None, "ua": "0123456789abcdef"}
    actor.update(more.pop("actor", {}))
    return {
        "v": 1, "id": ID, "request_id": "req-1", "channel": "web", "actor": actor,
        "effective_user": "alice", "action": "web.domain.add",
        "object": {"type": "web_domain", "user": "alice", "name": "a.example.com"},
        "result": "ok", "status": 302, "fields": ["domain", "aliases[]"], **more,
    }


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def chain(prev, events, date):
    """The lines of a day and its last hash."""
    lines = []
    for number, one in enumerate(events):
        body = dump({"v": 1, "id": ID, "ts": f"{date}T01:02:{number % 60:02d}.345Z", **{k: v for k, v in one.items() if k not in ("v", "id")}})
        now = hashlib.sha256(f"{prev}\n{body}".encode()).hexdigest()
        lines.append(f'{body[:-1]},"prev":"{prev}","hash":"{now}"}}')
        prev = now
    return lines, prev


def anchor(last, count, sealed="yes"):
    return {"text": f"LAST_HASH='{last}' COUNT='{count}' SEALED='{sealed}'\n", "mode": "0600"}


def log(days, change=None):
    """The files of a log: days ago and their events; None leaves the anchor of a purged day."""
    files, prev = {"audit": {"dir": True, "mode": "0700"}}, ZERO
    for ago, events in sorted(days.items(), reverse=True):
        date = day(ago)
        lines, prev = chain(prev, events or [event()], date)
        if events is not None:
            files[f"audit/{date}.jsonl"] = {"text": "\n".join(lines) + "\n", "mode": "0600", "mtime": 1790000000}
        files[f"audit/{date}.anchor"] = anchor(prev, len(lines), "yes" if ago else "no")
    if change:
        change(files)
    return files


MANY = [
    event(),
    event(actor={"user": "rita", "role": "reseller"}, effective_user="carl", action="db.add", result="denied", status=403, object=None),
    event(channel="api_v2", actor={"user": "admin", "role": "admin", "ip": "2001:db8::1", "key": "ABCDEFGHIJ0123456789", "ua": None}, action="web.domain.delete", result="failed", status=500, fields=[]),
    event(channel="system", actor={"user": "root", "role": "system", "ip": None, "ua": None}, request_id=None, effective_user=None, action="audit.start", object={"type": "audit_log", "user": None, "name": "x"}, status=None),
    event(actor={"user": "=cmd()"}, action="login", result="invalid", object={"type": "user", "user": "bob", "name": "say \"hi\", caf\u00e9 / \U0001f600"}),
    event(actor={"user": "+1"}, object={"type": "user", "user": "-2", "name": "a\tb"}, effective_user="@x"),
]
LOG = {40: None, 9: MANY[:2], 8: MANY, 2: MANY[1:4], 0: MANY[3:]}


def append(name, value, files=None, **more):
    text = value if isinstance(value, (str, bytes, dict)) and not (isinstance(value, dict) and "v" in value) else dump(value)
    files = {"event.json": text, **(files if files is not None else {"audit": {"dir": True, "mode": "0700"}})}
    return {"name": f"append {name}", "args": ["append", "{dir}/audit", "{dir}/event.json"], "files": files, **more}


def edit(path, function):
    def change(files):
        name = f"audit/{path}"
        files[name] = {**files[name], "text": function(files[name]["text"])}
    return change


def without(*names):
    def change(files):
        for name in names:
            del files[f"audit/{name}"]
    return change


def events():
    """Events, valid and not."""
    yield "full", event()
    yield "every key null", event(request_id=None, effective_user=None, object=None, status=None, fields=None, actor={"ip": None, "key": None, "ua": None})
    yield "keys missing", {"v": 1, "id": ID, "channel": "web", "actor": {}, "action": "login", "result": "ok"}
    yield "empty texts", event(request_id="", effective_user="", actor={"user": "", "role": "", "ip": "", "key": "", "ua": ""}, object={"type": "x", "user": "", "name": ""})
    yield "unknown keys", event(more=1, ts="x", prev="y", object={"type": "x", "more": 2})
    yield "text", event(object={"type": "x", "name": "/ \" \\ caf\u00e9 \u2028\u2029 \U0001f600"})
    for number in (99, 100, 599, 600, 200.0, "200", True, -1):
        yield f"status {number!r}", event(status=number)
    for value in (2, "1", 1.0, None):
        yield f"version {value!r}", {**event(), "v": value}
    for value in (None, "x", [], 1):
        yield f"actor {value!r}", {**event(), "actor": value}
    for value in ("root", 1, False, None, "dns-cluster"):
        yield f"role {value!r}", event(actor={"role": value})
    for value in ("::1", "::ffff:192.0.2.1", "1.2.3", "01.2.3.4", 5, True, ["1.2.3.4"], " 1.2.3.4"):
        yield f"ip {value!r}", event(actor={"ip": value})
    for value in ("x", [], {}, 1, False, {"type": None}, {"type": ""}, {"type": "A"}, {"type": "a" * 64}, {"type": "a" * 65}, {"type": "x", "user": 1}, {"type": "x", "name": "\u00e9" * 255}, {"type": "x", "name": "\u00e9" * 256}, {"type": "x", "name": "a\x7f"}, {"type": "x", "user": "u" * 65}):
        yield f"object {str(value)[:40]} {len(str(value))}", event(object=value)
    for key, values in {
        "channel": ("api_v1", "WEB", None, 1), "result": ("invalid", "", None),
        "fields": ("x", {"0": "a", "1": "b"}, {"1": "a"}, {"a": "b"}, [""], ["a" * 64], ["a" * 65], [1], [None], ["a b"], {}, ["A.b_[]-"]),
        "id": (None, "", ID[:-1], ID + "0", ID.lower(), "U" * 26), "request_id": ("a" * 128, "a" * 129, "a b", 1, "a._:-"),
        "effective_user": ("a" * 64, "a" * 65, 1, "a\nb", "\u00e9 x"), "action": (None, "", "A", ".a", "a" * 128, "a" * 129, "0._-"),
    }.items():
        for value in values:
            yield f"{key} {str(value)[:30]} {len(str(value))}", event(**{key: value})
    for key, values in {"user": ("a" * 128, "a" * 129, 1, "a\x1fb"), "key": ("A" * 19, "A" * 20, "-" * 20, 1), "ua": ("0" * 15, "A" * 16)}.items():
        for value in values:
            yield f"actor {key} {str(value)[:30]} {len(str(value))}", event(actor={key: value})
    for count in (108, 112, 113, 114, 115, 116, 117, 118, 119, 120, 125, 900):
        yield f"{count} long fields", event(fields=["f" * 63 + str(i % 10) for i in range(count)])
    yield "a name that fills the line", event(object={"type": "x", "name": "\U0001f600" * 255}, fields=["g" * 64] * 200)


def cases():
    shift = random.Random(54)
    end = "a pattern of PHP lets a line break at the end of the text pass"
    for name in ("id", "action"):
        yield append(f"{name} with a line break", event(**{name: event()[name] + "\n"}), differs=dict.fromkeys(["stdout", "stderr", "code", "files"], end))
    for name, value in events():
        yield append(name, value)
    for number in range(80):
        yield append(f"random {number}", generated_event(shift))
    for name, text in {
        "empty": "", "no JSON": "{", "a number": "1", "a text": '"x"', "null": "null", "a list": "[1]", "an empty list": "[]",
        "invalid UTF-8": b'{"v":1,"x":"\xff"}', "a lone surrogate": '{"v":1,"x":"\\ud800"}',
        "keys twice": '{"v":2,"v":1}', "a comment": "{} //", "space around": " \n" + dump(event()) + "\n ",
        "seven levels": '{"v":1,"x":[[[[[[1]]]]]]}', "eight levels": '{"v":1,"x":[[[[[[[1]]]]]]]}', "nine levels": '{"v":1,"x":[[[[[[[[1]]]]]]]]}',
        "64 KB": dump(event(more="x" * (65536 - len(dump(event(more="")))))), "more than 64 KB": dump(event(more="x" * (65537 - len(dump(event(more="")))))),
    }.items():
        yield append(f"text: {name}", text)
    missing = {"name": "append: no file", "args": ["append", "{dir}/audit", "{dir}/none"], "files": {"audit": {"dir": True}}}
    yield missing
    yield append("to a new folder", event(), {"sub": {"dir": True, "mode": "0755"}}) | {"args": ["append", "{dir}/sub/deep/audit", "{dir}/event.json"]}
    yield append("to a log", event(), log(LOG))
    yield append("on the first event of a day", event(), log({3: MANY, 1: MANY[:1]}))
    yield append("after purged days", event(), log({40: None}))
    yield append("on an anchor without a hash", event(), log(LOG, edit(f"{day(0)}.anchor", lambda _: "COUNT='7'\n")))
    yield append("on an anchor of junk", event(), log({5: MANY, 0: MANY}, edit(f"{day(5)}.anchor", lambda _: "LAST_HASH='x' COUNT='7'\n")))
    yield append("beside other files", event(), {**log({2: MANY}), "audit/9999-01-01.anchor": anchor("f" * 64, 1), "audit/note.txt": "x", "audit/2026-1-1.anchor": anchor("e" * 64, 1)})
    for name, args in {"start": ["audit.start", "180 days"], "purge": ["audit.purge", "3 files"], "bad action": ["Audit", "x"], "none": []}.items():
        yield {"name": f"system {name}", "args": ["system", "{dir}/audit", *args], "files": log(LOG)}
    yield from reads()
    yield from updates()
    for args in ([], ["none"], ["append"], ["update", "{dir}/audit"]):
        yield {"name": f"arguments {args}", "args": args,
               **({"differs": {"stdout": "PHP throws", "stderr": "PHP throws", "code": "PHP throws"}} if args == ["append"] else {})}


def reads():
    def ask(name, *args, files=None):
        return {"name": f"list {name}", "args": ["list", "{dir}/audit", *args], "files": files if files is not None else log(LOG)}

    for form in ("json", "csv", "plain", "shell"):
        yield ask(f"all as {form}", day(50), day(0), "", form, "1000", "0", "")
        yield ask(f"nothing as {form}", day(50), day(49), "", form, "10", "0", "")
        yield ask(f"no folder as {form}", day(5), day(0), "", form, "10", "0", "", files={})
    for limit, offset in (("2", "0"), ("2", "3"), ("100000", "99999999999999999999"), ("0", "0"), ("100001", "0"), ("x", "0"), ("1", ""), ("1", "-1"), ("007", "00")):
        yield ask(f"limit {limit} offset {offset}", day(9), day(0), "", "json", limit, offset, "")
    for text in ("ACTOR=alice", "USER=carl", "USER=alice RESULT=ok", "ACTION=web", "ACTION=web.domain.d", "RESULT=denied", "CHANNEL=system", "CHANNEL=api_v2", "ACTOR==cmd()", " USER=bob \t\n", "OWNER=rita",
                 "ACTOR=", "ACTOR", "NAME=x", "RESULT=no", "user=x", "USER=a/b", "ACTION=A", "ACTOR=alice ACTOR=rita", "ACTOR=" + "\u00e9" * 128, "ACTOR=" + "\u00e9" * 129, b"ACTOR=\xff", "USER=x=y", "CHANNEL=webx"):
        more = {"differs": {"stderr": "a byte that is no UTF-8 is shown as U+FFFD"}} if isinstance(text, bytes) else {}
        yield ask(f"with {str(text)[:40]!r} {len(text)}", day(9), day(0), text, "json", "100", "0", "") | more
    for tree in ("rita,carl", "alice", "nobody", "", ","):
        yield ask(f"of the tree {tree!r}", day(9), day(0), "OWNER=rita", "plain", "100", "0", tree)
    for first, last in ((day(0), day(1)), ("2026-02-30", day(0)), ("x", day(0)), (day(1), ""), ("2026-1-1", day(0)), ("", ""), (day(0), "2026-12-1")):
        yield ask(f"from {first!r} to {last!r}", first, last, "", "json", "10", "0", "")
    yield ask("format", day(1), day(0), "", "xml", "10", "0", "")
    odd = "\n".join(['{"action":7,"fields":["a",1,2.5,true,null],"status":"x"}', "", "junk", "[]", "[1]", '"x"', '{"a":{},"b":{"0":1,"1":2},"c":{"1":2},"d":1.0,"e":-0,"f":1e30,"g":12345678901234567890,"h":0.1}', '{"actor":"text","object":[1]}', '{"action":"x\\ny","actor":{"user":"\\r"}}']) + "\r\n"
    for form in ("json", "csv", "plain", "shell"):
        yield ask(f"odd lines as {form}", day(1), day(0), "", form, "10", "0", "", files={f"audit/{day(1)}.jsonl": odd})
    yield ask("odd lines by action", day(1), day(0), "ACTION=7", "json", "10", "0", "", files={f"audit/{day(1)}.jsonl": odd})

    def verify(name, files, first="", last="", keep=None, form="plain"):
        return {"name": f"check {name}", "args": ["check", "{dir}/audit", first, last, day(30) if keep is None else keep, form], "files": files}

    for form in ("json", "plain", "shell", "csv"):
        yield verify(f"as {form}", log(LOG), form=form)
        yield verify(f"broken as {form}", log(LOG, without(f"{day(8)}.jsonl")), form=form)
    yield verify("from the first day", log(LOG), first=day(50))
    yield verify("a purged day that is kept", log(LOG), first=day(50), keep=day(60))
    yield verify("some days", log(LOG), first=day(8), last=day(2))
    yield verify("no folder", {})
    yield verify("an empty log", {"audit": {"dir": True}})
    yield verify("purged days only", log({40: None}), first=day(50))
    for first, last, keep in (("x", "", day(1)), ("", "x", day(1)), ("", "", "x"), (day(0), day(5), day(9))):
        yield verify(f"from {first!r} to {last!r} keep {keep == 'x'}", log(LOG), first, last, keep)
    file = f"{day(8)}.jsonl"
    lines = lambda function: edit(file, lambda text: "\n".join(function(text.splitlines())) + "\n")
    for name, change in {
        "a line changed": edit(file, lambda text: text.replace("reseller", "admin", 1)),
        "a line removed": lines(lambda all_: all_[:2] + all_[3:]),
        "the first line removed": lines(lambda all_: all_[1:]),
        "the last line removed": lines(lambda all_: all_[:-1]),
        "a line inserted": lines(lambda all_: all_[:2] + all_[1:]),
        "lines swapped": lines(lambda all_: [all_[1], all_[0], *all_[2:]]),
        "junk": lines(lambda all_: [*all_[:3], "junk", *all_[3:]]),
        "empty lines": lines(lambda all_: [all_[0], "", "", *all_[1:]]),
        "carriage returns": lines(lambda all_: [line + "\r" for line in all_]),
        "a capital in a hash": lines(lambda all_: [all_[0][:-3] + all_[0][-3:].upper(), *all_[1:]]),
        "no anchor": without(f"{day(8)}.anchor"),
        "no anchor before": without(f"{day(9)}.anchor"),
        "another count": edit(f"{day(8)}.anchor", lambda text: text.replace("COUNT='6'", "COUNT='5'")),
        "a count of junk": edit(f"{day(8)}.anchor", lambda text: text.replace("COUNT='6'", "COUNT=' 6x'")),
        "an empty anchor": edit(f"{day(8)}.anchor", lambda _: ""),
        "an empty file": edit(file, lambda _: ""),
    }.items():
        yield verify(name, log(LOG, change))
        yield verify(f"{name}, from the next day", log(LOG, change), first=day(7))
    junk = log(LOG, without(file))
    yield verify("a gzip file that is none", {**junk, f"audit/{file}.gz": {"text": "x", "mode": "0600"}})


def updates():
    def ask(name, files, days="30"):
        return {"name": f"update {name}", "args": ["update", "{dir}/audit", days], "files": files}

    whole = {40: MANY, 31: MANY[:1], 30: MANY[:2], 8: MANY, 7: MANY[1:3], 1: MANY[:3], 0: MANY[3:]}
    unsealed = log(whole)
    for name in unsealed:
        if name.endswith(".anchor"):
            unsealed[name] = {**unsealed[name], "text": unsealed[name]["text"].replace("'yes'", "'no'")}
    yield ask("a log", log(whole))
    yield ask("unsealed days", unsealed)
    for days in ("7", "3650", "6", "3651", "", "x", "-7", "007"):
        yield ask(f"with {days!r} days", log({9: MANY[:1], 0: MANY[:1]}), days)
    yield ask("no folder", {})
    yield ask("a day without an anchor", log(whole, without(f"{day(8)}.anchor", f"{day(40)}.anchor")))
    yield ask("a day with both files", {**log(whole), f"audit/{day(8)}.jsonl.gz": {"text": "x", "mode": "0600"}, f"audit/{day(40)}.jsonl.gz": {"text": "x", "mode": "0600"}})


def generated_event(shift):
    """An event with one or two values changed to something at random."""
    text = lambda: "".join(shift.choice("aZ09._-:[] /\"\\\t\u00e9\u2028\U0001f600") for _ in range(shift.randrange(0, 30)))
    value = lambda: shift.choice([None, True, 0, 1, 404, 2.5, "", [], {}, "ok", "web", "system", [text()], {"type": text()}, text(), text().lower()])
    one = event(object={"type": "x", "user": text(), "name": text()}, fields=shift.choices(["a", "b.c", "d[]", "x_y"], k=shift.randrange(6)))
    for _ in range(shift.randrange(3)):
        place = shift.choice([one, one["actor"] if isinstance(one["actor"], dict) else one])
        place[shift.choice(list(place))] = value()
    return one


def generated(shift):
    """Lists and checks only: the line of an event holds the millisecond."""
    for number in range(400):
        some = [event(actor={"user": shift.choice(["alice", "rita", "-x", "caf\u00e9"])}, action=shift.choice(["web.add", "db.add"]),
                      result=shift.choice(["ok", "failed"]), object=shift.choice([None, {"type": "x", "user": "bob", "name": shift.choice([" a", 'q"', "\ty", "1,2"])}]),
                      fields=shift.choices(["a", "b"], k=shift.randrange(3))) for _ in range(shift.randrange(1, 9))]
        files = log({3: some, 1: some[::-1], 0: some[:2]})
        name = f"audit/{day(shift.choice([3, 1, 0]))}.jsonl"
        if shift.random() < 0.6:
            data = list(files[name]["text"])
            place = shift.randrange(len(data))
            data[place:place + shift.randrange(3)] = shift.choice(["", "x", "\n", '"', "}"])
            files[name] = {**files[name], "text": "".join(data)}
        if number % 2:
            yield {"name": f"check {number}", "args": ["check", "{dir}/audit", shift.choice(["", day(2)]), "", day(30), shift.choice(["json", "plain"])], "files": files}
        else:
            yield {"name": f"list {number}", "args": ["list", "{dir}/audit", day(shift.randrange(5)), day(0), shift.choice(["", "ACTOR=rita", "ACTION=web", "USER=bob"]), shift.choice(["json", "csv", "plain", "shell"]), str(shift.randrange(1, 9)), str(shift.randrange(3)), ""], "files": files}
