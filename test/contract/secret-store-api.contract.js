// The secret store of REST API v2 (E51 T15): a secret from creation to deletion, its value and
// versions, the names a path takes, the validation and the refusals of each role. No record holds
// a value, because no answer does. The secrets of the suite are deleted at the end.
// Follows: web-app/app/Http/Controllers/Api/V2/SecretController.php
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { differs: ['id'] });

const PATH = '/api/v2/users/demouser/secrets';
/** A text of this file, no secret of anyone. */
const VALUE = 'contract value';
// Two servers never give one value the same fingerprint
const VOLATILE = [
	[/"(updated_at|created_at)":"[^"]+"/g, '"$1":"{time}"'],
	...volatileKeys('fingerprint'),
];

function reset() {
	for (const user of ['demouser', 'demoreseller']) {
		const secrets = cli('v-list-user-secret-store', [user, 'json'], true);
		for (const name of Object.keys(secrets).filter((name) => name.startsWith('/contract/'))) {
			cli('v-delete-user-secret', [user, name, 'yes']);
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

function json(client, step, method, path, auth, body) {
	return client.send(step, method, path, {
		headers: auth,
		...(body !== undefined && { body: JSON.stringify(body) }),
		volatile: VOLATILE,
	});
}

before(reset);
after(reset);

/** The secrets path, the name and the key of `user` in one part of the flow. */
function flow(user) {
	const owner = user === 'demoreseller' ? 'demoreseller' : 'demouser';
	const path = `/api/v2/users/${owner}/secrets`;
	const name = `contract/${user}`;
	return { path, name, one: `${path}/${name}`, client: new Browser(), auth: headers(user) };
}

// Each secret command takes seconds, so the flow of a secret is cut into parts with keys of
// their own: none may last longer than the minute of the rate limit.
for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: create a secret`, async () => {
		const { path, name, client, auth } = flow(user);
		const body = { name: `/${name}`, value: VALUE, description: 'Contract secret' };
		await json(client, 'plan a create', 'POST', `${path}?dry_run=1`, auth, body);
		await json(client, 'create', 'POST', path, auth, body);
		await json(client, 'create it again', 'POST', path, auth, body);
		await json(client, 'the list', 'GET', path, auth);
		await json(client, 'a page', 'GET', `${path}?limit=1&offset=0`, auth);
	});

	test(`${user}: read it and change its value`, async () => {
		const { path, one, client, auth } = flow(user);
		await json(client, 'read it', 'GET', one, auth);
		await json(client, 'read it encoded', 'GET', `${path}/%2Fcontract%2F${user}`, auth);
		await json(client, 'read it with a slash', 'GET', `${one}/`, auth);
		const value = `${one}/value`;
		await json(client, 'plan a value', 'PUT', `${value}?dry_run=1`, auth, { value: 'other' });
		await json(client, 'a value', 'PUT', value, auth, { value: ' two\nlines ', restart: true });
	});

	test(`${user}: roll it back and describe it`, async () => {
		const { one, client, auth } = flow(user);
		const rollback = `${one}/rollback`;
		await json(client, 'plan a rollback', 'POST', `${rollback}?dry_run=1`, auth, { version: 1 });
		await json(client, 'roll back', 'POST', rollback, auth, { version: 1, restart: false });
		await json(client, 'a version that is gone', 'POST', rollback, auth, { version: 99 });
		await json(client, 'plan a note', 'PATCH', `${one}?dry_run=1`, auth, { description: 'x' });
		await json(client, 'a note', 'PATCH', one, auth, { description: 'Another note' });
	});

	test(`${user}: clear the note and delete it`, async () => {
		const { one, client, auth } = flow(user);
		await json(client, 'no note', 'PATCH', one, auth, { description: null });
		await json(client, 'plan its deletion', 'DELETE', `${one}?dry_run=1`, auth);
		await json(client, 'plan a forced one', 'DELETE', `${one}?dry_run=1&force=1`, auth);
		await json(client, 'delete it', 'DELETE', one, auth);
		await json(client, 'delete it again', 'DELETE', one, auth);
		await json(client, 'read the deleted one', 'GET', one, auth);
	});
}

test('validation', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const create = (step, body) =>
		json(client, step, 'POST', `${PATH}?dry_run=1`, auth, {
			name: '/contract/a',
			value: VALUE,
			...body,
		});
	await json(client, 'nothing', 'POST', PATH, auth, {});
	await create('a name without a slash', { name: 'contract' });
	await create('a name of six parts', { name: '/a/b/c/d/e/f' });
	await create('a name with dots', { name: '/a/../b' });
	await create('a name that ends in a dot', { name: '/a/.' });
	await create('a name with spaces around', { name: ' /contract/a ' });
	await create('a name with a line break', { name: '/contract/a\n' });
	await create('a number as a name', { name: 5 });
	await create('an empty value', { value: '' });
	await create('a value of spaces', { value: '   ' });
	await create('a number as a value', { value: 5 });
	await create('a value with a NUL byte', { value: 'a\0b' });
	await create('a value that is too long', { value: 'a'.repeat(32769) });
	await create('a quote in the note', { description: 'a"b' });
	await create('a bar in the note', { description: 'a|b' });
	await create('a note that is too long', { description: 'a'.repeat(256) });
	const one = `${PATH}/contract/none`;
	await json(client, 'a value of nothing', 'PUT', `${one}/value`, auth, {});
	await json(client, 'a restart that is none', 'PUT', `${one}/value`, auth, {
		value: VALUE,
		restart: 'maybe',
	});
	await json(client, 'a value of no secret', 'PUT', `${one}/value`, auth, { value: VALUE });
	await json(client, 'a version that is none', 'POST', `${one}/rollback`, auth, { version: 'x' });
	await json(client, 'version 0', 'POST', `${one}/rollback`, auth, { version: 0 });
	await json(client, 'a note of nothing', 'PATCH', one, auth, {});
});

test('names in the path', async () => {
	const client = new Browser();
	const auth = headers('demouser', 'read');
	for (const name of [
		'none',
		'a/../b',
		'%2Fa%2F..%2Fb',
		'a%20b',
		'a//b',
		'value',
		'a/value',
		'.',
	]) {
		await json(client, `the secret ${name}`, 'GET', `${PATH}/${name}`, auth);
	}
	await json(client, 'a method it does not take', 'PUT', `${PATH}/none`, auth, {});
	await json(client, 'a limit of 0', 'GET', `${PATH}?limit=0`, auth);
});

test('other accounts and a read key', async () => {
	const client = new Browser();
	const body = { name: '/contract/x', value: VALUE };
	const read = headers('demouser', 'read');
	await json(client, 'a read key creates', 'POST', PATH, read, body);
	await json(client, 'a read key deletes', 'DELETE', `${PATH}/contract/x`, read);
	await json(client, 'a user lists another', 'GET', '/api/v2/users/demoadmin/secrets', read);
	const reseller = headers('demoreseller');
	const customer = '/api/v2/users/democustomer/secrets';
	await json(client, 'a reseller lists a customer', 'GET', customer, reseller);
	await json(client, 'a reseller plans for a customer', 'POST', `${customer}?dry_run=1`, reseller, {
		name: '/contract/x',
		value: VALUE,
	});
	await json(client, 'a reseller lists another', 'GET', PATH, reseller);
	const admin = headers('demoadmin', 'read');
	await json(client, 'nobody', 'GET', '/api/v2/users/nosuchuser/secrets', admin);
});
