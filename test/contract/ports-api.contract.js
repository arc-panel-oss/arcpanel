// Follows: web-app/app/Http/Controllers/Api/V2/PortController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time'] });

const ports = (user) => `/api/v2/users/${user}/ports`;
const owner = ports('demouser');
const reseller = ports('demoreseller');
const customer = ports('democustomer');

function client(user, kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (step, method, path, status, body) => {
		const response = await browser.send(step, method, path, {
			headers,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, step);
		return JSON.parse(response.body);
	};
}

test('port pools are visible inside the tree', async () => {
	const admin = client('demoadmin');
	const host = client('demoreseller');
	const user = client('demouser');
	await admin('admin reads reseller pool', 'GET', reseller, 200);
	await host('reseller reads own pool', 'GET', reseller, 200);
	await host('reseller reads customer pool', 'GET', customer, 200);
	await host('reseller cannot read unrelated pool', 'GET', owner, 404);
	await user('user reads own pool', 'GET', owner, 200);
	await user('user cannot read reseller pool', 'GET', reseller, 404);
	await admin('unknown account', 'GET', ports('ctr-ghost'), 404);
});

test('reserve and request validate and plan with the write key', async () => {
	const write = client('demouser', 'write');
	const read = client('demouser');
	await write('reserve plan', 'POST', `${owner}/reserve?dry_run=1`, 200, { proto: 'udp' });
	await write('reserve validation', 'POST', `${owner}/reserve`, 422, {
		port: 65536,
		proto: 'icmp',
	});
	await write('request plan', 'POST', `${owner}/request?dry_run=1`, 200, {
		count: 3,
		reason: 'Deploy app',
	});
	await write('request validation', 'POST', `${owner}/request`, 422, { count: 0, reason: '<app>' });
	await read('read key refuses reserve', 'POST', `${owner}/reserve`, 403, { proto: 'tcp' });
	const failed = await write('reserve without a pool', 'POST', `${owner}/reserve`, 422, {
		proto: 'tcp',
	});
	assert.equal(failed.error.step.command, 'v-allocate-user-port');
});

test('transfers and range operations check ownership and port state', async () => {
	const host = client('demoreseller', 'write');
	const admin = client('demoadmin', 'write');
	const user = client('demouser', 'write');
	await host('give plan', 'POST', `${reseller}/give?dry_run=1`, 200, {
		to: 'democustomer',
		count: 2,
	});
	await host('give requires a selection', 'POST', `${reseller}/give`, 422, { to: 'democustomer' });
	await host('give rejects two selections', 'POST', `${reseller}/give`, 422, {
		to: 'democustomer',
		count: 1,
		range: '30000',
	});
	await host('recipient outside the tree', 'POST', `${reseller}/give`, 422, {
		to: 'demouser',
		count: 1,
	});
	await host('cannot grant public access', 'PUT', `${customer}/30000/public-ok`, 403, {
		public_ok: true,
	});
	await host('unheld reclaim', 'POST', `${customer}/30000/reclaim`, 404);
	await admin('public access plan', 'PUT', `${reseller}/30000/public-ok?dry_run=1`, 200, {
		public_ok: true,
	});
	await admin('delete plan', 'DELETE', `${reseller}/30000?dry_run=1&force=1`, 200);
	await user('delete denied for user', 'DELETE', `${owner}/30000`, 403);
	await user('unheld release', 'POST', `${owner}/30000/release`, 404);
	await user('unknown protocol', 'POST', `${owner}/30000/release?proto=sctp`, 422);
	await user('unheld public port', 'PUT', `${owner}/30000/public`, 404, { public: true });
});
