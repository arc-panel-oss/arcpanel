#!/bin/bash
# The web terminal of the dual run (E53 T18) on the WSL test server arcpanel-test, for the suite
# terminal-shell: builds the terminal server of src/deb/web-terminal in a folder of its own and
# runs it as a transient unit, turns the feature on and gives the demo accounts a login shell.
# `off` puts everything back. No package and no unit file is installed.
#
# Usage (as root): bash setup-terminal.sh on SOURCE_DIR | off
set -euo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
B="$ARCPANEL/bin"
DIR=/root/contract-terminal
STATE="$DIR/state"
UNIT=contract-terminal
USERS=(demoadmin demoreseller democustomer demouser)

case "${1:-}" in
	on)
		source_dir="${2:?usage: setup-terminal.sh on SOURCE_DIR}"
		mkdir -p "$DIR"
		for file in server.js ticket.js package.json package-lock.json; do
			tr -d '\r' < "$source_dir/$file" > "$DIR/$file"
		done
		[ -d "$DIR/node_modules/node-pty" ] || (cd "$DIR" && npm ci --omit=dev --no-audit --no-fund > /dev/null)
		# A run that was killed left the state of the time before it
		if [ ! -f "$STATE" ]; then
			grep -o "^WEB_TERMINAL='[^']*'" "$ARCPANEL/conf/arcpanel.conf" | cut -d"'" -f2 > "$STATE"
			for user in "${USERS[@]}"; do
				echo "$user $(basename "$(getent passwd "$user" | cut -d: -f7)")" >> "$STATE"
			done
		fi
		"$B/v-add-sys-web-terminal-key"
		"$B/v-change-sys-config-value" WEB_TERMINAL true
		for user in "${USERS[@]}"; do
			"$B/v-change-user-shell" "$user" bash
		done
		systemctl stop "$UNIT" 2> /dev/null || true
		systemd-run --quiet --collect --unit="$UNIT" --setenv=ARCPANEL="$ARCPANEL" \
			--setenv=NODE_ENV=production --working-directory="$DIR" "$(command -v node)" server.js
		port="$(grep '^WEB_TERMINAL_PORT=' "$ARCPANEL/conf/arcpanel.conf" | cut -d"'" -f2)"
		for _ in $(seq 1 50); do
			if (exec 3<> "/dev/tcp/127.0.0.1/$port") 2> /dev/null; then
				exit 0
			fi
			sleep 0.2
		done
		echo "the terminal server does not listen on port $port" >&2
		exit 1
		;;
	off)
		systemctl stop "$UNIT" 2> /dev/null || true
		if [ -f "$STATE" ]; then
			"$B/v-change-sys-config-value" WEB_TERMINAL "$(head -1 "$STATE")"
			while read -r user shell; do
				"$B/v-change-user-shell" "$user" "$shell"
			done < <(tail -n +2 "$STATE")
			rm -f "$STATE"
		fi
		;;
	*)
		echo "usage: setup-terminal.sh on SOURCE_DIR | off" >&2
		exit 1
		;;
esac
