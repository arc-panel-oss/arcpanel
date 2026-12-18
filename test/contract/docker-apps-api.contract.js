// Follows: web-app/app/Http/Controllers/Api/V2/DockerAppController.php,
// web-app/app/Http/Controllers/Api/V2/DockerCatalogController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const owner = 'demouser';
const apps = `/api/v2/users/${owner}/docker-apps`;
const missing = `${apps}/ctr-missing`;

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

test('Docker app lists and the catalog follow the owner tree and the role', async () => {
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const send = client(user);
		await send(`${user}: Docker apps`, 'GET', apps, user === 'demoreseller' ? 404 : 200);
		await send(`${user}: catalog`, 'GET', '/api/v2/docker-catalog', 200);
	}
	const read = client(owner);
	await read('a catalog slug that is not one', 'GET', '/api/v2/docker-catalog/Bad_Slug', 404);
	await read(
		'a catalog version that is not one',
		'GET',
		'/api/v2/docker-catalog/uptime-kuma?version=..',
		422,
	);
});

test('a missing Docker app cannot be read or changed', async () => {
	const read = client(owner);
	await read('app does not exist', 'GET', missing, 404);
	await read('environment of a missing app', 'GET', `${missing}/env`, 404);
	await read('logs of a missing app', 'GET', `${missing}/logs`, 404);
	const write = client(owner, 'write');
	await write('stop a missing app', 'POST', `${missing}/stop?dry_run=1`, 404);
	await write('delete a missing app', 'DELETE', `${missing}?dry_run=1&keep_data=1`, 404);
});

test('Docker app writes are validated and refused as in PHP', async () => {
	const write = client(owner, 'write');
	await write('an install needs a slug and a name', 'POST', `${apps}?dry_run=1`, 422, {});
	await write('names and versions are checked', 'POST', `${apps}?dry_run=1`, 422, {
		slug: 'uptime-kuma',
		name: '-bad-',
		version: '..',
		vars: 'TZ=UTC',
	});
	await write('limits need both values', 'PUT', `${missing}/limits?dry_run=1`, 422, {
		cpus: '1.234',
	});
	await write('a domain is required', 'PUT', `${missing}/domain?dry_run=1`, 422, {});
	await write('the environment needs vars', 'PUT', `${missing}/env?dry_run=1`, 422, {});
	await write('an unknown task', 'POST', `${missing}/tasks?dry_run=1`, 422, { action: 'deploy' });
	const read = client(owner);
	await read('a read key cannot install', 'POST', apps, 403, { slug: 'uptime-kuma', name: 'ctr' });
	// The plan gate refuses a read key after the app is looked up: a missing app is 404.
	await read('a read key and a missing app', 'DELETE', missing, 404);
});
