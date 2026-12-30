---
type: breaking
attention: true
---

- `v-add-sys-dependencies` is gone: the commands and the panel have no Composer packages any more. Remove it from your own scripts.
- `v-add-sys-arcpanel` sets up the panel service instead of the PHP application. It writes `/etc/arcpanel/arcpanel-web.conf`, which holds the backup folder; do not edit that file, use `v-change-sys-config-value BACKUP`. `/etc/arcpanel/panel-php-basedir.conf` has no effect any more.
- Uploads, downloads, deploy archives and the request journal of REST API v2 are in `/var/lib/arcpanel-web/` instead of `/usr/local/arcpanel/web-app/storage/app/`. The path that `v-add-fs-upload` and `v-save-fs-file` take changes with it.
