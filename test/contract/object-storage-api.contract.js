// Follows: web-app/app/Http/Controllers/Api/V2/{ObjectStorageController,BucketController,S3KeyController}.php
//
// arcpanel-test has no Silo (OBJECT_STORAGE_SYSTEM is empty): the suite compares the service of
// the server, the validation and dry runs of its writes, and the 404 of every bucket and S3 key
// route. Every write of the administrator is a dry run, so nothing is installed. The bucket and
// S3 key paths with Silo installed are covered by the Rust integration tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const owner = 'demouser';
const service = '/api/v2/system/object-storage';
const buckets = `/api/v2/users/${owner}/buckets`;
const keys = `/api/v2/users/${owner}/s3-keys`;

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

test('the object storage service is for administrators', async () => {
	await client('demoadmin')('administrator: service', 'GET', service, 200);
	for (const user of ['demoreseller', owner]) {
		await client(user)(`${user}: service`, 'GET', service, 403);
	}
});

test('an install is validated and planned without running', async () => {
	const write = client('demoadmin', 'write');
	await write('install with the default data path', 'POST', `${service}?dry_run=1`, 200, {});
	await write('install with a data path', 'POST', `${service}?dry_run=1`, 200, {
		data_path: '/srv/ctr-silo/',
	});
	await write('install with a null data path', 'POST', `${service}?dry_run=1`, 200, {
		data_path: null,
	});
	await write('a relative data path', 'POST', `${service}?dry_run=1`, 422, {
		data_path: 'srv/silo',
	});
	await write('a data path with a parent segment', 'POST', `${service}?dry_run=1`, 422, {
		data_path: '/srv/../etc',
	});
	await write('a data path that is not text', 'POST', `${service}?dry_run=1`, 422, {
		data_path: ['/srv'],
	});
	await write('a data path that is too long', 'POST', `${service}?dry_run=1`, 422, {
		data_path: `/${'a'.repeat(255)}`,
	});
	await client('demoadmin')('a read key cannot install', 'POST', `${service}?dry_run=1`, 403, {});
	await client('demoreseller', 'write')(
		'a reseller cannot install',
		'POST',
		`${service}?dry_run=1`,
		403,
		{},
	);
	await client(owner, 'write')('a user cannot install', 'POST', `${service}?dry_run=1`, 403, {});
	await client(owner, 'write')(
		'validation comes before the policy',
		'POST',
		`${service}?dry_run=1`,
		422,
		{ data_path: 'x' },
	);
});

test('the endpoint needs an installed service', async () => {
	const endpoint = `${service}/endpoint?dry_run=1`;
	const write = client('demoadmin', 'write');
	await write('publish without Silo', 'PUT', endpoint, 404, { hostname: 's3.example.com' });
	await write('remove without Silo', 'PUT', endpoint, 404, { hostname: null });
	await write('the hostname must be present', 'PUT', endpoint, 422, {});
	await write('a hostname that is no domain', 'PUT', endpoint, 422, {
		hostname: 'not a host',
		letsencrypt: 'maybe',
	});
	await write('a hostname that is too long', 'PUT', endpoint, 422, {
		hostname: `${'a'.repeat(250)}.com`,
	});
	await client('demoadmin')('a read key gets the 404 before the plan', 'PUT', endpoint, 404, {
		hostname: 's3.example.com',
	});
	await client('demoreseller', 'write')('a reseller cannot publish', 'PUT', endpoint, 403, {
		hostname: 's3.example.com',
	});
});

test('without Silo every bucket and S3 key route answers 404', async () => {
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const read = client(user);
		await read(`${user}: every bucket`, 'GET', '/api/v2/buckets', 404);
		await read(`${user}: buckets`, 'GET', buckets, 404);
		await read(`${user}: one bucket`, 'GET', `${buckets}/ctr-media`, 404);
		await read(`${user}: S3 keys`, 'GET', keys, 404);
	}
	const write = client(owner, 'write');
	await write('create a bucket', 'POST', `${buckets}?dry_run=1`, 404, {
		name: 'ctr-media',
		quota_mb: 10,
	});
	await write('an invalid bucket', 'POST', `${buckets}?dry_run=1`, 404, { name: 'A' });
	await write('change a bucket', 'PATCH', `${buckets}/ctr-media?dry_run=1`, 404, {
		quota_mb: 20,
	});
	await write('delete a bucket', 'DELETE', `${buckets}/ctr-media?dry_run=1`, 404);
	await write('create an S3 key', 'POST', `${keys}?dry_run=1`, 404, { name: 'media' });
	await write('delete an S3 key', 'DELETE', `${keys}/CTRKEY123?dry_run=1`, 404);
	await write('a bucket name the route does not match', 'GET', `${buckets}/Ab`, 404);
	await client('demoreseller')('a user outside the tree', 'GET', buckets, 404);
});
