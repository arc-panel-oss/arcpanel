#!/usr/bin/env bats
# Legacy API logins and the DNS cluster client. Run as root on a disposable panel.
# API_TEST_PASSWORD_FILE supplies the fixture administrator's password without a newline.

if [ "${PATH#*/usr/local/arcpanel/bin*}" = "$PATH" ]; then
	. /etc/profile.d/arcpanel.sh
fi

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'

API_PORT="${PANEL_PORT:-8083}"
API_URL="https://127.0.0.1:$API_PORT/api/index.php"
LEGACY_USER=ctrv1legacy
KEY_DIR=/usr/local/arcpanel/data/keys

setup_file() {
	local key setting
	[ -f "${API_TEST_PASSWORD_FILE:-}" ] || fail 'Set API_TEST_PASSWORD_FILE to the fixture administrator password file'
	for setting in API API_V1 API_SYSTEM API_ALLOWED_IP; do
		printf 'v-change-sys-config-value %q %q\n' "$setting" \
			"$(v-list-sys-config json | jq -r --arg key "$setting" '.config[$key]')"
	done > "$BATS_FILE_TMPDIR/restore-config"
	ROOT_USER=$(v-list-sys-config json | jq -r .config.ROOT_USER)
	v-change-sys-config-value API yes
	v-change-sys-config-value API_V1 yes
	v-change-sys-config-value API_SYSTEM 2
	v-change-sys-config-value API_ALLOWED_IP 127.0.0.1

	LEGACY_HASH=$(openssl rand -hex 16)
	mkdir -p "$KEY_DIR"
	install -m 600 /dev/null "$KEY_DIR/$LEGACY_HASH"
	key=$(v-add-access-key "$ROOT_USER" sync-dns-cluster legacy-api-bats 127.0.0.1 '' json)
	LIMITED_KEY_ID=$(jq -r .ACCESS_KEY_ID <<< "$key")
	LIMITED_KEY="$LIMITED_KEY_ID:$(jq -r .SECRET_ACCESS_KEY <<< "$key")"
	STAGED_PASSWORD=$(mktemp /tmp/arc-api-bats.XXXXXX)
	chown arcpanelweb "$STAGED_PASSWORD"
	export ROOT_USER LEGACY_HASH LIMITED_KEY_ID LIMITED_KEY STAGED_PASSWORD
}

teardown_file() {
	if [ -f "$BATS_FILE_TMPDIR/created-user" ]; then
		v-delete-user "$LEGACY_USER" > /dev/null 2>&1 || true
	fi
	[ -z "${LIMITED_KEY_ID:-}" ] || v-delete-access-key "$LIMITED_KEY_ID" > /dev/null
	[ -z "${LEGACY_HASH:-}" ] || rm -f -- "$KEY_DIR/$LEGACY_HASH"
	[ -z "${STAGED_PASSWORD:-}" ] || rm -f -- "$STAGED_PASSWORD"
	if [ -f "$BATS_FILE_TMPDIR/restore-config" ]; then
		bash "$BATS_FILE_TMPDIR/restore-config" > /dev/null
	fi
}

post() {
	curl --silent --show-error --insecure --max-time 60 "$API_URL" "$@"
}

@test "The administrator password can list users through REST API v1" {
	run post --data-urlencode "user=$ROOT_USER" --data-urlencode "password@$API_TEST_PASSWORD_FILE" \
		--data-urlencode cmd=v-list-users --data-urlencode arg1=plain
	assert_success
	assert_output --partial "$ROOT_USER"
}

@test "A legacy hash can list users through REST API v1" {
	run post --data-urlencode "hash=$LEGACY_HASH" --data-urlencode cmd=v-list-users --data-urlencode arg1=plain
	assert_success
	assert_output --partial "$ROOT_USER"
}

@test "A DNS cluster access key cannot create users" {
	run post --data-urlencode "hash=$LIMITED_KEY" \
		--data-urlencode cmd=v-add-user --data-urlencode "arg1=$LEGACY_USER"
	assert_success
	assert_output --partial "don't have permission to run the command v-add-user"
}

@test "A legacy hash can stage a password, create a user, verify the password and delete the user" {
	local password
	password="$(openssl rand -hex 16)Aa1"
	run post --data-urlencode "hash=$LEGACY_HASH" --data-urlencode cmd=v-make-tmp-file \
		--data-urlencode "arg1=$password" --data-urlencode "arg2=${STAGED_PASSWORD##*/}"
	assert_output 'OK'
	run post --data-urlencode "hash=$LEGACY_HASH" --data-urlencode cmd=v-add-user \
		--data-urlencode "arg1=$LEGACY_USER" --data-urlencode "arg2=$STAGED_PASSWORD" \
		--data-urlencode "arg3=$LEGACY_USER@example.invalid" --data-urlencode arg4=default
	rm -f -- "$STAGED_PASSWORD"
	assert_output 'OK'
	touch "$BATS_FILE_TMPDIR/created-user"
	run post --data-urlencode "hash=$LEGACY_HASH" --data-urlencode cmd=v-check-user-password \
		--data-urlencode "arg1=$LEGACY_USER" --data-urlencode "arg2=$password"
	assert_output 'OK'
	run post --data-urlencode "hash=$LEGACY_HASH" --data-urlencode cmd=v-delete-user \
		--data-urlencode "arg1=$LEGACY_USER"
	assert_output 'OK'
	rm -f "$BATS_FILE_TMPDIR/created-user"
}

@test "The DNS cluster client synchronizes and removes records over REST API v1" {
	run bash -c 'tr -d "\r" < "$1" | RUST_PORT="$2" bash' bash \
		"$BATS_TEST_DIRNAME/contract/dns-cluster-v1.sh" "$API_PORT"
	assert_success
	assert_output --partial 'DNS cluster creation, update and removal passed'
}
