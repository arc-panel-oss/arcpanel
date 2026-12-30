// Notifications, Logs and the Audit log of REST API v2 (E51 T16). The account demouser gets two
// notifications, three log lines and three logins before its tests; the audit log is read over
// finished days and through the event of a request the suite just made.
// Follows: web-app/app/Http/Controllers/Api/V2/NotificationController.php,
// web-app/app/Http/Controllers/Api/V2/LogController.php,
// web-app/app/Http/Controllers/Api/V2/AuditController.php
import { test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day'], daysBack: 40 });

const USER = 'demouser';
const VOLATILE = [[/"(time|created_at)":"[^"]+"/g, '"$1":"{time}"']];

function headers(user, kind = 'write') {
	return {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
}

function send(client, step, method, path, auth, volatile = VOLATILE) {
	return client.send(step, method, `/api/v2${path}`, { headers: auth, volatile });
}

test('a user reads, acknowledges and deletes its notifications', async () => {
	const list = () => Object.keys(cli('v-list-user-notifications', [USER, 'json'], true));
	for (const id of list()) {
		cli('v-delete-user-notification', [USER, id]);
	}
	cli('v-add-user-notification', [USER, 'Contract one', 'The <b>first</b> &amp; only.']);
	cli('v-add-user-notification', [USER, 'Contract two', 'See <a href="/web">your domains</a>.']);
	const [first, second] = list().sort((a, b) => a - b);
	const volatile = [
		...VOLATILE,
		[new RegExp(`"id":${first}\\b`, 'g'), '"id":"{first}"'],
		[new RegExp(`"id":${second}\\b`, 'g'), '"id":"{second}"'],
		[new RegExp(`(notification |")${first}\\b`, 'g'), '$1{first}'],
	];
	const client = new Browser();
	const auth = headers(USER);
	const ask = (step, method, path) => send(client, step, method, path, auth, volatile);
	await ask('the list', 'GET', '/notifications');
	await ask('a page', 'GET', '/notifications?limit=1&offset=1');
	await ask('a limit of 0', 'GET', '/notifications?limit=0');
	await ask('plan one', 'POST', `/notifications/${first}/acknowledge?dry_run=1`);
	await ask('acknowledge one', 'POST', `/notifications/${first}/acknowledge`);
	await ask('the list after it', 'GET', '/notifications');
	await ask('plan all', 'POST', '/notifications/acknowledge?dry_run=1');
	await ask('acknowledge all', 'POST', '/notifications/acknowledge');
	await ask('acknowledge none', 'POST', '/notifications/99999/acknowledge');
	await ask('plan a deletion', 'DELETE', `/notifications/${first}?dry_run=1`);
	await ask('delete one', 'DELETE', `/notifications/${first}`);
	await ask('delete it again', 'DELETE', `/notifications/${first}`);
	await ask('delete a word', 'DELETE', '/notifications/all');
	await ask('plan to delete all', 'DELETE', '/notifications?dry_run=1');
	await ask('delete all', 'DELETE', '/notifications');
	await ask('the empty list', 'GET', '/notifications');
	const read = headers(USER, 'read');
	await send(client, 'a read key deletes all', 'DELETE', '/notifications', read);
});

test('the logs of a user', async () => {
	// The login-history clear can add an action-log entry. Reset it before
	// clearing the action log, and give both runs an existing log to clear.
	cli('v-delete-user-auth-log', [USER]);
	cli('v-log-action', [USER, 'Info', 'Web', 'Contract log setup.']);
	cli('v-delete-user-log', [USER]);
	for (const n of [1, 2, 3]) {
		cli('v-log-action', [USER, 'Info', 'Web', `Contract entry ${n}.`]);
		const status = n === 2 ? 'failed' : 'success';
		cli('v-log-user-login', [USER, `192.0.2.${n}`, status, 'contract', 'Contract/1.0', 'yes']);
	}
	const client = new Browser();
	const auth = headers('demoadmin', 'read');
	for (const log of ['logs', 'auth-logs']) {
		const path = `/users/${USER}/${log}`;
		await send(client, `${log}: the list`, 'GET', path, auth);
		await send(client, `${log}: a page`, 'GET', `${path}?limit=1&offset=1`, auth);
		await send(client, `${log}: after the end`, 'GET', `${path}?offset=8999`, auth);
		for (const query of [
			'limit=0',
			'limit=1001',
			'limit=x',
			'limit=',
			'offset=9000',
			'offset=-1',
		]) {
			await send(client, `${log}: ${query}`, 'GET', `${path}?${query}`, auth);
		}
	}
	const user = headers(USER);
	await send(client, 'its own logs', 'GET', `/users/${USER}/logs`, user);
	await send(client, 'plan a clear', 'DELETE', `/users/${USER}/logs?dry_run=1`, user);
	await send(client, 'clear', 'DELETE', `/users/${USER}/logs`, user);
	await send(client, 'the cleared log', 'GET', `/users/${USER}/logs`, user);
	await send(client, 'plan to clear logins', 'DELETE', `/users/${USER}/auth-logs?dry_run=1`, user);
	await send(client, 'clear the logins', 'DELETE', `/users/${USER}/auth-logs`, user);
	await send(client, 'the cleared logins', 'GET', `/users/${USER}/auth-logs`, user);
});

test('the logs of other accounts', async () => {
	const client = new Browser();
	const reseller = headers('demoreseller');
	for (const owner of ['democustomer', 'demouser', 'nosuchuser']) {
		for (const log of ['logs', 'auth-logs']) {
			const path = `/users/${owner}/${log}`;
			await send(client, `clear ${log} of ${owner}`, 'DELETE', path, reseller);
		}
	}
	const user = headers(USER, 'read');
	await send(client, 'a user reads another', 'GET', '/users/demoadmin/logs', user);
	await send(client, 'a read key clears', 'DELETE', `/users/${USER}/logs`, user);
	const admin = headers('demoadmin', 'read');
	await send(client, 'the log of nobody', 'GET', '/users/nosuchuser/logs', admin);
});

/** A UTC day, `days` from today. */
function day(days) {
	return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/** What differs between two events of the same request. */
const EVENT = [
	...VOLATILE,
	[/"(id|request_id|access_key|prev|hash)":"[^"]+"/g, '"$1":"{$1}"'],
	[/"total":[1-9][0-9]*/g, '"total":"{total}"'],
];

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the audit log`, async () => {
		const client = new Browser();
		const auth = headers(user, 'read');
		const write = headers(user);
		const ask = (step, path, volatile) => send(client, step, 'GET', path, auth, volatile);
		const past = `from=${day(-30)}&to=${day(-1)}`;
		await ask('finished days', `/audit?${past}`);
		await ask('a page of them', `/audit?${past}&limit=2&offset=1`);
		await ask('their results', `/audit?${past}&result=failed&channel=web&limit=3`);
		await send(client, 'a request', 'POST', '/notifications/acknowledge', write);
		const own = `/audit?action=api.v2.notifications&actor=${user}&limit=1`;
		await ask('its event', own, EVENT);
		await ask('a start after today', `/audit?from=${day(3)}&user=contract-nobody`);
		await ask('empty days', '/audit?from=&to=&user=contract-nobody');
		for (const query of [
			`from=${day(-1)}&to=${day(-2)}`,
			'from=2026-02-30',
			'from=yesterday',
			'actor=a%20b',
			'user=-a',
			'action=Web',
			'result=fine',
			'channel=ssh',
			'limit=0',
			'limit=1001',
			'offset=-1',
			'offset=100000001',
			'user[]=a',
		]) {
			await ask(`refused: ${query}`, `/audit?${query}`);
		}
		await ask('verify finished days', `/audit/verify?${past}`);
		await ask('verify an invalid day', '/audit/verify?from=x');
		await ask('verify a wrong order', `/audit/verify?from=${day(-1)}&to=${day(-2)}`);
	});
}
