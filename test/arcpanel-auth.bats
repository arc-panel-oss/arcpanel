#!/usr/bin/env bats
# Login commands of E39 W2 (docs/features/specs/2026-10-10-002-e39-w2-authentication-and-sessions-design.md):
# quote-safe login log, failures that reach the fail2ban log, TOTP replay
# guard, suspended accounts answered only after the password, and the
# session stamp written by a password change. Run as root on a test server.

if [ "${PATH#*/usr/local/arcpanel/bin*}" = "$PATH" ]; then
    . /etc/profile.d/arcpanel.sh
fi

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'

ARCPANEL=/usr/local/arcpanel
AUTHUSER=tauthw2
# Fixed: the file is read again for every test, so a time-based value would change
PASS="Ta-W2-auth-Pass-7b1e"
AUTHLOG="$ARCPANEL/log/auth.log"

setup_file() {
    v-delete-user "$AUTHUSER" > /dev/null 2>&1 || true
    v-add-user "$AUTHUSER" "$PASS" "$AUTHUSER@example.invalid" default > /dev/null
}

teardown_file() {
    v-delete-user "$AUTHUSER" > /dev/null 2>&1 || true
}

# The TOTP code of SECRET for the time step STEP (default: now).
totp() {
    "$ARCPANEL/php/bin/php" -r '
        require "/usr/local/arcpanel/lib/vendor/autoload.php";
        $t = new RobThree\Auth\TwoFactorAuth(new RobThree\Auth\Providers\Qr\QRServerProvider(), "ArcPanel");
        echo $t->getCode($argv[1], isset($argv[2]) ? (int) $argv[2] * 30 : null);
    ' "$@"
}

user_value() {
    grep "^$2=" "$ARCPANEL/data/users/$1/user.conf" | cut -d "'" -f 2
}

@test "v-log-user-login writes a user agent with quotes and pipes instead of failing" {
    run v-log-user-login "$AUTHUSER" 203.0.113.9 failed "$(printf 'a%.0s' {1..32})" "Mozilla'5.0\"|x\$(id)" yes "Invalid or missing 2FA token"
    assert_success
    run tail -n 1 "$ARCPANEL/data/users/$AUTHUSER/auth.log"
    assert_output --partial "USER_AGENT='Mozilla_5.0__x_(id)'"
    run tail -n 1 "$AUTHLOG"
    assert_output --partial "$AUTHUSER 203.0.113.9 failed to login (Invalid or missing 2FA token)"
}

@test "v-log-sys-login-failure writes a line the fail2ban filter matches" {
    run v-log-sys-login-failure 203.0.113.10 "Invalid user name"
    assert_success
    run tail -n 1 "$AUTHLOG"
    assert_output --regexp '^[0-9-]+ [0-9:]+ - 203\.0\.113\.10 failed to login \(Invalid user name\)$'
    if command -v fail2ban-regex > /dev/null; then
        run fail2ban-regex "$(tail -n 1 "$AUTHLOG")" /etc/fail2ban/filter.d/arcpanel.conf
        assert_output --partial 'Failregex: 1 total'
    fi
}

@test "v-log-sys-login-failure refuses an invalid address" {
    run v-log-sys-login-failure "not-an-ip"
    assert_failure
}

@test "v-check-user-2fa accepts a code once and logs every wrong one" {
    local secret code
    # Enrolment (E39 W5 §11.2) with the code of the previous step, which
    # leaves the current one unused
    secret=$(v-add-user-2fa "$AUTHUSER" json | jq -r .SECRET)
    v-change-user-2fa "$AUTHUSER" "$(totp "$secret" $(($(date +%s) / 30 - 1)))" > /dev/null
    code=$(totp "$secret")

    run v-check-user-2fa "$AUTHUSER" "$code" 203.0.113.11
    assert_success
    run user_value "$AUTHUSER" TWOFA_STEP
    assert_output --regexp '^[0-9]+$'

    # The same code again, within its window (L5)
    run v-check-user-2fa "$AUTHUSER" "$code" 203.0.113.11
    assert_failure 9
    run tail -n 1 "$AUTHLOG"
    assert_output --partial "$AUTHUSER 203.0.113.11 failed to login (Invalid or missing 2FA token)"

    run v-check-user-2fa "$AUTHUSER" 000000 203.0.113.12
    assert_failure 9
    run tail -n 1 "$AUTHLOG"
    assert_output --partial "$AUTHUSER 203.0.113.12 failed to login"

    # The next step's code is accepted and replaces the stored step
    local step
    step=$(user_value "$AUTHUSER" TWOFA_STEP)
    run v-check-user-2fa "$AUTHUSER" "$(totp "$secret" $((step + 1)))" 203.0.113.11
    assert_success
    run user_value "$AUTHUSER" TWOFA_STEP
    assert_output "$((step + 1))"
}

@test "v-check-user-2fa refuses the code of an older time step" {
    local secret step
    secret=$(user_value "$AUTHUSER" TWOFA)
    step=$(user_value "$AUTHUSER" TWOFA_STEP)
    run v-check-user-2fa "$AUTHUSER" "$(totp "$secret" $((step - 1)))" 203.0.113.13
    assert_failure 9
}

@test "v-check-user-2fa keeps the secret out of the process arguments" {
    run grep -c 'check.php "\$TWOFA"' "$ARCPANEL/bin/v-check-user-2fa"
    assert_output '0'
}

@test "v-get-user-salt answers a suspended account like an active one" {
    v-suspend-user "$AUTHUSER" > /dev/null
    run grep -c "^$AUTHUSER:!" /etc/shadow
    assert_output '1'

    run v-get-user-salt "$AUTHUSER" 203.0.113.20 json
    assert_success
    run jq -r ".\"$AUTHUSER\".METHOD" <<< "$output"
    assert_output --regexp '^(sha-512|yescrypt)$'
}

