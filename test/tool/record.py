"""The runner behind record.sh: runs the cases of cases/<suite>.py.

A suite module has COMMAND (the PHP program, `{php}` and `{src}` are filled in), TOOL (the
subcommand of arcpanel-tool), cases() and, for --compare, generated(random). A suite of PHP that
stands inside a Bash file has command(args) in place of COMMAND, which gives the whole command.

A case is a dict: name, args, and optionally stdin (or a function of the time that gives it), env,
files, and differs: what the tool answers in another way on purpose (stdout, stderr, code or the
name of a file, or `files` for all), with the reason; instead: texts of PHP in the files after
the run and what the tool has in their place (from, to, why). `{dir}` in args, env, stdin
and file contents is the folder that holds the files. SHARED holds the files that every case of a
suite has, prepare(src) changes the copy of the sources for it, and CLOCK = False says that no
answer holds the time. HEX = True writes every file and answer as hex, so that no antivirus takes
the recordings for what their samples show. MASK names the keys of the JSON answer whose numbers
belong to the run, such as an inode; they are recorded as 0. MAIL names the files that hold a
message, which the replay compares by its headers and decoded parts, and canonical(result) gives
what --compare looks at besides the answer. JSON = True says that the answer is JSON whose
keys may stand in any order, and that an empty list is an empty object, since PHP has one for both.
around(root) gives a context manager for each run, whose value is added
to the environment of the PHP program and not recorded. A file is its text, or a dict with text or
hex, mode and mtime; {"dir": True} is an empty folder, {"link": TARGET} a symbolic link.
"""

import contextlib
import importlib
import json
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
SRC = os.environ["RECORD_SRC"]
PHP = os.environ["RECORD_PHP"]
PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
MARK = "{dir}"
# Each case is a process of its own in a folder of its own
WORKERS = min(8, os.cpu_count() or 1)


def raw(value):
    """The bytes of a value of a case or a record."""
    if isinstance(value, bytes):
        return value
    if isinstance(value, dict):
        return bytes.fromhex(value["hex"])
    return value.encode()


def shown(data, suite=None):
    """Bytes as text, or as hex when they are no UTF-8."""
    try:
        if data and getattr(suite, "HEX", False):
            return {"hex": data.hex()}
        return data.decode()
    except UnicodeDecodeError:
        return {"hex": data.hex()}


def write_files(root, files):
    times = []
    for name, spec in files.items():
        spec = {"text": spec} if isinstance(spec, (str, bytes)) else spec
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if spec.get("dir"):
            path.mkdir(exist_ok=True)
        elif "link" in spec:
            path.symlink_to(spec["link"])
            continue
        else:
            data = raw(spec["text"]) if "text" in spec else bytes.fromhex(spec["hex"])
            path.write_bytes(data.replace(MARK.encode(), str(root).encode()))
        if "mode" in spec:
            path.chmod(int(spec["mode"], 8))
        if "mtime" in spec:
            times.append((path, spec["mtime"]))
    # Last, because a new file changes the time of its folder; the deepest first
    for path, mtime in sorted(times, key=lambda item: -len(item[0].parts)):
        os.utime(path, (mtime, mtime))


def read_files(root, suite=None):
    found = {}
    for path in sorted(root.rglob("*")):
        name = str(path.relative_to(root))
        info = path.lstat()
        if path.is_symlink():
            found[name] = {"link": os.readlink(path)}
            continue
        entry = {"mode": f"{info.st_mode & 0o7777:04o}", "mtime": int(info.st_mtime)}
        if path.is_dir():
            entry["dir"] = True
        else:
            data = path.read_bytes().replace(str(root).encode(), MARK.encode())
            text = shown(data, suite)
            entry.update(text if isinstance(text, dict) else {"text": text})
        found[name] = entry
    return found


def run(command, case, suite):
    """One run in a new folder: the second it ran in, its answer and the files after it."""
    while True:
        root = pathlib.Path(tempfile.mkdtemp(prefix="arc-tool-"))
        try:
            fill = lambda value: raw(value).replace(MARK.encode(), str(root).encode())
            write_files(root, {**getattr(suite, "SHARED", {}), **case.get("files", {})})
            before = read_files(root, suite)
            start = int(time.time())
            stdin = case.get("stdin", "")
            stdin = stdin(start) if callable(stdin) else stdin
            env = {"PATH": PATH, **{k: fill(v) for k, v in case.get("env", {}).items()}}
            around = getattr(suite, "around", lambda _: contextlib.nullcontext({}))
            with around(root) as more:
                done = subprocess.run(
                    command([fill(arg) for arg in case["args"]]),
                    input=fill(stdin),
                    env={**env, **more},
                    capture_output=True,
                    timeout=60,
                    check=False,
                )
            if clock(suite) and int(time.time()) != start:
                continue
            # The copy of the sources stands for the installed panel
            hide = lambda data: shown(
                data.replace(str(root).encode(), MARK.encode()).replace(SRC.encode(), b"/usr/local/arcpanel"),
                suite,
            )
            for key in getattr(suite, "MASK", []):
                done.stdout = re.sub(rf'"{key}":\d+'.encode(), f'"{key}":0'.encode(), done.stdout)
            return {
                "now": start,
                "stdin": stdin,
                "before": before,
                "stdout": hide(done.stdout),
                "stderr": hide(done.stderr),
                "code": done.returncode,
                "after": read_files(root, suite),
            }
        finally:
            shutil.rmtree(root)


def answer(result, masked):
    return {
        key: value
        for key, value in result.items()
        if key in ("stdout", "stderr", "code") and key not in masked
    }


def ordered(text):
    """JSON with its keys in order and `{}` for `[]`; any other text as it is."""
    try:
        return json.dumps(json.loads(text), sort_keys=True).replace("[]", "{}")
    except (TypeError, ValueError):
        return text


