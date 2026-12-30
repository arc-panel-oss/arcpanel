// The app process pages and the JSON routes of their island (E52 B2, T18): the list, the wizard,
// the page of a process, its lifecycle, limits, environment, logs and one-off tasks, for the
// administrator, a reseller and a user, with the refusals: no token (419), another tenant (404), a
// package without the grant and a suspended owner (403), and validation errors. The owner is
// `ctrnote` (setup-accounts.sh) on the package developer, with a worker that sleeps.
// Follows: web-app/app/Http/Controllers/AppProcesses/{AppProcessController,AppProcessPageController}.php
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, keptUsers, removeJobs, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctr-proc.invalid';
const LIST = `/app-processes/${OWNER}`;
const API = `${LIST}/api`;
const ONE = `${API}/${DOMAIN}/worker`;
const PAGE = `${LIST}/${DOMAIN}/worker`;
const volatile = [
	...volatileKeys('pid', 'memoryUsed', 'cpuSeconds', 'uptime'),
	[/\b\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\b/g, '{time}'],
	[/\b\d{14,20}\b/g, '{id}'],
];
const worker = (changes = {}) => ({
	domain: DOMAIN,
	name: 'worker',
	preset: 'custom',
	start: '/bin/sleep 3600',
	kind: 'worker',
	memory_mb: 64,
	cpus: '0.5',
	...changes,
});

function clean() {
	cli('v-unsuspend-user', [OWNER]);
	for (const row of cli('v-list-app-processes', [OWNER, 'json'], true).PROCESSES ?? []) {
		cli('v-delete-app-process', [OWNER, row.DOMAIN, row.NAME]);
	}
	if (DOMAIN in cli('v-list-web-domains', [OWNER, 'json'], true)) {
		cli('v-delete-web-domain', [OWNER, DOMAIN]);
	}
	removeJobs(`USER='${OWNER}'`);
}

before(() => {
	clean();
	cli('v-change-user-package', [OWNER, 'developer']);
	cli('v-add-web-domain', [OWNER, DOMAIN]);
});
after(() => {
	clean();
	cli('v-change-user-package', [OWNER, 'default']);
});

/** A signed-in browser whose exchanges replace what differs by nature. */
async function island(user, page = LIST) {
	const browser = await new Browser().signIn(user);
	const open = (step, path) => browser.send(step, 'GET', path, { volatile });
	const call = (step, method, path, data) => browser.json(step, method, path, data, { volatile });
	await browser.send('', 'GET', page, { record: false });
	return { browser, open, call };
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('entry', 'GET', '/app-processes');
	await browser.send('list', 'GET', LIST);
	await browser.json('list as JSON', 'GET', API);
	await browser.json('create without a token', 'POST', API, worker());
});

test('user: a worker from the wizard to its deletion', async () => {
	const { open, call } = await island(OWNER);
	await open('entry', '/app-processes');
	await open('empty list', LIST);
	await open('wizard', `${LIST}/create?domain=CTR-proc.invalid`);
	await call('empty list as JSON', 'GET', API);
	await call('options', 'GET', `${API}/options`);
	await call('options of a domain', 'GET', `${API}/options?domain=${DOMAIN}&cwd=public_html`);
	await call('options of an unknown domain', 'GET', `${API}/options?domain=none.invalid`);
	await call('create', 'POST', API, worker());
	await call('create it again', 'POST', API, worker());
	await open('list', LIST);
	await open('page', PAGE);
	await call('list as JSON', 'GET', API);
	await call('process as JSON', 'GET', ONE);
	await call('environment', 'GET', `${ONE}/env`);
	await call('save the environment', 'PUT', `${ONE}/env`, {
		vars: [
			{ key: 'APP_ENV', value: 'production' },
			{ key: 'EMPTY', value: null },
		],
	});
	await call('change the limits', 'PUT', `${ONE}/limits`, { memory_mb: 96, cpus: '1' });
	await call('change the command', 'PUT', `${ONE}/start`, {
		start: '/bin/sleep 7200',
		cwd: 'public_html',
	});
	for (const action of ['stop', 'start', 'restart', 'reload']) {
		await call(action, 'POST', `${ONE}/${action}`, {});
	}
	await call('logs', 'GET', `${ONE}/logs`);
	await call('logs after an offset', 'GET', `${ONE}/logs?offset=0&lines=5`);
	await call('delete', 'DELETE', ONE, {});
	await open('page of a deleted process', PAGE);
	await call('a deleted process as JSON', 'GET', ONE);
});

test('user: a one-off task', async () => {
	const { browser, call } = await island(OWNER);
	cli('v-add-app-process', [OWNER, DOMAIN, 'worker', 'custom', '/bin/sleep 3600']);
	const body = { task: 'custom', command: '/bin/echo contract' };
	const started = await browser.json('', 'POST', `${ONE}/tasks`, body, { record: false });
	if (started.status !== 202 || !/^\d+$/.test(started.data?.id ?? '')) {
		throw new Error(`the task did not start: ${started.status} ${started.body}`);
	}
	for (let turn = 0; turn < 50; turn++) {
		const { data } = await browser.json('', 'GET', ONE, undefined, { record: false });
		if (!data.task.running) {
			break;
		}
		await sleep(200);
	}
	await call('the task is done', 'GET', ONE);
	await call('the log of the task', 'GET', `${ONE}/logs?stream=task`);
});

