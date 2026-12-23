#!/bin/bash
# The throw-away accounts of the contract suite (E49 spec §7) on the WSL test server
# arcpanel-test, made again on every run on the package default with generated passwords:
#   ctr2fa   2FA turned on, for the second factor (LOGINS_DIR/ctr2fa.totp holds the secret)
#   ctrnote  for the notification tray, whose tests change its notifications, the password
#            reset and the webmail endpoints (mail account info@ctrmail.invalid, its password
#            in LOGINS_DIR/info.ctrmail.invalid.pass)
# Writes LOGINS_DIR/<user>.pass, mode 600; never prints a password or the secret. `--remove`
# deletes the accounts and their files.
#
# Usage (as root): bash setup-accounts.sh LOGINS_DIR [--remove]
set -euo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
BIN="$ARCPANEL/bin"
DIR="${1:?usage: setup-accounts.sh LOGINS_DIR [--remove]}"
USER_NAME=ctr2fa

for user in ctr2fa ctrnote; do
	"$BIN/v-delete-user" "$user" > /dev/null 2>&1 || true
	rm -f "$DIR/$user.pass" "$DIR/$user.totp" "$DIR/$user.step"
done
rm -f "$DIR/info.ctrmail.invalid.pass"
if [ "${2:-}" = "--remove" ]; then
	exit 0
fi

umask 077
mkdir -p "$DIR"
for user in ctr2fa ctrnote; do
	# The name users-pages.contract.js gives ctrnote: with another one every page with the
	# account switcher would differ between the first run and the second.
	name=$([ "$user" = ctrnote ] && echo "Contract Owner" || true)
	head -c 64 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 20 > "$DIR/$user.pass"
	"$BIN/v-add-user" "$user" "$(cat "$DIR/$user.pass")" "$user@example.invalid" default "$name" > /dev/null
done

# The code of the pending secret, as the 2FA BATS suite computes it (RobThree, never a QR code).
totp() {
	"$ARCPANEL/php/bin/php" -r '
		require "/usr/local/arcpanel/lib/vendor/autoload.php";
		$qr = new class implements RobThree\Auth\Providers\Qr\IQRCodeProvider {
			public function getQRCodeImage(string $t, int $s): string { throw new LogicException(); }
			public function getMimeType(): string { return "image/svg+xml"; }
		};
		echo (new RobThree\Auth\TwoFactorAuth($qr, "ArcPanel"))->getCode($argv[1]);
	' "$1"
}
"$BIN/v-add-user-2fa" "$USER_NAME" json | jq -r .SECRET > "$DIR/$USER_NAME.totp"
"$BIN/v-change-user-2fa" "$USER_NAME" "$(totp "$(cat "$DIR/$USER_NAME.totp")")" json > /dev/null
# The step of the code just used: the tests wait for a later one.
echo $(($(date +%s) / 30)) > "$DIR/$USER_NAME.step"

# The mail account of the webmail suite: its password changes and changes back in each run.
MAIL_DOMAIN=ctrmail.invalid
head -c 64 /dev/urandom | tr -dc 'A-Za-z0-9' | head -c 20 > "$DIR/info.$MAIL_DOMAIN.pass"
"$BIN/v-add-mail-domain" ctrnote "$MAIL_DOMAIN" no no no > /dev/null
"$BIN/v-add-mail-account" ctrnote "$MAIL_DOMAIN" info "$(cat "$DIR/info.$MAIL_DOMAIN.pass")" > /dev/null
echo "ctr2fa: 2FA on; ctrnote made with info@$MAIL_DOMAIN"
