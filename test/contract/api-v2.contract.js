// REST API v2 routes Rust serves (E49 P0): /api/v2/me and /api/v2/stats for each role's key,
// and the errors of the group: no key, a bad key, an unknown path, a method it does not take.
// Paths Rust does not serve yet are left out: they answer 404 there by design (E49 spec §6).
// Follows: web-app/app/Http/Controllers/Api/V2/MeController.php, StatsController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessKey, Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['month'] });

const ACCEPT = { Accept: 'application/json' };

/** Live figures of the server, different at every call. */
const STATS = [
	[
		/("(load|uptime|memory|used|free|available|percent|loadAverage|cpu)[A-Za-z]*":)\s*[-0-9.e]+/g,
		'$1{n}',
	],
];

function bearer(user) {
	return { ...ACCEPT, Authorization: `Bearer ${accessKey(user)}` };
}

test('errors without a valid key', async () => {
	const client = new Browser();
	await client.send('me without a key', 'GET', '/api/v2/me', { headers: ACCEPT });
	await client.send('me without Accept', 'GET', '/api/v2/me');
	await client.send('me with a malformed key', 'GET', '/api/v2/me', {
		headers: { ...ACCEPT, Authorization: 'Bearer nonsense' },
	});
	await client.send('me with an unknown key', 'GET', '/api/v2/me', {
		headers: {
			...ACCEPT,
			Authorization: 'Bearer AAAAAAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
		},
	});
	await client.send('me with Basic', 'GET', '/api/v2/me', {
		headers: { ...ACCEPT, Authorization: 'Basic dXNlcjpwYXNz' },
	});
	await client.send('unknown path without a key', 'GET', '/api/v2/no-such-route', {
		headers: ACCEPT,
	});
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: me and stats`, async () => {
		const client = new Browser();
		const headers = bearer(user);
		await client.send('me', 'GET', '/api/v2/me', { headers });
		await client.send('me with a trailing slash', 'GET', '/api/v2/me/', { headers });
		await client.send('HEAD me', 'HEAD', '/api/v2/me', { headers });
		await client.send('POST me', 'POST', '/api/v2/me', { headers, body: '{}' });
		await client.send('stats', 'GET', '/api/v2/stats', { headers, volatile: STATS });
		await client.send('unknown path', 'GET', '/api/v2/no-such-route', { headers });
	});
}

test('root administrator: me and stats with a full-access key', async () => {
	const client = new Browser();
	const headers = bearer('root-full');
	const me = await client.send('me with a full-access key', 'GET', '/api/v2/me', { headers });
	const stats = await client.send('stats with a full-access key', 'GET', '/api/v2/stats', {
		headers,
		volatile: STATS,
	});
	assert.equal(me.status, 200);
	assert.equal(stats.status, 200);
});
