#!/bin/bash
# shellcheck disable=SC2034
# ArcPanel: security headers of the panel's own web server (E39 W5 spec §9,
# docs/features/specs/2026-10-21-002-e39-w5-resources-and-hardening-design.md).
#
# The arcpanel-nginx package ships security-headers.conf, which includes two
# files of the configuration directory that ArcPanel writes:
#   csp.conf   the Content-Security-Policy, with the tool ports (E46) that
#              the single sign-on forms post to
#   hsts.conf  Strict-Transport-Security while PANEL_HSTS is yes, else empty
# Both are included through a glob, so the panel starts without them.

PANEL_NGINX_CONF_DIR="$ARCPANEL/nginx/conf"
PANEL_NGINX="$ARCPANEL/nginx/sbin/arcpanel-nginx"
PANEL_HSTS_MAX_AGE=86400

# The Content-Security-Policy of the panel (spec §9.2)
panel_csp_value() {
	local form="'self'" key port
	for key in WEBMAIL_PORT DB_ADMIN_PORT; do
		port=$(grep -m1 "^$key=" "$ARCPANEL/conf/arcpanel.conf" 2> /dev/null | cut -d"'" -f2)
		if [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]]; then
			form="$form https://\$host:$port"
		fi
	done
	echo "default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action $form"
}

# Write CONTENT to FILE of the configuration directory when it differs; sets
# PANEL_HEADERS_CHANGED
panel_headers_put() {
	local file="$PANEL_NGINX_CONF_DIR/$1" content="$2" tmp
	if [ -f "$file" ] && [ "$(cat "$file")" = "$content" ]; then
		return 0
	fi
	tmp="$file.$$"
	printf '%s\n' "$content" > "$tmp"
	chmod 644 "$tmp"
	mv -f "$tmp" "$file"
	PANEL_HEADERS_CHANGED=yes
}

panel_csp_write() {
	panel_headers_put csp.conf "# Written by v-update-sys-panel-headers (E39 W5), do not edit
add_header Content-Security-Policy \"$(panel_csp_value)\" always;"
}

# Write hsts.conf for yes or no
panel_hsts_write() {
	local content="# Written by v-change-sys-arcpanel-hsts (E39 W5), do not edit"
	if [ "$1" = 'yes' ]; then
		content="$content
add_header Strict-Transport-Security \"max-age=$PANEL_HSTS_MAX_AGE\" always;"
	fi
	panel_headers_put hsts.conf "$content"
}

# Test the panel's NGINX configuration, then reload it when it runs
panel_nginx_reload() {
	"$PANEL_NGINX" -t -c "$PANEL_NGINX_CONF_DIR/nginx.conf" > /dev/null 2>&1 || return "$E_UPDATE"
	if [ -s /run/arcpanel-nginx.pid ]; then
		"$PANEL_NGINX" -c "$PANEL_NGINX_CONF_DIR/nginx.conf" -s reload > /dev/null 2>&1 || true
	fi
}

# Whether browsers trust the panel certificate: it verifies against the
# system's certificate authorities, with the chain of its own file
panel_cert_trusted() {
	local crt="$ARCPANEL/ssl/certificate.crt"
	[ -f "$crt" ] && openssl verify -untrusted "$crt" "$crt" > /dev/null 2>&1
}
