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
import threading

HERE = pathlib.Path(__file__).resolve().parent.parent / "quick_install"
SRC = pathlib.Path(os.environ["RECORD_SRC"])
INSTALLERS = "lib/quickinstall/app/WebApp/Installers"
TOOL = ["quick-install"]
CLOCK = False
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
    """The data of the case in place of that of the panel."""
    for path in [pathlib.Path(src, "func/quickinstall.php"), *(pathlib.Path(src, "bin", name) for name in PROGRAMS.values())]:
        path.write_text(path.read_text().replace('"/usr/local/arcpanel/data/', 'ARCPANEL_DIR_BIN . "../data/'))
    # This one names the folder of the commands itself, in lines the prepended file stands for
    path = pathlib.Path(src, "bin/v-quick-install-app")
    path.write_text("".join(line for line in path.read_text().splitlines(True) if not line.startswith('define("ARCPANEL_')))
    for folder in pathlib.Path(src, INSTALLERS).iterdir():
        if (folder / ".htaccess").is_file():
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
                # The recorder knows the folder in clear text only
                log.write("  [" + body.replace(str(root).replace("/", "%2F"), str(root)) + "]\n")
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
    for app in APPS:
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
    "Castopod": ({}, {
        "Castopod%20Package%20%28zip%29": "archive\n", "castopod/index.php": "<?php\n",
        ".env.example": (
            'app.baseURL="https://YOUR_DOMAIN_NAME/"\nmedia.baseURL="https://YOUR_MEDIA_DOMAIN_NAME/"\nadmin.gateway="cp-admin"\nauth.gateway="cp-auth"\n'
            'analytics.salt="RANDOM_STRING_OF_64_CHARACTERS"\ndatabase.default.hostname="localhost"\ndatabase.default.database="castopod"\n'
            'database.default.username="root"\ndatabase.default.password="****"\ncache.handler="file"\n'
        ),
    }),
    "ClassicPress": (
        {"site_name": "Alice & Bob", "email": "alice@example.com", "password": "pa55 word"},
        {"latest.zip": "archive\n", "ClassicPress-2.0/index.php": "<?php\n", "ClassicPress-readme": "no folder\n"},
    ),
    "ConcreteCMS": ({"email": "alice@example.com", "password": "pa55 word"}, {"latest.zip": "archive\n", "concrete-cms-9.4/index.php": "<?php\n", "concrete-cms-9.5/index.php": "<?php\n"}),
    "Dolibarr": ({"password": "pa55 word"}, {"24.0.1.zip": "archive\n", "dolibarr-24.0.1/htdocs/index.php": "<?php\n", "htdocs/conf/conf.php.example": "<?php\n"}),
    "Drupal": ({"password": "pa55 word", "email": "alice@example.com"}, {}),
    "Flarum": ({"admin_email": "alice@example.com", "admin_password": "pa55 word"}, {".htaccess": {"text": "# old\n", "mode": "0600"}}),
    "Grav": ({"full_name": "Alice \u00c9xample", "password": "pa55 w\u00f6rd", "email": "alice@example.com"}, {"grav-admin-v2.0.24.zip": "archive\n", "grav-admin/index.php": "<?php\n"}),
    "Joomla": (
        {"admin_user": "Alice Example", "password": "pa55 word", "email": "alice@example.com"},
        {"Joomla_6-1-3-Stable-Full_Package.zip?format=zip": "archive\n", "htaccess.txt": "# rules\n"},
    ),
    "MediaWiki": ({"admin_password": "pa55 word"}, {"mediawiki-1.46.0.zip": "archive\n", "mediawiki-1.46.0/index.php": "<?php\n"}),
    "NamelessMC": ({}, {"nameless-deps-dist.zip": "archive\n"}),
    "Nextcloud": ({"password": "pa55 word"}, {"latest.tar.bz2": "archive\n", ".user.ini": {"text": "mbstring.func_overload=0\n", "mode": "0600"}}),
    "OpenCart": (
        {"email": "alice@example.com", "password": "pa55 word"},
        {
            "tmp-opencart/opencart-4.1.0.4.zip": "archive\n", "tmp-opencart/upload/index.php": "<?php\n", "tmp-opencart/upload/config-dist.php": "<?php\n",
            "tmp-opencart/upload/admin/config-dist.php": "<?php\n", "tmp-opencart/upload/.htaccess.txt": "# rules\n", "install/cli_install.php": "<?php\n",
        },
    ),
    "osTicket": (
        {"email": "help@example.com", "first_name": "Alice", "last_name": "Example", "admin_email": "alice@example.com", "password": "pa55 word"},
        {"osTicket-v1.18.4.zip": "archive\n", "upload/include/ost-sampleconfig.php": "<?php\n", "setup/install.php": "<?php\n"},
    ),
    "PrestaShop": (
        {"first_name": "Alice", "last_name": "Example", "email": "alice@example.com", "password": "pa55 word"},
        {
            "prestashop_edition_classic_version_9.1.5-5.0.zip?source=hestiacp": "archive\n", "prestashop.zip": "archive\n", "index.php": "<?php\n",
            "Install_PrestaShop.html": "<p>\n", "install/index_cli.php": "<?php\n",
        },
    ),
    "QloApps": (
        {"first_name": "Alice", "last_name": "Example", "email": "alice@example.com", "password": "pa55 word"},
        {"qloapps-1.7.0.zip": "archive\n", "qloapps-1.7.0/install/index_cli.php": "<?php\n"},
    ),
    "Shopware": (
        {"shop_email": "shop@example.com", "first_name": "Alice", "last_name": "Example", "email": "alice@example.com", "password": "pa55 word"},
        {".env": "APP_ENV=prod\nAPP_URL=http://127.0.0.1:8000\nDATABASE_URL=mysql://root:root@localhost/shopware\n"},
    ),
    "Symfony": ({}, {}),
    "ThirtyBees": (
        {"first_name": "Alice", "last_name": "Example", "email": "alice@example.com", "password": "pa55 word"},
        {"thirtybees-v1.7.0-php7.4.zip": "archive\n", "install/index_cli.php": "<?php\n"},
    ),
    "Vvveb": ({"vvveb_account_email": "alice@example.com", "vvveb_account_password": "pa55 word"}, {"latest.zip": "archive\n"}),
}
# Applications that finish over HTTP
WITH_REQUEST = ["ClassicPress", "DokuWiki", "Dolibarr", "Flarum", "osTicket", "WordPress"]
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
    "Castopod": ["v-copy-fs-directory", "v-add-fs-upload .htaccess", "v-move-fs-file", "v-open-fs-file", "v-add-fs-upload .env", "v-run-cli-cmd spark", "v-delete-fs-directory"],
    "ClassicPress": ["v-copy-fs-directory", "v-run-cli-cmd config", "v-run-cli-cmd disable_xml_rpc", "v-delete-fs-directory"],
    "ConcreteCMS": ["v-copy-fs-directory", "v-run-cli-cmd c5:install", "v-delete-fs-directory"],
    "Dolibarr": [
        "v-copy-fs-directory", "v-move-fs-file", "v-change-fs-file-permission 666", "v-add-fs-directory", "v-add-fs-upload", "v-change-fs-file-permission 400", "v-delete-fs-directory",
    ],
    "Drupal": ["v-run-cli-cmd create-project", "v-add-fs-upload", "v-run-cli-cmd drush/drush", "v-run-cli-cmd site-install"],
    "Flarum": ["v-run-cli-cmd create-project", "v-add-fs-upload"],
    "Grav": ["v-copy-fs-directory", "v-add-fs-upload", "v-delete-fs-directory"],
    "Joomla": ["v-move-fs-file", "v-run-cli-cmd joomla.php"],
    "MediaWiki": ["v-copy-fs-directory", "v-run-cli-cmd install.php", "v-delete-fs-directory"],
    "NamelessMC": ["v-extract-fs-archive"],
    "Nextcloud": ["v-run-cli-cmd maintenance:install", "v-run-cli-cmd config:system:set", "v-open-fs-file", "v-add-fs-upload"],
    "OpenCart": ["v-run-cli-cmd wget", "v-copy-fs-directory", "v-move-fs-file admin/config", "v-run-cli-cmd cli_install.php", "v-delete-fs-directory install", "v-delete-fs-directory tmp-opencart"],
    "osTicket": ["v-copy-fs-directory", "v-move-fs-file", "v-delete-fs-directory upload", "v-delete-fs-directory setup"],
    "PrestaShop": ["v-delete-fs-file index.php", "v-delete-fs-file Install_PrestaShop.html", "v-extract-fs-archive /prestashop.zip", "v-run-cli-cmd index_cli.php", "v-delete-fs-directory"],
    "QloApps": ["v-copy-fs-directory", "v-run-cli-cmd index_cli.php", "v-delete-fs-directory install", "v-delete-fs-directory qloapps"],
    "Shopware": ["v-add-fs-upload .htaccess", "v-open-fs-file", "v-add-fs-upload .env", "v-run-cli-cmd system:install", "v-run-cli-cmd user:create"],
    "Symfony": ["v-add-fs-upload", "v-run-cli-cmd allow-contrib", "v-run-cli-cmd webapp", "v-run-cli-cmd apache-pack"],
    "ThirtyBees": ["v-run-cli-cmd index_cli.php", "v-delete-fs-directory"],
    "Vvveb": ["v-run-cli-cmd cli.php"],
}


