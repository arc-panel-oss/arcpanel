---
type: fixed
---

- Installing, updating or starting a Docker app no longer fails now and then with "failed commit on ref" or "content digest … not found". The check that cron runs every five minutes removed unused images while the app's image was being pulled. It now removes them at most once a day, and never during a pull that the panel started.
