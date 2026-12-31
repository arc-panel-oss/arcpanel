---
type: breaking
attention: true
---

- The panel ships without PHP. The `arcpanel` package holds no PHP application and no Composer packages, and the installers no longer install `arcpanel-php`. The PHP of your web domains is not affected.
- `arcpanel-php` 9.0 is a transitional package without files. An upgraded server replaces the PHP of the panel with it; you can remove it.
- Scripts that ran `/usr/local/arcpanel/php/bin/php` need the system's `php` instead.
