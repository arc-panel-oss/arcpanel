#!/usr/bin/env bats
# The packages and installers of a panel without PHP of its own (E55 spec §3.1, D5,
# docs/features/specs/2026-12-29-001-e55-php-removed-design.md). No server with
# ArcPanel is needed; the package build needs root and dpkg-deb.

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'
load 'test_helper/bats-file/load'

setup() {
    REPO="$BATS_TEST_DIRNAME/.."
}

@test "the installers install no arcpanel-php and still purge an old one" {
    local os
    for os in ubuntu debian; do
        # The line that removes what an earlier installation left is the only one
        run bash -c "tr -d '\r' < '$REPO/install/arcpanel-install-$os.sh' | grep 'arcpanel-php'"
        assert_output "apt-get -y purge arcpanel arcpanel-nginx arcpanel-php > /dev/null 2>&1"
    done
}

@test "the installers make no session folder of the panel" {
    run grep -l 'data/sessions' "$REPO/install/arcpanel-install-ubuntu.sh" "$REPO/install/arcpanel-install-debian.sh"
    assert_output ''
}

@test "the build compiles no PHP and runs no Composer" {
    run grep -niE 'composer (install|audit)|php\.net|--enable-fpm|web-app' "$REPO/src/arcpanel-build.sh"
    assert_output ''
    run grep -c 'php-' "$REPO/src/sources.sha256"
    assert_output '0'
}

@test "arcpanel-php is a transitional package without files or maintainer scripts" {
    [ "$(id -u)" = 0 ] && command -v dpkg-deb > /dev/null && command -v lsb_release > /dev/null \
        || skip "needs root, dpkg-deb and lsb_release"
    install -d -m 700 "$BATS_TEST_TMPDIR/build"
    run env TERM=dumb BUILD_DIR="$BATS_TEST_TMPDIR/build" bash "$REPO/src/arcpanel-build.sh" \
        --php --noinstall --keepbuild --dontinstalldeps '~localsrc'
    assert_success
    local deb
    deb=$(echo "$BATS_TEST_TMPDIR"/build/deb/arcpanel-php_9.0-1+*.deb)
    assert_file_exists "$deb"
    run bash -c "dpkg-deb --fsys-tarfile '$deb' | tar -t"
    assert_output './'
    run bash -c "dpkg-deb --ctrl-tarfile '$deb' | tar -t | grep -vx './' | sed 's|^\./||' | sort | tr '\n' ' '"
    assert_output 'control copyright '
}
