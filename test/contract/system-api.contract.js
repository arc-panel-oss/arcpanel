// Follows: web-app/app/Http/Controllers/Api/V2/{Graph,Ip,SystemPackage,DockerEngine,PortRegistry,ServerSettings}Controller.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'server'] });

function client(user = 'demoadmin', kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (method, path, status, body, redact) => {
		const response = await browser.send(`${method} ${path}`, method, `/api/v2/system/${path}`, {
			headers,
			redact,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, path);
		return JSON.parse(response.body);
	};
}

const DOCKER = volatileKeys('disk_used', 'disk_free', 'images');

test('system inventories and graph validation', async () => {
	const admin = client();
	for (const resource of ['interfaces', 'graphs', 'packages', 'docker', 'ports', 'settings']) {
		// The disk and the images are those of the server
		await admin('GET', resource, 200, undefined, resource === 'docker' ? DOCKER : undefined);
	}
	// The live RRD rotates on five-minute boundaries. Compare the graph identity
	// and validate the shape of the original, unmasked export on each listener.
	const { data: graph } = await admin('GET', 'graphs/la', 200, undefined, [
		[/"(start|end)"\s*:\s*\d+/g, '"$1":0'],
		[/"points"\s*:\s*\[.*\](?=\s*}\s*}$)/s, '"points":[]'],
	]);
	assert.equal(graph.id, 'la');
	assert.equal(graph.period, 'daily');
	assert.ok(graph.step > 0 && graph.end >= graph.start && graph.points.length > 0);
	assert.equal(graph.points[0].time, graph.start);
	assert.equal(graph.points[0].values.length, graph.series.length);
	await admin('GET', 'graphs/ctr-missing', 404);
	await admin('GET', 'graphs/ctr-missing?period=hourly', 422);
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user} cannot read system inventories`, async () => {
		const send = client(user);
		for (const resource of ['interfaces', 'graphs', 'packages', 'docker', 'ports', 'settings']) {
			await send('GET', resource, 403);
		}
	});
}

test('system tasks are planned without changing the server', async () => {
	const send = client('demoadmin', 'write');
	const packages = await send('GET', 'packages?limit=1', 200);
	const [{ slug }] = packages.data;
	await send('POST', `packages/${slug}?dry_run=1`, 200);
	await send('DELETE', `packages/${slug}?dry_run=1`, 200);
	await send('POST', 'packages/ctr-missing?dry_run=1', 404);
	await send('POST', 'docker/install?dry_run=1', 200);
	await client()('POST', 'docker/install?dry_run=1', 403);
});

test('server ports validate and preview their command plans', async () => {
	const send = client('demoadmin', 'write');
	await send('POST', 'ports/allocate?dry_run=1', 200, { user: 'demouser', count: 2 });
	await send('PUT', 'ports/range?dry_run=1', 200, { start: 30000, end: 39999 });
	await send('POST', 'ports/reserved?dry_run=1', 200, { range: '39000-39001' });
	await send('DELETE', 'ports/reserved/39000-39001?dry_run=1', 404);
	await send('POST', 'ports/repair?dry_run=1', 200);
	await send('POST', 'ports/register?dry_run=1', 200, {
		user: 'demouser',
		port: 39000,
		proto: 'tcp',
	});
	await send('POST', 'ports/adopt?dry_run=1', 422, { port: 39000, rule: 9999 });
	await send('POST', 'ports/close-rule?dry_run=1', 200, { rule: 9999 });
});

test('settings validate and preview changes', async () => {
	const send = client('demoadmin', 'write');
	const settings = await send('GET', 'settings', 200);
	await send('PATCH', 'settings/general?dry_run=1', 200, { debug: !settings.data.general.debug });
	await send('PATCH', 'settings/security?dry_run=1', 403, { API_SYSTEM: '1' });
	await send('PATCH', 'settings/general?dry_run=1', 422, { unsupported: true });
	const certificate = await send('PATCH', 'settings/ssl?dry_run=1', 200, {
		certificate: '-----BEGIN CERTIFICATE-----\ncontract-certificate-fixture',
		key: '-----BEGIN PRIVATE KEY-----\ncontract-private-key-fixture',
	});
	assert.equal(certificate.data.steps[0].command, 'v-change-sys-arcpanel-ssl');
	assert.doesNotMatch(JSON.stringify(certificate), /contract-(certificate|private-key)-fixture/);
	await send('PUT', 'settings/plugins/ctr-unknown?dry_run=1', 404, { enabled: true });
	await send('PUT', 'settings/web/php?dry_run=1', 422, { versions: ['99.9'] });
	await send('PUT', 'settings/databases/hosts/mysql/ctr-missing/password?dry_run=1', 404, {
		user: 'placeholder',
		password: 'contract-fixture',
	});
});