def clock(suite):
    return getattr(suite, "CLOCK", True)


def run_pair(first, second, case, suite):
    """Both commands in the same second, because an answer may hold the time."""
    while True:
        results = run(first, case, suite), run(second, case, suite)
        if not clock(suite) or results[0]["now"] == results[1]["now"]:
            return results


def php_command(suite):
    if hasattr(suite, "command"):
        return lambda args: [PHP, *suite.command(args)]
    start = [part.format(php=PHP, src=SRC) for part in suite.COMMAND]
    return lambda args: [*start, *args]


def record(name, out):
    suite = importlib.import_module(f"cases.{name}")
    command = php_command(suite)
    todo = list(suite.cases())
    names = [case["name"] for case in todo]
    shared = {}
    if hasattr(suite, "prepare"):
        suite.prepare(SRC)
    if hasattr(suite, "SHARED"):
        with tempfile.TemporaryDirectory(prefix="arc-tool-") as folder:
            write_files(pathlib.Path(folder), suite.SHARED)
            shared = read_files(pathlib.Path(folder), suite)

    def own(files):
        """The files that are not those of every case; their times do not count."""
        still = lambda entry: {key: value for key, value in entry.items() if key != "mtime"}
        return {k: v for k, v in files.items() if k not in shared or still(v) != still(shared[k])}

    if len(set(names)) != len(names):
        sys.exit(f"{name}: two cases have the same name")

    def entry_of(case):
        # Twice on PHP: only what `varies` names may differ between the two runs
        varies = case.get("varies", [])
        first, second = run_pair(command, command, case, suite)
        if answer(first, varies) != answer(second, varies):
            both = json.dumps([answer(first, []), answer(second, [])], indent=1)
            raise SystemExit(f"{name}: {case['name']}: two runs of PHP differ:\n{both[:3000]}")
        # A library that is missing must not become what the tool has to do
        if b"PHP Fatal" in raw(first["stderr"]) + raw(first["stdout"]) and not case.get("differs"):
            raise SystemExit(f"{name}: {case['name']}: PHP failed:\n{shown(raw(first['stderr']))[:1500]}")
        entry = {"name": case["name"], "args": [shown(raw(arg)) for arg in case["args"]]}
        for key, value in (("stdin", first["stdin"]), ("env", case.get("env"))):
            if value:
                entry[key] = value if isinstance(value, dict) else shown(raw(value), suite)
        entry["now"] = first["now"]
        if first["before"]:
            entry["files"] = own(first["before"])
        entry.update({key: first[key] for key in ("stdout", "stderr", "code")})
        if first["after"] != first["before"]:
            entry["after"] = own(first["after"])
        if gone := sorted(set(shared) - set(first["after"])):
            entry["gone"] = gone
        for key in ("varies", "differs", "instead"):
            if case.get(key):
                entry[key] = case[key]
        return entry

    with ThreadPoolExecutor(WORKERS) as pool:
        cases = list(pool.map(entry_of, todo))
    version = subprocess.run(
        [PHP, "-r", "echo PHP_VERSION;"], capture_output=True, text=True, check=True
    ).stdout
    document = {
        "commit": os.environ["RECORD_COMMIT"],
        "php": version,
        "tool": suite.TOOL,
        **({"mask": suite.MASK} if hasattr(suite, "MASK") else {}),
        **({"json": suite.JSON} if hasattr(suite, "JSON") else {}),
        **({"mail": suite.MAIL} if hasattr(suite, "MAIL") else {}),
        **({"shared": shared} if shared else {}),
        "cases": cases,
    }
    path = pathlib.Path(out) / f"{name.replace('_', '-')}.json"
    text = json.dumps(document, indent=1, ensure_ascii=False)
    path.write_text(text + "\n", encoding="utf-8", newline="\n")
    print(f"{name}: {len(cases)} cases")


def compare(name, tool):
    suite = importlib.import_module(f"cases.{name}")
    if not hasattr(suite, "generated"):
        return 0
    if hasattr(suite, "prepare"):
        suite.prepare(SRC)
    seed = int(os.environ.get("RECORD_SEED", time.time()))
    command = php_command(suite)
    todo = list(suite.generated(random.Random(seed)))
    count, different = len(todo), 0
    with ThreadPoolExecutor(WORKERS) as pool:
        own = lambda args: [tool, *suite.TOOL, *args]
        more = getattr(suite, "canonical", lambda _: None)
        both = pool.map(lambda case: run_pair(command, own, case, suite), todo)
        for case, (php, rust) in zip(todo, both):
            masked = case.get("differs", [])
            if getattr(suite, "JSON", False):
                php["stdout"], rust["stdout"] = (ordered(one["stdout"]) for one in (php, rust))
            if answer(php, masked) == answer(rust, masked) and more(php) == more(rust):
                continue
            different += 1
            if different <= 20:
                shown_case = {key: value for key, value in case.items() if key != "files"} if more(php) else case
                found = {"case": shown_case, "php": [answer(php, []), more(php)], "rust": [answer(rust, []), more(rust)]}
                print(json.dumps(found, default=repr)[:3000])
    print(f"{name}: seed {seed}, {count} generated cases, {different} different")
    return different


def main():
    sys.path.insert(0, str(HERE))
    args = sys.argv[1:]
    comparing = args[0] == "--compare"
    if comparing:
        args = args[1:]
    target, suites = args[0], args[1:]
    suites = suites or sorted(path.stem for path in (HERE / "cases").glob("*.py"))
    suites = [suite.replace("-", "_") for suite in suites]
    if comparing:
        sys.exit(1 if sum(compare(suite, target) for suite in suites) else 0)
    for suite in suites:
        record(suite, target)


main()
