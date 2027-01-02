#!/bin/bash
# Records what the PHP helpers of the v-* commands answer, for the replay tests
# of arcpanel-tool (docs/features/specs/2026-12-22-001-e54-commands-without-panel-php-design.md
# §7.1), or compares both on generated input. Run as root on arcpanel-test:
#
#   record.sh OUT_DIR [SUITE...]           record the suites of cases/ into OUT_DIR
#   record.sh --compare TOOL [SUITE...]    run generated cases on PHP and on the
#                                          binary TOOL and print the differences
#
# The PHP code comes from the commit PHP_COMMIT of the checkout SRC (default: the
# last one before H5 deleted it; a later one of a 3.x line has it, too), unpacked
# in a folder of its own: the installed panel gives only its PHP and is not
# changed.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SRC=${SRC:-$(cd "$here/../.." && pwd)}
ARCPANEL=${ARCPANEL:-/usr/local/arcpanel}
# Not COMPOSER, which names the composer.json for Composer itself
COMPOSER_PHAR=${COMPOSER_PHAR:-$(command -v composer || echo "$ARCPANEL/bin/composer")}

if [ "$(id -u)" -ne 0 ] || [ $# -lt 1 ]; then
	echo "usage (as root): record.sh OUT_DIR [SUITE...] | record.sh --compare TOOL [SUITE...]" >&2
	exit 1
fi

work=$(mktemp -d /root/arcpanel-tool-record.XXXXXX)
trap 'rm -rf "$work"' EXIT
git=(git -c safe.directory='*' -c core.autocrlf=false -C "$SRC")
commit=$("${git[@]}" rev-parse "${PHP_COMMIT:-6193b1de}^{commit}")
"${git[@]}" archive "$commit" bin func lib web-app/app/I18n install/common | tar -x -C "$work"
# Castopod moved to Codeberg; its old address answers with a web page (E54 T21)
sed -i "s|https://code.castopod.org/[^\"']*/castopod-1.15.5.zip|https://codeberg.org/adaures/castopod/releases/download/v1.15.5/Castopod%20Package%20%28zip%29|" \
	"$work/lib/quickinstall/app/WebApp/Installers/Castopod/CastopodSetup.php"
# The libraries of the lock files of that commit, not those of the installed panel
for dir in lib lib/quickinstall; do
	cache=/root/.cache/arcpanel-tool-record/$(sha256sum "$work/$dir/composer.lock" | cut -c1-16)
	if [ ! -f "$cache/vendor/autoload.php" ]; then
		mkdir -p "$cache"
		cp "$work/$dir"/composer.{json,lock} "$cache/"
		COMPOSER_ALLOW_SUPERUSER=1 "$ARCPANEL/php/bin/php" "$COMPOSER_PHAR" install --quiet --no-dev \
			--no-scripts --ignore-platform-reqs --working-dir="$cache"
	fi
	# A copy: the autoloader names files next to its folder
	cp -r "$cache/vendor" "$work/$dir/vendor"
done

RECORD_SRC=$work RECORD_COMMIT=$commit RECORD_PHP=$ARCPANEL/php/bin/php \
	PYTHONDONTWRITEBYTECODE=1 python3 "$here/record.py" "$@"
