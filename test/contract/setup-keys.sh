#!/bin/bash
# Access keys of the contract suite (E49 spec §7) on the WSL test server arcpanel-test: one
# v2-read key per demo account, written as LOGINS_DIR/<user>.key (ID:SECRET, mode 600). The
# administrator also gets an unrestricted permission set for P0, limited to loopback. Keys of
# an earlier run (comment "contract") are deleted first. Both apps read the same keys, because
# both check them with the same v-* commands.
#
# Usage (as root): bash setup-keys.sh LOGINS_DIR [USER...]
set -euo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
BIN="$ARCPANEL/bin"
ROOT_USER="$("$BIN/v-list-sys-config" json | jq -er '.config.ROOT_USER')"
DIR="${1:?usage: setup-keys.sh LOGINS_DIR [USER...]}"
shift
USERS=("$@")
[ "${#USERS[@]}" -gt 0 ] || USERS=(demoadmin demoreseller demouser)

umask 077
mkdir -p "$DIR"
for user in "${USERS[@]}"; do
	"$BIN/v-list-access-keys" "$user" json \
		| jq -r '.[] | select(.COMMENT == "contract" or .COMMENT == "contract-full") | .ACCESS_KEY_ID' \
		| while read -r id; do
			"$BIN/v-delete-access-key" "$id"
		done
	"$BIN/v-add-access-key" "$user" v2-read contract '' '' json \
		| jq -r '"\(.ACCESS_KEY_ID):\(.SECRET_ACCESS_KEY)"' > "$DIR/$user.key"
	echo "$user: key written"
done
"$BIN/v-list-access-keys" "$ROOT_USER" json \
	| jq -r '.[] | select(.COMMENT == "contract-full") | .ACCESS_KEY_ID' \
	| while read -r id; do
		"$BIN/v-delete-access-key" "$id"
	done
"$BIN/v-add-access-key" "$ROOT_USER" '' contract-full 127.0.0.1,::1 '' json \
	| jq -r '"\(.ACCESS_KEY_ID):\(.SECRET_ACCESS_KEY)"' > "$DIR/root-full.key"
