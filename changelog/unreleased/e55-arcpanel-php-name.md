---
type: breaking
attention: true
---

- ArcPanel has no `arcpanel-php` package any more, so `v-list-sys-arcpanel-updates`, the Updates page and `GET /api/v2/system/updates` list it no longer. Scripts that read that row need a change.
- `v-update-sys-arcpanel arcpanel-php` and the `package` value `arcpanel-php` of `POST /api/v2/system/updates` are still accepted and update nothing; the value is marked as deprecated.
