"""artisan arcpanel:i18n-import --stdout: the gettext catalogues of every language as one JSON
object. The program is the loop of the command around the class that reads a catalogue, without
Laravel around it."""

import struct

TOOL = ["i18n"]
CLOCK = False
JSON = True
PROGRAM = """
require getenv("T_SRC") . "/web-app/app/I18n/GettextCatalog.php";
$all = [];
foreach (glob(substr($argv[1], 13) . "/*/LC_MESSAGES") ?: [] as $dir) {
    $lang = basename(dirname($dir));
    $file = is_file($dir . "/arcpanel.po") ? $dir . "/arcpanel.po" : $dir . "/arcpanel.mo";
    if (!is_file($file) || $lang === "en") { continue; }
    try { $all[$lang] = App\\I18n\\GettextCatalog::fromFile($file); }
    catch (RuntimeException $e) { fwrite(STDERR, $file . ": " . $e->getMessage() . "\\n"); exit(1); }
}
try { echo json_encode($all, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . "\\n"; }
catch (JsonException $e) { exit(1); }
"""
COMMAND = ["{php}", "-d", "display_errors=0", "-r", 'putenv("T_SRC={src}");' + PROGRAM.replace("{", "{{").replace("}", "}}"), "--"]
HEADER = 'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n\n'


def mo(pairs, order="<", magic=0x950412DE):
    """A compiled catalogue."""
    pairs = [[text if isinstance(text, bytes) else text.encode() for text in pair] for pair in pairs]
    head, count = 28, len(pairs)
    at, tables, strings = head + count * 16, [[], []], b""
    for side in (0, 1):
        for pair in pairs:
            tables[side].append(struct.pack(order + "2I", len(pair[side]), at + len(strings)))
            strings += pair[side] + b"\0"
    header = struct.pack(order + "7I", magic, 0, count, head, head + count * 8, 0, at)
    return {"hex": (header + b"".join(tables[0] + tables[1]) + strings).hex()}


PLAIN = [["", "Content-Type: text/plain\n"], ["Add", "Th\u00eam"], ["Delete", "X\u00f3a"]]
MO = {
    "a catalogue": mo(PLAIN), "big endian": mo(PLAIN, ">"), "plural": mo([["%s file\0%s files", "%s Datei\0%s Dateien"], ["day\0days", "dan\0dana\0dana"], ["a", "x\0y"]]), "a context": mo([["menu\x04File", "Datei"], ["a\x04b\x04c", "d"], ["m\x04p\0ps", "x\0y"]]),
    "without a text": mo([["a", ""], ["b", "|"], ["c\0cs", "\0"], ["d", " "], ["e", "|x|"], ["f", "0"]]), "signs": mo([["a \"b\" \\ /", "<b>&\u2028\n\t\"\\/"], ["\u00e9", "\U0001f600"], ["Zero", "0"], ["10", "ten"], ["9", "nine"]]), "twice": mo([["a", "1"], ["a", "2"]]), "nothing": mo([]),
}
BAD = {"no catalogue": {"text": "x" * 40}, "a short file": {"text": "x"}, "an empty file": {"text": ""}, "no UTF-8": mo([["a", b"\xff"]])}
PO = {
    "entries": 'msgid "Add"\nmsgstr "Th\u00eam"\n\n#: a.php:1\n#. note\nmsgid "Delete"\nmsgstr "X\u00f3a"\n', "no blank lines": 'msgid "a"\nmsgstr "1"\nmsgid "b"\nmsgstr "2"\nmsgctxt "x"\nmsgid "c"\nmsgstr "3"\n',
    "several lines": 'msgid ""\n"one "\n"two"\nmsgstr ""\n"eins "\n  "zwei"  \n', "plural": 'msgid "file"\nmsgid_plural "files"\n" more"\nmsgstr[1] "b"\nmsgstr[0] "a"\n"c"\n\nmsgid "x"\nmsgid_plural "xs"\nmsgstr[0] ""\nmsgstr[1] ""\n',
    "fuzzy": '#, fuzzy\nmsgid "a"\nmsgstr "1"\n\n#, c-format\nmsgid "b"\nmsgstr "2"\n#, php-format, fuzzy\nmsgid "c"\nmsgstr "3"\n#, c-format\n\nmsgid "d"\nmsgstr "4"\n', "obsolete": '#~ msgid "a"\n#~ msgstr "1"\nmsgid "b"\nmsgstr "2"\n',
    "escapes": 'msgid "a\\"b\\\\c\\n\\t\\x41\\101\\e"\nmsgstr "\\r\\n\\v\\q\\"\n\nmsgid "q" x\nmsgstr "r"\n\nmsgid"s"\nmsgstr   "t"\n', "carriage returns": 'msgid "a"\r\nmsgstr "1"\r\n\r\nmsgid "b"\rmsgstr "2"\x0cmsgid "c"\x0bmsgstr "3"\n', "numbers": 'msgid[3] "a"\nmsgstr[007] "1"\n\nmsgid "b"\nmsgstr[2] "x"\n\nmsgid "c"\nmsgid_plural "cs"\nmsgstr[10] "k"\nmsgstr[9] "j"\n',
    "a lost line": '"x"\nmsgid "a"\nmsgctxt "c"\n"y"\nmsgstr "1"\nnonsense\n"2"\n', "twice": 'msgid "a"\nmsgstr "1"\n\nmsgid "a"\nmsgstr "2"\n', "no text": 'msgid "a"\n\nmsgid "b"\nmsgstr ""\n\nmsgid "c"\nmsgstr "|"\n', "an empty file": "",
}


