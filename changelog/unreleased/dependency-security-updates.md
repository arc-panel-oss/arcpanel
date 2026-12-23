---
type: security
---

- The libraries of the panel are updated to versions without known advisories of high severity: Laravel 13.48.0, Symfony 8.2.2, Guzzle 8.8.1 and CommonMark 2.11.1 in the panel app, and html-sanitizer 8.2.2 and PHPMailer 7.4.1 in the libraries of the commands. The advisories include requests that could exhaust the memory of the panel (CVE-2026-142610, CVE-2026-142612) and uploads that could point to files of the server (CVE-2026-149603).