# What the tool does in another way when a step fails
OTHERWISE = {
    "v-open-fs-file": {"stdout": "PHP says that it failed to remove a directory"},
    "v-list-database-hosts": {"stderr": "PHP hides the exception"},
    "v-delete-fs-file dokuwiki-stable.tgz": {f"{ROOT}/dokuwiki-stable.tgz": "PHP has deleted it already, as root in the home folder"},
}


# Texts of PHP in the files of a case, `calls` included, and what the tool has in their place
FIXED_LINE = "PHP writes the characters of the line break"


def instead(app, values, https):
    """What the tool writes in another way in an installation that gets that far."""
    changes = []
    if app == "Nextcloud":
        # The stand-in logs a file without its last line feed
        changes.append(("memory_limit=512M\\r\\n>", "memory_limit=512M\r>", FIXED_LINE))
        changes.append(("memory_limit=512M\\r\\n", "memory_limit=512M\r\n", FIXED_LINE))
    if app == "MediaWiki" and values.get("database_user"):
        changes.append(("--dbuser=alice_shop]", "--dbuser=alice_shopuser]", "PHP gives MediaWiki the name of the database as its user"))
    if app == "Dolibarr":
        changes.append(("sleep 10\n", "", "A test does not wait, so the tool has nothing to log"))
    if app in ("Drupal", "Shopware") and values.get("database_password"):
        changes.append((":d b'\"$pw@", ":d%20b%27%22%24pw@", "PHP puts the password in the address as it is, where the application decodes it"))
    if app == "Grav" and values.get("full_name"):
        changes.append(('fullname: "Al "Ace" \\ B"', 'fullname: "Al \\"Ace\\" \\\\ B"', "PHP writes YAML that Grav cannot read"))
    if app == "Dolibarr" or app == "ClassicPress" and values.get("language", "en_US") != "en_US":
        port = 443 if https else 80
        changes.append(("no resolve\n", f"resolve example.com:{port}:192.0.2.10\n", "PHP pins the address of the domain in some requests only"))
    return [dict(zip(("from", "to", "why"), change)) for change in changes]


