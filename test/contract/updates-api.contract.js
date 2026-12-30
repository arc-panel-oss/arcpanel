// Follows: web-app/app/Http/Controllers/Api/V2/{Update,UpdateCenter}Controller.php
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, poolKey, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'] });

function client(user = 'demoadmin', kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (method, path, status, body, volatile) => {
		const response = await browser.send(
			`${method} ${path}`,
			method,
			`/api/v2/system/updates${path}`,
			{
				headers,
				volatile,
				...(body !== undefined && { body: JSON.stringify(body) }),
			},
		);
		assert.ok([status].flat().includes(response.status), `${path}: got ${response.status}`);
		return JSON.parse(response.body);
	};
}

test('package updates and notification settings', async () => {
	const read = client();
	const write = client('demoadmin', 'write');
	const { meta } = await read('GET', '', 200, undefined, volatileKeys('built_at'));
	assert.equal(typeof meta.auto_update, 'boolean');
	await read('POST', '?dry_run=1', 403);
	const plan = await write('POST', '?dry_run=1', 200, { package: 'arcpanel' });
	assert.deepEqual(plan.data.steps[0].args, ['arcpanel-update', 'arcpanel']);
	await write('POST', '?dry_run=1', 200);
	await write('POST', '?dry_run=1', 422, { package: 'other' });
	await write('POST', '?dry_run=1', 422, { package: 'arcpanel', version: '99.0.0' });
	await write('PUT', '/settings?dry_run=1', 200, {
		auto_update: !meta.auto_update,
		send_email: !meta.send_email,
		send_log: !meta.send_log,
	});
	await write('PUT', '/settings?dry_run=1', 422, { send_email: 'on' });
});

test('update policy, history, and dry runs preserve server state', async () => {
	const read = client();
	const write = client('demoadmin', 'write');
	await read('GET', '/policy', 200, undefined, [
		[/"checked_at":"[^"\r\n]+"/g, '"checked_at":"{manifest-checked-at}"'],
		// The manifest is that of the newest release
		[/"generated_at":"[^"\r\n]+"/g, '"generated_at":"{manifest-generated-at}"'],
	]);
	await read('GET', '/history?limit=1', 200);
	const preview = await write('PATCH', '/policy?dry_run=1', 200, {
		window_days: ['wed', 'mon'],
		window_hours: '00-24',
		delay_days: 13,
	});
	assert.equal(preview.data.steps[0].args[1], 'mon,wed');
	await write('PATCH', '/policy?dry_run=1', 422, { window_hours: '10-10' });
	await write('PATCH', '/policy?dry_run=1', 422, { window_days: ['mon', 'mon'] });
	await write('POST', '/resume?dry_run=1', 200);
	await write('POST', '/history/1/rollback?dry_run=1', 200);
	await read('POST', '/resume?dry_run=1', 403);
});

test('release inventory, preflight and query validation', async () => {
	const read = client();
	await read('GET', '/releases?refresh=truthy', 422);
	await read('GET', '/releases?refresh=false', [200, 404]);
	await read('GET', '/releases/99.99.99/preflight', [200, 404], undefined, [
		[/"message":"\d+ MiB free for /g, '"message":"{free-mib} MiB free for '],
	]);
	await read('GET', '/releases/invalid/preflight', 404);
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user} cannot administer updates`, async () => {
		const read = client(user);
		const write = client(user, 'write');
		await read('GET', '', 403);
		await read('GET', '/policy', 403);
		await write('POST', '?dry_run=1', 403);
		await write('POST', '/history/1/rollback?dry_run=1', 403);
	});
}
