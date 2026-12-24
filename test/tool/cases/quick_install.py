"""The Quick Install commands: what they print and, in the file `calls`, every v-* command they run
with its arguments and every request to the new site, in their order.

The commands run with a folder of stand-ins (quick_install/command.sh) and with
quick_install/prepend.php, so nothing is downloaded and no random value differs.
"""

import contextlib
import http.server
import json
import os
import pathlib
import shutil
import threading

HERE = pathlib.Path(__file__).resolve().parent.parent / "quick_install"
SRC = pathlib.Path(os.environ["RECORD_SRC"])
INSTALLERS = "lib/quickinstall/app/WebApp/Installers"
TOOL = ["quick-install"]
CLOCK = False
# The applications arcpanel-tool has; the others are taken out of the copy of the sources
PORTED = ["DokuWiki", "Laravel", "WordPress"]
PROGRAMS = {
    b"apps": "v-list-quick-install-apps",
    b"options": "v-list-quick-install-app-options",
    b"run": "v-add-web-domain-app",
}
COMMANDS = [
    "v-add-database", "v-add-fs-directory", "v-add-fs-upload", "v-add-user-composer", "v-add-user-wp-cli",
    "v-change-fs-file-permission", "v-change-web-domain-backend-tpl", "v-change-web-domain-tpl", "v-copy-fs-directory",
    "v-delete-fs-directory", "v-delete-fs-file", "v-extract-fs-archive", "v-list-database-hosts", "v-list-sys-config",
    "v-list-sys-php", "v-list-user", "v-list-web-domain", "v-log-action", "v-move-fs-file", "v-open-fs-file", "v-run-cli-cmd",
]
SHARED = {f"bin/{name}": {"text": (HERE / "command.sh").read_text(), "mode": "0755"} for name in COMMANDS}
ROOT = "home/alice/web/example.com/public_html"


def prepare(src):
    """The data of the case in place of that of the panel, and the ported applications only."""
    for path in [pathlib.Path(src, "func/quickinstall.php"), *(pathlib.Path(src, "bin", name) for name in PROGRAMS.values())]:
        path.write_text(path.read_text().replace('"/usr/local/arcpanel/data/', 'ARCPANEL_DIR_BIN . "../data/'))
    for folder in pathlib.Path(src, INSTALLERS).iterdir():
        if folder.name not in PORTED:
            shutil.rmtree(folder)
        elif (folder / ".htaccess").is_file():
            SHARED[f"{INSTALLERS}/{folder.name}/.htaccess"] = (folder / ".htaccess").read_text()


def command(args):
    program = PROGRAMS[args[0]]
    return ["-d", f"auto_prepend_file={HERE}/prepend.php", f"{SRC}/bin/{program}", *args[1:]]


@contextlib.contextmanager
def around(root):
    """The server of the new site. It answers the first requests of the file `redirects` with 302."""

    class Site(http.server.BaseHTTPRequestHandler):
        def answer(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
            names = sorted(name for name in self.headers if name != "Content-Length")
            with open(root / "calls", "a", encoding="utf-8") as log:
                log.write(f"{self.command} {self.path}\n")
                log.writelines(f"  {name}: {self.headers[name]}\n" for name in names)
                log.write(f"  [{body}]\n")
            left = root / "redirects"
            count = int(left.read_text()) if left.exists() else 0
            if count:
                left.write_text(str(count - 1))
                self.send_response(302)
                self.send_header("Location", f"/next{count}")
            else:
                self.send_response(200)
            self.send_header("Content-Length", "0")
            self.end_headers()

        do_GET = do_POST = answer

        def log_message(self, *_):
            pass

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Site) as server:
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        try:
            yield {"ARC_ROOT": str(root), "ARC_PORT": str(server.server_port)}
        finally:
            server.shutdown()


