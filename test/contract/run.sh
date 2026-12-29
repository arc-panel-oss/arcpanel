#!/bin/bash
# The dual-run contract suite (E49 spec §7) on the WSL test server arcpanel-test, as root: makes
# fresh access keys and the throw-away accounts of setup-accounts.sh, opens REST API v2 to every
# key from every address for the run (all restored afterwards), runs every *.contract.js once
# against PHP (the panel port) and once against Rust (the test listener of setup-listener.sh),
# then compares the two records.
#
# Recording and replay (E55 spec §8), one app each, for a panel without PHP to compare with:
#   --record         records PHP and writes its answers to recorded/ (CONTRACT_RECORDED)
#   --replay[=APP]   runs APP (rust, or php to prove a recording) and compares it with recorded/
#
# Usage: bash run.sh [--record | --replay[=APP]] [SUITE...]   SUITE: a suite name (auth, shell, cron, api-v2, …; the README lists them)
# CONTRACT_TWICE=yes records PHP twice instead and compares the two PHP records: it proves a new
#   suite before any Rust exists (its volatile values, its setup and teardown).
# Environment: CONTRACT_DIR (the folder of this script, when run from a CR-stripped copy),
#   PHP_PORT (8083), RUST_PORT (8093), CONTRACT_LOGINS (/root/contract-logins, the
#   LOGINS_DIR of prepare-server.sh), CONTRACT_OUT (/root/contract-out/<run>), NODE (node or
#   /opt/node/bin/node), CONTRACT_COMMIT (with --record: the arcpanel commit the panel runs).
set -uo pipefail
HERE="${CONTRACT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
export CONTRACT_DIR="$HERE"
mode=dual
apps=(php rust)
case "${1:-}" in
	--record)
		mode=record
		apps=(php)
		shift
		: "${CONTRACT_COMMIT:?CONTRACT_COMMIT names the arcpanel commit that the panel runs}"
		;;
	--replay | --replay=rust | --replay=php)
		mode=replay
		apps=("${1#--replay}")
		apps=("${apps[0]#=}")
		apps=("${apps[0]:-rust}")
		shift
		;;
	--*)
		echo "unknown option $1" >&2
		exit 1
		;;
esac
recorded="${CONTRACT_RECORDED:-$HERE/recorded}"
# compare.js and record.js read it; the suites do not
unset CONTRACT_RECORDED
PHP_PORT="${PHP_PORT:-8083}"
RUST_PORT="${RUST_PORT:-8093}"
export CONTRACT_LOGINS="${CONTRACT_LOGINS:-/root/contract-logins}"
export CONTRACT_RUN="${CONTRACT_RUN:-$(date +%s)}"
export CONTRACT_OUT="${CONTRACT_OUT:-/root/contract-out/$CONTRACT_RUN}"
export NODE="${NODE:-$(command -v node || echo /opt/node/bin/node)}"
wanted=("$@")

# Whether the suite NAME was asked for by name
wants() {
	[[ " ${wanted[*]} " == *" $1 "* ]]
}

NOT_PORTED=""

