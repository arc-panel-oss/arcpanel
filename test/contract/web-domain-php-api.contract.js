// Follows: web-app/app/Http/Controllers/Api/V2/WebDomainPhpController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const path = '/api/v2/users/demouser/web-domains/shop.demo.test/php';

function exchange(client, key, step, method, url, body) {
	return client.send(step, method, url, {
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${key}`,
		},
		...(body !== undefined && { body: JSON.stringify(body) }),
	});
}

test('get PHP and PHP pool settings within the owner tree', async () => {
	const client = new Browser();
	for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
		const key = poolKey(user, 'read');
		await exchange(client, key, `${user}: version and profile`, 'GET', path);
		await exchange(client, key, `${user}: settings and limits`, 'GET', `${path}/settings`);
	}
	const key = poolKey('demouser', 'read');
	await exchange(
		client,
		key,
		'unknown domain',
		'GET',
		path.replace('shop.demo.test', 'missing.test'),
	);
	await exchange(
		client,
		key,
		'another owner',
		'GET',
		path.replace('demouser/web-domains/shop', 'demoadmin/web-domains/admin'),
	);
	const adminRead = poolKey('demoadmin', 'read');
	const adminPhp = path.replace('demouser/web-domains/shop', 'demoadmin/web-domains/admin');
	await exchange(client, adminRead, 'read key: PHP version', 'PUT', adminPhp, { version: '8.4' });
	await exchange(client, adminRead, 'read key: reset settings', 'DELETE', `${adminPhp}/settings`);
});

test('validate and plan the PHP changes of a domain', async () => {
	const client = new Browser();
	const key = poolKey('demouser', 'write');
	await exchange(client, key, 'invalid version and profile', 'PUT', path, {
		version: 'bad',
		profile: '/',
	});
	await exchange(
		client,
		key,
		'keep the current version and profile',
		'PUT',
		`${path}?dry_run=1`,
		{},
	);
	await exchange(client, key, 'invalid settings', 'PUT', `${path}/settings`, {
		memory_limit: '0M',
		post_max_size: 'invalid',
		max_input_vars: 0,
		date_timezone: 'invalid',
	});
	await exchange(client, key, 'plan an edit', 'PUT', `${path}/settings?dry_run=1`, {
		display_errors: 'off',
	});
	await exchange(client, key, 'plan a reset', 'DELETE', `${path}/settings?dry_run=1`);
});

test('set and reset the PHP limits of a dedicated domain', async () => {
	// PHP's switch limiter is shared by all keys of the target account.
	const owner = 'demoreseller';
	const domain = 'ctrphpsettings.test';
	const [ip] = Object.keys(cli('v-list-user-ips', [owner, 'json'], true));
	const client = new Browser();
	const key = poolKey(owner, 'write');
	const own = `/api/v2/users/${owner}/web-domains/${domain}/php`;
	if (Object.hasOwn(cli('v-list-web-domains', [owner, 'json'], true), domain)) {
		cli('v-delete-web-domain', [owner, domain]);
	}
	cli('v-add-web-domain', [owner, domain, ip, 'yes']);
	try {
		const php = await exchange(client, key, 'read current PHP version and profile', 'GET', own);
		assert.equal(php.status, 200);
		const { version, profile, profiles } = JSON.parse(php.body).data;
		const otherProfile = profiles.find((candidate) => candidate !== profile);
		const changed = await exchange(client, key, 'set PHP version and profile', 'PUT', own, {
			version,
			profile: otherProfile ?? profile,
		});
		assert.equal(changed.status, 200);
		const updated = await exchange(client, key, 'set PHP limits', 'PUT', `${own}/settings`, {
			display_errors: 'off',
		});
		assert.equal(updated.status, 200);
		assert.equal(JSON.parse(updated.body).data.settings.display_errors.value, 'off');
		const reset = await exchange(client, key, 'reset PHP limits', 'DELETE', `${own}/settings`);
		assert.equal(reset.status, 200);
		assert.equal(JSON.parse(reset.body).data.settings.display_errors.value, null);
	} finally {
		cli('v-delete-web-domain', [owner, domain]);
	}
});
