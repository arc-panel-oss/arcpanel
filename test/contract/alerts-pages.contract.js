// Alerts (E53 T23) of an account and of the server for each role: the page with its filters, the
// refusals, the wrong forms, a rule changed and put back, and channels from the first form to
// their deletion. Webhooks go to a stub on this server and the Telegram bot token is refused by
// the command, so nothing leaves the server.
// Follows: web-app/app/Http/Controllers/Alerts/AlertController.php
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const MISSING = '17900000000999';
const volatile = [
	[/20\d\d-\d\d-\d\d \d\d:\d\d(:\d\d)?/g, '{time}'],
	[/\b\d{14}\b/g, '{id}'],
	// The load of the test server, whose alert opens and moves by itself
	[/[\d.]+ per core \(/g, '{load} per core ('],
	[/load [\d.]+ on/g, 'load {load} on'],
	// The evaluator of the server writes the changed thresholds into its open alerts
	[/(data-col="count"[^>]*>)\s*\d+/g, '$1{count}'],
	// PHP compares the id of a channel as a number and checks none (E53 spec §6.2)
	[/(name="channels\[\]" value="[^"]*")\s*(?:checked)?/g, '$1'],
	[/\d+% \(warning \d+%, critical \d+%\)/g, '{usage}'],
];
const scopes = [
	{ scope: 'demouser', base: '/alerts/demouser', user: 'demouser', rule: 'ssl.expiring' },
	{ scope: 'system', base: '/server/alerts', user: 'demoadmin', rule: 'disk.usage' },
];
const channels = (scope) => Object.values(cli('v-list-alert-channels', [scope, 'json'], true));
const rules = (scope) => cli('v-list-alert-rules', [scope, 'json'], true);
const held = {};
let posts = 0;
let stub;
let hook;

function clean() {
	for (const { scope } of scopes) {
		for (const channel of channels(scope).filter(({ NAME }) => NAME.startsWith('Ctr '))) {
			cli('v-delete-alert-channel', [scope, channel.ID]);
		}
	}
}

/** The arguments that put a rule back. */
const values = (row) => [
	row.ENABLED,
	row.WARNING,
	row.CRITICAL,
	row.FOR,
	row.SEVERITY,
	row.COOLDOWN,
	row.CHANNELS,
	row.OPTIONS,
];

before(async () => {
	clean();
	for (const { scope, rule } of scopes) {
		held[scope] = values(rules(scope)[rule]);
	}
	stub = createServer((request, response) => {
		posts += request.method === 'POST' ? 1 : 0;
		const failing = request.url === '/failing';
		response.writeHead(failing ? 500 : 200).end(failing ? 'no' : 'ok');
	});
	await new Promise((ready) => {
		stub.listen(0, '127.0.0.1', ready);
	});
	hook = `http://127.0.0.1:${stub.address().port}`;
});

after(() => {
	stub.close();
	clean();
	for (const { scope, rule } of scopes) {
		cli('v-change-alert-rule', [scope, rule, ...held[scope]]);
		assert.deepEqual(values(rules(scope)[rule]), held[scope], `${scope} ${rule}`);
	}
});

for (const user of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			'/alerts',
			'/alerts/demoadmin',
			'/alerts/demoreseller',
			'/alerts/democustomer',
			'/alerts/demouser',
			'/alerts/system',
			'/alerts/ctr-ghost',
			'/server/alerts',
		]) {
			await browser.send(`the page ${path}`, 'GET', path, { volatile });
		}
	});

	test(`${user}: what is refused`, async () => {
		const browser = await new Browser().signIn(user);
		const targets = ['/alerts/ctr-ghost', '/alerts/demoadmin', '/server/alerts'];
		for (const base of targets.slice(0, user === 'demoadmin' ? 1 : 3)) {
			for (const [method, path] of [
				['PUT', '/rules/backup.failed'],
				['POST', '/channels'],
				['PUT', `/channels/${MISSING}`],
				['DELETE', `/channels/${MISSING}`],
				['POST', `/channels/${MISSING}/test`],
			]) {
				const form = { cooldown: '60', name: 'Ctr no', type: 'email' };
				await browser.change(`${method} ${base}${path}`, method, `${base}${path}`, {
					page: '/account',
					form,
					volatileAfter: volatile,
				});
			}
		}
	});
}

