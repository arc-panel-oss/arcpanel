// Follows: web-app/app/Http/Controllers/Api/V2/AlertController.php
//
// Reads the alerts, rules, channels and history of the demo accounts as they are. Every write is
// a dry run or a refusal, so no rule, channel or secret changes and no test message is sent.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Browser, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'] });

function client(user, kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return async (method, path, status, body) => {
		const response = await browser.send(`${method} ${path}`, method, `/api/v2${path}`, {
			headers,
			...(body !== undefined && { body: JSON.stringify(body) }),
		});
		assert.equal(response.status, status, `${method} ${path}: ${response.body}`);
		return JSON.parse(response.body || 'null');
	};
}

const own = '/users/demouser';
const customer = '/users/democustomer';

/** The id of the first channel of `type` in a listing, else of the first channel. */
function channelOf(list, type) {
	const found = list.data.find((channel) => channel.type === type) ?? list.data[0];
	return found?.id;
}

test('open alerts, rules, channels and history are read inside the tree', async () => {
	const read = client('demouser');
	await read('GET', '/alerts', 200);
	await read('GET', `${own}/alerts`, 200);
	const rules = await read('GET', `${own}/alert-rules`, 200);
	assert.ok(rules.data.length > 0);
	await read('GET', `${own}/alert-rules?limit=1`, 200);
	await read('GET', `${own}/alert-rules/${rules.data[0].rule}`, 200);
	await read('GET', `${own}/alert-rules/no.such-rule`, 404);
	await read('GET', `${own}/alert-channels`, 200);
	await read('GET', `${own}/alert-history`, 200);
	await read('GET', `${own}/alert-history?severity=critical&limit=5`, 200);
	await read('GET', `${own}/alert-history?since=2026-01-01`, 200);
	await read('GET', `${own}/alert-history?severity=loud`, 422);
	await read('GET', `${own}/alert-history?rule=Bad_Rule`, 422);
	await read('GET', `${customer}/alerts`, 404);
	await read('GET', '/users/alertsunknown/alert-rules', 404);
});

test('a rule change is validated and planned without running', async () => {
	const write = client('demouser', 'write');
	const rules = await write('GET', `${own}/alert-rules`, 200);
	const path = `${own}/alert-rules/${rules.data[0].rule}`;
	const plan = await write('PUT', `${path}?dry_run=1`, 200, { enabled: false, cooldown: 60 });
	assert.equal(plan.data.steps[0].command, 'v-change-alert-rule');
	await write('PUT', `${path}?dry_run=1`, 200, {
		warning: 21,
		channels: [],
		options: '',
	});
	await write('PUT', `${path}?dry_run=1`, 422, { cooldown: 0 });
	await write('PUT', `${path}?dry_run=1`, 422, { severity: 'loud', for: 2000 });
	await write('PUT', `${path}?dry_run=1`, 422, { channels: ['1'] });
	await write('PUT', `${own}/alert-rules/no.such-rule?dry_run=1`, 404, { enabled: false });
	await client('demouser')('PUT', `${path}?dry_run=1`, 403, { enabled: false });
});

test('channels are validated, planned and refused without running', async () => {
	const write = client('demouser', 'write');
	const list = await write('GET', `${own}/alert-channels`, 200);
	const base = `${own}/alert-channels`;
	const add = await write('POST', `${base}?dry_run=1`, 200, {
		name: 'Contract hook',
		type: 'slack',
		secret: 'https://hooks.example.test/T0/B0/contract',
	});
	assert.equal(add.data.steps[0].command, 'v-add-alert-channel');
	await write('POST', `${base}?dry_run=1`, 200, {
		name: 'Contract mail',
		type: 'email',
		target: 'contract@example.test',
	});
	await write('POST', `${base}?dry_run=1`, 422, { name: 'Chat', type: 'telegram', target: '1' });
	await write('POST', `${base}?dry_run=1`, 422, { name: 'Bad "name"', type: 'email' });
	await write('POST', `${base}?dry_run=1`, 422, { name: 'Pager', type: 'pager' });
	const id = channelOf(list, 'slack');
	if (id) {
		await write('PUT', `${base}/${id}?dry_run=1`, 200, { name: 'Renamed', enabled: false });
		await write('PUT', `${base}/${id}?dry_run=1`, 200, {
			name: 'Renamed',
			enabled: true,
			secret: 'https://hooks.example.test/T0/B0/other',
		});
		await write('PUT', `${base}/${id}?dry_run=1`, 422, { name: 'Renamed' });
		await write('POST', `${base}/${id}/test?dry_run=1`, 200);
		await write('DELETE', `${base}/${id}?dry_run=1`, 200);
		await client('demouser')('POST', `${base}/${id}/test?dry_run=1`, 403);
	}
	const panel = list.data.find((channel) => channel.type === 'panel');
	if (panel) {
		await write('DELETE', `${base}/${panel.id}?dry_run=1`, 403);
	}
	await write('PUT', `${base}/17999999999999?dry_run=1`, 404, { name: 'x', enabled: true });
	await write('DELETE', `${base}/17999999999999?dry_run=1`, 404);
	await write('POST', `${base}/17999999999999/test?dry_run=1`, 404);
	await client('demouser')('POST', base, 403, {
		name: 'Mail',
		type: 'email',
		target: 'a@example.test',
	});
});

test('the server scope is for administrators', async () => {
	const read = client('demoadmin');
	const write = client('demoadmin', 'write');
	const rules = await read('GET', '/system/alert-rules', 200);
	await read('GET', `/system/alert-rules/${rules.data[0].rule}`, 200);
	const channels = await read('GET', '/system/alert-channels', 200);
	await read('GET', '/system/alert-history?limit=3', 200);
	await read('GET', '/alerts', 200);
	await write('PUT', `/system/alert-rules/${rules.data[0].rule}?dry_run=1`, 200, { enabled: true });
	await write('POST', '/system/alert-channels?dry_run=1', 200, {
		name: 'Contract mail',
		type: 'email',
		target: 'contract@example.test',
	});
	const id = channelOf(channels, 'slack');
	if (id) {
		await write('PUT', `/system/alert-channels/${id}?dry_run=1`, 200, {
			name: 'Stub',
			enabled: true,
		});
		await write('POST', `/system/alert-channels/${id}/test?dry_run=1`, 200);
		await write('DELETE', `/system/alert-channels/${id}?dry_run=1`, 200);
	}
	await read('PUT', `/system/alert-rules/${rules.data[0].rule}?dry_run=1`, 403, { enabled: true });
	for (const user of ['demoreseller', 'demouser']) {
		const call = client(user, 'write');
		await call('GET', '/system/alert-rules', 403);
		await call('GET', '/system/alert-channels', 403);
		await call('GET', '/system/alert-history', 403);
		await call('PUT', `/system/alert-rules/${rules.data[0].rule}?dry_run=1`, 403, {
			enabled: false,
		});
	}
});

test('a reseller reaches its customers only', async () => {
	const reseller = client('demoreseller', 'write');
	await reseller('GET', '/alerts', 200);
	await reseller('GET', `${customer}/alert-rules`, 200);
	await reseller('GET', `${customer}/alert-channels`, 200);
	await reseller('GET', `${customer}/alert-history`, 200);
	await reseller('POST', `${customer}/alert-channels?dry_run=1`, 200, {
		name: 'Contract mail',
		type: 'email',
		target: 'contract@example.test',
	});
	await reseller('GET', `${own}/alert-rules`, 404);
	await reseller('PUT', `${own}/alert-rules/ssl.expiring?dry_run=1`, 404, { enabled: false });
});
