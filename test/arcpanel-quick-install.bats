#!/usr/bin/env bats
# Quick Install commands (E7 batch 2,
# docs/features/specs/2026-10-06-002-e7-batch2-pages-design.md §10.1).
# Run as root on a test server with internet access (DokuWiki is
# downloaded from dokuwiki.org).

if [ "${PATH#*/usr/local/arcpanel/bin*}" = "$PATH" ]; then
    . /etc/profile.d/arcpanel.sh
fi

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'
load 'test_helper/bats-file/load'

ARCPANEL=/usr/local/arcpanel
QI_USER=tqiuser
QI_OTHER=tqiother
QI_DOMAIN=tqi-wiki.example
QI_FAIL_DOMAIN=tqi-fail.example
QI_SLOW_DOMAIN=tqi-slow.example
QI_SLOW_CLI_DOMAIN=tqi-slow-cli.example
SECRET_PASS="Qi-$(date +%s)-NeverLogged"

# Local address of the domain (web.conf may hold the NAT address)
web_ip() {
    local ip
    ip=$(grep "^DOMAIN='$2' " "$ARCPANEL/data/users/$1/web.conf" | grep -o " IP='[^']*'" | cut -d"'" -f2)
    if [ -f "$ARCPANEL/data/ips/$ip" ]; then
        echo "$ip"
    else
        basename "$(grep -l "^NAT='$ip'" "$ARCPANEL"/data/ips/* | head -n1)"
    fi
}

# Wait until the install of the user is no longer running; print its status
wait_task() {
    local status i
    for i in $(seq 1 120); do
        status=$(v-list-user-quick-install-task "$1" 10 json | jq -r .STATUS)
        if [ "$status" != running ]; then
            echo "$status"
            return
        fi
        sleep 2
    done
    echo timeout
}

options_file() {
    local file
    file=$(mktemp)
    printf '%s' "$1" > "$file"
    echo "$file"
}

setup_file() {
    for user in "$QI_USER" "$QI_OTHER"; do
        v-delete-user "$user" > /dev/null 2>&1 || true
        v-add-user "$user" "$SECRET_PASS" "$user@example.invalid" default > /dev/null
    done
    for domain in "$QI_DOMAIN" "$QI_FAIL_DOMAIN" "$QI_SLOW_DOMAIN" "$QI_SLOW_CLI_DOMAIN"; do
        v-add-web-domain "$QI_USER" "$domain" > /dev/null
    done
}

# DokuWiki supports PHP 8.0 to 8.4 (v-add-web-php 8.4 on a server with 8.5 only)
setup() {
    if [ "$(v-list-quick-install-apps json | jq -r .DokuWiki.INSTALLABLE)" != yes ]; then
        skip 'DokuWiki needs one of PHP 8.0 to 8.4 on the server'
    fi
}

teardown_file() {
    for user in "$QI_USER" "$QI_OTHER"; do
        v-delete-user "$user" > /dev/null 2>&1 || true
    done
}

@test "v-list-quick-install-apps lists the installers as JSON" {
    run v-list-quick-install-apps json
    assert_success
    run jq -r '.DokuWiki | "\(.NAME) \(.THUMBNAIL) \(.INSTALLABLE)"' <<< "$(v-list-quick-install-apps json)"
    assert_output 'DokuWiki dokuwiki-logo.svg yes'
    run jq -r '.WordPress.GROUP' <<< "$(v-list-quick-install-apps json)"
    assert_output 'cms'
}

@test "v-list-quick-install-app-options prints the form of a domain of the user" {
    run v-list-quick-install-app-options "$QI_USER" "$QI_DOMAIN" DokuWiki json
    assert_success
    json=$output
    run jq -r '.ROOT_CLEAN' <<< "$json"
    assert_output 'yes'
    run jq -r '.FIELDS[] | select(.KEY == "wiki_name") | "\(.TYPE) \(.REQUIRED) \(.LABEL)"' <<< "$json"
    assert_output 'text yes Wiki Name'
    run jq -r '.FIELDS[] | select(.KEY == "password") | .TYPE' <<< "$json"
    assert_output 'password'
    run jq -r '.FIELDS[] | select(.KEY == "php_version") | "\(.TYPE) \(.REQUIRED) \(.OPTIONS | length > 0)"' <<< "$json"
    assert_output 'select no true'
}

@test "v-list-quick-install-app-options refuses a domain of someone else and unknown apps" {
    run v-list-quick-install-app-options "$QI_OTHER" "$QI_DOMAIN" DokuWiki json
    assert_failure 3
    run v-list-quick-install-app-options "$QI_USER" "$QI_DOMAIN" NoSuchApp json
    assert_failure 3
    run v-list-quick-install-app-options "$QI_USER" "$QI_DOMAIN" '../x' json
    assert_failure
}

