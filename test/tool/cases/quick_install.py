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
    b"cli": "v-quick-install-app",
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
    # This one names the folder of the commands itself, in lines the prepended file stands for
    path = pathlib.Path(src, "bin/v-quick-install-app")
    path.write_text("".join(line for line in path.read_text().splitlines(True) if not line.startswith('define("ARCPANEL_')))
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


LARAVEL_ENV = (
    "APP_NAME=Laravel\nDB_CONNECTION=sqlite\n# DB_HOST=127.0.0.1\n# DB_PORT=3306\n# DB_DATABASE=laravel\n"
    "# DB_USERNAME=root\n# DB_PASSWORD=\nMAIL_HOST=127.0.0.1\n"
)
# What a user fills in, and what the download leaves in the document root
APPS = {
    "DokuWiki": (
        {"wiki_name": "Alice's Wiki & more", "superuser": "wikiadmin", "real_name": "Alice \u00c9xample", "email": "alice@example.com", "password": "pa55 word+%~\"'"},
        {"dokuwiki-stable.tgz": "archive\n", ".htaccess.dist": "# rules\n", "install.php": "<?php\n"},
    ),
    "Laravel": ({}, {".env": {"text": LARAVEL_ENV, "mode": "0640"}, "database/database.sqlite": ""}),
    "WordPress": ({"site_name": "Alice Blog", "email": "alice@example.com", "password": "$(id) `x` \\ \u4e00"}, {}),
}
# Applications that finish over HTTP
WITH_REQUEST = ["DokuWiki", "WordPress"]
# A step that fails in each application: a command and a part of its arguments
FAILS = {
    "DokuWiki": [
        "v-delete-fs-file robots.txt", "v-delete-fs-file index.html", "v-run-cli-cmd wget", "v-extract-fs-archive", "v-delete-fs-file dokuwiki-stable.tgz",
        "v-change-web-domain-tpl", "v-change-web-domain-backend-tpl", "v-move-fs-file", "v-delete-fs-file install.php", "v-log-action", "v-list-database-hosts",
    ],
    "Laravel": [
        "v-add-user-composer", "v-run-cli-cmd create-project", "v-list-user", "v-add-database", "v-add-fs-upload", "v-open-fs-file", "v-run-cli-cmd key:generate",
        "v-run-cli-cmd migrate", "v-delete-fs-file database.sqlite", "v-list-database-hosts", "v-list-sys-config",
    ],
    "WordPress": ["v-add-user-wp-cli", "v-run-cli-cmd download", "v-run-cli-cmd config"],
}


# What the tool does in another way when a step fails
OTHERWISE = {
    "v-open-fs-file": {"stdout": "PHP says that it failed to remove a directory"},
    "v-list-database-hosts": {"stderr": "PHP hides the exception"},
    "v-delete-fs-file dokuwiki-stable.tgz": {f"{ROOT}/dokuwiki-stable.tgz": "PHP has deleted it already, as root in the home folder"},
}


def install(app, name, values=None, differs=None, given=None, **server):
    """An installation: the fields of APPS with the changes `values`, on a server with `server`."""
    fields, left = APPS[app]
    given = json.dumps({**fields, **(values or {})}) if given is None else given
    files = {f"{ROOT}/{path}": content for path, content in left.items()}
    return {
        "name": f"run {app}: {name}",
        "args": ["run", "alice", "example.com", app, "{dir}/options.json"],
        "files": tree(**{"options.json": given, **files, **server}),
        **({"differs": differs} if differs else {}),
    }


