#!/usr/bin/env bats
# The panel port in front of arcpanel-web, the start script and the units
# (E55 T5, docs/features/specs/2026-12-29-001-e55-php-removed-design.md §3.2, §3.3).
# Run as root on a test server; the suite restarts the panel several times.

if [ "${PATH#*/usr/local/arcpanel/bin*}" = "$PATH" ]; then
	. /etc/profile.d/arcpanel.sh
fi

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'

ARCPANEL=/usr/local/arcpanel
NGINX_DIR="$ARCPANEL/nginx/conf"
NGINX_CONF="$NGINX_DIR/nginx.conf"
REPO_ROOT="${BATS_TEST_DIRNAME}/.."
# A command of this suite only: it runs for some seconds and leaves a mark
SLOW="$ARCPANEL/bin/v-arcbats-slow"
MARK=/root/arcbats-slow.mark
PROXY_FLAG="$ARCPANEL/web/inc/nginx_proxy"

config() {
	v-list-sys-config json | jq -r ".config.$1"
}

port() {
	sed -n 's/^\s*listen\s\+\([0-9]\+\) ssl;.*/\1/p' "$NGINX_CONF" | head -n1
}

panel() {
	curl -sk --max-time 20 "${@:2}" "https://127.0.0.1:$(port)$1"
}

row_state() {
	v-list-sys-services json | jq -r '.arcpanel.STATE'
}

web_pid() {
	systemctl show arcpanel-web.service -p MainPID --value
}

# Waits up to SECONDS until the command after it succeeds
wait_for() {
	local i
	for i in $(seq 1 "$1"); do
		"${@:2}" > /dev/null 2>&1 && return 0
		sleep 1
	done
	return 1
}

healthy() {
	panel /_health | grep -q '"status":"ok"' && [ "$(row_state)" = running ]
}

other_pid() {
	local now
	now="$(web_pid)"
	[ "$now" != 0 ] && [ "$now" != "$1" ]
}

# api_v1 COMMAND [ARG]: the command through REST API v1, as an outside caller
api_v1() {
	panel /api/index.php --max-time 60 -X POST --data-urlencode "access_key=$KEY_ID" \
		--data-urlencode "secret_key=$KEY_SECRET" --data-urlencode "returncode=no" \
		--data-urlencode "cmd=$1" --data-urlencode "arg1=${2:-}"
}

setup_file() {
	local key root_user
	{
		echo "v-change-sys-config-value API_V1 '$(config API_V1)'"
		echo "v-change-sys-config-value API_SYSTEM '$(config API_SYSTEM)'"
		echo "v-change-sys-config-value API_ALLOWED_IP '$(config API_ALLOWED_IP)'"
	} > "$BATS_FILE_TMPDIR/restore-config"
	v-change-sys-config-value API_V1 yes
	v-change-sys-config-value API_SYSTEM 2
	v-change-sys-config-value API_ALLOWED_IP allow-all
	cat > "$SLOW" <<- 'SCRIPT'
		#!/bin/bash
		# info: test command of arcpanel-panel-service.bats
		# options: [RESTART]
		echo started > /root/arcbats-slow.mark
		if [ "$1" = restart ]; then
			# What the postinst scripts do in the middle of an update
			systemctl --no-block restart arcpanel
			systemctl --no-block restart arcpanel-web.service
		fi
		sleep 6
		echo finished > /root/arcbats-slow.mark
	SCRIPT
	chmod 755 "$SLOW"
	v-add-sys-arcpanel > /dev/null
	systemctl restart arcpanel arcpanel-web.service
	root_user="$(config ROOT_USER)"
	key="$(v-add-access-key "$root_user" "" panel-service-bats json)"
	KEY_ID="$(echo "$key" | jq -r .ACCESS_KEY_ID)"
	KEY_SECRET="$(echo "$key" | jq -r .SECRET_ACCESS_KEY)"
	export KEY_ID KEY_SECRET
}

