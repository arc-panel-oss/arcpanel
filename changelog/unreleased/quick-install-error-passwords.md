---
type: security
---

- When a command of a Quick Install failed or took longer than its limit of five minutes, the error held the whole command line, with the passwords of the new database and of the application's administrator. It was printed by `v-quick-install-app install` and `v-add-web-domain-app` and kept in the log of the install, which its page shows. The error now names the command only. If an install failed on your server, change the passwords you gave it.
