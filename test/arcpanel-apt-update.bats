#!/usr/bin/env bats
# apt_update of func/main.sh: a repository that changes the Label of its
# Release file (the PHP PPA of Ondřej Surý did) must not stop the package
# lists. Runs as root on a test server, with its own APT folders and a
# throw-away repository on disk; the lists of the server are not touched.

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'

APT_ROOT=/tmp/arcbats-apt-update

setup() {
    rm -rf "$APT_ROOT"
    mkdir -p "$APT_ROOT/repo" "$APT_ROOT/lists/partial" "$APT_ROOT/cache/archives/partial" "$APT_ROOT/parts"
    chmod -R a+rX "$APT_ROOT"
    echo "deb [trusted=yes] file:$APT_ROOT/repo ./" > "$APT_ROOT/sources.list"
    cat > "$APT_ROOT/apt.conf" << CONF
Dir::Etc::sourcelist "$APT_ROOT/sources.list";
Dir::Etc::sourceparts "$APT_ROOT/parts";
Dir::State::lists "$APT_ROOT/lists";
Dir::Cache "$APT_ROOT/cache";
APT::Sandbox::User "root";
CONF
    export APT_CONFIG="$APT_ROOT/apt.conf"
    # shellcheck source=/usr/local/arcpanel/func/main.sh
    source "$BATS_TEST_DIRNAME/../func/main.sh"
    # shellcheck source=/usr/local/arcpanel/func/syspackages.sh
    source "$BATS_TEST_DIRNAME/../func/syspackages.sh"
    repository one Suite
    apt-get -qq update
}

teardown() {
    rm -rf "$APT_ROOT"
}

# repository LABEL CODENAME
repository() {
    : > "$APT_ROOT/repo/Packages"
    cat > "$APT_ROOT/repo/Release" << RELEASE
Origin: arcbats
Label: $1
Codename: $2
Date: $(LC_ALL=C date -u -R)
SHA256:
 $(sha256sum "$APT_ROOT/repo/Packages" | cut -d' ' -f1) 0 Packages
RELEASE
}

@test "apt_update accepts a repository with a new Label" {
    repository two Suite
    run apt-get -qq update
    assert_failure
    run apt_update
    assert_success
}

@test "apt_update still refuses a repository with another Codename" {
    repository one Other
    run apt_update
    assert_failure 100
}

@test "the system packages accept a repository with a new Label" {
    repository two Suite
    run sp_apt update
    assert_success
}

@test "no command updates the package lists without apt_update" {
    run grep -lE '^[[:space:]]*apt-get .*update' "$BATS_TEST_DIRNAME"/../bin/v-*
    assert_failure 1
    assert_output ''
}
