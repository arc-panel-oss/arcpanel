#!/usr/bin/env bats
# The phpMyAdmin sign-on page (install/deb/phpmyadmin/arcpanel-sso.php): which
# tokens it accepts. The page runs unchanged in PHP's own web server with a
# key of the test; nothing listens where it looks for the panel's API, so an
# accepted token ends in "Unable to connect over API" and a refused one in
# "security token mismatch". Run as root on a server with ArcPanel.

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'
load 'test_helper/bats-file/load'

REPO_ROOT="$BATS_TEST_DIRNAME/.."
PAGE="$REPO_ROOT/install/deb/phpmyadmin/arcpanel-sso.php"
PORT=39934
KEY=test-key-of-the-suite

setup() {
    ROOT=$(mktemp -d)
    tr -d '\r' < "$PAGE" | sed -e "s/%PHPMYADMIN_KEY%/${SSO_KEY-$KEY}/" -e 's/%API_KEY%/id:key/' \
        -e 's/%API_HOST_NAME%/localhost/' -e 's/%API_ARCPANEL_PORT%/39935/' > "$ROOT/arcpanel-sso.php"
    php -d display_errors=0 -d error_reporting=-1 -d log_errors=1 -d error_log="$ROOT/log" -d session.save_path="$ROOT" \
        -S "127.0.0.1:$PORT" -t "$ROOT" > /dev/null 2>&1 3>&- &
    SERVER=$!
    for _ in $(seq 1 50); do
        curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
        sleep 0.1
    done
    NOW=$(date +%s)
}

teardown() {
    kill "$SERVER" 2> /dev/null || true
    rm -rf "$ROOT"
}

# token KEY HOST DATABASE USER ADDRESS TIME
token() {
    php -r '[, $key] = $argv; echo hash_hmac("sha256", implode("\n", array_slice($argv, 2)), $key);' -- "$@"
}

# sign_on HOST DATABASE USER TIME TOKEN [CURL OPTIONS]: accepted or refused
sign_on() {
    local host=$1 database=$2 user=$3 time=$4 token=$5
    shift 5
    curl -s -o /dev/null "$@" --data-urlencode "host=$host" --data-urlencode "database=$database" \
        --data-urlencode "user=$user" --data-urlencode "exp=$time" \
        --data-urlencode "arcpanel_token=$token" "http://127.0.0.1:$PORT/arcpanel-sso.php"
    if grep -q 'security token mismatch' "$ROOT/log"; then
        echo refused
    elif grep -q 'Unable to connect over API' "$ROOT/log"; then
        echo accepted
    else
        cat "$ROOT/log"
    fi
}

@test "a token of the panel is accepted" {
    run sign_on localhost bob_wp bob "$NOW" "$(token "$KEY" localhost bob_wp bob 127.0.0.1 "$NOW")"
    assert_output accepted
}

@test "a token made without the key is refused, however long the names are" {
    local database user
    database="bob_$(printf 'd%.0s' {1..60})"
    user=$(printf 'u%.0s' {1..20})
    # bcrypt reads 72 bytes, so the key of the old token did not count here
    run sign_on localhost "$database" "$user" "$NOW" \
        "$(php -r 'echo password_hash($argv[1], PASSWORD_BCRYPT);' -- "$database${user}127.0.0.1${NOW}wrong")"
    assert_output refused
}

@test "a header of the client cannot push the key out of the check" {
    local pad
    pad=$(printf 'x%.0s' {1..80})
    run sign_on localhost bob_wp bob "$NOW" \
        "$(php -r 'echo password_hash($argv[1], PASSWORD_BCRYPT);' -- "bob_wpbob127.0.0.1|${pad}${NOW}wrong")" \
        -H "X-Forwarded-For: $pad"
    assert_output refused
}

@test "a token of another key is refused" {
    run sign_on localhost bob_wp bob "$NOW" "$(token other localhost bob_wp bob 127.0.0.1 "$NOW")"
    assert_output refused
}

@test "a token of another address is refused, also when a header names that address" {
    local token
    token=$(token "$KEY" localhost bob_wp bob 192.0.2.7 "$NOW")
    run sign_on localhost bob_wp bob "$NOW" "$token" -H 'X-Forwarded-For: 192.0.2.7' \
        -H 'Client-IP: 192.0.2.7' -H 'CF-Connecting-IP: 192.0.2.7'
    assert_output refused
}

@test "headers of the client do not break a valid sign-on" {
    run sign_on localhost bob_wp bob "$NOW" "$(token "$KEY" localhost bob_wp bob 127.0.0.1 "$NOW")" \
        -H 'X-Forwarded-For: 192.0.2.7' -H 'Client-IP: 192.0.2.7'
    assert_output accepted
}

@test "the token covers the database host" {
    run sign_on db2.example bob_wp bob "$NOW" "$(token "$KEY" localhost bob_wp bob 127.0.0.1 "$NOW")"
    assert_output refused
}

@test "a line break cannot move text from one field to the next" {
    run sign_on localhost $'bob_wp\nbob' x "$NOW" "$(token "$KEY" localhost bob_wp bob x 127.0.0.1 "$NOW")"
    assert_output refused
}

@test "a page without its key accepts nothing" {
    kill "$SERVER"
    wait "$SERVER" 2> /dev/null || true
    rm -rf "$ROOT"
    SSO_KEY='' setup
    run sign_on localhost bob_wp bob "$NOW" "$(token '' localhost bob_wp bob 127.0.0.1 "$NOW")"
    assert_output refused
}

@test "an upgrade reinstalls a sign-on page that still checks the old token" {
    # The line of postinst that decides it, run against an old and a new page
    local condition
    condition=$(tr -d '\r' < "$REPO_ROOT/src/deb/arcpanel/postinst" \
        | sed -n 's/^if \(\[ -e \/usr\/share\/phpmyadmin\/arcpanel-sso.php \].*\); then$/\1/p')
    [ -n "$condition" ]
    condition=${condition//\/usr\/share\/phpmyadmin/$ROOT}
    printf '%s\n' '$signOn = $_POST;' 'password_verify($x, $token)' > "$ROOT/arcpanel-sso.php"
    run bash -c "$condition"
    assert_success
    tr -d '\r' < "$PAGE" > "$ROOT/arcpanel-sso.php"
    run bash -c "$condition"
    assert_failure
}

@test "turning the sign-on off finds the access key in the page" {
    local line apikey
    line=$(tr -d '\r' < "$REPO_ROOT/bin/v-delete-sys-pma-sso" | grep -m1 '^apikey=')
    line=${line//\/usr\/share\/phpmyadmin/$ROOT}
    eval "$line"
    assert_equal "$apikey" 'id:key'
}