teardown_file() {
	v-delete-access-key "$KEY_ID" > /dev/null 2>&1 || true
	bash "$BATS_FILE_TMPDIR/restore-config" > /dev/null 2>&1 || true
	rm -f "$SLOW" "$MARK"
	v-add-sys-arcpanel > /dev/null
	systemctl start arcpanel arcpanel-web.socket arcpanel-web.service
}

teardown() {
	if [ -f "$BATS_FILE_TMPDIR/proxy-flag" ]; then
		rm -f "$PROXY_FLAG" "$BATS_FILE_TMPDIR/proxy-flag"
		rmdir "$ARCPANEL/web/inc" "$ARCPANEL/web" 2> /dev/null || true
	fi
	systemctl start arcpanel arcpanel-web.socket arcpanel-web.service
	wait_for 40 healthy
}

@test "nginx.conf: everything dynamic goes to the socket of arcpanel-web, nothing to PHP" {
	run grep -niE 'fastcgi|php|web-app' "$NGINX_CONF"
	assert_failure
	run grep -c '^	*root  */usr/local/arcpanel/panel/public;' "$NGINX_CONF"
	assert_output 1
	run grep -c 'server unix:/run/arcpanel-web.sock;' "$NGINX_CONF"
	assert_output 1
	run grep -c 'alias /var/lib/arcpanel-web/files/downloads/;' "$NGINX_CONF"
	assert_output 1
	# Every pass to the service sets all its headers
	run bash -c "grep -A1 'proxy_pass http://arcpanel_web;' '$NGINX_CONF' | grep -c 'include .*panel-proxy.conf;'"
	assert_output "$(grep -c 'proxy_pass http://arcpanel_web;' "$NGINX_CONF")"
	for header in 'Host $http_host' 'X-Real-IP $remote_addr' 'X-Forwarded-Proto $scheme' \
		'X-Forwarded-For $http_x_forwarded_for' 'X-ArcPanel-Client-Real-IP $http_x_real_ip' \
		'X-ArcPanel-Server-Addr $server_addr' 'Early-Data $rfc_early_data'; do
		run grep -cE "^proxy_set_header +${header//$/\\$};$" "$NGINX_DIR/panel-proxy.conf"
		assert_output 1
	done
}

@test "the start script and the unit know no PHP-FPM, and none runs" {
	run grep -iE 'php' /etc/init.d/arcpanel
	assert_failure
	run bash -c 'systemctl cat arcpanel.service | grep -i php'
	assert_failure
	run systemctl show arcpanel.service -p Wants --value
	assert_output --partial 'arcpanel-web.socket'
	run systemctl show arcpanel-web.service -p PartOf --value
	assert_output 'arcpanel.service'
	run pgrep -x arcpanel-php
	assert_failure
}