def case(name, files, **rest):
    files = {f"locale/{path}": spec for path, spec in files.items()}
    return {"name": name, "args": ["--locale-dir={dir}/locale"], "files": {"locale/zz/LC_MESSAGES/arcpanel.po": 'msgid "z"\nmsgstr "Z"\n', **files}, **rest}


def cases():
    vi = "vi/LC_MESSAGES/arcpanel"
    for name, spec in MO.items():
        yield case(f"mo: {name}", {f"{vi}.mo": spec})
    for name, spec in BAD.items():
        yield case(f"mo: {name}", {f"{vi}.mo": spec}, **({"differs": {"stderr": "PHP does not say which language"}} if name == "no UTF-8" else {}))
    for name, text in PO.items():
        yield case(f"po: {name}", {f"{vi}.po": HEADER + text})
    yield case("po: letters with the byte 0x85", {f"{vi}.po": HEADER + 'msgid "a"\nmsgstr "\u0445\u00c5"\n'}, differs={"stdout": "PHP cuts these letters", "stderr": "PHP cuts these letters", "code": "PHP cuts these letters"})
    yield case("po before mo", {f"{vi}.mo": MO["a catalogue"], f"{vi}.po": PO["twice"]})
    yield case("languages", {f"{lang}/LC_MESSAGES/arcpanel.mo": MO["a catalogue"] for lang in ("en", "pt-br", "zh_CN", ".hidden", "de")} | {"fr/LC_MESSAGES": {"dir": True}, "README.md": "x", "it/arcpanel.mo": "x", "es/LC_MESSAGES/other.mo": "x"})


def generated(shift):
    pieces = ['msgid "', 'msgstr "', 'msgstr[1] "', 'msgstr[0] "', 'msgid_plural "', 'msgctxt "', '"', "\n", "\n", "\n", "\n\n", '"\n', '"\n', "a", "b", "|", "\\n", "\\", "\\x4", "\\12", "#, fuzzy\n", "#, c\n", "# x\n", " ", "\r", "\u00e9", "0"]
    for number in range(600):
        yield case(f"po {number}", {"vi/LC_MESSAGES/arcpanel.po": HEADER + 'msgid "k"\nmsgstr "v"\n\n' + "".join(shift.choices(pieces, k=shift.randrange(5, 60)))})
