// Follows: web-app/app/Http/Controllers/Api/V2/DoctorController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'server'] });

function client(user, kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (method, path, status, body) => {
		const response = await browser.send(`${method} ${path}`, method, `/api/v2${path}`, {
			headers,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, path);
		return JSON.parse(response.body);
	};
}

const server = '/system/doctor';
const own = '/users/demouser/doctor';
const shop = `${own}/shop.demo.test`;
const customer = '/users/democustomer/doctor';

test('server results, preview scopes, validation and read-only keys', async () => {
	const read = client('demoadmin');
	const write = client('demoadmin', 'write');
	const { data } = await read('GET', server, 200);
	assert.ok(Array.isArray(data.checks));
	for (const [body, scope] of [
		[{}, 'system'],
		[{ all: true }, 'all'],
	]) {
		const preview = await write('POST', `${server}/run?dry_run=1`, 200, body);
		assert.equal(preview.data.steps[0].args[0], scope);
	}
	await write('POST', `${server}/run?dry_run=1`, 422, { all: 'yes' });
	const fix = await write('POST', `${server}/checks/server.fail2ban/fix?dry_run=1`, 200);
	assert.equal(fix.data.steps[0].command, 'v-fix-sys-doctor');
	await write('POST', `${server}/checks/web.dns-a/fix?dry_run=1`, 404);
	await read('POST', `${server}/run?dry_run=1`, 403);
	await read('POST', `${server}/checks/server.fail2ban/fix?dry_run=1`, 403);
});

test('an account sees its domain checks and previews its jobs', async () => {
	const read = client('demouser');
	const write = client('demouser', 'write');
	const { data, meta } = await read('GET', `${own}?limit=1`, 200);
	assert.equal(data.length, 1);
	assert.ok(meta.total >= 1);
	const result = await read('GET', shop, 200);
	assert.ok(Array.isArray(result.data.checks));
	await read('GET', `${own}/missing.example`, 404);
	await read('GET', customer, 404);
	for (const [path, domain] of [
		[own, ''],
		[shop, 'shop.demo.test'],
	]) {
		const preview = await write('POST', `${path}/run?dry_run=1`, 200);
		assert.deepEqual(preview.data.steps[0].args.slice(0, 2), ['demouser', domain]);
	}
	const fix = await write('POST', `${shop}/checks/web.ssl-aliases/fix?dry_run=1`, 200);
	assert.equal(fix.data.steps[0].command, 'v-fix-sys-doctor');
	await write('POST', `${shop}/checks/server.fail2ban/fix?dry_run=1`, 404);
	await read('POST', `${shop}/run?dry_run=1`, 403);
	await read('POST', `${shop}/checks/web.ssl-aliases/fix?dry_run=1`, 403);
});

test('reseller and administrator ownership and server access', async () => {
	const reseller = client('demoreseller', 'write');
	const user = client('demouser', 'write');
	const admin = client('demoadmin');
	await admin('GET', customer, 200);
	await admin('GET', '/users/doctorunknown/doctor', 404);
	await reseller('GET', customer, 200);
	await reseller('POST', `${customer}/customer.demo.test/run?dry_run=1`, 200);
	await reseller('GET', own, 404);
	await reseller('POST', `${shop}/run?dry_run=1`, 404);
	for (const call of [reseller, user]) {
		await call('GET', server, 403);
		await call('POST', `${server}/run?dry_run=1`, 403);
		await call('POST', `${server}/checks/server.fail2ban/fix?dry_run=1`, 403);
	}
});
