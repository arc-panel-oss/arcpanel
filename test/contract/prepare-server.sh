#!/bin/bash
# Prepares a fresh test server for the contract suite (never production): the same accounts,
# packages and settings before a recording and before a replay (E55 spec §8), so that both runs
# start from the same state. It is the demo data of the UI reviews as well:
#   demoadmin     administrator (role admin) with admin.demo.test
#   demoreseller  reseller on the package demo-reseller, with its customer democustomer
#   demouser      plain user on the package default
# Each user gets web domains, a database, a mail domain with a mailbox, a DNS zone, a cron
# job, a backup and Doctor results; demouser also gets a Git Deploy domain (push mode, two
# releases), a failed job, alert rules and a Slack-type channel whose webhook is a local stub
# (http://127.0.0.1:39950/). The server scope gets a stub channel and a low disk.usage warning so
# the alert history is not empty. Nothing here needs the PHP of the panel.
# Passwords: one generated password per account in /root/arcpanel-test-<user>-pass (600),
# never printed. A copy is written to LOGINS_DIR when given, for run.sh and Playwright.
#
# --fresh first deletes the demo accounts and all that earlier runs left: their jobs, alerts, audit
# events, notifications and logs. A recording and a replay start with it. It refuses a server
# without the demo accounts' password files.
#
# Usage (as root): bash prepare-server.sh [--fresh] [LOGINS_DIR]
# Environment: NODE (node or /opt/node/bin/node). Log: /root/setup-08-demo.log (no passwords)
set -uo pipefail
umask 022
FRESH=no
if [ "${1:-}" = '--fresh' ]; then
	FRESH=yes
	shift
fi
LOGINS_DIR="${1:-}"
ARCPANEL=/usr/local/arcpanel
B="$ARCPANEL/bin"
LOG=/root/setup-08-demo.log
STUB_PORT=39950
NODE="${NODE:-$(command -v node || echo /opt/node/bin/node)}"
exec > "$LOG" 2>&1
echo "== seed $(date -Is)"

step() {
	# step DESCRIPTION COMMAND... : run, print OK/FAIL with the exit code, never the arguments
	local what="$1"
	shift
	if "$@" > /dev/null 2>&1; then
		echo "OK   $what"
	else
		echo "FAIL $what (exit $?)"
	fi
}

pass_of() {
	local f="/root/arcpanel-test-$1-pass"
	if [ ! -s "$f" ]; then
		(umask 077 && printf '%sAa1' "$(head -c 64 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 16)" > "$f")
	fi
	tr -d '\r\n' < "$f"
}

secret_file() {
	local f
	f=$(mktemp)
	chmod 600 "$f"
	printf '%s\n' "$1" > "$f"
	echo "$f"
}

domain_ip() {
	local ip nat
	ip=$("$B/v-list-web-domain" "$1" "$2" json | jq -r '.[].IP')
	nat=$(grep -oP "^NAT='\K[^']*" "$ARCPANEL/data/ips/$ip" 2> /dev/null || true)
	echo "${nat:-$ip}"
}

wait_job() {
	local i status=''
	for i in $(seq 1 240); do
		status=$("$B/v-list-job" "$1" 0 json 2> /dev/null | jq -r .STATUS)
		case "$status" in
			succeeded | failed | cancelled) break ;;
		esac
		sleep 0.5
	done
	echo "$status"
}

