---
type: changed
---

- The `arcpanel` package holds the programs `arcpanel-tool` and `arcpanel-web` in `libexec/`. The commands use the first one in place of PHP helpers. The second is the next panel service: its units `arcpanel-web.socket` and `arcpanel-web.service` are installed but off, and the panel stays on PHP.