# API v1 compares the user argument of a command with the user of the access key;
# it finds the argument in the header of the command
@test "API v1 knows the user argument of the Quick Install commands" {
    position() {
        bash -c 'source /etc/arcpanel/arcpanel.conf; source "$ARCPANEL/func/main.sh"; search_command_arg_position "$1" USER' _ "$1"
    }
    assert_equal "$(position v-add-web-domain-app)" 1
    assert_equal "$(position v-list-quick-install-app-options)" 1
    assert_equal "$(position v-quick-install-app)" 2
}

@test "v-start-user-quick-install refuses bad options files" {
    file=$(options_file '["not", "an", "object"]')
    run v-start-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki "$file"
    assert_failure 2
    run v-start-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki /nonexistent.json
    assert_failure 3
    run v-start-user-quick-install "$QI_OTHER" "$QI_DOMAIN" DokuWiki "$file"
    assert_failure 3
    rm -f "$file"
}

@test "A failed install is recorded and leaves no options behind" {
    # wiki_name is required
    file=$(options_file "{\"superuser\": \"admin\", \"password\": \"$SECRET_PASS\"}")
    run v-start-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki "$file"
    assert_success
    rm -f "$file"
    run wait_task "$QI_USER"
    assert_output 'failed'
    run v-list-user-quick-install-task "$QI_USER" 100 json
    assert_output --partial 'Missing required field: wiki_name'
    refute_output --partial "$SECRET_PASS"
    assert_file_not_exists "$ARCPANEL/data/users/$QI_USER/quick-install.options"
    # the options stay root-only for a retry of the job (E15), never in its record or log
    id=$(v-list-user-quick-install-task "$QI_USER" 10 json | jq -r .ID)
    run stat -c '%U %a' "$ARCPANEL/data/jobs/$id.request"
    assert_output "root 600"
    run grep -c "$SECRET_PASS" "$ARCPANEL/data/jobs/$id.conf" "$ARCPANEL/data/jobs/$id.log"
    refute_output --regexp ':[1-9]'
}

@test "DokuWiki installs in the background, one install at a time" {
    file=$(options_file "{\"wiki_name\": \"ArcWiki\", \"superuser\": \"admin\", \"real_name\": \"Admin\", \"email\": \"admin@example.invalid\", \"password\": \"$SECRET_PASS\"}")
    run v-start-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki "$file"
    assert_success
    assert_output --regexp '^[0-9]{14}$'
    # a second install of the user is refused while the first runs
    run v-start-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki "$file"
    assert_failure 7
    rm -f "$file"

    run wait_task "$QI_USER"
    assert_output 'done'
    run v-list-user-quick-install-task "$QI_USER" 100 json
    assert_output --partial 'DokuWiki installed successfully.'
    refute_output --partial "$SECRET_PASS"
    assert_file_not_exists "$ARCPANEL/data/users/$QI_USER/quick-install.options"
    id=$(v-list-user-quick-install-task "$QI_USER" 10 json | jq -r .ID)
    assert_file_not_exists "$ARCPANEL/data/jobs/$id.request"
    run grep -c "$SECRET_PASS" "$ARCPANEL/log/system.log" "$ARCPANEL/data/users/$QI_USER/history.log"
    refute_output --regexp ':[1-9]'

    run curl -s --noproxy '*' --max-time 10 --resolve "$QI_DOMAIN:80:$(web_ip "$QI_USER" "$QI_DOMAIN")" "http://$QI_DOMAIN/doku.php"
    assert_output --partial 'ArcWiki'
    run v-list-user-log "$QI_USER" json
    assert_output --partial "Installed DokuWiki on $QI_DOMAIN."
}

@test "v-run-user-quick-install refuses a task it did not start" {
    run v-run-user-quick-install "$QI_USER" "$QI_DOMAIN" DokuWiki
    assert_failure 10
}

# Installers write files through the panel's staging tree and v-add-fs-upload,
# never through /tmp (E34 batch 5, D53)
qi_create_file() {
    printf '%s' "$2" | "$ARCPANEL/libexec/arcpanel-tool" quick-install write-file "$QI_USER" "$1"
}

@test "Installers create files as the user and keep the mode of an existing file" {
    file="/home/$QI_USER/web/$QI_DOMAIN/public_html/qi-created.env"
    uploads="$ARCPANEL/web-app/storage/app/files/uploads"
    before=$(find "$uploads" -mindepth 1 -maxdepth 1 | wc -l)
    rm -f "$file"

    run qi_create_file "$file" 'first=1'
    assert_success
    assert_equal "$(stat -c '%U:%G %a' "$file")" "$QI_USER:$QI_USER 644"
    assert_equal "$(cat "$file")" "first=1"

    chmod 600 "$file"
    run qi_create_file "$file" 'second=2'
    assert_success
    assert_equal "$(stat -c '%U %a' "$file")" "$QI_USER 600"
    assert_equal "$(cat "$file")" "second=2"

    run qi_create_file "/home/$QI_OTHER/qi-created.env" 'nope'
    assert_failure
    assert_file_not_exists "/home/$QI_OTHER/qi-created.env"
    assert_equal "$(find "$uploads" -mindepth 1 -maxdepth 1 | wc -l)" "$before"
    rm -f "$file"
}