def install(app, name, values=None, differs=None, given=None, **server):
    """An installation: the fields of APPS with the changes `values`, on a server with `server`."""
    fields, left = APPS[app]
    given = json.dumps({**fields, **(values or {})}) if given is None else given
    files = {f"{ROOT}/{path}": content for path, content in left.items()}
    return {
        "name": f"run {app}: {name}",
        "args": ["run", "alice", "example.com", app, "{dir}/options.json"],
        "files": tree(**{"options.json": given, **files, **server}),
        "instead": instead(app, values or {}, server.get("domain", {}).get("SSL") == "yes"),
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
            differs = OTHERWISE.get(step)
            if app == "PrestaShop" and step in ("v-run-cli-cmd index_cli.php", "v-delete-fs-directory"):
                differs = {f"{ROOT}/prestashop.zip": "PHP has deleted it already, as root in the home folder"}
            yield install(app, f"{step} fails", fail=f"{step}\n", differs=differs)
    yield install("ClassicPress", "in German", {"language": "de_DE", "search_engine_indexing": "Discourage", "disable_XML-RPC?": "No"})
    yield install("Grav", "quotes in the name", {"full_name": 'Al "Ace" \\ B'})
    for locale in ("de-DE", "vi-VN"):
        yield install("Shopware", f"in {locale}", {"shop_locale": locale, "shop_currency": "EUR"})
    yield install("Shopware", "the language pack fails", {"shop_locale": "vi-VN"}, fail="v-run-cli-cmd translation:install\n")
    # The archive does not have the folder that the installer looks for
    for app, folder in (("ClassicPress", "ClassicPress-2.0"), ("ConcreteCMS", "concrete-cms-9")):
        case = install(app, "without its folder", differs={name: "PHP copies the folder it runs in" for name in ("stdout", "code", "files")})
        yield {**case, "files": {name: file for name, file in case["files"].items() if f"/{folder}" not in name}}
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
    for app in ("DokuWiki", "Laravel", "WordPress"):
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
