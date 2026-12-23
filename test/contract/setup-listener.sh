#!/bin/bash
# The test listener of the Rust panel (E49 spec §6) on the WSL test server arcpanel-test.
#
# Installs the arcpanel-web and arcpanel-tool binaries of a local arcpanel-rust build in
# libexec/, the arcpanel-web.socket and arcpanel-web.service units, the plain allow-list, and a
# second panel nginx server on a test-only port that sends every panel request to the socket of
# arcpanel-web. The panel port keeps serving PHP. No package installs or enables any of this.
#
# Usage (as root): bash setup-listener.sh BIN_DIR [PORT]
#   BIN_DIR  folder with the release binaries arcpanel-web and arcpanel-tool
#   PORT     test port of the listener (default 8093)
#
#        bash setup-listener.sh --remove
#   stops and removes the units, the nginx server and the binaries.
set -euo pipefail

ARCPANEL="${ARCPANEL:-/usr/local/arcpanel}"
LIBEXEC="$ARCPANEL/libexec"
CONF="$LIBEXEC/arcpanel-web.conf"
ALLOW_LIST="$ARCPANEL/data/arcpanel/allow-list"
NGINX_CONF="$ARCPANEL/nginx/conf/nginx.conf"
VHOST="$ARCPANEL/nginx/conf/contract-listener.conf"
INCLUDE_LINE="	include $VHOST; # E49 test listener"
UNITS=/etc/systemd/system
WEB_USER=arcpanelweb

reload_nginx() {
	"$ARCPANEL/nginx/sbin/arcpanel-nginx" -t -c "$NGINX_CONF"
	systemctl reload arcpanel
}

if [ "${1:-}" = "--remove" ]; then
	systemctl disable --now arcpanel-web.socket arcpanel-web.service 2> /dev/null || true
	rm -f "$UNITS/arcpanel-web.socket" "$UNITS/arcpanel-web.service"
	systemctl daemon-reload
	sed -i "\#include $VHOST;#d" "$NGINX_CONF"
	rm -f "$VHOST" "$CONF" "$ALLOW_LIST" "$LIBEXEC/arcpanel-web" "$LIBEXEC/arcpanel-tool"
	reload_nginx
	echo "removed"
	exit 0
fi

BIN_DIR="${1:?usage: setup-listener.sh BIN_DIR [PORT] | --remove}"
PORT="${2:-8093}"
[[ "$PORT" =~ ^[0-9]+$ ]] || {
	echo "invalid port: $PORT" >&2
	exit 1
}

# Binaries (E49 spec §8: both in libexec/ of the panel).
install -d -m 755 "$LIBEXEC"
install -o root -g root -m 755 "$BIN_DIR/arcpanel-web" "$LIBEXEC/arcpanel-web"
install -o root -g root -m 755 "$BIN_DIR/arcpanel-tool" "$LIBEXEC/arcpanel-tool"

