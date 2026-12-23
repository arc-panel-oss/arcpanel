---
type: security
---

- The target of a web domain redirect and the checks of IP addresses, networks and netmasks are stricter: a value that starts with a dash is refused. Before, such a value was not handled safely by commands that run as root. Update every server that has users you do not fully trust.
