// The statistics of one account and the object search of REST API v2 (E51 T11), for the
// administrator, a reseller and a user over the demo accounts of setup-accounts.sh. Reads only.
// /me and /stats are in api-v2.contract.js.
// Follows: web-app/app/Http/Controllers/Api/V2/StatsController.php (show), SearchController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['month'] });

const ROLES = ['demoadmin', 'demoreseller', 'demouser'];

function headers(user, kind = 'read') {
	return { Accept: 'application/json', Authorization: `Bearer ${poolKey(user, kind)}` };
}

for (const user of ROLES) {
	test(`${user}: the statistics of an account`, async () => {
		const client = new Browser();
		const auth = headers(user);
		const stats = (step, owner, query = '') =>
			client.send(step, 'GET', `/api/v2/users/${owner}/stats${query}`, { headers: auth });
		const own = await stats('its own months', user);
		assert.equal(own.status, 200);
		await stats('a customer of the reseller', 'democustomer');
		await stats('an account of the administrator', 'demouser');
		await stats('an unknown account', 'nosuchuser');
		await stats('a name no account can have', '-bad-');
		await stats('a page', user, '?limit=1');
		await stats('a page past the end', user, '?limit=5&offset=50');
		await stats('a limit that is no number', user, '?limit=abc');
		await stats('a limit of 0', user, '?limit=0');
		await stats('a negative offset', user, '?limit=1&offset=-1');
	});

	test(`${user}: search`, async () => {
		const client = new Browser();
		const auth = headers(user);
		const search = (step, query) =>
			client.send(step, 'GET', `/api/v2/search${query}`, { headers: auth });
		const found = await search('the demo objects', '?q=demo');
		assert.equal(found.status, 200);
		assert.ok(JSON.parse(found.body).data.length > 1, 'the demo accounts have objects to find');
		await search('spaces around the text', '?q=%20demo%20');
		await search('capitals', '?q=DEMO');
		await search('a domain', '?q=demo.test');
		await search('the records of a zone', '?q=www');
		await search('a mail address', '?q=info@');
		await search('a command', '?q=echo');
		await search('nothing found', '?q=zzz-nothing-zzz');
	});

	test(`${user}: texts the search refuses or finds users with`, async () => {
		const client = new Browser();
		const auth = headers(user);
		const search = (step, query) =>
			client.send(step, 'GET', `/api/v2/search${query}`, { headers: auth });
		await search('no text', '');
		await search('an empty text', '?q=');
		await search('only spaces', '?q=%20%20%20');
		await search('one character', '?q=d');
		await search('one character and spaces', '?q=%20d%20');
		await search('100 characters', `?q=${'d'.repeat(100)}`);
		await search('101 characters', `?q=${'d'.repeat(101)}`);
		await search('a list', '?q[]=demo');
		await search('two words', '?q=demo%20user');
		await search('a slash', '?q=demo/test');
		await search('letters outside ASCII', '?q=d%C3%A9mo');
		await search('markup', '?q=%3Cb%3E');
	});
}

test('keys and methods', async () => {
	const client = new Browser();
	const Accept = 'application/json';
	await client.send('search without a key', 'GET', '/api/v2/search?q=demo', {
		headers: { Accept },
	});
	const write = headers('demoadmin', 'write');
	const body = '{}';
	await client.send('POST search', 'POST', '/api/v2/search?q=demo', { headers: write, body });
	await client.send('POST stats', 'POST', '/api/v2/users/demouser/stats', { headers: write, body });
	for (const user of ROLES) {
		const area = headers(user, 'area');
		await client.send(
			`${user}: search with a key of another area`,
			'GET',
			'/api/v2/search?q=demo',
			{
				headers: area,
			},
		);
		await client.send(`${user}: stats with it`, 'GET', `/api/v2/users/${user}/stats`, {
			headers: area,
		});
	}
});
