---
type: security
---

- The WebSocket library of the web terminal (`ws` 8.23.1) no longer lets a client exhaust the memory of the terminal service ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)). The fix comes with the package `arcpanel-web-terminal` 1.0.6. Only servers with the web terminal turned on are affected.
- An update of the web terminal package now restarts the running service on every server. Before, it did so only when the administrator account was named `admin`, and other servers went on running the old version until the next restart. The restart closes the open terminal sessions.