for (const { scope, base, user, rule } of scopes) {
	test(`${scope}: the filters of the history`, async () => {
		const browser = await new Browser().signIn(user);
		for (const query of [
			'tab=rules',
			'tab=channels',
			'tab=history',
			'tab=nothing',
			`rule=${rule}`,
			'rule=ctr.none&severity=critical&period=24h',
			'severity=loud',
			'period=all',
			'period=7d',
			'period=1y',
			'period=all&page=99',
			'page=x',
		]) {
			await browser.send(`the page with ${query}`, 'GET', `${base}?${query}`, { volatile });
		}
	});

	test(`${scope}: a rule`, async () => {
		const browser = await new Browser().signIn(user);
		const page = `${base}?tab=rules`;
		const change = (step, form, name = rule) =>
			browser.change(step, 'PUT', `${base}/rules/${name}`, { page, form, volatileAfter: volatile });
		const good = { enabled: '1', warning: '80', critical: '90', for: '5', cooldown: '120' };
		await change('no such rule', good, 'ctr.none');
		await change('a name no route takes', good, 'CTR');
		for (const [step, wrong] of [
			['no cooldown', { cooldown: '' }],
			['a cooldown of zero', { cooldown: '0' }],
			['a cooldown that is no number', { cooldown: '1h' }],
			['a wrong warning', { warning: '9x' }],
			['a wrong critical', { critical: '-1' }],
			['held too long', { for: '1441' }],
			['a wrong severity', { severity: 'loud' }],
			['a wrong option', { options: 'a;b' }],
			['a wrong switch', { enabled: 'perhaps' }],
			['a wrong channel', { 'channels[]': 'x' }],
			['a channel that does not exist', { 'channels[]': MISSING }],
			['thresholds the wrong way round', { warning: '5', critical: '4.5' }],
		]) {
			await change(step, { ...good, ...wrong });
		}
		await change('on with thresholds', scope === 'system' ? good : { ...good, warning: '95' });
		await change('off without channels', { cooldown: '1440' });
	});

	test(`${scope}: channels`, async () => {
		const browser = await new Browser().signIn(user);
		const page = `${base}?tab=channels`;
		const store = (step, form) =>
			browser.change(step, 'POST', `${base}/channels`, {
				page,
				form,
				volatile,
				volatileAfter: volatile,
			});
		for (const [step, form] of [
			['nothing', {}],
			['no name', { type: 'email', target: 'ops@example.com' }],
			['a quote in the name', { name: "Ctr it's", type: 'email', target: 'ops@example.com' }],
			['a long name', { name: 'x'.repeat(65), type: 'email', target: 'ops@example.com' }],
			['an unknown type', { name: 'Ctr sms', type: 'sms' }],
			['no webhook', { name: 'Ctr hook', type: 'slack' }],
			['a long target', { name: 'Ctr mail', type: 'email', target: 'x'.repeat(513) }],
			['a wrong address', { name: 'Ctr mail', type: 'email', target: 'nobody' }],
			['a wrong webhook', { name: 'Ctr hook', type: 'slack', secret: 'ftp://x/' }],
			['a wrong token', { name: 'Ctr bot', type: 'telegram', target: '42', secret: 'no' }],
		]) {
			await store(step, form);
		}
		await store('an address', { name: 'Ctr mail', type: 'email', target: 'ops@example.com' });
		await store('a webhook', { name: 'Ctr hook', type: 'slack', secret: `${hook}/ok` });
		await store('the name again', { name: 'Ctr hook', type: 'discord', secret: `${hook}/ok` });
		const id = (name) => channels(scope).find(({ NAME }) => NAME === name)?.ID;
		const [mail, webhook] = [id('Ctr mail'), id('Ctr hook')];
		assert.ok(mail && webhook, 'both channels were added');
		const on = (step, method, channel, form, action = '') =>
			browser.change(step, method, `${base}/channels/${channel}${action}`, {
				page,
				form,
				volatile,
				volatileAfter: volatile,
			});
		const before = posts;
		await on('a test message', 'POST', webhook, {}, '/test');
		assert.equal(posts, before + 1, 'the stub got the message');
		await on('a new webhook', 'PUT', webhook, {
			name: 'Ctr hook 2',
			enabled: '1',
			secret: `${hook}/failing`,
		});
		await on('a test message that fails', 'POST', webhook, {}, '/test');
		await on('the webhook stays', 'PUT', webhook, { name: 'Ctr hook', secret: '' });
		await on('another address', 'PUT', mail, {
			name: 'Ctr mail',
			enabled: '1',
			target: 'ops@example.com,two@example.com',
		});
		await on('a wrong address', 'PUT', mail, { name: 'Ctr mail', target: 'nobody' });
		await on('no name', 'PUT', mail, { target: 'ops@example.com' });
		await on('no such channel', 'PUT', MISSING, { name: 'Ctr x' });
		await on('test of no channel', 'POST', MISSING, {}, '/test');
		await on('delete no channel', 'DELETE', MISSING, {});
		const panel = channels(scope).find(({ TYPE }) => TYPE === 'panel')?.ID;
		await on('delete the panel channel', 'DELETE', panel, {});
		await on('delete the webhook', 'DELETE', webhook, {});
		await on('delete the address', 'DELETE', mail, {});
	});
}