# --- what earlier runs left -------------------------------------------------
# Audit events of the day before yesterday (UTC), as arcpanel-tool chains them: more than a page of
# them, by each demo account, from the panel and from the API, some refused
PAST_AUDIT='
	const { createHash } = require("node:crypto");
	const { writeFileSync } = require("node:fs");
	const [dir] = process.argv.slice(1);
	const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
	const users = [["demoadmin", "admin"], ["demoreseller", "reseller"], ["democustomer", "user"], ["demouser", "user"]];
	const actions = ["auth.login", "web.update", "db.create", "cron.delete", "dns.record.create"];
	let prev = "0".repeat(64);
	let text = "";
	const count = 240;
	for (let n = 0; n < count; n++) {
		const [user, role] = users[n % 4];
		const action = actions[n % 5];
		const api = n % 7 === 3;
		const denied = n % 11 === 5;
		const body = JSON.stringify({
			v: 1,
			id: `01KDEM0${String(n).padStart(19, "0")}`,
			ts: new Date(Date.parse(`${day}T01:00:00Z`) + n * 60000).toISOString(),
			request_id: `demo-${n}`,
			channel: api ? "api_v2" : "web",
			actor: { user, role, ip: "203.0.113.7", key: null, ua: "0123456789abcdef" },
			effective_user: user,
			action,
			object: action === "auth.login" ? null : { type: "web_domain", user, name: `${user}.demo.test` },
			result: denied ? "denied" : "ok",
			status: denied ? 403 : 302,
			fields: action === "web.update" ? ["version", "profile"] : [],
		});
		const hash = createHash("sha256").update(`${prev}\n${body}`).digest("hex");
		text += `${body.slice(0, -1)},"prev":"${prev}","hash":"${hash}"}\n`;
		prev = hash;
	}
	const mode = { mode: 0o600 };
	writeFileSync(`${dir}/${day}.jsonl`, text, mode);
	const quote = String.fromCharCode(39);
	const value = (name, of) => `${name}=${quote}${of}${quote}`;
	const anchor = [value("LAST_HASH", prev), value("COUNT", count), value("SEALED", "yes")];
	writeFileSync(`${dir}/${day}.anchor`, `${anchor.join(" ")}\n`, mode);
'
clean() {
	local root_user file
	if [ ! -s /root/arcpanel-test-demoadmin-pass ]; then
		echo "FAIL --fresh: this server never had the demo accounts"
		echo "SEED_EXIT=1"
		exit 1
	fi
	for file in ctr2fa ctrnote democustomer demoreseller demouser demoadmin; do
		"$B/v-list-user" "$file" > /dev/null 2>&1 && step "delete $file" "$B/v-delete-user" "$file"
	done
	"$B/v-list-user-package" demo-reseller > /dev/null 2>&1 && step "delete demo-reseller" "$B/v-delete-user-package" demo-reseller
	rm -f /backup/demo*.tar /backup/ctr*.tar
	root_user=$("$B/v-list-sys-config" json | jq -er '.config.ROOT_USER')
	# The archives of the nightly job below
	"$B/v-list-user-backups" "$root_user" json | jq -r 'keys[]' | while read -r file; do
		"$B/v-delete-user-backup" "$root_user" "$file"
	done
	rm -rf "${ARCPANEL:?}"/data/jobs/[0-9]* "$ARCPANEL"/data/audit/* "$ARCPANEL"/data/doctor/*
	rm -rf "${ARCPANEL:?}"/data/backup/{jobs,runs}/* "$ARCPANEL/data/users/$root_user"/backup-runs.*
	rm -rf "$ARCPANEL"/data/alerts/{history,outbox,state.conf,events.log,events.offset,last-run.conf,channels.conf,rules.conf}
	rm -rf "$ARCPANEL/data/users/$root_user"/{alerts,malware}
	for file in "$ARCPANEL"/data/users/"$root_user"/{notifications.conf,history.log,auth.log} \
		"$ARCPANEL"/log/{activity,alerts,auth,backup,error,system}.log; do
		[ ! -f "$file" ] || : > "$file"
	done
	# The day an address and the local destination were added is that of the installation
	sed -i -E "s/^DATE=.*/DATE='2026-01-01'/; s/^TIME=.*/TIME='00:00:00'/" "$ARCPANEL"/data/ips/*
	sed -i -E "s/^(CREATED|UPDATED)=.*/\1='2026-01-01 00:00:00'/" "$ARCPANEL"/data/backup/destinations/local.conf
	"$NODE" --no-warnings -e '
		const { DatabaseSync } = require("node:sqlite");
		const db = new DatabaseSync(process.argv[1]);
		db.exec("PRAGMA busy_timeout = 5000");
		const known = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?");
		for (const table of ["jobs_log", "alerts_history", "panel_sessions"]) {
			if (known.get(table)) db.exec(`DELETE FROM ${table}`);
		}
	' "$ARCPANEL/data/arcpanel/arcpanel.sqlite"
	"$NODE" -e "$PAST_AUDIT" "$ARCPANEL/data/audit" && echo "OK   past audit events"
	echo "OK   clean"
}
[ "$FRESH" = no ] || clean

