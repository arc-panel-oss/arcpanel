#!/bin/bash
# Access keys of the contract suite (E49 spec §7, E51 spec §8.2) on the WSL test server
# arcpanel-test, written under LOGINS_DIR as ID:SECRET (mode 600). Both apps read the same keys,
# because both check them with the same v-* commands.
#
#   <user>.key                 one v2-read key per demo account
#   root-full.key              an unrestricted key of the administrator for P0, loopback only
#   pool/<user>.<kind>.<n>.key the key pool: each test of a write suite takes keys of its own, so
#                              no test comes near the limit of 60 requests a minute and key and
#                              X-RateLimit-Remaining stays the same on both apps. Kinds:
#                                write  v2-write, loopback only
#                                read   v2-read
#                                area   the single area set v2-$CONTRACT_POOL_AREA (cron by
#                                       default), loopback only: refusals of a plan
#
# Keys of an earlier run (comments contract, contract-full and contract-pool) are deleted first.
# CONTRACT_POOL_SIZE (default 20) keys are made per account for write and read, and
# CONTRACT_POOL_AREA_SIZE (default 4) for area.
#
# Usage (as root): bash setup-keys.sh LOGINS_DIR [USER...]
#                  bash setup-keys.sh LOGINS_DIR --remove [USER...]
set -euo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
BIN="$ARCPANEL/bin"
ROOT_USER="$("$BIN/v-list-sys-config" json | jq -er '.config.ROOT_USER')"
DIR="${1:?usage: setup-keys.sh LOGINS_DIR [--remove] [USER...]}"
shift
REMOVE=no
if [ "${1:-}" = "--remove" ]; then
	REMOVE=yes
	shift
fi
USERS=("$@")
[ "${#USERS[@]}" -gt 0 ] || USERS=(demoadmin demoreseller demouser)
POOL_SIZE="${CONTRACT_POOL_SIZE:-20}"
AREA_SIZE="${CONTRACT_POOL_AREA_SIZE:-4}"
AREA="${CONTRACT_POOL_AREA:-cron}"
LOOPBACK=127.0.0.1,::1

# Deletes the keys of USER whose comment is one of the others arguments.
delete_keys() {
	local user="$1"
	shift
	local comments
	comments="$(printf '%s\n' "$@" | jq -R . | jq -s .)"
	"$BIN/v-list-access-keys" "$user" json \
		| jq -r --argjson comments "$comments" \
			'.[] | select(.COMMENT as $c | $comments | index($c)) | .ACCESS_KEY_ID' \
		| while read -r id; do
			"$BIN/v-delete-access-key" "$id"
		done
}

# Writes a new key of USER with PERMISSIONS, COMMENT and ALLOWED_IPS to FILE.
add_key() {
	"$BIN/v-add-access-key" "$1" "$2" "$3" "$4" '' json \
		| jq -r '"\(.ACCESS_KEY_ID):\(.SECRET_ACCESS_KEY)"' > "$5"
}

umask 077
mkdir -p "$DIR"
for user in "${USERS[@]}"; do
	delete_keys "$user" contract contract-pool
done
delete_keys "$ROOT_USER" contract-full
rm -rf "$DIR/pool"
rm -f "$DIR/root-full.key"
for user in "${USERS[@]}"; do
	rm -f "$DIR/$user.key"
done
if [ "$REMOVE" = yes ]; then
	echo "contract keys removed"
	exit 0
fi

mkdir -p "$DIR/pool"
for user in "${USERS[@]}"; do
	add_key "$user" v2-read contract '' "$DIR/$user.key"
	for n in $(seq 1 "$POOL_SIZE"); do
		add_key "$user" v2-write contract-pool "$LOOPBACK" "$DIR/pool/$user.write.$n.key"
		add_key "$user" v2-read contract-pool '' "$DIR/pool/$user.read.$n.key"
	done
	for n in $(seq 1 "$AREA_SIZE"); do
		add_key "$user" "v2-$AREA" contract-pool "$LOOPBACK" "$DIR/pool/$user.area.$n.key"
	done
	echo "$user: keys written"
done
add_key "$ROOT_USER" '' contract-full "$LOOPBACK" "$DIR/root-full.key"
