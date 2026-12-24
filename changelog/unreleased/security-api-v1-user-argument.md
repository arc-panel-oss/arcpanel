---
type: security
---

- REST API v1 now checks the user argument of `v-add-web-domain-app`, `v-list-quick-install-app-options` and `v-quick-install-app` like that of every other command: the access key of a user other than the administrator works for that user only. Before, such a key could run them for another user. The permission sets of ArcPanel do not hold these commands, so only servers where an administrator made a permission set with them are affected.
