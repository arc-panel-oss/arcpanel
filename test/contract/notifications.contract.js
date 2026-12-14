// The notification tray (E50 S3, T15) with notifications of its own: the throw-away account
// ctrnote of setup-accounts.sh starts every run with the same two notifications, which the test
// acknowledges and deletes one by one and then all at once.
// Follows: web-app/app/Http/Controllers/Shell/NotificationController.php
import { test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const USER = 'ctrnote';
const JSON_ACCEPT = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

/** The ids and times of the notifications the run made itself. */
function volatile(ids) {
	return [
		...ids.map((id) => [new RegExp(`\\b${id}\\b`, 'g'), '{id}']),
		[/"(date|time|created_at|createdAt|ago)":"[^"]*"/g, '"$1":"{moment}"'],
	];
}

test('a user acknowledges and deletes notifications', async () => {
	for (const id of Object.keys(cli('v-list-user-notifications', [USER, 'json'], true))) {
		cli('v-delete-user-notification', [USER, id]);
	}
	cli('v-add-user-notification', [USER, 'Contract one', 'The <b>first</b> notice.']);
	cli('v-add-user-notification', [
		USER,
		'Contract two',
		'See <a href="/web/domains">your domains</a>.',
	]);
	const ids = Object.keys(cli('v-list-user-notifications', [USER, 'json'], true)).sort(
		(a, b) => a - b,
	);
	const [first, second] = ids;
	const changes = volatile(ids);

	const browser = await new Browser().signIn(USER);
	const headers = JSON_ACCEPT;
	await browser.send('tray', 'GET', '/_notifications', { headers, volatile: changes });
	await browser.send('acknowledge one', 'POST', `/_notifications/${first}/acknowledge`, {
		form: {},
		headers,
		volatile: changes,
	});
	await browser.send('tray after acknowledging', 'GET', '/_notifications', {
		headers,
		volatile: changes,
	});
	await browser.send('delete one', 'DELETE', `/_notifications/${second}`, {
		form: {},
		headers,
		volatile: changes,
	});
	await browser.send('tray after deleting', 'GET', '/_notifications', {
		headers,
		volatile: changes,
	});
	await browser.send('delete the deleted one', 'DELETE', `/_notifications/${second}`, {
		form: {},
		headers,
		volatile: changes,
	});
	await browser.send('acknowledge all', 'POST', '/_notifications/acknowledge', {
		form: {},
		headers,
		volatile: changes,
	});
	await browser.send('delete all', 'DELETE', '/_notifications', {
		form: {},
		headers,
		volatile: changes,
	});
	await browser.send('tray when empty', 'GET', '/_notifications', { headers, volatile: changes });
	await browser.send('an invalid id', 'DELETE', '/_notifications/abc', { form: {}, headers });
	await browser.send('acknowledge one as a page', 'POST', `/_notifications/${first}/acknowledge`, {
		form: {},
	});
});
