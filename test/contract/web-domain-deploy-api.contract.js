// Follows: web-app/app/Http/Controllers/Api/V2/WebDomainDeployController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const owner = 'demouser';
const domain = 'ctrdeploy.test';
const path = (user = owner, host = domain) => `/api/v2/users/${user}/web-domains/${host}/deploy`;
const publisher = {
	issuer: 'https://token.actions.githubusercontent.com',
	repository: 'contract/demo',
	ref: 'main',
};

function removeDomain() {
	if (Object.hasOwn(cli('v-list-web-domains', [owner, 'json'], true), domain)) {
		const row = cli('v-list-web-domain-deploy', [owner, domain, 'json'], true)[domain];
		if (row?.STATE !== 'off') cli('v-delete-web-domain-deploy', [owner, domain]);
		cli('v-delete-web-domain', [owner, domain]);
	}
}

before(() => {
	removeDomain();
	const [ip] = Object.keys(cli('v-list-user-ips', [owner, 'json'], true));
	cli('v-add-web-domain', [owner, domain, ip, 'yes']);
});
after(removeDomain);

const key = (user = owner, kind = 'write') => ({
	Accept: 'application/json',
	'Content-Type': 'application/json',
	Authorization: `Bearer ${poolKey(user, kind)}`,
});

function exchange(client, headers, step, method, url, body, once) {
	return client.send(step, method, url, {
		headers,
		...(body !== undefined && { body: JSON.stringify(body) }),
		...(once && { once }),
	});
}

test('owner scope, off state and validation', async () => {
	const client = new Browser();
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const headers = key(user, 'read');
		await exchange(client, headers, `${user} reads`, 'GET', path());
		await exchange(client, headers, `${user} lists releases`, 'GET', `${path()}/releases?limit=1`);
	}
	const read = key(owner, 'read');
	await exchange(client, read, 'domain missing', 'GET', path(owner, 'missing.test'));
	await exchange(client, read, 'another owner', 'GET', path('demoadmin', 'admin.demo.test'));
	await exchange(client, read, 'read key cannot write', 'PUT', path(), { mode: 'push' });
	const write = key();
	for (const [step, body] of Object.entries({
		'no mode': {},
		'pull fields in push mode': { mode: 'push', branch: 'main', migrate: false },
		'unsupported URL': { mode: 'pull', url: 'file:///tmp/repo' },
		'invalid settings': { keep: 21, shared: ['../outside'], webroot: '/tmp' },
		'publisher requires a repository and an identity': {
			mode: 'push',
			publisher: { issuer: publisher.issuer },
		},
	})) {
		await exchange(client, write, step, 'PUT', `${path()}?dry_run=1`, body);
	}
	await exchange(client, write, 'deploy is off', 'DELETE', path());
});

test('configure pull mode, preview its next deployment and turn it off', async () => {
	const client = new Browser();
	const auth = key();
	const url = path();
	const body = { mode: 'pull', url: 'https://repo.invalid/contract/demo.git', keep: 3 };
	await exchange(client, auth, 'plan pull mode', 'PUT', `${url}?dry_run=1`, body);
	const enabled = await exchange(client, auth, 'enable pull mode', 'PUT', url, body, {
		deploy: /"id":"([a-zA-Z0-9]+)"/,
		deployKey: /"public_key":"((?:[^"\\]|\\.)+)"/,
		webhook: /"webhook_secret":"([^"]+)"/,
	});
	assert.equal(enabled.status, 200);
	const loaded = await exchange(client, auth, 'load pull mode', 'GET', url);
	const config = JSON.parse(loaded.body).data;
	assert.equal(config.public_key, null);
	assert.equal(config.webhook_secret, null);
	await exchange(client, auth, 'plan a deployment', 'POST', `${url}/runs?dry_run=1`, {
		ref: 'release/next',
	});
	await exchange(
		client,
		auth,
		'missing release',
		'POST',
		`${url}/releases/20200101-000000/rollback?dry_run=1`,
	);
	await exchange(client, auth, 'plan disable', 'DELETE', `${url}?dry_run=1`);
	const disabled = await exchange(client, auth, 'disable pull mode', 'DELETE', url);
	assert.equal(disabled.status, 200);
});

test('configure push mode and manage its trusted publishers', async () => {
	const client = new Browser();
	const auth = key();
	const url = path();
	const credentials = { deployPush: /"id":"([a-zA-Z0-9]+)"/ };
	const enabled = await exchange(
		client,
		auth,
		'enable push mode',
		'PUT',
		url,
		{ mode: 'push', webroot: '.' },
		credentials,
	);
	assert.equal(enabled.status, 200);
	await exchange(client, auth, 'try a pull deployment', 'POST', `${url}/runs?dry_run=1`, {});
	await exchange(client, auth, 'change retention', 'PUT', url, { keep: 4 });
	await exchange(
		client,
		auth,
		'publisher preview',
		'POST',
		`${url}/publishers?dry_run=1`,
		publisher,
	);
	const added = await exchange(
		client,
		auth,
		'trust a publisher',
		'POST',
		`${url}/publishers`,
		publisher,
	);
	assert.equal(added.status, 200);
	const id = JSON.parse(added.body).data.publishers[0].id;
	await exchange(
		client,
		auth,
		'publisher removal preview',
		'DELETE',
		`${url}/publishers/${id}?dry_run=1`,
	);
	await exchange(client, auth, 'remove publisher', 'DELETE', `${url}/publishers/${id}`);
	await exchange(client, auth, 'missing publisher', 'DELETE', `${url}/publishers/${id}`);
	await exchange(client, auth, 'disable push mode', 'DELETE', url);
});
