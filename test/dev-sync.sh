#!/bin/bash
# Development only (not packaged): copy this checkout into an installed
# ArcPanel test server, then prepare the panel app and restart the panel.
#
# Run inside the test server as root, e.g. from Windows:
#   wsl.exe -d arcpanel-test -u root -- bash /mnt/d/project/arcpanel/arcpanel/test/dev-sync.sh
#
# Options:
#   --no-composer   skip `composer install` (vendor/ unchanged)
#   --no-restart    do not restart the arcpanel service
#   --rust-bin=DIR  install the binaries arcpanel-web and arcpanel-tool of DIR, a
#                   release build of arcpanel-rust; without it they must be there

set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
	echo "dev-sync: run as root" >&2
	exit 1
fi

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
composer_step=yes
restart_step=yes
rust_bin=""
for arg in "$@"; do
	case "$arg" in
		--no-composer) composer_step=no ;;
		--no-restart) restart_step=no ;;
		--rust-bin=*) rust_bin="${arg#*=}" ;;
		*)
			echo "dev-sync: unknown option $arg" >&2
			exit 1
			;;
	esac
done

# The panel service and the helper of the commands (E54, E55): binaries that this
# checkout does not hold
for name in arcpanel-web arcpanel-tool; do
	if [ -n "$rust_bin" ]; then
		install -D -o root -g root -m 755 "$rust_bin/$name" "$ARCPANEL/libexec/$name"
	elif [ ! -x "$ARCPANEL/libexec/$name" ]; then
		echo "dev-sync: $ARCPANEL/libexec/$name is missing; name a build of arcpanel-rust with --rust-bin=DIR" >&2
		exit 1
	fi
done

echo "dev-sync: $SRC -> $ARCPANEL"

CHANGED=$(mktemp)
trap 'rm -f "$CHANGED"' EXIT

# Copy without the owner, group and modes of the source: a Windows checkout
# (/mnt/<drive>) reports uid 1000, which is arcpanelweb on a test server, and
# arcpanelweb must never own files that root runs. Changed paths are recorded so
# CRLF line endings of a Windows checkout can be removed afterwards.
sync_tree() {
	local dest="${*: -1}"
	rsync -rlt --no-owner --no-group --chmod=D755,F644 --out-format="${dest}%n" "$@" >> "$CHANGED"
}

copy_file() {
	install -o root -g root -m "$1" "$2" "$3"
	echo "$3" >> "$CHANGED"
}

# Panel app: mirror the source, keep runtime state and installed dependencies.
mkdir -p "$ARCPANEL/web-app"
sync_tree --delete \
	--exclude '/vendor/' \
	--exclude '/storage/' \
	--exclude '/bootstrap/cache/*.php' \
	--exclude '/lang/*.json' \
	--exclude '/config/arc-commands.php' \
	--exclude '/.env' \
	--exclude '/.phpunit.cache/' \
	"$SRC/web-app/" "$ARCPANEL/web-app/"
sync_tree --ignore-existing "$SRC/web-app/storage/" "$ARCPANEL/web-app/storage/"

# The files the panel serves: mirror the build (npm run build)
if [ ! -f "$SRC/panel/public/build/manifest.json" ]; then
	echo "dev-sync: panel/public/build is missing; run npm run build first" >&2
	exit 1
fi
mkdir -p "$ARCPANEL/panel/public"
sync_tree --delete "$SRC/panel/public/" "$ARCPANEL/panel/public/"

