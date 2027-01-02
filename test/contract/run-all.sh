#!/bin/bash
# Records or replays every suite (E55 spec §8), as root on the test server: run.sh in groups, each
# on a server it prepares again. The groups keep a run within the key pool, give the suites that
# need a setting of their own a run of their own, and lose only one group when a suite fails. It
# takes about two hours.
#
# Usage: bash run-all.sh --record | --replay[=rust|php] [GROUP...]
# Environment: as run.sh. A group's records and log are below CONTRACT_ALL (/root/contract-all).
set -uo pipefail
HERE="${CONTRACT_DIR:-$(cd "$(dirname "$0")" && pwd)}"
export CONTRACT_DIR="$HERE" CONTRACT_POOL_SIZE="${CONTRACT_POOL_SIZE:-40}"
ALL="${CONTRACT_ALL:-/root/contract-all}"
MODE="${1:?usage: run-all.sh --record | --replay[=APP] [GROUP...]}"
shift

# `sudo` uses up the sign-ins of its account for a minute: two-factor, with the same account, is not
# in its group.
declare -A GROUPS_OF=(
	[malware]="malware-api malware-pages"
	[terminal]="terminal-shell"
	[styleguide]="styleguide"
	[api1]="account-api alerts-api api-v1 api-v2 app-processes-api backups-api cron-api databases-api deploy-endpoint dns-api docker-apps-api doctor-api files-api"
	[api2]="keys-api logs-api mail-api network-services-api node-api object-storage-api packages-api php-manager-api ports-api secret-store-api"
	[api3]="system-api tasks updates-api users-api web-domain-deploy-api web-domain-php-api web-domains-api"
	[server]="alerts-pages audit-pages auth backups-hub-pages dashboard doctor-pages firewall-pages impersonation ips-pages job-restart jobs keys-pages legacy logs-pages malware-off-pages notifications packages-pages php-pages ports-pages two-factor"
	[account]="reset secret-store-pages services-pages settings-pages shell stats-pages sudo system-packages-pages terminal-pages updates-pages users-pages"
	[hosting]="app-processes backups-pages cron databases dns docker-apps files mail mail-accounts node object-storage web-domain-tabs web-domains webmail"
)
names=("$@")
[ "${#names[@]}" -gt 0 ] || names=(malware terminal styleguide api1 api2 api3 server account hosting)

for file in "$HERE"/*.contract.js; do
	suite="$(basename "$file" .contract.js)"
	if [[ " ${GROUPS_OF[*]} " != *" $suite "* ]]; then
		echo "no group has the suite $suite" >&2
		exit 1
	fi
done

mkdir -p "$ALL"
chmod 700 "$ALL"
rc=0
for name in "${names[@]}"; do
	read -ra suites <<< "${GROUPS_OF[$name]:?no group $name}"
	start=$(date +%s)
	rm -rf "${ALL:?}/$name"
	tr -d '\r' < "$HERE/run.sh" > "$ALL/run.sh"
	CONTRACT_OUT="$ALL/$name" bash "$ALL/run.sh" "$MODE" "${suites[@]}" > "$ALL/$name.log" 2>&1
	code=$?
	[ "$code" -eq 0 ] || rc=1
	echo "$name: exit $code, $(($(date +%s) - start)) s$(grep -E '^ℹ (pass|fail)' "$ALL/$name.log" | sed 's/^ℹ/,/' | tr -d '\n')"
done
exit "$rc"
