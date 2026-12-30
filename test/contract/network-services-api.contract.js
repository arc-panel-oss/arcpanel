// Follows: web-app/app/Http/Controllers/Api/V2/{Service,Ip,Firewall*}Controller.php
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'server'] });

function client(user = 'demoadmin', kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: 'Bearer ' + poolKey(user, kind),
	};
	return async (method, path, status, body, redact) => {
		const response = await browser.send(method + ' ' + path, method, '/api/v2/system/' + path, {
			headers,
			redact,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, path);
		return JSON.parse(response.body);
	};
}

const serviceCounters = [
	[/"(cpu|memory_mb|uptime_minutes)"\s*:\s*-?\d+(?:\.\d+)?/g, '"$1":0'],
	[/"load"\s*:\s*\[[^\]]*\]/g, '"load":[]'],
];

test('read live service status and logs', async () => {
	const send = client();
	const { data, meta } = await send('GET', 'services', 200, undefined, serviceCounters);
	assert.ok(data.length && meta.hostname);
	const { data: report } = await send('GET', 'services/status/cpu', 200, undefined, [
		[/"text":".*"(?=}}$)/s, '"text":""'],
	]);
	assert.equal(report.kind, 'cpu');
	assert.ok(report.text);
	await send('GET', 'services/status/unknown', 404);
	const { data: log } = await send('GET', 'services/arcpanel/logs?lines=2', 200, undefined, [
		[/"lines":\[.*\](?=}}$)/s, '"lines":[]'],
	]);
	assert.ok(log.lines.length <= 2);
	await send('GET', 'services/arcpanel/logs?lines=501', 422);
	await send('GET', 'services/ctr-missing/logs', 404);
});

test('service actions and reboot are planned', async () => {
	const send = client('demoadmin', 'write');
	const { data, meta } = await send('GET', 'services', 200, undefined, serviceCounters);
	const service = data.find((row) => row.name !== 'arcpanel').name;
	for (const action of ['start', 'stop', 'restart']) {
		await send('POST', 'services/' + service + '/' + action + '?dry_run=1', 200);
	}
	await send('POST', 'services/arcpanel/stop?dry_run=1', 403);
	await send('POST', 'services/ctr-missing/restart?dry_run=1', 404);
	await send('POST', 'restart?dry_run=1', 422, { confirm_hostname: 'ctr-other-host' });
	await send('POST', 'restart?dry_run=1', 200, { confirm_hostname: meta.hostname });
	await client()('POST', 'restart?dry_run=1', 403, { confirm_hostname: meta.hostname });
});

for (const user of ['demoreseller', 'demouser']) {
	test(user + ' cannot manage the server', async () => {
		const send = client(user);
		for (const path of [
			'services',
			'ips',
			'firewall/status',
			'firewall/rules',
			'firewall/ipsets',
			'firewall/bans',
		]) {
			await send('GET', path, 403);
		}
	});
}

test('IP inventory and plans', async () => {
	const send = client('demoadmin', 'write');
	const {
		data: [ip],
	} = await send('GET', 'ips?limit=1', 200);
	const path = 'ips/' + encodeURIComponent(ip.ip);
	await send('GET', path, 200);
	await send('GET', 'ips/192.0.2.254', 404);
	const payload = {
		ip: '192.0.2.254',
		interface: ip.interface,
		netmask: '255.255.255.0',
		owner: ip.owner,
	};
	await send('POST', 'ips?dry_run=1', 200, payload);
	await send('POST', 'ips?dry_run=1', 409, { ...payload, ip: ip.ip });
	await send('POST', 'ips?dry_run=1', 422, { ...payload, interface: 'ctr-missing' });
	await send('PATCH', path + '?dry_run=1', 200, { name: 'example.test' });
	await send('DELETE', path + '?dry_run=1', 200);
	await send('POST', 'ips/refresh?dry_run=1', 200);
});

test('firewall rules preserve validation and ordering', async () => {
	const send = client('demoadmin', 'write');
	await send('GET', 'firewall/status', 200, undefined, [
		[/"checked_at":"[^"]*"/g, '"checked_at":""'],
	]);
	const { data } = await send('GET', 'firewall/rules', 200);
	const first = 'firewall/rules/' + data[0].id;
	const editable = data.find((rule) => !rule.managed);
	const rule = 'firewall/rules/' + editable.id;
	await send('GET', rule, 200);
	await send('GET', 'firewall/rules/999999999', 404);
	const input = {
		action: 'drop',
		protocol: 'tcp',
		port: 39998,
		source: '192.0.2.254',
		comment: 'contract fixture',
	};
	await send('POST', 'firewall/rules?dry_run=1', 200, input);
	await send('POST', 'firewall/rules?dry_run=1', 422, {
		...input,
		comment: 'arcpanel-port-39998-demouser',
	});
	await send('PATCH', rule + '?dry_run=1', 200, { comment: 'contract fixture' });
	await send('DELETE', rule + '?dry_run=1', 200);
	await send('POST', first + '/move?dry_run=1', 422, { direction: 'up' });
	await send('POST', rule + '/suspend?dry_run=1', 200);
	await send('POST', rule + '/unsuspend?dry_run=1', 200);
});

test('firewall IP lists and bans', async () => {
	const send = client('demoadmin', 'write');
	await send('GET', 'firewall/ipsets', 200);
	await send('POST', 'firewall/ipsets?dry_run=1', 200, {
		name: 'ctr-t30',
		source: 'https://example.invalid/list',
		ip_version: 'v4',
	});
	await send('DELETE', 'firewall/ipsets/ctr-t30?dry_run=1', 404);
	await send('GET', 'firewall/bans', 200);
	await send('POST', 'firewall/bans?dry_run=1', 200, { ip: '192.0.2.254', chain: 'ssh' });
	await send('DELETE', 'firewall/bans/SSH/192.0.2.254?dry_run=1', 404);
});
