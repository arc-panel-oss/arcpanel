// Follows: web-app/app/Http/Controllers/Api/V2/AppProcessController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const owner = 'demouser';
const processes = `/api/v2/users/${owner}/app-processes`;
const missing = `${processes}/ctr-proc-missing.test/web`;

function client(user, kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return (step, method, path, status, body) =>
		browser
			.send(step, method, path, {
				headers,
				...(body !== undefined && { body: JSON.stringify(body) }),
			})
			.then((response) => {
				assert.equal(response.status, status, step);
				return response;
			});
}

test('app process lists, presets and the last task follow the owner tree', async () => {
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const send = client(user);
		const status = user === 'demoreseller' ? 404 : 200;
		await send(`${user}: app processes`, 'GET', processes, status);
		await send(`${user}: presets`, 'GET', `/api/v2/users/${owner}/app-process-presets`, status);
		await send(`${user}: last task`, 'GET', `/api/v2/users/${owner}/app-process-task`, status);
	}
	const read = client(owner);
	await read(
		'presets for a missing domain',
		'GET',
		`/api/v2/users/${owner}/app-process-presets?domain=CTR-proc-missing.test&cwd=.`,
		404,
	);
	await read(
		'presets refuse a parent path',
		'GET',
		`/api/v2/users/${owner}/app-process-presets?domain=x.test&cwd=../etc`,
		422,
	);
});

test('a missing app process cannot be read or changed', async () => {
	const read = client(owner);
	await read('process does not exist', 'GET', missing, 404);
	await read('environment of a missing process', 'GET', `${missing}/env`, 404);
	await read('logs of a missing process', 'GET', `${missing}/logs`, 404);
	const write = client(owner, 'write');
	await write('stop a missing process', 'POST', `${missing}/stop?dry_run=1`, 404);
	await write('delete a missing process', 'DELETE', `${missing}?dry_run=1`, 404);
	// The package of the owner has no app processes: refused before the process is looked up.
	await write('restart without the grant', 'POST', `${missing}/restart?dry_run=1`, 403);
	await write('a task without the grant', 'POST', `${missing}/tasks?dry_run=1`, 403, {
		task: 'migrate',
	});
});

test('app process writes are validated, planned and refused as in PHP', async () => {
	const write = client(owner, 'write');
	await write(
		'a process needs a domain, a name and a preset',
		'POST',
		`${processes}?dry_run=1`,
		422,
		{},
	);
	await write('a custom preset needs a command', 'POST', `${processes}?dry_run=1`, 422, {
		domain: 'ctr-proc-missing.test',
		name: 'web',
		preset: 'custom',
		kind: 'web',
		cpus: '1.234',
	});
	await write('a new process without the grant', 'POST', `${processes}?dry_run=1`, 403, {
		domain: 'CTR-proc-missing.test',
		name: 'queue',
		preset: 'laravel-queue',
		memory_mb: 64,
	});
	await write('reserved environment names', 'PUT', `${missing}/env?dry_run=1`, 422, {
		entries: [{ name: 'HOME', value: '1' }, { name: 'MODE' }, { name: 'MODE', value: 'a\tb' }],
	});
	await write('limits need the CPUs', 'PATCH', `${missing}?dry_run=1`, 422, { memory_mb: 64 });
	await write('a custom task needs a command', 'POST', `${missing}/tasks?dry_run=1`, 422, {
		task: 'custom',
	});
	await write('an unknown task', 'POST', `${missing}/tasks?dry_run=1`, 422, { task: 'deploy' });
	const read = client(owner);
	await read('a read key cannot create a process', 'POST', processes, 403, {
		domain: 'ctr-proc-missing.test',
		name: 'queue',
		preset: 'laravel-queue',
	});
});
