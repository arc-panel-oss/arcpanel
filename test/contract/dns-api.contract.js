// Follows: web-app/app/Http/Controllers/Api/V2/DnsController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'server'] });

const user = 'demouser';
const domain = 'ctrdns.test';
const collection = `/api/v2/users/${user}/dns-zones`;
const zone = `${collection}/${domain}`;
const record = { name: 'WWW2', type: 'a', value: '192.0.2.50' };
const changes = [
	[/"created_at":"[^"\r\n]+"/g, '"created_at":"{time}"'],
	[/"serial":\d+/g, '"serial":0'],
];

function removeZone() {
	if (Object.hasOwn(cli('v-list-dns-domains', [user, 'json'], true), domain)) {
		cli('v-delete-dns-domain', [user, domain]);
	}
}

before(removeZone);
after(removeZone);

function client(account, kind = 'write') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(account, kind)}`,
	};
	return (step, method, path, body) =>
		browser.send(step, method, path, {
			headers,
			volatile: changes,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
}

test('DNS reads follow the owner tree and read-only keys cannot change zones', async () => {
	for (const account of ['demoadmin', 'demoreseller', user]) {
		const send = client(account, 'read');
		await send(`${account}: own zones`, 'GET', `/api/v2/users/${account}/dns-zones`);
		await send(`${account}: customer zones`, 'GET', `${collection}?limit=1&offset=0`);
		await send(`${account}: administrator zones`, 'GET', '/api/v2/users/demoadmin/dns-zones');
		await send(`${account}: missing zone`, 'GET', zone);
		await send(`${account}: write with read-only key`, 'POST', collection, { domain });
	}
});

test('create, change and rebuild a DNS zone', async () => {
	const send = client(user);
	await send('invalid zone', 'POST', collection, { domain: 'localhost', ttl: 0, expiry: 'never' });
	const body = { domain: `www.${domain.toUpperCase()}`, expiry: '2030-12-17' };
	await send('create preview', 'POST', `${collection}?dry_run=1`, body);
	const created = await send('create zone', 'POST', collection, body);
	assert.equal(created.status, 201);
	await send('duplicate zone', 'POST', collection, body);
	await send('get zone', 'GET', zone);
	await send('DNSSEC absent', 'GET', `${zone}/dnssec`);
	await send('set zone TTL and SOA', 'PATCH', zone, { ttl: 1800, soa: `ns1.${domain}.` });
	await send('rebuild denied to user', 'POST', `${zone}/rebuild`);
	await client('demoadmin')('administrator rebuilds zone', 'POST', `${zone}/rebuild`);
});

test('create, query, change and delete DNS records', async () => {
	const send = client(user);
	const records = `${zone}/records`;
	await send('bad record type', 'POST', records, { ...record, type: 'INVALID' });
	await send('invalid address rejected by the command', 'POST', records, {
		...record,
		value: 'invalid',
	});
	await send('create record preview', 'POST', `${records}?dry_run=1`, record);
	const created = await send('create record', 'POST', records, record);
	assert.equal(created.status, 201);
	const id = JSON.parse(created.body).data.id;
	const resource = `${records}/${id}`;
	await send('filter and page records', 'GET', `${records}?type=a&name=www2&limit=1`);
	await send('get record', 'GET', resource);
	await send('record duplicate', 'POST', records, { ...record, name: 'www2', type: 'A' });
	await send('update record', 'PATCH', resource, { ttl: 300, value: '192.0.2.51' });
	await send('suspend record', 'POST', `${resource}/suspend`);
	await send('suspend record again', 'POST', `${resource}/suspend`);
	await send('unsuspend record', 'POST', `${resource}/unsuspend`);
	await send('delete record', 'DELETE', resource);
	await send('missing record', 'GET', resource);
});

test('suspend, resume and delete a DNS zone', async () => {
	const send = client(user);
	await send('suspend', 'POST', `${zone}/suspend`);
	await send('suspend again', 'POST', `${zone}/suspend`);
	await send('unsuspend', 'POST', `${zone}/unsuspend`);
	await send('preview deletion', 'DELETE', `${zone}?dry_run=1`);
	await send('delete', 'DELETE', zone);
	await send('deleted zone', 'GET', zone);
});
