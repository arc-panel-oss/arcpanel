#!/usr/bin/env bats

# The binaries of arcpanel-rust in the arcpanel package (E49 P3,
# docs/features/specs/2026-12-10-001-e49-rust-foundation-design.md §8).
# The build cases need a checkout and git, jq and gcc; the last ones the installed panel.

load 'test_helper/bats-support/load'
load 'test_helper/bats-assert/load'

REPO_ROOT="${BATS_TEST_DIRNAME}/.."

load_function() {
	local code
	code="$(tr -d '\r' < "$REPO_ROOT/src/arcpanel-build.sh" | sed -n "/^$1() {/,/^}/p")"
	[ -n "$code" ] || return 1
	eval "$code"
}

setup() {
	TMP="$(mktemp -d)"
}

teardown() {
	rm -rf -- "${TMP:?}"
}

# A build folder with a pin on COMMIT and the functions of the build script
build_env() {
	[ -f "$REPO_ROOT/src/arcpanel-build.sh" ] || skip "no build script next to the suite"
	BUILD_DIR="$TMP/build"
	BUILD_ARCH="$(dpkg --print-architecture)"
	RUST_JSON="$TMP/rust.json"
	mkdir -p "$BUILD_DIR"
	jq --arg c "$1" '.commit = $c' "$REPO_ROOT/src/rust.json" > "$RUST_JSON"
	unset RUST_BIN_DIR RUST_SRC_DIR
	load_function rust_pin
	load_function rust_source
	load_function rust_binaries_ok
	load_function install_rust
}

# Two programs and their commit file in FOLDER
binaries() {
	mkdir -p "$1"
	echo 'int main(void) { return 0; }' > "$TMP/main.c"
	gcc -o "$1/arcpanel-web" "$TMP/main.c"
	cp "$1/arcpanel-web" "$1/arcpanel-tool"
	echo "$2" > "$1/commit"
}

PIN=1111111111111111111111111111111111111111

@test "build: binaries of the pinned commit go to libexec with mode 0755" {
	build_env "$PIN"
	RUST_BIN_DIR="$TMP/bin"
	binaries "$RUST_BIN_DIR" "$PIN"
	run install_rust "$TMP/libexec"
	assert_success
	assert_equal "$(stat -c %a "$TMP/libexec/arcpanel-web" "$TMP/libexec/arcpanel-tool" | tr '\n' ' ')" '755 755 '
	assert [ ! -e "$TMP/libexec/commit" ]
}

@test "build: binaries of another commit are refused" {
	build_env "$PIN"
	RUST_BIN_DIR="$TMP/bin"
	binaries "$RUST_BIN_DIR" 2222222222222222222222222222222222222222
	run install_rust "$TMP/libexec"
	assert_failure
	assert_output --partial "not built from $PIN"
	assert [ ! -e "$TMP/libexec" ]
}

@test "build: a missing or foreign binary is refused" {
	build_env "$PIN"
	RUST_BIN_DIR="$TMP/bin"
	binaries "$RUST_BIN_DIR" "$PIN"
	rm "$RUST_BIN_DIR/arcpanel-tool"
	run install_rust "$TMP/libexec"
	assert_failure
	assert_output --partial "arcpanel-tool"
	echo '#!/bin/sh' > "$RUST_BIN_DIR/arcpanel-tool"
	run install_rust "$TMP/libexec"
	assert_failure
	assert_output --partial "arcpanel-tool"
	assert [ ! -e "$TMP/libexec" ]
}

@test "build: a source folder must be a clean checkout of the pinned commit" {
	git init -q "$TMP/src"
	git -C "$TMP/src" config user.email test@example.com
	git -C "$TMP/src" config user.name test
	echo one > "$TMP/src/file"
	git -C "$TMP/src" add file
	git -C "$TMP/src" commit -q -m one
	build_env "$(git -C "$TMP/src" rev-parse HEAD)"
	RUST_SRC_DIR="$TMP/src"
	run rust_source
	assert_success
	assert_output "$TMP/src"

	echo two > "$TMP/src/file"
	run rust_source
	assert_failure
	assert_output --partial 'has changes'

	git -C "$TMP/src" commit -q -a -m two
	run rust_source
	assert_failure
	assert_output --partial 'is not at'
}

@test "build: a pin that is no full commit hash is refused" {
	build_env main
	run rust_pin commit
	assert_failure
	run install_rust "$TMP/libexec"
	assert_failure
}

@test "build: the arcpanel package cannot be cross-built" {
	[ -f "$REPO_ROOT/src/arcpanel-build.sh" ] || skip "no build script next to the suite"
	run env TERM=dumb BUILD_DIR="$TMP/cross" bash "$REPO_ROOT/src/arcpanel-build.sh" \
		--arcpanel --cross --noinstall --dontinstalldeps '~localsrc'
	assert_failure
	assert_output --partial 'chroot_build_all.sh'
	assert [ ! -e "$TMP/cross" ]
}

@test "package: the binaries and the units belong to the arcpanel package" {
	local file
	for file in /usr/local/arcpanel/libexec/arcpanel-web /usr/local/arcpanel/libexec/arcpanel-tool \
		/lib/systemd/system/arcpanel-web.socket /lib/systemd/system/arcpanel-web.service; do
		dpkg -L arcpanel | grep -qxF "$file" || skip "the installed package has no $file"
	done
	run stat -c '%U:%G %a' /usr/local/arcpanel/libexec/arcpanel-web /usr/local/arcpanel/libexec/arcpanel-tool
	assert_output "$(printf 'root:root 755\nroot:root 755')"
	run systemd-analyze verify /lib/systemd/system/arcpanel-web.socket /lib/systemd/system/arcpanel-web.service
	assert_success
}
