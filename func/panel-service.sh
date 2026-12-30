#!/bin/bash
# shellcheck disable=SC2034
# ArcPanel: the panel service arcpanel-web, its configuration and the folders it
# writes to (E55 spec §3.3, §3.4 and D7,
# docs/features/specs/2026-12-29-001-e55-php-removed-design.md).

PANEL_SERVICE_USER="arcpanelweb"
PANEL_SERVICE_CONF="${PANEL_SERVICE_CONF:-/etc/arcpanel/arcpanel-web.conf}"
# The StateDirectory of arcpanel-web.service
PANEL_SERVICE_STATE="${PANEL_SERVICE_STATE:-/var/lib/arcpanel-web}"

# Write the configuration of the service: the backup folder, BACKUP of
# arcpanel.conf, /backup when that is no absolute path. Everything else is a
# default of the service. Sets PANEL_SERVICE_CHANGED
panel_service_conf_write() {
	local dir content tmp
	PANEL_SERVICE_CHANGED=no
	dir=$(grep -m1 "^BACKUP=" "$ARCPANEL/conf/arcpanel.conf" 2> /dev/null | cut -d"'" -f2)
	dir="${dir%/}"
	[[ "$dir" == /* ]] || dir=/backup
	content="# Written by v-add-sys-arcpanel. Changes are overwritten on the next run.
BACKUP_DIR='$dir'"
	if [ ! -f "$PANEL_SERVICE_CONF" ] || [ "$(cat "$PANEL_SERVICE_CONF")" != "$content" ]; then
		tmp=$(mktemp "$PANEL_SERVICE_CONF.XXXXXX") || return "$E_UPDATE"
		printf '%s\n' "$content" > "$tmp"
		mv -f "$tmp" "$PANEL_SERVICE_CONF"
		PANEL_SERVICE_CHANGED=yes
	fi
	chown "root:$PANEL_SERVICE_USER" "$PANEL_SERVICE_CONF"
	chmod 640 "$PANEL_SERVICE_CONF"
}

# Restart the service when it runs. It lets its commands finish first, and the
# caller may be one of them, so this never waits
panel_service_restart() {
	systemctl --no-block try-restart arcpanel-web.service > /dev/null 2>&1 || true
}

# Create the state directory and the folders FOLDER... in it. The service owns
# the directory, so its user makes the folders: root follows no link there
panel_service_folders() {
	install -d -o "$PANEL_SERVICE_USER" -g "$PANEL_SERVICE_USER" -m 700 "$PANEL_SERVICE_STATE" || return "$E_UPDATE"
	# shellcheck disable=SC2016
	(cd / && runuser -u "$PANEL_SERVICE_USER" -- bash -c '
		cd "$1" || exit 1
		for folder in "${@:2}"; do
			[ ! -L "$folder" ] || rm -f "$folder" || exit 1
			mkdir -p "$folder" && chmod 700 "$folder" || exit 1
		done' _ "$PANEL_SERVICE_STATE" "$@")
}
