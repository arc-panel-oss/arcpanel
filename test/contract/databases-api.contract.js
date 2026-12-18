// Follows: web-app/app/Http/Controllers/Api/V2/DatabaseController.php
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { BASE, Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const user = 'demouser';
const name = 'ctrdb';
const database = `${user}_${name}`;
const collection = `/api/v2/users/${user}/databases`;
const resource = `${collection}/${database}`;
const timestamps = [[/"(created_at|as_of)":"[^"\r\n]+"/g, '"$1":"{time}"']];

function clear() {
	if (Object.hasOwn(cli('v-list-databases', [user, 'json'], true), database)) {
		cli('v-delete-database', [user, database]);
	}
}

before(clear);
after(clear);

function client(account, kind = 'write') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(account, kind)}`,
	};
	return (step, method, path, body, redact) =>
		browser.send(step, method, path, {
			headers,
			volatile: timestamps,
			...(body !== undefined && { body: JSON.stringify(body) }),
			...(redact && { redact }),
		});
}

test('database lists and write access follow the owner tree', async () => {
	for (const account of ['demoadmin', 'demoreseller', user]) {
		const send = client(account, 'read');
		await send(`${account}: all databases`, 'GET', '/api/v2/databases');
		await send(`${account}: owner databases`, 'GET', `${collection}?limit=1`);
		await send(`${account}: administrator databases`, 'GET', '/api/v2/users/demoadmin/databases');
		await send(`${account}: missing database`, 'GET', resource);
		await send(`${account}: readonly cannot delete`, 'DELETE', `${resource}?dry_run=1`);
	}
});

test('database creation and validation', async () => {
	const send = client(user);
	const password = `Ct9!${randomBytes(18).toString('hex')}`;
	const body = { name, db_user: name, password, type: 'mysql' };
	const redact = [[new RegExp(password, 'g'), '{test-password}']];
	await send('requires name and password', 'POST', collection, { name: 'bad/name' });
	await send(
		'reject a host outside the list',
		'POST',
		`${collection}?dry_run=1`,
		{ ...body, host: 'nosuch.test' },
		redact,
	);
	await send('create preview', 'POST', `${collection}?dry_run=1`, body, redact);
	const created = await send('create database', 'POST', collection, body, redact);
	assert.equal(created.status, 201);
	assert.equal(created.body.includes(password), false);
	await send('duplicate database', 'POST', collection, body, redact);
	await send('created database', 'GET', resource);
});

test('change the database user, rotate its password and plan an export', async () => {
	const send = client(user);
	await send('change database user preview', 'PATCH', `${resource}?dry_run=1`, {
		db_user: `${name}new`,
	});
	await send('change database user', 'PATCH', resource, { db_user: `${name}new` });
	const password = `Ct9!${randomBytes(18).toString('hex')}`;
	const redact = [[new RegExp(password, 'g'), '{test-password}']];
	const plan = await send(
		'password preview',
		'PUT',
		`${resource}/password?dry_run=1`,
		{ password },
		redact,
	);
	assert.equal(plan.body.includes(password), false);
	await send('rotate password', 'PUT', `${resource}/password`, { password }, redact);
	await send('dump preview', 'POST', `${resource}/dump?dry_run=1`);
	await send('rebuild denied to user', 'POST', `${resource}/rebuild`);
	await client('demoadmin')('administrator rebuilds', 'POST', `${resource}/rebuild`);
});

test('download the database through the internal nginx location', async () => {
	// The gzip archive carries the dump time, so check the downloaded bytes on both apps.
	const response = await fetch(`${BASE}${resource}/dump`, {
		method: 'POST',
		headers: {
			Accept: 'application/gzip',
			Authorization: `Bearer ${poolKey(user)}`,
		},
	});
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('content-type'), 'application/gzip');
	assert.match(
		response.headers.get('content-disposition') ?? '',
		/^attachment; filename="[^"]+\.sql\.gz"$/,
	);
	const archive = Buffer.from(await response.arrayBuffer());
	assert.match(gunzipSync(archive).toString('utf8'), /^-- (?:MySQL|MariaDB) dump/m);
});

test('suspend, resume and delete the database', async () => {
	const send = client(user);
	await send('suspend', 'POST', `${resource}/suspend`);
	await send('suspend again', 'POST', `${resource}/suspend`);
	await send('unsuspend', 'POST', `${resource}/unsuspend`);
	await send('delete preview', 'DELETE', `${resource}?dry_run=1`);
	await send('delete', 'DELETE', resource);
	await send('deleted database', 'GET', resource);
});