def run_cases():
    apache = {"WEB_SYSTEM": "apache2", "PROXY_SYSTEM": "nginx", "WEB_BACKEND": "php-fpm"}
    database = {"database_name": "shop", "database_user": "shopuser", "database_password": "d b'\"$pw"}
    for app in APPS:
        yield install(app, "the defaults")
        yield install(app, "Apache", config=apache)
        yield install(app, "without a PHP backend", config={"WEB_SYSTEM": "nginx"})
        yield install(app, "another PHP", {"php_version": "8.3"})
        yield install(app, "a database of its own", {**database, "database_create": True})
        yield install(app, "an existing database", {**database, "database_create": False, "database_host": "db2.example"})
        words = {"stdout": "The message is that of curl, whose words depend on its version"}
        yield install(app, "TLS", domain={"SSL": "yes"}, differs=words if app in WITH_REQUEST else None)
        for step in FAILS[app]:
            yield install(app, f"{step} fails", fail=f"{step}\n", differs=OTHERWISE.get(step))
    # The options file
    for name, given in {
        "no JSON": "{", "empty": "", "a list": '["a"]', "a list in an object": '{"0": "a"}', "a word": '"a"', "null": "null", "no fields": "{}",
        "an empty list": "[]", "invalid text": b'{"a": "\xff"}', "too large": " " * 65535 + "{}", "just not too large": " " * 65534 + "{}",
    }.items():
        yield install("Laravel", f"options file: {name}", given=given)
        yield install("DokuWiki", f"options file: {name}", given=given)
    for path in ("{dir}/none", "{dir}/data", ""):
        yield {"name": f"run with options file {path!r}", "args": ["run", "alice", "example.com", "Laravel", path], "files": tree()}
    for args in ([], ["alice"], ["bob", "example.com", "Laravel", "x"], ["alice", "a..b", "Laravel", "x"], ["alice", "example.com", "laravel", "x"], ["alice", "other.example", "Laravel", "{dir}/options.json"]):
        yield {"name": f"run {args}", "args": ["run", *args], "files": tree(**{"options.json": "{}"})}
    yield install("Laravel", "no PHP version fits", php=("7.4",))
    # The values
    for value in (7, 0, -3, 1.5, 0.1, 1.0, 1e25, 1e-7, 123456789012345678901, True, False, None, [], ["a"], {"a": 1}, "", "0", "  padded \t\n", "\u00a0x"):
        yield install("DokuWiki", f"superuser {value!r}", {"superuser": value})
    for value in (True, "true", "false", "0", 0, 1, "", False, None):
        yield install("Laravel", f"database_create {value!r}", {"database_create": value})
    yield install("Laravel", "a new database without a name", {"database_name": "", "database_user": "0", "database_password": ""})
    yield install("Laravel", "the name holds the prefix of the user", {"database_name": "alice_shop", "database_user": "alice_shop"}, differs={
        name: "PHP creates the database alice_shop and gives the application the name alice_alice_shop" for name in ("calls", f"{ROOT}/.env")
    })
    yield install("Laravel", "a field that is none", {"other": "x", "webapp_php_version": "7.4"})
    yield install("Laravel", "a PHP version that is none", {"php_version": "9.9; id"})
    for app in ("Laravel", "WordPress"):
        yield install(app, "no database left", user={"DATABASES": "2"})
    yield install("Laravel", "unlimited databases", user={"DATABASES": "unlimited"})
    # The site
    yield install("DokuWiki", "an address behind NAT", domain={"IP": "203.0.113.7"}, **{"data/ips/192.0.2.10": "NAT='203.0.113.7'\n", "data/ips/192.0.2.9": "NAT='203.0.113.77'\n"})
    yield install("DokuWiki", "an address the panel does not know", domain={"IP": "203.0.113.7"})
    for count in (1, 3, 4):
        yield install("WordPress", f"{count} redirects", redirects=str(count))
        yield install("DokuWiki", f"{count} redirects", redirects=str(count), differs={"calls": "PHP sends a Content-Type with the GET after a redirect, which has no content"})
    yield install("DokuWiki", "the download has another name", **{
        "answers/wget": '2026-01-02 URL:https://a.example/x [12/12] -> "{dir}/' + ROOT + '/dokuwiki-stable.tgz.1" [1]\n', f"{ROOT}/dokuwiki-stable.tgz.1": "archive\n",
    })
    yield install("DokuWiki", "the download is not there", **{"answers/wget": '2026-01-02 URL:https://a.example/x [12/12] -> "{dir}/gone" [1]\n'})
    without = install("Laravel", "without the upload folder")
    del without["files"]["web-app/storage/app/files/uploads"]
    yield without


def cli_cases():
    """v-quick-install-app. Its lists of applications and options end with an error in PHP."""
    notices = {"stderr": "PHP prints its warnings"}
    errors = {"stderr": "PHP prints the exception", "stdout": "The tool names the command that failed"}
    # A test of the tool compares these with the case of v-add-web-domain-app
    existing = {name: "PHP takes an empty database_create for a missing one" for name in ("stdout", "stderr", "code", "files")}

    def cli(name, app, *options, differs=None, **server):
        case = install(app, name, given="", differs=differs, **server)
        # Which lists it reads, and how often, is up to each program
        files = {**case["files"], "changes-only": ""}
        return {**case, "name": f"cli install {app}: {name}", "args": ["cli", "install", "alice", "example.com", app, *options], "files": files}

    given = {app: [f"{key}={value}" for key, value in fields.items()] for app, (fields, _) in APPS.items()}
    for app in APPS:
        yield cli("the defaults", app, *given[app], differs=notices)
        yield cli("other options", app, *given[app], "php_version=8.3", "install_directory=/", "unknown=x", differs=notices)
        yield cli("a database of its own", app, *given[app], "database_name=shop", "database_user=shopuser", "database_password=pw", differs=notices)
        yield cli("an existing database", app, *given[app], "database_create=", "database_name=shop", "database_user=shopuser", "database_password=pw", "database_host=db2.example", differs=existing if app != "DokuWiki" else notices)
        yield cli("Apache", app, *given[app], config={"WEB_SYSTEM": "apache2"}, differs=notices)
        yield cli("no options", app, differs=notices)
        yield cli("no database left", app, *given[app], user={"DATABASES": "2"}, differs=errors)
        yield cli("the templates fail", app, *given[app], fail="v-change-web-domain-tpl\n", differs=errors)
        yield cli("no PHP version fits", app, *given[app], php=("5.6",), differs={**errors, "code": "PHP ends with a fatal error"})
    yield cli("an existing database without a name", "Laravel", "database_create=", differs={"stdout": "PHP takes an empty database_create for a missing one"})
    yield cli("an existing database without a password", "Laravel", "database_create=0", "database_name=a", "database_user=b", differs={"stdout": "PHP takes an empty database_create for a missing one"})
    yield cli("an option without a value", "WordPress", *given["WordPress"], "username", differs=notices)
    yield cli("an empty option", "WordPress", *given["WordPress"], "username=", differs=notices)
    yield cli("a password with =", "DokuWiki", *given["DokuWiki"], "password=a=b", differs={**notices, "calls": "PHP cuts the value at its second ="})
    for user, domain, app in (("alice", "other.example", "Laravel"), ("alice", "example.com", "laravel"), ("bob", "example.com", "Laravel")):
        yield {"name": f"cli install {user} {domain} {app}", "args": ["cli", "install", user, domain, app], "files": tree(**{"changes-only": ""}), "differs": errors}


def cases():
    yield from cli_cases()
    yield from app_cases()
    yield from option_cases()
    yield from run_cases()
