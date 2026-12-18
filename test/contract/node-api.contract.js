// Follows: web-app/app/Http/Controllers/Api/V2/{NodeController,NodeAppController}.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const owner = 'demouser';
const account = `/api/v2/users/${owner}/node`;
const apps = `${account}-apps`;
const missing = `${apps}/ctr-node-missing.test`;
const runtime = `${account}/versions/22.0.0`;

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
				volatile: [[/"as_of":"[^"\r\n]+"/g, '"as_of":"{time}"']],
				...(body !== undefined && { body: JSON.stringify(body) }),
			})
			.then((response) => {
				assert.equal(response.status, status, step);
				return response;
			});
}

test('Node.js account and app lists follow the owner tree', async () => {
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const send = client(user);
		const status = user === 'demoreseller' ? 404 : 200;
		await send(`${user}: Node account`, 'GET', account, status);
		await send(`${user}: installable releases`, 'GET', `${account}/releases?limit=1`, status);
		await send(`${user}: installed runtimes`, 'GET', `${account}/versions?limit=1`, status);
		await send(`${user}: hosting apps`, 'GET', apps, status);
		const all = user === 'demoadmin' || user === 'demoreseller' ? 200 : 403;
		await send(`${user}: cross-user apps`, 'GET', '/api/v2/node-apps?limit=1', all);
	}
});

test('Node.js runtime validation, read-only keys and unavailable versions', async () => {
	const read = client(owner);
	await read('unknown runtime packages', 'GET', `${runtime}/packages`, 404);
	const disabled = await read(
		'disabling an already disabled account',
		'PUT',
		`${account}?dry_run=1`,
		200,
		{
			enabled: false,
		},
	);
	assert.deepEqual(JSON.parse(disabled.body).data.steps, []);
	const write = client(owner, 'write');
	await write('enable field is required', 'PUT', account, 422, {});
	await write('installation spec is required', 'POST', `${account}/versions?dry_run=1`, 422, {});
	await write('unknown runtime cannot be deleted', 'DELETE', `${runtime}?dry_run=1`, 404);
	await write(
		'unknown runtime package cannot be deleted',
		'DELETE',
		`${runtime}/packages/pm2?dry_run=1`,
		404,
	);
});

test('a missing Node.js app cannot be read or stopped', async () => {
	const read = client(owner);
	await read('app does not exist', 'GET', missing, 404);
	await read('environment of a missing app', 'GET', `${missing}/env`, 404);
	await read('logs of a missing app', 'GET', `${missing}/logs`, 404);
	const write = client(owner, 'write');
	await write('stop a missing app', 'POST', `${missing}/stop?dry_run=1`, 404);
	await write('delete a missing app', 'DELETE', `${missing}?dry_run=1`, 404);
});

test('Node.js app writes are validated, planned and refused as in PHP', async () => {
	const write = client(owner, 'write');
	await write('an app needs a domain', 'POST', `${apps}?dry_run=1`, 422, {});
	await write('an app domain has no slash', 'POST', `${apps}?dry_run=1`, 422, {
		domain: 'ctr/node.test',
		instances: 0,
	});
	await write('a new app on a missing domain', 'POST', `${apps}?dry_run=1`, 403, {
		domain: 'ctr-node-missing.test',
		start: 'npm:start',
	});
	await write('reserved environment names', 'PUT', `${missing}/env?dry_run=1`, 422, {
		entries: [{ name: 'PORT', value: '1' }, { name: 'MODE' }, { name: 'MODE' }],
	});
	await write('an invalid npm script', 'POST', `${missing}/build?dry_run=1`, 422, {
		script: '-x',
	});
	await write('an invalid scale', 'PATCH', `${missing}?dry_run=1`, 422, { instances: 2 });
	// The package of the owner has no Node.js: refused before the app is looked up.
	await write(
		'install without Node.js in the package',
		'POST',
		`${missing}/install?dry_run=1`,
		403,
	);
	await write(
		'restart without Node.js in the package',
		'POST',
		`${missing}/restart?dry_run=1`,
		403,
	);
	const read = client(owner);
	await read('a read key cannot create an app', 'POST', `${apps}?dry_run=1`, 403, {
		domain: 'ctr-node-missing.test',
	});
	await read('detect without package.json', 'GET', `${apps}/detect/ctr-node-missing.test`, 200);
	await read('detect refuses a parent path', 'GET', `${apps}/detect/x.test?cwd=../etc`, 422);
	await read('a log cursor of a missing app', 'GET', `${missing}/logs?after=%21`, 404);
	const admin = client('demoadmin');
	await admin('cross-user apps of one user', 'GET', `/api/v2/node-apps?user=${owner}`, 200);
	await admin('cross-user apps of an unknown user', 'GET', '/api/v2/node-apps?user=ctrghost', 404);
});
