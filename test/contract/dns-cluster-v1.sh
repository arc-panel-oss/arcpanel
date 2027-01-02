#!/bin/bash
# Exercise the real DNS cluster sender and listener on one disposable Linux panel.
# Run as root on the server of dev-sync.sh. RUST_PORT defaults to 8083, the panel port.
set -euo pipefail

panel=/usr/local/arcpanel
export PATH="$panel/bin:$PATH"
port="${RUST_PORT:-8083}"
user=ctrv1dns
zone=ctrv1dns.example.invalid
address=192.0.2.38
scratch=$(mktemp -d)
config=$(v-list-sys-config json | jq -c '.config | {ROOT_USER, API_V1, API_SYSTEM, API_ALLOWED_IP}')
created_user=
key_id=

cleanup() {
	local result=0
	if [ -n "$key_id" ]; then
		v-delete-access-key "$key_id" > /dev/null || result=1
	fi
	if [ -n "$created_user" ]; then
		v-delete-user "$user" > /dev/null || result=1
	fi
	for setting in API_V1 API_SYSTEM API_ALLOWED_IP; do
		v-change-sys-config-value "$setting" "$(jq -r --arg key "$setting" '.[$key]' <<< "$config")" || result=1
	done
	rm -rf -- "$scratch"
	return "$result"
}
trap cleanup EXIT

password="$(openssl rand -hex 16)Aa1"
v-add-user "$user" "$password" "$user@example.invalid" default > /dev/null
created_user=yes
v-add-dns-domain "$user" "$zone" 127.0.0.1
v-add-dns-record "$user" "$zone" contract A "$address"

# Mount the primary's state only in the sender's namespace. The listener and named
# keep using the real panel state, so the zone reaches the receiver only over HTTPS.
mkdir -p "$scratch/users/$user/dns" "$scratch/conf" "$scratch/queue"
printf "ROLE='user'\n" > "$scratch/users/$user/user.conf"
cp "$panel/data/users/$user/dns.conf" "$scratch/users/$user/dns.conf"
cp "$panel/data/users/$user/dns/$zone.conf" "$scratch/users/$user/dns/$zone.conf"
v-delete-dns-domain "$user" "$zone"

v-change-sys-config-value API_SYSTEM 2
v-change-sys-config-value API_V1 yes
v-change-sys-config-value API_ALLOWED_IP 127.0.0.1
key=$(v-add-access-key "$(jq -r .ROOT_USER <<< "$config")" sync-dns-cluster contract-dns-v1 127.0.0.1 '' json)
key_id=$(jq -r .ACCESS_KEY_ID <<< "$key")
hash="$key_id:$(jq -r .SECRET_ACCESS_KEY <<< "$key")"
sed '/^DNS_CLUSTER\(_SYSTEM\)\?=/d' "$panel/conf/arcpanel.conf" > "$scratch/conf/arcpanel.conf"
printf "DNS_CLUSTER='yes'\nDNS_CLUSTER_SYSTEM='arcpanel'\n" >> "$scratch/conf/arcpanel.conf"
printf "HOST='127.0.0.1' PORT='%s' HASH='%s' DNS_USER='%s' TYPE='api' SUSPENDED='no'\n" \
	"$port" "$hash" "$user" > "$scratch/conf/dns-cluster.conf"

sync_zone() {
	unshare --mount --propagation private bash -euc '
		mount --bind "$1/users" "$2/data/users"
		mount --bind "$1/conf" "$2/conf"
		mount --bind "$1/queue" "$2/data/queue"
		exec "$2/bin/v-sync-dns-cluster" 127.0.0.1
	' bash "$scratch" "$panel"
}

wait_for_record() {
	local expected="$1" answer
	for attempt in {1..10}; do
		if answer=$(dig @127.0.0.1 +short +time=1 +tries=1 "contract.$zone" A) && [ "$answer" = "$expected" ]; then
			return 0
		fi
		sleep 1
	done
	echo "The receiver did not serve the expected A record: ${expected:-absent}" >&2
	return 1
}

sync_zone
wait_for_record "$address"
records="$scratch/users/$user/dns/$zone.conf"
sed -i "s/VALUE='$address'/VALUE='192.0.2.39'/" "$records"
sync_zone
wait_for_record 192.0.2.39
sed -i "/RECORD='contract'/d" "$records"
sync_zone
wait_for_record ''
dig @127.0.0.1 +short +time=1 +tries=1 "$zone" SOA | grep -q .
echo 'DNS cluster creation, update and removal passed'