suites=()
for file in "$HERE"/*.contract.js; do
	name="$(basename "$file" .contract.js)"
	# The default run includes the production-mode responses to the style guide.
	[ "$name" != styleguide ] || wants styleguide || continue
	# A suite is written against PHP before its routes exist in Rust; until then it runs by name.
	[[ " $NOT_PORTED " != *" $name "* ]] || wants "$name" || continue
	if [ "${#wanted[@]}" -eq 0 ] || wants "$name"; then
		suites+=("$file")
	fi
done
if [ "${#wanted[@]}" -gt 0 ] && [ "${#suites[@]}" -ne "${#wanted[@]}" ]; then
	echo "not every suite exists: ${wanted[*]}" >&2
	exit 1
fi

# The passwords of the demo accounts, copied without being read when the seed wrote no copy.
(umask 077 && mkdir -p "$CONTRACT_LOGINS")
for user in demoadmin demoreseller demouser democustomer; do
	if [ ! -s "$CONTRACT_LOGINS/$user.pass" ] && [ -s "/root/arcpanel-test-$user-pass" ]; then
		install -m 600 "/root/arcpanel-test-$user-pass" "$CONTRACT_LOGINS/$user.pass"
	fi
done

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
CONF="$ARCPANEL/conf/arcpanel.conf"
old_system="$(grep '^API_SYSTEM=' "$CONF" | cut -d"'" -f2)"
old_allowed="$(grep '^API_ALLOWED_IP=' "$CONF" | cut -d"'" -f2)"
old_reset="$(grep '^POLICY_SYSTEM_PASSWORD_RESET=' "$CONF" | cut -d"'" -f2)"
old_packages="$(grep '^POLICY_RESELLER_CREATE_PACKAGES=' "$CONF" | cut -d"'" -f2)"
old_suspended="$(grep '^POLICY_USER_VIEW_SUSPENDED=' "$CONF" | cut -d"'" -f2)"
old_debug="$(grep '^DEBUG_MODE=' "$CONF" | cut -d"'" -f2)"
old_malware="$(grep '^MALWARE_SCAN=' "$CONF" | cut -d"'" -f2)"
# Both apps keep the server settings for a minute: clear PHP's cache (its rate limits with it),
# the counters of the Rust app (panel_rate_limits) and restart arcpanel-web, so a run soon
# after another starts both apps without limits.
refresh_settings() {
	if [ -x "$ARCPANEL/php/bin/php" ]; then
		runuser -u arcpanelweb -- "$ARCPANEL/php/bin/php" "$ARCPANEL/web-app/artisan" cache:clear > /dev/null
	fi
	runuser -u arcpanelweb -- "$NODE" --no-warnings -e '
		const { DatabaseSync } = require("node:sqlite");
		const db = new DatabaseSync(process.argv[1]);
		db.exec("PRAGMA busy_timeout = 5000");
		const table = "SELECT 1 FROM sqlite_master WHERE name = ?";
		if (db.prepare(table).get("panel_rate_limits")) db.exec("DELETE FROM panel_rate_limits");
	' "$ARCPANEL/data/arcpanel/arcpanel.sqlite"
	# The failed logins of REST API v1 that PHP counts in files (E51 T36).
	rm -rf "$ARCPANEL/web-app/storage/framework/api-v1"
	# The request journals of both apps (E51 T5), so getRequest finds only this run's writes.
	find "$ARCPANEL/web-app/storage/app/api-requests" /var/lib/arcpanel-web/api-requests \
		-mindepth 1 -delete 2> /dev/null || true
	if [[ " ${apps[*]} " == *" rust "* ]]; then
		systemctl restart arcpanel-web.service
	fi
}
restore() {
	tr -d '\r' < "$HERE/setup-keys.sh" | bash -s -- "$CONTRACT_LOGINS" --remove > /dev/null
	tr -d '\r' < "$HERE/setup-accounts.sh" | bash -s -- "$CONTRACT_LOGINS" --remove
	"$ARCPANEL/bin/v-change-sys-config-value" API_SYSTEM "${old_system:-0}"
	"$ARCPANEL/bin/v-change-sys-config-value" API_ALLOWED_IP "$old_allowed"
	"$ARCPANEL/bin/v-change-sys-config-value" POLICY_SYSTEM_PASSWORD_RESET "${old_reset:-no}"
	"$ARCPANEL/bin/v-change-sys-config-value" POLICY_USER_VIEW_SUSPENDED "${old_suspended:-no}"
	"$ARCPANEL/bin/v-change-sys-config-value" POLICY_RESELLER_CREATE_PACKAGES "${old_packages:-no}"
	if wants styleguide; then
		"$ARCPANEL/bin/v-change-sys-config-value" DEBUG_MODE "${old_debug:-false}"
	fi
	if wants malware-api || wants malware-pages; then
		"$ARCPANEL/bin/v-change-sys-config-value" MALWARE_SCAN "${old_malware:-no}"
	fi
	if wants terminal-shell; then
		tr -d '\r' < "$HERE/setup-terminal.sh" | bash -s -- off
	fi
	refresh_settings
}
trap restore EXIT
"$ARCPANEL/bin/v-change-sys-config-value" API_SYSTEM 2
"$ARCPANEL/bin/v-change-sys-config-value" API_ALLOWED_IP allow-all
# The password reset suite needs the pages on.
"$ARCPANEL/bin/v-change-sys-config-value" POLICY_SYSTEM_PASSWORD_RESET yes
# A suspended account may sign in and read its pages.
"$ARCPANEL/bin/v-change-sys-config-value" POLICY_USER_VIEW_SUSPENDED yes
# A reseller may create its own packages.
"$ARCPANEL/bin/v-change-sys-config-value" POLICY_RESELLER_CREATE_PACKAGES yes
if wants styleguide; then
	"$ARCPANEL/bin/v-change-sys-config-value" DEBUG_MODE true
fi
# The malware scan routes answer 404 while the plugin is off (malware-off-pages); its key alone
# turns them on.
if wants malware-api || wants malware-pages; then
	"$ARCPANEL/bin/v-change-sys-config-value" MALWARE_SCAN yes
fi
if wants terminal-shell; then
	tr -d '\r' < "$HERE/setup-terminal.sh" | bash -s -- on "$HERE/../../src/deb/web-terminal" || exit 1
fi
refresh_settings

tr -d '\r' < "$HERE/setup-accounts.sh" | bash -s -- "$CONTRACT_LOGINS" > /dev/null || exit 1
tr -d '\r' < "$HERE/setup-keys.sh" | bash -s -- "$CONTRACT_LOGINS" > /dev/null || exit 1

rc=0
for app in "${apps[@]}"; do
	port="$PHP_PORT"
	name="$app"
	if [ "$app" = rust ]; then
		if [ "${CONTRACT_TWICE:-}" = yes ]; then
			# Both PHP recordings reuse the same keys. Start the second with fresh
			# counters, just as the independent Rust app starts in a dual run.
			refresh_settings
			name=php
		else
			port="$RUST_PORT"
		fi
	fi
	echo "== $name on port $port"
	export CONTRACT_POOL="$CONTRACT_OUT/pool-$app"
	rm -rf "$CONTRACT_POOL"
	CONTRACT_APP="$name" CONTRACT_RECORD="$app" CONTRACT_BASE="https://localhost:$port" \
		"$NODE" --test --test-concurrency=1 --test-reporter=dot "${suites[@]}" || rc=1
done
case "$mode" in
	record)
		echo "== write the recordings ($recorded)"
		# A run with a failed test may have missed answers
		if [ "$rc" -eq 0 ]; then
			env -u CONTRACT_OUT CONTRACT_RAW="$CONTRACT_OUT" CONTRACT_RECORDED="$recorded" \
				CONTRACT_VERSION="$(grep '^VERSION=' "$CONF" | cut -d"'" -f2)" \
				"$NODE" "$HERE/record.js" || rc=1
		else
			echo "nothing written: a suite failed" >&2
		fi
		;;
	replay)
		echo "== compare with the recordings ($CONTRACT_OUT)"
		CONTRACT_REPLAY="${apps[0]}" CONTRACT_RECORDED="$recorded" \
			"$NODE" --test --test-reporter=spec "$HERE/compare.js" || rc=1
		;;
	*)
		echo "== compare ($CONTRACT_OUT)"
		"$NODE" --test --test-reporter=spec "$HERE/compare.js" || rc=1
		;;
esac
echo "CONTRACT_EXIT=$rc"
exit "$rc"