# The allow-list as artisan arcpanel:allow-list builds it (BuildAllowList.php): every v-*
# script of bin/ less the root-only commands, sorted; one name per line for arcpanel-web.
ROOT_ONLY="$ARCPANEL/install/common/sudo/root-only"
[ -f "$ROOT_ONLY" ] || {
	echo "no list of root-only commands at $ROOT_ONLY" >&2
	exit 1
}
tmp="$(mktemp)"
find "$ARCPANEL/bin" -maxdepth 1 -type f -name 'v-*' -printf '%f\n' \
	| grep -E '^v-[a-z0-9-]+$' \
	| grep -vxF -f <(tr -d '\r' < "$ROOT_ONLY" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//' | grep -v -e '^$' -e '^#') \
	| LC_ALL=C sort > "$tmp"
install -o root -g "$WEB_USER" -m 640 "$tmp" "$ALLOW_LIST"
rm -f "$tmp"

# Configuration of arcpanel-web (arcpanel_core::Config, KEY='value').
cat > "$CONF" << EOF
INSTALL_DIR='$ARCPANEL'
BIN_PATH='$ARCPANEL/bin'
DATABASE='$ARCPANEL/data/arcpanel/arcpanel.sqlite'
ALLOW_LIST='$ALLOW_LIST'
REQUEST_JOURNAL='/var/lib/arcpanel-web/api-requests'
EOF
chown root:"$WEB_USER" "$CONF"
chmod 640 "$CONF"

# Units (design 16 §4, E49 spec §8): systemd owns the socket, the service runs unprivileged.
cat > "$UNITS/arcpanel-web.socket" << EOF
[Unit]
Description=ArcPanel panel service socket (E49 test listener)

[Socket]
ListenStream=/run/arcpanel-web.sock
SocketUser=$WEB_USER
SocketGroup=$WEB_USER
SocketMode=0660

[Install]
WantedBy=sockets.target
EOF
cat > "$UNITS/arcpanel-web.service" << EOF
[Unit]
Description=ArcPanel panel service (E49 test listener)
Requires=arcpanel-web.socket
After=network.target arcpanel-web.socket

[Service]
Type=notify
User=$WEB_USER
Group=$WEB_USER
# The request journal of the listener (E51 T5), apart from the PHP app's.
StateDirectory=arcpanel-web
StateDirectoryMode=0700
ExecStart=$LIBEXEC/arcpanel-web $CONF
KillMode=mixed
TimeoutStopSec=660
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now arcpanel-web.socket
systemctl restart arcpanel-web.service

# The panel server's own choices, which differ between the nginx.conf of the package and of
# the stable arcpanel-nginx package: the security headers file and an IPv6 listener.
SECURITY_HEADERS=""
if [ -f "$ARCPANEL/nginx/conf/security-headers.conf" ]; then
	SECURITY_HEADERS="include             security-headers.conf;"
fi
SECURITY_HEADERS_FILES=""
if [ -f "$ARCPANEL/nginx/conf/security-headers-files.conf" ]; then
	SECURITY_HEADERS_FILES="include             security-headers-files.conf;"
fi
LISTEN_V6="# no IPv6 listener, as the panel server"
if grep -Eq '^[[:space:]]*listen[[:space:]]+\[::\]:' "$NGINX_CONF"; then
	LISTEN_V6="listen              [::]:$PORT ssl;"
fi

# The web terminal server behind /_shell/ accepts only the panel's own origin (E53 spec §5.5), so
# the listener sends that one. Only this test setup rewrites an origin.
panel_key() {
	grep "^$1=" "$ARCPANEL/conf/arcpanel.conf" | cut -d"'" -f2
}
TERMINAL_PORT="$(panel_key WEB_TERMINAL_PORT)"
PANEL_ORIGIN="https://$(hostname):$(panel_key BACKEND_PORT)"

# The test-only nginx server: static files as the panel server, everything else to
# arcpanel-web with the headers of design 16 §4 and E50 spec D9, overwriting what a client
# sent. Host keeps the port, as HTTP_HOST does for PHP.
cat > "$VHOST" << EOF
# E49 test listener (test/contract/setup-listener.sh); not part of any package.
upstream arcpanel_web {
	server unix:/run/arcpanel-web.sock;
}

server {
	listen              $PORT ssl;
	$LISTEN_V6
	server_name         _;
	root                $ARCPANEL/web-app/public;
	error_page          497 https://\$host:\$server_port\$request_uri;

	ssl_certificate     $ARCPANEL/ssl/certificate.crt;
	ssl_certificate_key $ARCPANEL/ssl/certificate.key;

	$SECURITY_HEADERS

	if (\$anti_replay = 307) { return 307 https://\$host:\$server_port\$request_uri; }
	if (\$anti_replay = 425) { return 425; }

	location ~* \.(map|log|sh|sql|bak|env)$ {
		return 404;
	}

	location / {
		expires off;
		try_files \$uri @arcpanel_web;
	}

	location ^~ /api/ {
		proxy_pass http://arcpanel_web;
		include    $VHOST.headers;
	}

	location = /index.php {
		proxy_pass http://arcpanel_web;
		include    $VHOST.headers;
	}

	location @arcpanel_web {
		proxy_pass http://arcpanel_web;
		include    $VHOST.headers;
	}

	# The internal locations of the panel server's downloads (E51 spec §5.4), so the suite
	# compares the bytes nginx sends for X-Accel-Redirect.
	location ^~ /_arc_files/ {
		internal;
		alias $ARCPANEL/web-app/storage/app/files/downloads/;
		$SECURITY_HEADERS_FILES
		add_header Content-Security-Policy \$upstream_http_content_security_policy always;
	}

	location /backup/ {
		root /;
		internal;
		$SECURITY_HEADERS_FILES
	}

	location /_shell/ {
		proxy_pass         http://127.0.0.1:${TERMINAL_PORT:-8085};
		proxy_http_version 1.1;
		proxy_set_header   Upgrade \$http_upgrade;
		proxy_set_header   Connection "Upgrade";
		proxy_set_header   X-Real-IP \$remote_addr;
		proxy_set_header   Origin "$PANEL_ORIGIN";
	}

	location ^~ /build/ {
		alias $ARCPANEL/web-app/public/build/;
		expires 7d;
		add_header Cache-Control "public";
		$SECURITY_HEADERS
	}

	location ^~ /images/custom/ {
		alias $ARCPANEL/data/white-label/;
	}

	location ^~ /images/ {
		alias $ARCPANEL/lib/images/;
	}

	location = /favicon.ico {
		alias $ARCPANEL/lib/images/favicon.ico;
	}
}
EOF
cat > "$VHOST.headers" << 'EOF'
proxy_http_version 1.1;
proxy_set_header   Connection "";
proxy_set_header   Host $http_host;
proxy_set_header   Early-Data $rfc_early_data;
proxy_set_header   X-Real-IP $remote_addr;
proxy_set_header   X-Forwarded-Proto $scheme;
proxy_set_header   X-Forwarded-For $http_x_forwarded_for;
proxy_set_header   X-ArcPanel-Client-Real-IP $http_x_real_ip;
proxy_set_header   X-ArcPanel-Server-Addr $server_addr;
proxy_read_timeout 600s;
EOF

if ! grep -qF "include $VHOST;" "$NGINX_CONF"; then
	# Before the closing brace of the http block (the last line of the file).
	last="$(grep -n '^}' "$NGINX_CONF" | tail -1 | cut -d: -f1)"
	sed -i "${last}i\\$INCLUDE_LINE" "$NGINX_CONF"
fi
reload_nginx

sleep 1
systemctl is-active arcpanel-web.socket arcpanel-web.service
echo "LISTENER_PORT=$PORT"
