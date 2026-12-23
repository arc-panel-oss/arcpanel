// The web terminal (E53 T18): the page and the ticket for each role. A ticket is compared by its
// shape and by the fields it signs; the signature itself is checked by the terminal server in the
// Playwright suite.
// Follows: web-app/app/Http/Controllers/TerminalController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url);

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(user, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the page', 'GET', '/terminal');
		await browser.send('a page with a token', 'GET', '/account', { record: false });
		// The record keeps no ticket, although each one lives 30 seconds.
		const redact = [[/"ticket":"[\w-]+\.[\w-]{43}"/g, '"ticket":"{ticket}"']];
		const answer = await browser.json('the ticket', 'POST', '/terminal/ticket', {}, { redact });
		if (answer.status === 200) {
			const { ticket } = answer.data;
			const payload = JSON.parse(Buffer.from(ticket.split('.')[0], 'base64url').toString());
			assert.deepEqual(Object.keys(payload), ['u', 'exp', 'n']);
			assert.equal(payload.u, user);
			assert.match(payload.n, /^[0-9a-f]{32}$/);
			const left = payload.exp - Date.now() / 1000;
			assert.ok(left > 20 && left <= 31, `a ticket of 30 seconds, not ${left}`);
		}
	});
}
