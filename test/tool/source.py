"""Takes the PHP that stands inside the Bash sources, so that a case runs the code itself."""

import os
import pathlib
import re

SRC = pathlib.Path(os.environ["RECORD_SRC"])


def function(file, name):
    """The body of a Bash function."""
    text = (SRC / file).read_text()
    found = re.search(rf"^{re.escape(name)}\(\) \{{\n(.*?)^\}}", text, re.S | re.M)
    if not found:
        raise SystemExit(f"{file}: no function {name}")
    return found[1]


def inline(file, name):
    """The code of the one `php -r '...'` of a function."""
    codes = re.findall(r"PHP -r '(.*?)'", function(file, name), re.S)
    if len(codes) != 1:
        raise SystemExit(f"{file}: {name} has {len(codes)} calls of php -r")
    return codes[0]


def heredoc(file, name):
    """The code of the first here-document of a function, without the opening tag."""
    # Not from function(): a line of the PHP may be a lone }, too
    text = (SRC / file).read_text()
    found = re.search(rf"^{re.escape(name)}\(\) .*?<< 'EOPHP'\n(.*?)\nEOPHP", text, re.S | re.M)
    if not found:
        raise SystemExit(f"{file}: {name} has no here-document")
    return found[1].strip().removeprefix("<?php").replace("declare(strict_types=1);", "")