test('user: refused values', async () => {
	const { browser, open, call } = await island(OWNER);
	for (const [name, changes] of Object.entries({
		nothing: { domain: null, name: null, preset: null, start: null },
		'a name out of format': { name: 'Bad_Name' },
		'a preset out of format': { preset: '../x' },
		'a custom process without a command': { start: '' },
		'a line break': { start: 'true\nreboot' },
		'a parent folder': { cwd: '../etc' },
		limits: { memory_mb: 1, cpus: 'lots' },
		'a web process without a template': { name: 'web', kind: 'web' },
		'an unknown kind': { kind: 'cron' },
		'an unknown domain': { name: 'other', domain: 'none.invalid' },
	})) {
		await call(`create: ${name}`, 'POST', API, worker(changes));
	}
	await call('environment: refused', 'PUT', `${ONE}/env`, {
		vars: [
			{ key: 'PORT', value: '1' },
			{ key: '1A', value: 'x' },
			{ key: 'B', value: 'a\tb' },
			{ key: 'C', value: '1' },
			{ key: 'C', value: '2' },
		],
	});
	await call('environment: too large', 'PUT', `${ONE}/env`, {
		vars: Array.from({ length: 17 }, (_, i) => ({ key: `K${i}`, value: 'x'.repeat(4096) })),
	});
	await call('environment: nothing', 'PUT', `${ONE}/env`, {});
	await call('limits: nothing', 'PUT', `${ONE}/limits`, {});
	await call('command: nothing', 'PUT', `${ONE}/start`, {});
	await call('task: unknown', 'POST', `${ONE}/tasks`, { task: 'deploy' });
	await call('task: custom without a command', 'POST', `${ONE}/tasks`, { task: 'custom' });
	await call('logs: refused', 'GET', `${ONE}/logs?stream=out&lines=0&offset=x`);
	await call('options: refused', 'GET', `${API}/options?domain=a%20b&cwd=../x`);
	await call('an unknown action', 'POST', `${ONE}/explode`, {});
	await call('a method the route does not take', 'GET', `${ONE}/stop`);
	await open('a page without a dot in the domain', `${LIST}/nodot/web`);
	browser.token = 'wrong';
	await call('a wrong token', 'POST', `${ONE}/stop`, {});
});

test('a package without app processes, and other tenants', async () => {
	const user = await island('demouser', '/app-processes/demouser');
	await user.open('without the grant: list', '/app-processes/demouser');
	await user.open('without the grant: wizard', '/app-processes/demouser/create');
	await user.call('without the grant: create', 'POST', '/app-processes/demouser/api', worker());
	await user.open('another tenant: list', LIST);
	await user.open('another tenant: page', PAGE);
	await user.call('another tenant: stop', 'POST', `${ONE}/stop`, {});
	const reseller = await island('demoreseller', '/app-processes/demoreseller');
	await reseller.open('reseller: its customer', '/app-processes/democustomer');
	await reseller.call('reseller: another tenant', 'GET', API);
});

test('administrator: the processes of another user', async () => {
	const admin = await island('demoadmin');
	await admin.open('administrator: list', LIST);
	await admin.open('administrator: page', PAGE);
	await admin.open('administrator: wizard', `${LIST}/create?domain=a%2Fb`);
	await admin.call('administrator: restart', 'POST', `${ONE}/restart`, {});
	await admin.open('administrator: nobody', '/app-processes/ctrnobody');
});

test('user: a suspended account reads only', async () => {
	const { open, call } = await island(OWNER);
	cli('v-suspend-user', [OWNER]);
	await open('suspended: list', LIST);
	await open('suspended: page', PAGE);
	await open('suspended: wizard', `${LIST}/create`);
	await call('suspended: environment', 'GET', `${ONE}/env`);
	await call('suspended: start', 'POST', `${ONE}/start`, {});
	await call('suspended: stop', 'POST', `${ONE}/stop`, {});
	await call('suspended: delete', 'DELETE', ONE, {});
	await call('suspended: save without values', 'PUT', `${ONE}/env`, {});
	cli('v-unsuspend-user', [OWNER]);
});

test('another language', async () => {
	const { browser, open, call } = await island(OWNER);
	await browser.change('language', 'POST', '/_language', {
		page: LIST,
		form: { language: 'de' },
		volatileAfter: volatile,
	});
	await open('German: list', LIST);
	await open('German: page', PAGE);
	await open('German: wizard', `${LIST}/create`);
	await call('German: refused', 'POST', API, { kind: 'web' });
	await call('German: a reserved name', 'PUT', `${ONE}/env`, {
		vars: [{ key: 'HOME', value: '' }],
	});
	await browser.change('language back', 'POST', '/_language', {
		page: LIST,
		form: { language: 'en' },
		volatileAfter: volatile,
	});
});
