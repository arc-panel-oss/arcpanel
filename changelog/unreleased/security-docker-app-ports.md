---
type: security
---

- Closing the port of a running Docker app takes effect at once. Before, the panel showed the port as private while the app stayed reachable from the internet until the check that runs every 5 minutes started it again on the new address, because the firewall does not filter the ports that Docker publishes. "Make private", "Forbid public use" and their API operations now start the app again on `127.0.0.1` before they answer, and "Open to the internet" makes the port reachable right away instead of after the next check.
- While an installation, an update or another task of a Docker app runs, its ports cannot be opened or closed; the command says so. When the app cannot be started on its new address, the change is kept, the error is shown, and the check tries again.
