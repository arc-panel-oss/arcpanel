---
type: security
---

- The WebSocket library of the web terminal (`ws` 8.23.4) no longer lets a crafted message stop the terminal service ([GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr)). The fix comes with the package `arcpanel-web-terminal` 1.0.7; its update restarts the service and closes the open terminal sessions. Only servers with the web terminal turned on are affected.