# --- packages -------------------------------------------------------------
if ! "$B/v-list-user-package" demo-reseller > /dev/null 2>&1; then
	step "package demo-reseller" "$B/v-copy-user-package" default demo-reseller
fi
step "tenancy USERS" "$B/v-change-package-tenancy" demo-reseller USERS 10
step "tenancy RESELLER_PACKAGES" "$B/v-change-package-tenancy" demo-reseller RESELLER_PACKAGES default
step "tenancy PORTS" "$B/v-change-package-tenancy" demo-reseller PORTS 30

# --- users ----------------------------------------------------------------
add_user() {
	local user="$1" package="$2" name="$3" f
	if ! "$B/v-list-user" "$user" > /dev/null 2>&1; then
		step "user $user" "$B/v-add-user" "$user" "$(pass_of "$user")" "$user@demo.test" "$package" "$name"
	fi
	f=$(secret_file "$(pass_of "$user")")
	step "password $user" "$B/v-change-user-password" "$user" "$f"
	rm -f "$f"
}
add_user demoadmin default 'Demo Admin'
add_user demoreseller demo-reseller 'Demo Reseller'
add_user democustomer default 'Demo Customer'
add_user demouser default 'Demo User'
step "role demoadmin" "$B/v-change-user-role" demoadmin admin
step "role demoreseller" "$B/v-change-user-role" demoreseller reseller
step "owner democustomer" "$B/v-change-user-owner" democustomer demoreseller

# --- hosting objects ------------------------------------------------------
hosting() {
	local user="$1" site="$2" extra="$3" f ip
	"$B/v-list-web-domain" "$user" "$site" > /dev/null 2>&1 || step "$user web $site" "$B/v-add-web-domain" "$user" "$site" '' yes "www.$site"
	"$B/v-list-web-domain" "$user" "$extra" > /dev/null 2>&1 || step "$user web $extra" "$B/v-add-web-domain" "$user" "$extra"
	if ! "$B/v-list-database" "$user" "${user}_app" > /dev/null 2>&1; then
		f=$(secret_file "$(pass_of "$user")-db")
		step "$user database app" "$B/v-add-database" "$user" app app "$f"
		rm -f "$f"
	fi
	if [ -z "$("$B/v-list-cron-jobs" "$user" plain)" ]; then
		step "$user cron" "$B/v-add-cron-job" "$user" 15 3 '*' '*' '*' "php /home/$user/web/$site/public_html/index.php > /dev/null"
	fi
	ip=$(domain_ip "$user" "$site")
	"$B/v-list-dns-domain" "$user" "$site" > /dev/null 2>&1 || step "$user dns $site" "$B/v-add-dns-domain" "$user" "$site" "$ip"
	if ! "$B/v-list-mail-domain" "$user" "$site" > /dev/null 2>&1; then
		step "$user mail $site" "$B/v-add-mail-domain" "$user" "$site"
		f=$(secret_file "$(pass_of "$user")-mail")
		step "$user mailbox info@$site" "$B/v-add-mail-account" "$user" "$site" info "$f"
		rm -f "$f"
	fi
}
hosting demoadmin admin.demo.test status.demo.test
hosting demoreseller reseller.demo.test agency.demo.test
hosting democustomer customer.demo.test landing.demo.test
hosting demouser shop.demo.test blog.demo.test

