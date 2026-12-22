---
type: security
---

- The page that signs in to phpMyAdmin from the Databases page checked its token in a way that could leave the server's key out, so a token could be forged and a database opened without signing in to the panel. The token is now an HMAC-SHA256 with the server's key over the database host, the database, its owner, the client address and the time, and the address is no longer read from request headers. Only servers with phpMyAdmin single sign-on turned on are affected; the update reinstalls the sign-on page with new keys. Until you update, turn single sign-on off under Server settings > Databases.
- Turning off phpMyAdmin single sign-on now deletes the access key it had created. Before, the key stayed valid; on a server where the sign-on was turned off or reinstalled earlier, delete old access keys named "phpMyAdmin" under Access Keys.