# Libraries of the commands (E8): mirror the source, keep the vendor
# directory that Composer installs on the server.
mkdir -p "$ARCPANEL/lib"
sync_tree --delete --exclude '/vendor/' "$SRC/lib/" "$ARCPANEL/lib/"
# CLI and installer files: overwrite, never delete.
sync_tree "$SRC/bin/" "$ARCPANEL/bin/"
sync_tree "$SRC/func/" "$ARCPANEL/func/"
sync_tree "$SRC/install/" "$ARCPANEL/install/"
# The Docker app catalog (E4) mirrors the checkout: removed apps go away
mkdir -p "$ARCPANEL/install/common/apps"
sync_tree --delete "$SRC/install/common/apps/" "$ARCPANEL/install/common/apps/"
chmod 755 "$ARCPANEL"/bin/* "$ARCPANEL/web-app/artisan" "$ARCPANEL/func/internal/mail-wrapper"
find "$ARCPANEL/install" -name '*.sh' -exec chmod 755 {} +
chmod 644 "$ARCPANEL"/install/*.sh

# A command that this checkout deleted; bin/ is not mirrored
rm -f "$ARCPANEL/bin/v-add-sys-dependencies"

# Packaged configuration
copy_file 0644 "$SRC/src/deb/arcpanel/arcpanel-web.socket" /lib/systemd/system/arcpanel-web.socket
copy_file 0644 "$SRC/src/deb/arcpanel/arcpanel-web.service" /lib/systemd/system/arcpanel-web.service
copy_file 0644 "$SRC/src/deb/nginx/arcpanel.service" /lib/systemd/system/arcpanel.service
copy_file 0755 "$SRC/src/deb/nginx/arcpanel" /etc/init.d/arcpanel
copy_file 0644 "$SRC/src/deb/nginx/nginx.conf" "$ARCPANEL/nginx/conf/nginx.conf"
copy_file 0644 "$SRC/src/deb/nginx/panel-proxy.conf" "$ARCPANEL/nginx/conf/panel-proxy.conf"
copy_file 0644 "$SRC/src/deb/nginx/security-headers.conf" "$ARCPANEL/nginx/conf/security-headers.conf"
copy_file 0644 "$SRC/src/deb/nginx/security-headers-files.conf" "$ARCPANEL/nginx/conf/security-headers-files.conf"
copy_file 0644 "$SRC/src/deb/php/php.ini" "$ARCPANEL/php/lib/php.ini"
copy_file 0644 "$SRC/src/deb/php/php-fpm.conf" "$ARCPANEL/php/etc/php-fpm.conf"
if [ -d "$ARCPANEL/web-terminal" ]; then
	# server.js is the ExecStart of the service, so it must stay executable
	copy_file 0755 "$SRC/src/deb/web-terminal/server.js" "$ARCPANEL/web-terminal/server.js"
	copy_file 0644 "$SRC/src/deb/web-terminal/ticket.js" "$ARCPANEL/web-terminal/ticket.js"
	rm -f "$ARCPANEL/web-terminal/web-terminal-session-auth.php"
fi

# Line endings: the repository stores LF only
while IFS= read -r file; do
	if [ -f "$file" ] && grep -qI $'\r' "$file"; then
		sed -i 's/\r$//' "$file"
	fi
done < "$CHANGED"

if [ "$composer_step" = yes ]; then
	export COMPOSER_ALLOW_SUPERUSER=1
	# Dev dependencies are kept so the test suite can run on the server.
	composer install --working-dir="$ARCPANEL/web-app" --no-interaction --no-progress --quiet
fi
if [ "$composer_step" = yes ] || [ ! -d "$ARCPANEL/lib/vendor" ]; then
	COMPOSER_ALLOW_SUPERUSER=1 composer install --working-dir="$ARCPANEL/lib" --no-dev --no-interaction --no-progress --quiet
fi

# The translations of the panel, which the package brings from 4.0 on (E55 spec D12)
mkdir -p "$ARCPANEL/panel/lang"
i18n=$(mktemp)
"$ARCPANEL/libexec/arcpanel-tool" i18n --locale-dir="$ARCPANEL/lib/locale" > "$i18n"
rm -f "$ARCPANEL"/panel/lang/*.json
for lang in $(jq -r 'keys[]' "$i18n"); do
	jq --arg l "$lang" '.[$l]' "$i18n" > "$ARCPANEL/panel/lang/$lang.json"
done
chmod 644 "$ARCPANEL"/panel/lang/*.json
rm -f "$i18n"

"$ARCPANEL/bin/v-add-sys-arcpanel"
"$ARCPANEL/bin/v-add-sys-tenancy"
"$ARCPANEL/bin/v-add-sys-port-registry"
"$ARCPANEL/bin/v-add-sys-node"
"$ARCPANEL/bin/v-add-sys-app-processes"
"$ARCPANEL/bin/v-add-sys-web-templates-meta"
"$ARCPANEL/bin/v-add-sys-panel-files"
if command -v age > /dev/null 2>&1; then
	"$ARCPANEL/bin/v-add-sys-secret-key"
fi
if grep -q "^DOCKER_SYSTEM='yes'" "$ARCPANEL/conf/arcpanel.conf"; then
	"$ARCPANEL/bin/v-add-sys-docker"
fi

if [ "$restart_step" = yes ]; then
	"$ARCPANEL/nginx/sbin/arcpanel-nginx" -t -q
	# The PHP-FPM of a panel before 4.0, which the start script no longer stops
	if [ -s /run/arcpanel-php.pid ]; then
		start-stop-daemon --stop --quiet --oknodo --retry 5 --pidfile /run/arcpanel-php.pid --name arcpanel-php
		rm -f /run/arcpanel-php.sock
	fi
	systemctl restart arcpanel arcpanel-web.service
	if systemctl list-unit-files arcpanel-web-terminal.service > /dev/null 2>&1; then
		systemctl try-restart arcpanel-web-terminal.service || true
	fi
fi

echo "dev-sync: done"
