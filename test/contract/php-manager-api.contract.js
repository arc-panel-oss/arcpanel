// Follows: web-app/app/Http/Controllers/Api/V2/{Php,PhpProfile}Controller.php
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, poolKey, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url);

function client(user = 'demoadmin', kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (method, path, status, body, volatile) => {
		const response = await browser.send(`${method} ${path}`, method, `/api/v2/system/php/${path}`, {
			headers,
			volatile,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, path);
		return JSON.parse(response.body);
	};
}

test('PHP runtime inventory, extension plans and task permissions', async () => {
	const read = client();
	const write = client('demoadmin', 'write');
	const { data } = await read('GET', 'versions', 200);
	const installed = data.find((version) => version.installed);
	assert.ok(installed);
	const path = `versions/${installed.version}`;
	const preview = '?dry_run=1';
	await read('GET', path, 200);
	await read('GET', 'versions/99.99', 404);
	await read('GET', 'versions/8.x', 404);
	await read('POST', path + preview, 403);
	const install = await write('POST', path + preview, 200);
	assert.deepEqual(install.data.steps[0].args, ['php', installed.version, '-']);
	await write('DELETE', path + preview, 200);
	const extensions = `${path}/extensions`;
	const { data: modules } = await read('GET', extensions, 200);
	const module = modules.find((row) => row.catalog && row.installed);
	assert.ok(module);
	const extension = `${extensions}/${module.name}`;
	await read('PUT', extension + preview, 403, { cli: !module.cli });
	await write('PUT', extension + preview, 200, { cli: !module.cli });
	await write('DELETE', extension + preview, 200);
	await write('PUT', extension, 422, { installed: false });
	await write('DELETE', `${extensions}/ctr_missing${preview}`, 404);
});

test('PHP ini inventory, validation and a missing backup', async () => {
	const read = client();
	const write = client('demoadmin', 'write');
	const { data } = await read('GET', 'versions', 200);
	const version = data.find((row) => row.installed).version;
	const ini = `versions/${version}/ini/cli`;
	// The day the server was installed
	const installed = volatileKeys('modified_at');
	const { data: file } = await read('GET', `${ini}?raw=1`, 200, undefined, installed);
	assert.ok(file.content);
	await read('GET', `${ini}/backups`, 200);
	const body = { content: '[PHP]\r\nmemory_limit=128M\r\n' };
	const preview = '?dry_run=1';
	await read('PUT', ini + preview, 403, body);
	const checked = await write('PUT', ini + preview, 200, body);
	assert.equal(checked.data.valid, true);
	const malformed = { content: '[PHP]\nmemory_limit = lots\n' };
	const rejected = await write('PUT', ini + preview, 200, malformed);
	assert.equal(rejected.data.valid, false);
	await write('PUT', ini, 422, malformed);
	await write('PATCH', ini + preview, 200, { values: { memory_limit: '256M' } });
	await write('PATCH', ini + preview, 422, { values: { extension: 'example.so' } });
	await write('POST', `${ini}/backups/20000101-000000/restore${preview}`, 404);
});

test('PHP-FPM profile inventory, validation and write plans', async () => {
	const read = client();
	const write = client('demoadmin', 'write');
	const preview = '?dry_run=1';
	const input = { pm: 'static', max_children: 4, max_requests: 0 };
	const create = { name: 'ctr-php-profile', ...input };
	await read('GET', 'profiles?limit=2', 200);
	await read('GET', 'profiles/default', 200);
	await read('GET', 'profiles/ctr-php-profile', 404);
	await read('POST', `profiles${preview}`, 403, create);
	await write('POST', `profiles${preview}`, 200, create);
	await write('POST', `profiles${preview}`, 422, { ...create, pm: 'dynamic' });
	await write('PUT', `profiles/default${preview}`, 200, input);
	await write('PUT', `profiles/default${preview}`, 422, create);
	await write('DELETE', 'profiles/default?force=1&dry_run=1', 200);
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user} cannot administer PHP`, async () => {
		const read = client(user);
		const write = client(user, 'write');
		await read('GET', 'versions', 403);
		await read('GET', 'profiles', 403);
		await write('DELETE', 'versions/8.4?dry_run=1', 403);
		await write('DELETE', 'profiles/default?dry_run=1', 403);
	});
}
