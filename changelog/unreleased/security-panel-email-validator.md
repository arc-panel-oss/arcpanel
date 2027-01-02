---
type: security
---

- The panel app updates its email address validation library (`egulias/email-validator` 4.0.7), which fixes two High advisories: SMTP command injection through line breaks in an address ([GHSA-gqww-hx7q-rvq](https://github.com/egulias/EmailValidator/security/advisories/GHSA-gqww-hx7q-rvq)) and high CPU use on long internationalised domain names ([GHSA-8fc8-4g95-gg3](https://github.com/egulias/EmailValidator/security/advisories/GHSA-8fc8-4g95-gg3)).