# The passwords of an application are arguments of its command line tool: an
# error names the v-* command only. A stand-in for WP-CLI fails for one domain
# and does not end in time for the two others; nothing is downloaded.
qi_fake_wp() {
    local dir="/home/$QI_USER/.wp-cli"
    mkdir -p "$dir"
    cat > "$dir/wp" << 'PHP'
#!/usr/bin/env php
<?php
if (($argv[1] ?? '') === 'config') {
    if (str_contains(implode(' ', $argv), 'tqi-slow')) {
        sleep(330);
    }
    echo 'stand-in called with ' . implode(' ', $argv) . "\n";
    exit(1);
}
PHP
    chmod 755 "$dir/wp"
    chown -R "$QI_USER:$QI_USER" "$dir"
}

# The limit of 300 seconds cannot be changed from outside, so the two commands that
# run into it do so at the same time: the first case that needs one starts both.
qi_start_slow() {
    local file=$BATS_FILE_TMPDIR/slow.json arguments
    [ ! -e "$file" ] || return 0
    qi_fake_wp
    mapfile -t arguments < <(qi_wp_arguments leakclislow)
    mv "$(qi_wp_options leakslow)" "$file"
    qi_in_background job v-add-web-domain-app "$QI_USER" "$QI_SLOW_DOMAIN" WordPress "$file"
    qi_in_background cli v-quick-install-app install "$QI_USER" "$QI_SLOW_CLI_DOMAIN" WordPress "${arguments[@]}"
}
qi_in_background() {
    local out=$BATS_FILE_TMPDIR/slow-$1
    shift
    (
        code=0
        "$@" > "$out" 2>&1 || code=$?
        echo "$code" > "$out.code"
    ) 3>&- < /dev/null &
}
# Print the output of the slow command NAME once it ended; its exit code
qi_slow() {
    local out=$BATS_FILE_TMPDIR/slow-$1
    timeout 360 bash -c "until [ -s '$out.code' ]; do sleep 1; done" || return 99
    cat "$out"
    return "$(cat "$out.code")"
}

# Options of WordPress with a database named NAME, as a file or as arguments
qi_wp_options() {
    options_file "{\"email\": \"a@example.invalid\", \"password\": \"$SECRET_PASS\", \"database_name\": \"$1\", \"database_user\": \"$1\", \"database_password\": \"$SECRET_PASS\"}"
}
qi_wp_arguments() {
    printf '%s\n' "email=a@example.invalid" "password=$SECRET_PASS" "database_name=$1" "database_user=$1" "database_password=$SECRET_PASS"
}

# The console of v-quick-install-app wraps long lines, also inside a password
assert_no_password() {
    local text
    text=$(tr -d '[:space:]' <<< "$output")
    run cat <<< "$text"
    refute_output --partial "$SECRET_PASS"
    refute_output --partial 'dbpass'
}

@test "A failed command of an installer leaves no password in the job and its log" {
    qi_fake_wp
    file=$(qi_wp_options leakjob)
    run v-start-user-quick-install "$QI_USER" "$QI_FAIL_DOMAIN" WordPress "$file"
    assert_success
    rm -f "$file"
    run wait_task "$QI_USER"
    assert_output 'failed'
    run v-list-user-quick-install-task "$QI_USER" 100 json
    assert_output --partial 'Unable to install WordPress: v-run-cli-cmd failed'
    assert_no_password
    run grep -rlF --include='*.log' -e "$SECRET_PASS" "$ARCPANEL/data/users/$QI_USER" "$ARCPANEL/data/jobs"
    refute_output --partial '.log'
}

@test "A command of an installer that takes too long is named without its password" {
    qi_start_slow
    run qi_slow job
    assert_failure 2
    assert_output --partial 'Unable to install WordPress: v-run-cli-cmd exceeded the timeout of 300 seconds'
    assert_no_password
}

@test "v-quick-install-app install names a failed command without its password" {
    qi_fake_wp
    mapfile -t arguments < <(qi_wp_arguments leakcli)
    run v-quick-install-app install "$QI_USER" "$QI_FAIL_DOMAIN" WordPress "${arguments[@]}"
    assert_failure
    assert_output --partial 'v-run-cli-cmd failed'
    assert_no_password
}

@test "v-quick-install-app install names a command that takes too long without its password" {
    qi_start_slow
    run qi_slow cli
    assert_failure
    assert_output --partial 'v-run-cli-cmd exceeded the timeout of 300 seconds'
    assert_no_password
}