# A self-signed certificate on demouser's shop (Doctor reports the missing www. alias)
dir=$(mktemp -d)
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=shop.demo.test" -addext "subjectAltName=DNS:shop.demo.test" \
	-keyout "$dir/shop.demo.test.key" -out "$dir/shop.demo.test.crt" > /dev/null 2>&1
step "demouser ssl shop.demo.test" "$B/v-add-web-domain-ssl" demouser shop.demo.test "$dir"
rm -rf "$dir"

# --- Git Deploy (push mode, two releases) ----------------------------------
deploy=deploy.demo.test
if ! "$B/v-list-web-domain" demouser "$deploy" > /dev/null 2>&1; then
	step "demouser web $deploy" "$B/v-add-web-domain" demouser "$deploy"
	step "deploy on" "$B/v-add-web-domain-deploy" demouser "$deploy" push
	step "deploy publisher" "$B/v-add-web-domain-deploy-publisher" demouser "$deploy" \
		https://token.actions.githubusercontent.com demo/site refs/heads/main
	dir=$(mktemp -d)
	for n in one two; do
		echo "<h1>Demo release $n</h1>" > "$dir/index.html"
		tar -czf "$dir/$n.tar.gz" -C "$dir" index.html
		task=$("$B/v-schedule-web-domain-deploy" demouser "$deploy" --artifact "$dir/$n.tar.gz" 2> /dev/null)
		echo "deploy release $n: $(wait_job "$task")"
		sleep 1
	done
	rm -rf "$dir"
fi

# --- backups and jobs -----------------------------------------------------
for user in demoadmin demoreseller democustomer demouser; do
	if [ -z "$("$B/v-list-user-backups" "$user" plain 2> /dev/null)" ]; then
		id=$("$B/v-schedule-user-backup" "$user" json 2> /dev/null | jq -r .ID)
		echo "backup $user job: $(wait_job "$id")"
	fi
done
# The nightly job of a new server, with one finished run. That run leaves the demo accounts out, so
# each keeps the one archive made above.
if [ "$("$B/v-list-backup-jobs" json | jq length)" -eq 0 ]; then
	nightly=('Nightly archives' archive all daily:05:10 local)
	step "backup job" "$B/v-add-backup-job" "${nightly[@]}" demoadmin,demoreseller,democustomer,demouser
	id=$("$B/v-list-backup-jobs" json | jq -r 'keys[0]')
	step "backup job run" "$B/v-run-backup-job" "$id"
	step "backup job for all" "$B/v-change-backup-job" "$id" "${nightly[@]}"
fi
# A failed job (an archive that does not exist) so the Jobs page shows a failure
id=$("$B/v-schedule-user-backup-download" demouser demo-missing-archive.tar json 2> /dev/null | jq -r .ID)
echo "failed download job: $(wait_job "$id")"

# A succeeded and a failed job of the server itself; the failed one is a record like it
if [ -z "$("$B/v-list-jobs" all json | jq -r '.[] | select(.USER == "system" and .STATUS == "failed") | .ID')" ]; then
	id=$("$B/v-run-sys-doctor" system '' cli 2> /dev/null)
	echo "server job: $(wait_job "$id")"
	copy=$((id + 1))
	jobs="$ARCPANEL/data/jobs"
	# The job reads the live server, where a slow check is skipped and changes the score
	[ ! -f "$jobs/$id.log" ] || echo 'server: score 82 (0 failed, 5 warnings)' > "$jobs/$id.log"
	sed -E "s/^ID='$id'/ID='$copy'/; s/ STATUS='[a-z]*'/ STATUS='failed'/; s/ EXIT='[0-9]*'/ EXIT='1'/" \
		"$jobs/$id.conf" > "$jobs/$copy.conf"
	chmod --reference="$jobs/$id.conf" "$jobs/$copy.conf"
	[ ! -f "$jobs/$id.log" ] || cp -p "$jobs/$id.log" "$jobs/$copy.log"
	echo "failed server job: $("$B/v-list-job" "$copy" 0 json | jq -r .STATUS)"
fi

