// The groups Access keys and SSH keys of REST API v2 (E51 T14): the lists, a key from creation
// to deletion, its restrictions, the sets a key may give, and the refusals of each role. Every
// key of this suite is deleted at the end, the calling key of one test by itself.
// Follows: web-app/app/Http/Controllers/Api/V2/AccessKeyController.php,
// web-app/app/Http/Controllers/Api/V2/SshKeyController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { accessKey, Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** The comment of every key this suite makes. */
const COMMENT = 'contract-keys';
const ADMIN = '/api/v2/users/demoadmin';
const RESELLER = '/api/v2/users/demoreseller';
const USER = '/api/v2/users/demouser';
/** Public keys made for this suite; nobody holds their private parts. */
const ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8g';

function reset() {
	for (const key of Object.values(cli('v-list-access-keys', ['demouser', 'json'], true))) {
		if (key.COMMENT === COMMENT) {
			cli('v-delete-access-key', [key.ACCESS_KEY_ID]);
		}
	}
	for (const key of Object.values(cli('v-list-user-ssh-key', ['demouser', 'json'], true))) {
		if (key.ID.startsWith('contract')) {
			cli('v-delete-user-ssh-key', ['demouser', key.ID]);
		}
	}
}

function headers(user, kind = 'write') {
	return {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
}

/** The root administrator's key without sets: it gives every set, to keys for the loopback. */
function full() {
	return { ...headers('demoadmin', 'read'), Authorization: `Bearer ${accessKey('root-full')}` };
}

/** The id and the secret of a new access key, which no record keeps. */
const NEW_KEY = { id: /"id":"([A-Za-z0-9]{20})"/, secret: /"secret":"([^"]*)"/ };

