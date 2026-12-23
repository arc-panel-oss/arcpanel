"""func/sys-list.php: the objects of one kind of every user."""

COMMAND = ["{php}", "{src}/func/sys-list.php"]
TOOL = ["sys-list"]
T = 1790000000


def user(name, role="user", owner=None, mtime=T, **files):
    out = {f"users/{name}/user.conf": f"NAME='{name}'\nROLE='{role}'\n"}
    if owner:
        out[f"users/{name}/tenancy.conf"] = f"OWNER='{owner}'\n"
    for file, text in files.items():
        out[f"users/{name}/{file.replace('_', '-')}.conf"] = {"text": text, "mtime": mtime}
    out[f"users/{name}"] = {"dir": True, "mtime": mtime}
    return out


WEB = (
    "DOMAIN='b.example.com' IP='192.0.2.1' ALIAS='www.b.example.com' SSL='yes' TPL='default' UNKNOWN='x'\n"
    "DOMAIN='a.example.com' CUSTOM_DOCROOT='/home/alice/web/a.example.com/public' SUSPENDED='no'\n"
    "\n"
    "IP='192.0.2.9'\n"
    "DOMAIN='b.example.com' IP='192.0.2.2' NOTE='tab'\tU_DISK='5'\n"
)
CRON = (
    "JOB='10' MIN='0' CMD='echo %quote%hi%quote% / \"x\" \\'\n"
    "JOB='2' MIN='*/5' CMD='caf\u00e9 \u2028 \U0001f600'\n"
)
TREE = {
    **user("alice", web=WEB, cron=CRON, db="DB='alice_app' DBUSER='alice_app' TYPE='mysql'\n",
           backup="BACKUP='alice.2026-01-02.tar' SIZE='3'\nBACKUP='alice.2026-01-01.tar' SIZE='4'\n",
           backup_runs="ID='1700000001' STATUS='done'\nID='1700000002' STATUS='failed' ERROR='a/b'\n",
           nodeapps="DOMAIN='a.example.com' NAME='app' PORT='3000'\n",
           buckets="BUCKET='media' QUOTA='5G' OBJECTS='7'\n"),
    **user("rita", role="reseller", web="DOMAIN='rita.example.com'\n", mtime=T + 100),
    **user("carl", owner="rita", web="DOMAIN='carl.example.com'\n", mtime=T + 200),
    **user("7", owner="rita", mtime=T + 300),
    **user("admin", role="admin", owner="rita", mtime=T),
    "users/.hidden/user.conf": "ROLE='user'\n",
    "users/nobody/web.conf": "DOMAIN='nobody.example.com'\n",
    "users/file": "no folder\n",
}
KINDS = ["web", "db", "cron", "node", "backup", "backup-run", "bucket"]


def cases():
    base = ["{dir}/users", "/home"]
    for kind in KINDS:
        yield {"name": f"{kind} of all", "args": [kind, *base, "", ""], "files": TREE}
    for owner in ("alice", "rita", "carl", "admin"):
        yield {"name": f"web of {owner}", "args": ["web", *base, owner, ""], "files": TREE}
    for since in (T, T + 1, T + 100, T + 201, T + 301):
        yield {"name": f"web since {since}", "args": ["web", *base, "", str(since)], "files": TREE}
    yield {"name": "no users", "args": ["web", *base, "", ""], "files": {"users": {"dir": True}}}
    broken = user("bob", web=b"DOMAIN='bob.example.com' ALIAS='\xff'\n")
    yield {"name": "invalid text", "args": ["web", *base, "", ""], "files": broken}
    unused = user("bob", web=b"DOMAIN='bob.example.com' OTHER='\xff'\n")
    yield {"name": "invalid text in a key that is not listed", "args": ["web", *base, "", ""], "files": unused}
    for args in ([], ["mail", *base, "", ""], ["web", "{dir}/none", "/home"], ["web", *base, "", "x"], ["web", *base]):
        yield {"name": f"arguments {args}", "args": args, "files": {"users": {"dir": True}}}
