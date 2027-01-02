---
type: breaking
attention: true
---

- The panel port is served by the panel service `arcpanel-web`; no PHP answers it any more, and `arcpanel` no longer starts a PHP-FPM of its own. The start script `/etc/init.d/arcpanel` runs the panel's web server only. The service `arcpanel-web` stops and restarts with `systemctl restart arcpanel` and `v-restart-service arcpanel`, and lets the commands that it started finish first.
- `v-list-sys-services` still has one row `arcpanel`. It is `running` only when the panel's web server and the panel service both run, and its CPU and memory are those of both.
- Your own changes to the panel's `nginx.conf` that name `/run/arcpanel-php.sock` or `web-app/` stop working. The settings of requests to the service are in `nginx/conf/panel-proxy.conf`.
- On a panel behind the system's NGINX, the delayed restart of `v-restart-proxy` runs in a systemd unit of its own, so a restart of the panel does not end it.