/** The times of a key, and the comment an SSH key gets when it has none. */
const VOLATILE = [
	[/"created_at":"[^"]*"/g, '"created_at":"{time}"'],
	[/"expires_at":"[^"]*"/g, '"expires_at":"{expiry}"'],
	[/"1[0-9]{9}"/g, '"{expiry}"'],
	[/ [0-9a-f]{32}"/g, ' {comment}"'],
];

function json(client, step, method, path, auth, body, options = {}) {
	return client.send(step, method, path, {
		headers: auth,
		...(body !== undefined && { body: JSON.stringify(body) }),
		volatile: VOLATILE,
		...options,
	});
}

/** An ISO 8601 time `days` from now. */
function inDays(days) {
	return new Date(Date.now() + days * 86_400_000).toISOString();
}

before(reset);
after(reset);

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the keys and sets it reads`, async () => {
		const client = new Browser();
		const auth = headers(user, 'read');
		for (const owner of ['demoreseller', 'democustomer', 'demouser', 'nosuchuser']) {
			await json(client, `SSH keys of ${owner}`, 'GET', `/api/v2/users/${owner}/ssh-keys`, auth);
		}
		await json(client, 'no key', 'GET', `${USER}/access-keys/Nosuchkey00000000000`, auth);
		await json(client, 'a short key', 'GET', `${USER}/access-keys/short`, auth);
		await json(client, 'a limit of 0', 'GET', `${USER}/access-keys?limit=0`, auth);
		await json(client, 'its sets', 'GET', '/api/v2/access-key-sets', auth);
		await json(client, 'sets of a user', 'GET', '/api/v2/access-key-sets?user=demouser', auth);
		await json(client, 'sets of nobody', 'GET', '/api/v2/access-key-sets?user=nosuchuser', auth);
		await json(client, 'sets of an invalid name', 'GET', '/api/v2/access-key-sets?user=-a', auth);
		await json(client, 'sets of no name', 'GET', '/api/v2/access-key-sets?user=', auth);
		await json(client, 'a page of sets', 'GET', '/api/v2/access-key-sets?limit=1', auth);
	});
}

test('administrator: an access key of a user from creation to deletion', async () => {
	const client = new Browser();
	const auth = full();
	const create = (step, body, query = '') => {
		const key = { comment: COMMENT, ...body };
		const once = query === '' ? { once: NEW_KEY } : {};
		return json(client, step, 'POST', `${USER}/access-keys${query}`, auth, key, once);
	};
	const body = {
		permissions: ['v2-read', 'v2-web'],
		allowed_ips: ['127.0.0.1', '::1/128'],
		expires_at: inDays(30),
	};
	await create('plan a create', body, '?dry_run=1');
	const made = await create('create', body);
	assert.equal(made.status, 201);
	const { id } = JSON.parse(made.body).data;
	const key = `${USER}/access-keys/${id}`;
	await json(client, 'read it', 'GET', key, auth);
	await json(client, 'read it under another user', 'GET', `${ADMIN}/access-keys/${id}`, auth);
	await json(client, 'plan its deletion', 'DELETE', `${key}?dry_run=1`, auth);
	await json(client, 'delete it', 'DELETE', key, auth);
	await json(client, 'delete it again', 'DELETE', key, auth);
	await create('without restrictions', { permissions: ['v2-read'], allowed_ips: [] }, '?dry_run=1');
	await create(
		'an address and an expiry',
		{ permissions: ['v2-read'], allowed_ips: ['::1'], expires_at: inDays(2) },
		'?dry_run=1',
	);
	await create('only addresses', { permissions: ['v2-read'], allowed_ips: ['::1'] }, '?dry_run=1');
	await create('addresses outside its own', { permissions: ['v2-read'], allowed_ips: ['::/0'] });
});

test('administrator: validation of an access key', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const create = (step, body) =>
		json(client, step, 'POST', `${USER}/access-keys?dry_run=1`, auth, {
			permissions: ['v2-write'],
			allowed_ips: ['127.0.0.1'],
			...body,
		});
	await json(client, 'nothing', 'POST', `${USER}/access-keys`, auth, {});
	await create('no sets', { permissions: [] });
	await create('a text as sets', { permissions: 'v2-read' });
	await create('an object as sets', { permissions: { a: 'v2-read' } });
	await create('lists written as objects', {
		permissions: { 0: 'v2-read' },
		allowed_ips: { 0: '203.0.113.7' },
	});
	await create('sets of other types', { permissions: [1, null, 'v2 read'] });
	await create('a set twice', { permissions: ['v2-read', 'v2-read'] });
	await create('an unknown set', { permissions: ['v2-read', 'nosuchset'] });
	await create('a set of administrators', { permissions: ['billing'] });
	await create('a quote in the comment', { comment: "it's" });
	await create('a tab in the comment', { comment: 'a\tb' });
	await create('a line break in the comment', { comment: 'a\nb' });
	await create('spaces around the comment', { comment: '  a  ' });
});

test('administrator: validation of the restrictions of an access key', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const create = (step, body) =>
		json(client, step, 'POST', `${USER}/access-keys?dry_run=1`, auth, {
			permissions: ['v2-write'],
			allowed_ips: ['127.0.0.1'],
			...body,
		});
	await create('addresses that are none', {
		allowed_ips: ['example.com', '203.0.113.0/33', '2001:db8::/129', '1.2.3.4/', '1.2.3.4/a'],
	});
	await create('an address twice', { allowed_ips: ['203.0.113.7', '203.0.113.7'] });
	await create('an empty address', { allowed_ips: [''] });
	await create('a text as addresses', { allowed_ips: '203.0.113.7' });
	await create('an expiry in the past', { expires_at: inDays(-1) });
	await create('an expiry that is too late', { expires_at: inDays(1200) });
	await create('an expiry that is no time', { expires_at: 'next friday' });
	await create('an expiry without a time', { expires_at: inDays(5).slice(0, 10) });
	await create('an expiry on a day that is none', { expires_at: '2027-02-30T10:00' });
	await create('an expiry in month 13', { expires_at: '2027-13-01T10:00' });
	await create('an expiry with an offset', {
		expires_at: `${inDays(5).slice(0, 19)}+02:00`,
	});
});

/** The root administrator of the server. */
function rootUser() {
	return cli('v-list-sys-config', ['json'], true).config.ROOT_USER;
}

test('administrator: keys without sets', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const body = { permissions: [] };
	await json(client, 'a key with sets plans one', 'POST', `${ADMIN}/access-keys`, auth, body);
	const own = { permissions: [], allowed_ips: ['127.0.0.1'] };
	const path = '/api/v2/users/{root}/access-keys'.replace('{root}', rootUser());
	await json(client, 'a key without sets plans one', 'POST', `${path}?dry_run=1`, full(), own);
	await json(client, 'for a user', 'POST', `${USER}/access-keys`, auth, body);
});

test('user and reseller: their own keys only', async () => {
	const client = new Browser();
	const user = headers('demouser');
	const body = { permissions: ['v2-write'], comment: COMMENT };
	await json(client, 'plan one', 'POST', `${USER}/access-keys?dry_run=1`, user, body);
	await json(client, 'a set it does not hold', 'POST', `${USER}/access-keys`, user, {
		permissions: ['v2-write', 'v2-web'],
	});
	await json(client, 'of another user', 'POST', `${RESELLER}/access-keys`, user, body);
	const reseller = headers('demoreseller');
	const customer = '/api/v2/users/democustomer';
	await json(client, 'of a customer', 'POST', `${customer}/access-keys`, reseller, body);
	await json(client, 'the keys of a customer', 'GET', `${customer}/access-keys`, reseller);
	const read = headers('demouser', 'read');
	await json(client, 'a read key plans one', 'POST', `${USER}/access-keys?dry_run=1`, read, {
		permissions: ['v2-read'],
	});
});

test('a key deletes itself, whatever its sets', async () => {
	const client = new Browser();
	const admin = full();
	const body = { permissions: ['v2-read'], allowed_ips: ['127.0.0.1', '::1'], comment: COMMENT };
	const made = await json(client, 'create', 'POST', `${USER}/access-keys`, admin, body, {
		once: NEW_KEY,
	});
	const { id, secret } = JSON.parse(made.body).data;
	const own = { ...admin, Authorization: `Bearer ${id}:${secret}` };
	const path = `${USER}/access-keys/${id}`;
	await json(client, 'it plans a key', 'POST', `${USER}/access-keys`, own, {
		permissions: ['v2-read'],
	});
	await json(client, 'it plans its deletion', 'DELETE', `${path}?dry_run=1`, own);
	await json(client, 'it deletes itself', 'DELETE', path, own);
	await json(client, 'it is gone', 'GET', path, own);
});

test('SSH keys from creation to deletion', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const path = `${USER}/ssh-keys`;
	const add = (step, key, query = '') =>
		json(client, step, 'POST', `${path}${query}`, auth, { key });
	await add('plan a key', `${ED25519} contract one`, '?dry_run=1');
	await add('add it', `  ${ED25519} contract one `);
	await add('add it again', `${ED25519} contract one`);
	await add('add it under another comment', `${ED25519} contract two`);
	await json(client, 'the keys', 'GET', path, auth);
	await add('nothing', undefined);
	await add('no key line', 'not a key');
	await add('an unknown type', 'ssh-foo AAAA contract');
	await add('a quote in the comment', `${ED25519} it's`);
	await add('two lines', `${ED25519} a\n${ED25519} b`);
	await add('a key that is none', 'ssh-ed25519 AAAA contract three');
	await json(client, 'plan a deletion', 'DELETE', `${path}/contract%20one?dry_run=1`, auth);
	await json(client, 'delete it', 'DELETE', `${path}/contract%20one`, auth);
	await json(client, 'delete it again', 'DELETE', `${path}/contract%20one`, auth);
	await add('plan a key without a comment', ED25519, '?dry_run=1');
	const user = headers('demouser', 'read');
	await json(client, 'a read key adds', 'POST', path, user, { key: ED25519 });
	await json(client, 'a user adds to another', 'POST', `${ADMIN}/ssh-keys`, user, {
		key: ED25519,
	});
});