# --- alerts -----------------------------------------------------------------
stub=/root/demo-alerts-stub
mkdir -p "$stub"
cat > "$stub/server.mjs" << 'JS'
import { createServer } from 'node:http';
createServer((request, response) => {
	request.resume();
	request.on('end', () => response.end('ok'));
}).listen(Number(process.argv[2]), '127.0.0.1');
JS
cat > /etc/systemd/system/demo-alerts-stub.service << UNIT
[Unit]
Description=Demo webhook stub for ArcPanel alert channels (test server only)
After=network.target

[Service]
WorkingDirectory=$stub
ExecStart=$NODE server.mjs $STUB_PORT
Restart=always

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
step "stub service" systemctl enable demo-alerts-stub
step "stub service runs" systemctl restart demo-alerts-stub

channel() {
	local scope="$1" name="$2" f id
	id=$("$B/v-list-alert-channels" "$scope" json 2> /dev/null | jq -r --arg n "$name" 'to_entries[] | select(.value.NAME == $n) | .key' | head -1)
	if [ -z "$id" ]; then
		f=$(secret_file "http://127.0.0.1:$STUB_PORT/hook")
		id=$("$B/v-add-alert-channel" "$scope" "$name" slack '' "$f" 2> /dev/null)
		rm -f "$f"
	fi
	echo "$id"
}
uch=$(channel demouser 'Team chat (demo stub)')
echo "demouser channel: ${uch:+set}"
# The 30-day certificate of shop.demo.test is below 45 days: one open warning
step "demouser ssl.expiring" "$B/v-change-alert-rule" demouser ssl.expiring yes 45 7 0 '' 1440 "$uch"
step "demouser quota.disk" "$B/v-change-alert-rule" demouser quota.disk yes 70 '' 0 '' 1440 "$uch"
sch=$(channel system 'Ops room (demo stub)')
echo "system channel: ${sch:+set}"
# One mount point: which others there are depends on the server
step "system disk.usage" "$B/v-change-alert-rule" system disk.usage yes 1 99 0 '' 1440 "$sch" /
step "check alerts" "$B/v-check-sys-alerts"

# --- Doctor -----------------------------------------------------------------
# TEST-NET resolver: no Doctor run asks the internet about the demo names
step "doctor resolver" "$B/v-change-sys-config-value" DOCTOR_RESOLVER 192.0.2.1
# The pending updates, the memory and the file systems of a server without a finding
found=/root/demo-doctor
mkdir -p "$found"
: > "$found/apt-upgrade"
printf 'MemTotal: 8388608 kB\nSwapTotal: 2097152 kB\n' > "$found/meminfo"
printf 'Filesystem Inodes IUsed IFree IUse%% Mounted on\n/dev/sda1 1000000 100000 900000 10%% /\n' > "$found/dfi"
step "doctor system" env DOCTOR_FIXTURES="$found" "$B/v-run-sys-doctor" system '' cli now
step "doctor demouser shop" "$B/v-run-sys-doctor" demouser shop.demo.test cli now
step "doctor democustomer" "$B/v-run-sys-doctor" democustomer customer.demo.test cli now
step "doctor demoreseller" "$B/v-run-sys-doctor" demoreseller reseller.demo.test cli now

# --- logins for Playwright ---------------------------------------------------
if [ -n "$LOGINS_DIR" ]; then
	for user in demoadmin demoreseller demouser democustomer; do
		(umask 077 && pass_of "$user" > "$LOGINS_DIR/$user.pass")
	done
	echo "pass files written for 4 users"
fi
for user in demoadmin demoreseller democustomer demouser; do
	printf '%-13s role=%-9s owner=%s\n' "$user" \
		"$(grep -oP "^ROLE='\K[^']*" "$ARCPANEL/data/users/$user/user.conf" 2> /dev/null)" \
		"$(grep -oP "^OWNER='\K[^']*" "$ARCPANEL/data/users/$user/user.conf" 2> /dev/null)"
done
echo "== done $(date -Is)"
echo "SEED_EXIT=0"
