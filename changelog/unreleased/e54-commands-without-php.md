---
type: breaking
attention: true
---

- The commands run no PHP of the panel for their helpers any more: address and DNS checks, notifications, redirects, two-factor codes, password hashes, the lists of REST API v2, backup schedules, uploads from a URL, the audit log, the malware scan, mails and Quick Install use the binary `arcpanel-tool` of the `arcpanel` package. The commands keep their names, arguments and output. Scripts that call the PHP helpers themselves stop working: `func/audit.php`, `func/backup-schedule.php`, `func/fetch.php`, `func/malware-scan.php`, `func/quickinstall.php`, `func/sys-list.php`, `func/internal/*.php`, `lib/2fa/check.php`, `lib/mail-wrapper.php` (use `func/internal/mail-wrapper`) and the PHP classes of `lib/quickinstall/`.
- Quick Install applications added as PHP classes below `lib/quickinstall/app/WebApp/Installers/` are not found any more.
- `v-quick-install-app apps` and `options` print their lists instead of an error, and `install` keeps a `=` inside the value of an option.