@test "an answer of the service passes unchanged, a missing one is the static error page" {
	run panel /api/v2/arcbats-nothing -w '\n%{http_code} %{content_type}'
	assert_line --partial '404 application/json'
	run panel /arcbats-nothing -o /dev/null -w '%{http_code}'
	assert_output 404

	systemctl stop arcpanel-web.socket arcpanel-web.service
	run panel /login -w '\n%{http_code}'
	assert_equal "${lines[-1]}" 502
	assert_equal "$(printf '%s\n' "${lines[@]:0:${#lines[@]}-1}" | tr -d '\r[:space:]' | md5sum)" \
		"$(tr -d '\r[:space:]' < "$ARCPANEL/lib/error/50x.html" | md5sum)"
	# The files of the panel need no service
	asset=$(jq -r '."app.js"' "$ARCPANEL/panel/public/build/manifest.json")
	run panel "/build/$asset" -o /dev/null -w '%{http_code}'
	assert_output 200
}

@test "restarting arcpanel restarts nginx and the service, and one row stands for both" {
	assert_equal "$(row_state)" running
	before="$(web_pid)"
	nginx_before="$(cat /run/arcpanel-nginx.pid)"
	systemctl restart arcpanel
	wait_for 30 other_pid "$before"
	assert [ "$(cat /run/arcpanel-nginx.pid)" != "$nginx_before" ]
	wait_for 30 healthy
	run bash -c "v-list-sys-services json | jq -r 'keys[]' | grep '^arcpanel'"
	assert_output arcpanel

	systemctl stop arcpanel-web.socket arcpanel-web.service
	assert_equal "$(row_state)" stopped
	systemctl start arcpanel-web.socket arcpanel-web.service
	assert_equal "$(row_state)" running
	/etc/init.d/arcpanel stop
	assert_equal "$(row_state)" stopped
	/etc/init.d/arcpanel start
	assert_equal "$(row_state)" running
}

@test "stopping and starting arcpanel brings the service back without a request" {
	systemctl stop arcpanel
	assert_equal "$(web_pid)" 0
	systemctl start arcpanel
	wait_for 20 systemctl is-active arcpanel-web.service
	assert_equal "$(row_state)" running
}

@test "v-restart-service arcpanel restarts the service too" {
	before="$(web_pid)"
	run v-restart-service arcpanel yes
	assert_success
	assert_equal "$(web_pid)" "$before"
	wait_for 30 other_pid "$before"
}

@test "v-change-sys-port moves both listeners and back" {
	old="$(port)"
	v-change-sys-port 8099
	run grep -cE '^#?\s*listen\s+(\[::\]:)?8099 ssl;$' "$NGINX_CONF"
	assert_output 2
	run wait_for 30 healthy
	moved="$status"
	v-change-sys-port "$old"
	assert_equal "$moved" 0
	run grep -cE "^#?\s*listen\s+(\[::\]:)?$old ssl;$" "$NGINX_CONF"
	assert_output 2
	wait_for 30 healthy
}

@test "a command that runs during a restart finishes" {
	rm -f "$MARK"
	before="$(web_pid)"
	api_v1 v-arcbats-slow > /dev/null 3>&- &
	wait_for 10 grep -q started "$MARK"
	systemctl --no-block restart arcpanel
	sleep 2
	assert_equal "$(cat "$MARK")" started
	assert_equal "$(systemctl is-active arcpanel-web.service)" deactivating
	wait_for 20 grep -q finished "$MARK"
	wait_for 20 other_pid "$before"
	wait_for 30 healthy
}

@test "an update that REST API v1 starts survives the restarts of its own packages" {
	rm -f "$MARK"
	before="$(web_pid)"
	api_v1 v-arcbats-slow restart > /dev/null 3>&- &
	wait_for 10 grep -q started "$MARK"
	wait_for 20 grep -q finished "$MARK"
	wait_for 20 other_pid "$before"
	wait_for 30 healthy
}

@test "package scripts never wait for a restart of the panel" {
	[ -d "$REPO_ROOT/src/deb" ] || skip "no checkout next to the suite"
	run bash -c "grep -nE 'systemctl +(re|try-re)?start arcpanel( |\$|-web)' '$REPO_ROOT'/src/deb/*/p*inst | tr -d '\r' | grep -v web-terminal"
	assert_output ''
}

@test "the background retry of v-restart-proxy outlives a restart of the panel" {
	[ "$(config PROXY_SYSTEM)" = nginx ] || skip "no nginx in front"
	if [ ! -f "$PROXY_FLAG" ]; then
		touch "$BATS_FILE_TMPDIR/proxy-flag"
		mkdir -p "${PROXY_FLAG%/*}"
		touch "$PROXY_FLAG"
	fi
	workers="$(pgrep -P "$(cat /run/nginx.pid)" | sort | tr '\n' ' ')"
	before="$(web_pid)"
	api_v1 v-restart-proxy > /dev/null
	run systemctl list-units --no-legend 'arcpanel-restart-proxy-*'
	assert_output --partial running
	systemctl restart arcpanel
	wait_for 30 other_pid "$before"
	run systemctl list-units --no-legend 'arcpanel-restart-proxy-*'
	assert_output --partial running
	changed() { [ "$(pgrep -P "$(cat /run/nginx.pid)" | sort | tr '\n' ' ')" != "$workers" ]; }
	wait_for 40 changed
}
