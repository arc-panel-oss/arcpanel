#!/bin/bash
# How arcpanel-web ends and finishes commands through the real sudo (E49 spec §5, E51 spec
# §5.1), on the WSL test server arcpanel-test, as root:
#
#   1. a command over its timeout ends with SIGTERM and leaves no root process behind;
#   2. a request that changes something runs its remaining commands after its client left;
#   3. a stop of the service waits for such a request.
#
# A second arcpanel-web runs as a transient unit on its own socket, database and command folder:
# links to the panel's commands, with a slow v-get-user-salt and recording stand-ins for the
# commands a failed sign-in runs after it. A sudoers file lets arcpanelweb run that folder for
# the length of the test. Nothing here ships in a package.
#
# Usage (as root): bash real-sudo.sh [BINARY]   default: the binary of setup-listener.sh
set -uo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
BINARY="${1:-$ARCPANEL/libexec/arcpanel-web}"
UNIT=arcpanel-web-sudotest
SOCKET="/run/$UNIT.sock"
SUDOERS=/etc/sudoers.d/arcpanel-contract-sudo
DIR="$(mktemp -d /opt/arcpanel-sudotest.XXXXXX)"
LOG="$DIR/log/commands"
failed=0

cleanup() {
	systemctl stop "$UNIT.socket" "$UNIT.service" 2> /dev/null
	systemctl reset-failed "$UNIT.service" 2> /dev/null
	rm -f "$SUDOERS" "$SOCKET"
	rm -rf "$DIR"
}
trap cleanup EXIT

ok() { echo "ok   $1"; }
bad() {
	echo "FAIL $1"
	failed=1
}

chmod 755 "$DIR"
install -d -m 755 "$DIR/bin"
install -d -m 755 "$DIR/log"
install -d -m 750 -o arcpanelweb -g arcpanelweb "$DIR/data"
install -m 755 "$BINARY" "$DIR/arcpanel-web"
for command in "$ARCPANEL"/bin/v-*; do
	ln -s "$command" "$DIR/bin/${command##*/}"
done
for name in v-log-sys-login-failure v-log-user-login v-log-action v-add-sys-audit-event v-add-user-notification; do
	rm -f "$DIR/bin/$name"
	printf '#!/bin/bash\necho "%s" >> %q\n' "$name" "$LOG" > "$DIR/bin/$name"
	chmod 755 "$DIR/bin/$name"
done
# As most commands: a bash script without a trap whose child does the work.
slow() {
	rm -f "$DIR/bin/v-get-user-salt"
	printf '#!/bin/bash\necho started >> %q\nsleep %s\necho ended >> %q\nexit 9\n' "$LOG" "$1" "$LOG" \
		> "$DIR/bin/v-get-user-salt"
	chmod 755 "$DIR/bin/v-get-user-salt"
}
(cd "$DIR/bin" && printf '%s\n' v-*) > "$DIR/allow-list"
install -m 660 -o arcpanelweb -g arcpanelweb /dev/null "$DIR/data/panel.sqlite"
echo "arcpanelweb ALL=NOPASSWD: $DIR/bin/" > "$SUDOERS"
chmod 440 "$SUDOERS"
visudo -cqf "$SUDOERS" || exit 1

# start TIMEOUT: the service with this command timeout.
start() {
	systemctl stop "$UNIT.socket" "$UNIT.service" 2> /dev/null
	: > "$LOG"
	cat > "$DIR/web.conf" << EOF
INSTALL_DIR='$ARCPANEL'
BIN_PATH='$DIR/bin'
DATABASE='$DIR/data/panel.sqlite'
ALLOW_LIST='$DIR/allow-list'
COMMAND_TIMEOUT='$1'
EOF
	systemd-run --quiet --collect --unit="$UNIT" --service-type=notify \
		--uid=arcpanelweb --gid=arcpanelweb -p KillMode=mixed -p TimeoutStopSec=660 \
		--socket-property=ListenStream="$SOCKET" --socket-property=SocketUser=arcpanelweb \
		"$DIR/arcpanel-web" "$DIR/web.conf" || exit 1
}

# sign_in SECONDS: a wrong sign-in whose client waits this long; its status, 000 once it left.
sign_in() {
	local headers page id token
	headers="$DIR/headers"
	page="$(curl -s --unix-socket "$SOCKET" -D "$headers" -H 'Host: panel' -H 'X-Real-IP: 127.0.0.1' http://panel/login)"
	id="$(grep -io 'arcpanel_session=[^;]*' "$headers" | head -1)"
	token="$(grep -o 'name="_token" value="[^"]*"' <<< "$page" | head -1 | cut -d'"' -f4)"
	[ -n "$id" ] && [ -n "$token" ] || {
		echo "no session from the sign-in page" >&2
		return 1
	}
	curl -s -o /dev/null -w '%{http_code}' --max-time "$1" --unix-socket "$SOCKET" -H 'Host: panel' \
		-H 'X-Real-IP: 127.0.0.1' -H "Cookie: $id" --data-urlencode "_token=$token" \
		--data-urlencode 'user=nobody' --data-urlencode 'password=wrong' http://panel/login
}

# 1. The timeout. 4711 seconds make the child easy to find.
slow 4711
start 2
status="$(sign_in 30)"
grep -q started "$LOG" && ok "timeout: the command started" || bad "timeout: the command never started"
[ "$status" != 000 ] && ok "timeout: the request is answered ($status)" || bad "timeout: no answer"
sleep 1
left="$(pgrep -af "v-get-user-salt|sleep 4711" | grep -v pgrep)"
[ -z "$left" ] && ok "timeout: no process is left" || bad "timeout: still running: $left"
grep -q ended "$LOG" && bad "timeout: the command ran on" || ok "timeout: the command did not finish"
pkill -f 'sleep 4711'

# 2. A client that leaves while the first command runs.
slow 3
start 60
status="$(sign_in 1)"
[ "$status" = 000 ] && ok "disconnect: the client left" || bad "disconnect: answered $status before the client left"
sleep 5
grep -q ended "$LOG" && ok "disconnect: the running command finished" || bad "disconnect: the running command was ended"
grep -q v-add-sys-audit-event "$LOG" && ok "disconnect: the later commands ran" || bad "disconnect: the later commands are missing"

# 3. A stop while the request of a gone client runs.
slow 4
start 60
sign_in 1 > /dev/null
began=$SECONDS
systemctl stop "$UNIT.service"
took=$((SECONDS - began))
grep -q v-add-sys-audit-event "$LOG" && ok "stop: waited for the request ($took s)" || bad "stop: cut the request after $took s"
[ "$took" -lt 30 ] && ok "stop: ended soon after it" || bad "stop: took $took s"

echo "--- commands of the last run"
cat "$LOG"
echo "SUDO_EXIT=$failed"
exit "$failed"