def tree(config=None, php=("7.4", "8.2", "8.3", "8.4", "8.5"), domain=None, hosts=None, user=None, **files):
    """The server of a case: the answers of the commands, a user and an empty site."""
    config = {"WEB_SYSTEM": "nginx", "WEB_BACKEND": "php-fpm"} if config is None else config
    domain = {"IP": "192.0.2.10", "SSL": "no", **(domain or {})}
    hosts = [{"HOST": "localhost", "TYPE": "mysql"}] if hosts is None else hosts
    user = {"DATABASES": "10", "U_DATABASES": "2", **(user or {})}
    answers = {
        "v-list-sys-config": {"config": config},
        "v-list-sys-php": list(php),
        "v-list-web-domain": {"example.com": domain},
        "v-list-database-hosts": hosts,
        "v-list-user": {"alice": user},
    }
    return {
        **{f"answers/{name}": json.dumps(value) for name, value in answers.items()},
        "etc/passwd": "root:x:0:0:root:/root:/bin/bash\nalice:x:1001:1001::{dir}/home/alice:/bin/bash\n",
        "data/users/alice": {"dir": True},
        "data/ips/192.0.2.10": "OWNER='admin'\nNAT=''\n",
        "web-app/storage/app/files/uploads": {"dir": True},
        f"{ROOT}/index.html": "<h1>example.com</h1>\n",
        f"{ROOT}/robots.txt": "User-agent: *\n",
        **files,
    }


def app_cases():
    for args in ([], ["json"], ["shell"], ["plain"], ["csv"], [""]):
        yield {"name": f"apps {args}", "args": ["apps", *args], "files": tree()}
    for php in ((), ("8.3",), ("8.5", "8.4", "5.6"), ("7.4",)):
        yield {"name": f"apps with PHP {php}", "args": ["apps", "json"], "files": tree(php=php)}
    yield {"name": "apps without a configuration", "args": ["apps"], "files": tree(fail="v-list-sys-config\n")}
    yield {
        "name": "apps without PHP versions", "args": ["apps"], "files": tree(fail="v-list-sys-php\n"),
        "differs": {"stderr": "PHP hides the exception"},
    }


def option_cases():
    alice = ["options", "alice", "example.com"]
    for app in PORTED:
        yield {"name": f"options of {app} json", "args": [*alice, app, "json"], "files": tree()}
        yield {"name": f"options of {app}", "args": [*alice, app], "files": tree()}
        yield {"name": f"options of {app} with one PHP", "args": [*alice, app, "json"], "files": tree(php=("8.3",))}
        yield {"name": f"options of {app} without PHP", "args": [*alice, app], "files": tree(php=("5.6",))}
    for args in ([], ["alice"], ["alice", "example.com"], ["alice", "example.com", ""]):
        yield {"name": f"options usage {args}", "args": ["options", *args], "files": tree()}
    for user in ("bob", "", "-alice", "../users/alice", "a" * 33, "alice/", "al ice"):
        yield {"name": f"options of user {user!r}", "args": ["options", user, "example.com", "Laravel"], "files": tree()}
    for domain in ("other.example", "", ".example.com", "a..b", "a/b", "ex ample", "a" * 253, "a" * 254, "\u00e9.example", "EXAMPLE.com"):
        yield {"name": f"options of domain {domain[:20]!r} {len(domain)}", "args": ["options", "alice", domain, "Laravel"], "files": tree()}
    for app in ("laravel", "None", "../Laravel", "Laravel/", "1Laravel", "System"):
        yield {"name": f"options of application {app!r}", "args": [*alice, app], "files": tree()}
    yield {"name": "options in another format", "args": [*alice, "WordPress", "csv"], "files": tree()}
    taken = tree(**{f"{ROOT}/index.php": "<?php\n"})
    yield {"name": "options of a site with files", "args": [*alice, "WordPress"], "files": taken}
    yield {"name": "options of a site with a hidden file", "args": [*alice, "WordPress"], "files": tree(**{f"{ROOT}/.env": "A=1\n"})}
    hosts = [{"HOST": "pg.example", "TYPE": "pgsql"}, {"HOST": "db1.example", "TYPE": "mysql"}, {"HOST": "db2.example", "TYPE": "mysql"}]
    yield {"name": "options with three database hosts", "args": [*alice, "WordPress", "json"], "files": tree(hosts=hosts)}
    yield {"name": "options without a database host", "args": [*alice, "WordPress", "json"], "files": tree(hosts=[])}
    hidden = {"stderr": "PHP hides the exception"}
    yield {"name": "options when the hosts are not listed", "args": [*alice, "WordPress"], "files": tree(fail="v-list-database-hosts\n"), "differs": hidden}
    yield {"name": "options when the files are not listed", "args": [*alice, "WordPress"], "files": tree(fail="v-run-cli-cmd ls\n"), "differs": hidden}
    gone = {name: file for name, file in tree().items() if not name.startswith("home/")}
    yield {"name": "options without the folder of the site", "args": [*alice, "WordPress"], "files": gone, "differs": hidden}


def cases():
    yield from app_cases()
    yield from option_cases()
