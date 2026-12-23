---
type: security
---

- The system log and the error log no longer record the arguments of commands that Quick Install runs for a user. They could hold the password of a new database or of the application's administrator. Older entries stay in `/var/log/arcpanel/system.log` and `error.log`, which only root can read, until the logs are rotated.