@test "the password commands say suspended only for the right password" {
    run v-check-user-password "$AUTHUSER" wrong-password 203.0.113.21
    assert_failure 9
    refute_output --partial 'suspended'
    run v-check-user-password "$AUTHUSER" "$PASS" 203.0.113.21
    assert_failure 5
    assert_output --partial 'Account has been suspended'

    # The panel's path: the hash of the typed password, then the hash check
    local hash
    hash=$(v-check-user-password "$AUTHUSER" "$PASS" 203.0.113.21 yes)
    run v-check-user-hash "$AUTHUSER" "$hash" 203.0.113.21
    assert_failure 5
    assert_output --partial 'Account has been suspended'
    run v-check-user-hash "$AUTHUSER" "${hash}x" 203.0.113.21
    assert_failure 9
    refute_output --partial 'suspended'

    v-unsuspend-user "$AUTHUSER" > /dev/null
    run v-check-user-hash "$AUTHUSER" "$hash" 203.0.113.21
    assert_success
    run v-check-user-password "$AUTHUSER" "$PASS" 203.0.113.21
    assert_success
}

@test "v-change-user-password stamps the time from which sessions are valid" {
    local before
    before=$(date +%s%3N)
    run v-change-user-password "$AUTHUSER" "$PASS"
    assert_success
    run user_value "$AUTHUSER" SESSIONS_VALID_AFTER
    assert_output --regexp '^[0-9]+$'
    [ "$output" -ge "$before" ]
    run jq -r ".\"$AUTHUSER\".SESSIONS_VALID_AFTER" <<< "$(v-list-user "$AUTHUSER" json)"
    assert_output --regexp '^[0-9]+$'

    # A second change replaces the stamp, also when it is the last line
    local first=$output
    sleep 0.01
    v-change-user-password "$AUTHUSER" "$PASS" > /dev/null
    run user_value "$AUTHUSER" SESSIONS_VALID_AFTER
    assert_output --regexp '^[0-9]+$'
    [ "$output" -gt "$first" ]
    run grep -c '^SESSIONS_VALID_AFTER=' "$ARCPANEL/data/users/$AUTHUSER/user.conf"
    assert_output '1'
}

@test "v-add-sys-web-terminal-key writes a key only root and the panel can read, and keeps it" {
    local key="$ARCPANEL/data/web-terminal/ticket.key" first
    run v-add-sys-web-terminal-key
    assert_success
    run stat -c '%a %U:%G' "$ARCPANEL/data/web-terminal" "$key"
    assert_output $'750 root:arcpanelweb
640 root:arcpanelweb'
    run grep -cE '^[0-9a-f]{64}$' "$key"
    assert_output '1'
    first=$(cat "$key")

    v-add-sys-web-terminal-key
    [ "$(cat "$key")" = "$first" ]
    v-add-sys-web-terminal-key yes
    [ "$(cat "$key")" != "$first" ]
    run v-add-sys-web-terminal-key maybe
    assert_failure
}

@test "the ticket key stays out of the API key folder" {
    run test -e "$ARCPANEL/data/keys/ticket.key"
    assert_failure
    run v-check-api-key ticket.key 127.0.0.1
    assert_failure
}

# The line of the first match of the extended regular expression RE in FILE.
first_line() {
    tr -d '\r' < "$1" | grep -nE -m1 "$2" | cut -d: -f1
}

@test "the installers write the ticket key once the panel user and its configuration exist" {
    local installer key user conf restart
    [ -f "$BATS_TEST_DIRNAME/../install/arcpanel-install-ubuntu.sh" ] || skip "no checkout next to the suite"
    for installer in "$BATS_TEST_DIRNAME"/../install/arcpanel-install-{ubuntu,debian}.sh; do
        key=$(first_line "$installer" '^\$ARCPANEL/bin/v-add-sys-web-terminal-key')
        user=$(first_line "$installer" '^/usr/sbin/useradd "arcpanelweb"')
        conf=$(first_line "$installer" '> /etc/arcpanel/arcpanel.conf$')
        restart=$(first_line "$installer" 'systemctl restart arcpanel-web-terminal')
        [ -n "$key" ] || fail "no key command in $installer"
        [ -n "$user" ] && [ -n "$conf" ] && [ -n "$restart" ] || fail "an anchor moved in $installer"
        [ "$key" -gt "$user" ] || fail "key before arcpanelweb in $installer"
        [ "$key" -gt "$conf" ] || fail "key before /etc/arcpanel/arcpanel.conf in $installer"
        [ "$key" -lt "$restart" ] || fail "key after the web terminal start in $installer"
    done
}

@test "an enabled web terminal has its ticket key and runs" {
    grep -q "^WEB_TERMINAL='true'" "$ARCPANEL/conf/arcpanel.conf" || skip "web terminal not enabled"
    run grep -cE '^[0-9a-f]{64}$' "$ARCPANEL/data/web-terminal/ticket.key"
    assert_output '1'
    run systemctl is-active arcpanel-web-terminal
    assert_output 'active'
}

@test "v-list-sys-config prints PANEL_HOSTNAMES" {
    run jq -e '.config | has("PANEL_HOSTNAMES")' <<< "$(v-list-sys-config json)"
    assert_success
}

@test "v-delete-user-login-limits runs for an existing user and refuses an unknown one" {
    run v-delete-user-login-limits "$AUTHUSER"
    assert_success
    assert_output ''
    run v-delete-user-login-limits nosuchuserw2
    assert_failure
}
