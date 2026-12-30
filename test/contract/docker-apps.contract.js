// The Docker pages and the JSON routes of their island (E52 B2, T19 and T20): the apps of an
// account, the store with its install form, an app from its installation to its deletion, and the
// engine of the server, for the administrator, a reseller and a user, with the refusals: no token
// (419), another tenant (404), a package without Docker apps and a suspended owner (403), and
// validation errors. The owner is `ctrnote` (setup-accounts.sh) on the package developer; its app
// is Redis, the smallest one of the catalog. No record keeps the password of the app.
// Follows: web-app/app/Http/Controllers/Docker/{DockerAppController,DockerAppPageController,DockerEngineController}.php
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, keptUsers, removeJobs, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctr-docker.invalid';
const LIST = `/docker/${OWNER}/apps`;
const STORE = `/docker/${OWNER}/store`;
const API = `/docker/${OWNER}/api`;
const APPS = `${API}/apps`;
const ONE = `${APPS}/cache`;
const PAGE = `${LIST}/cache`;
const volatile = [
	...volatileKeys('cpu', 'memoryMb', 'diskUsed', 'diskFree', 'images', 'log', 'offset', 'health'),
	[/((?:"|&quot;|&#34;)status(?:"|&quot;|&#34;):(?:"|&quot;|&#34;))Up [^"&]*/g, '$1Up'],
	[/(Exited \(\d+\) )[^"&<]* ago/g, '$1{since}'],
	[/\b\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\b/g, '{time}'],
	[/\b\d{14,20}\b/g, '{id}'],
];

function clean() {
	cli('v-unsuspend-user', [OWNER]);
	for (const row of cli('v-list-docker-apps', [OWNER, 'json'], true).APPS ?? []) {
		cli('v-delete-docker-app', [OWNER, row.NAME]);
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
	const call = (step, method, path, data, extra = []) =>
		browser.json(step, method, path, data, { volatile: [...volatile, ...extra] });
	await browser.send('', 'GET', page, { record: false });
	return { browser, open, call };
}

/** Waits until the app of the owner is in none of the states that pass. */
async function settled(states = ['installing', 'updating', 'restarting']) {
	for (let turn = 0; turn < 240; turn++) {
		const app = cli('v-list-docker-app', [OWNER, 'cache', 'json'], true);
		const task = cli('v-list-docker-app-task', [OWNER, 'cache', '0', 'json'], true);
		if (!states.includes(app.STATUS) && task.STATUS !== 'running') {
			return app.STATUS;
		}
		await sleep(1000);
	}
	throw new Error('the app did not settle in 4 minutes');
}

/** Starts a job of the app, which is not recorded: the app may be done or not when it answers. */
async function job(browser, method, path, data) {
	const answer = await browser.json('', method, path, data, { record: false });
	if (answer.status !== 202 || !/^\d+$/.test(answer.data?.id ?? '')) {
		throw new Error(`${path} started no job: ${answer.status} ${answer.body}`);
	}
	return settled();
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('entry', 'GET', '/docker-apps');
	await browser.send('list', 'GET', LIST);
	await browser.send('engine', 'GET', '/server/docker');
	await browser.json('list as JSON', 'GET', APPS);
	await browser.json('install without a token', 'POST', APPS, { slug: 'redis', name: 'cache' });
});

test('user: the store', async () => {
	const { open, call } = await island(OWNER);
	await open('entry', '/docker-apps');
	await open('empty list', LIST);
	await open('store', STORE);
	for (const slug of ['redis', 'uptime-kuma', 'miniflux', 'nothing', 'Bad_Slug']) {
		await open(`store: ${slug}`, `${STORE}/${slug}`);
		await call(`manifest of ${slug}`, 'GET', `${API}/catalog/${slug}`);
	}
	await call('catalog', 'GET', `${API}/catalog`);
	await call('a version out of format', 'GET', `${API}/catalog/redis?version=../x`);
	await call('options', 'GET', `${API}/options`);
	await call('empty list as JSON', 'GET', APPS);
});

test('user: refused installs', async () => {
	const { call } = await island(OWNER);
	for (const [name, body] of Object.entries({
		nothing: {},
		'a name out of format': { slug: 'redis', name: 'Bad Name' },
		'a slug out of format': { slug: '../x', name: 'cache' },
		'a domain out of format': { slug: 'uptime-kuma', name: 'kuma', domain: 'a b' },
		'a version out of format': { slug: 'redis', name: 'cache', version: '1;id' },
		'an unknown app': { slug: 'nothing', name: 'cache' },
		'variables that are no list': { slug: 'redis', name: 'cache', vars: 'x' },
		'refused variables': {
			slug: 'redis',
			name: 'cache',
			vars: { ARC_UID: '0', lower: 'x', TZ: "it's", LONG: 'x'.repeat(1025) },
		},
		'an unknown domain': { slug: 'uptime-kuma', name: 'kuma', domain: 'none.invalid' },
	})) {
		await call(`install: ${name}`, 'POST', APPS, body);
	}
});

test('user: an app from its installation to its deletion', async () => {
	const { browser, open, call } = await island(OWNER);
	const status = await job(browser, 'POST', APPS, { slug: 'redis', name: 'cache' });
	if (status !== 'running') {
		throw new Error(`the app is ${status}`);
	}
	await open('list', LIST);
	await open('page', PAGE);
	await open('store with an installed app', STORE);
	await call('list as JSON', 'GET', APPS);
	await call('app as JSON', 'GET', ONE);
	await call('install it again', 'POST', APPS, { slug: 'redis', name: 'cache' });
	const { data } = await call('variables', 'GET', `${ONE}/env`);
	const vars = Object.fromEntries(
		data.variables.filter((v) => !v.immutable).map((v) => [v.name, v.value]),
	);
	await call('save the variables', 'PUT', `${ONE}/env`, { vars });
	await settled();
	await call('refused variables', 'PUT', `${ONE}/env`, { vars: { NONE: 'a$b', lower: 'x' } });
	await call('no variables', 'PUT', `${ONE}/env`, {});
	await call('change the limits', 'PUT', `${ONE}/limits`, { cpus: '0.25', memory: 128 });
	await settled();
	await call('refused limits', 'PUT', `${ONE}/limits`, { cpus: 'all', memory: 1 });
	await call('a domain for an app without a web port', 'PUT', `${ONE}/domain`, { domain: DOMAIN });
	await call('refused domain', 'PUT', `${ONE}/domain`, { domain: 'a b' });
	for (const action of ['stop', 'start', 'restart']) {
		await call(action, 'POST', `${ONE}/${action}`, {});
		await settled();
	}
	await call('last line of the log', 'GET', `${ONE}/logs?lines=1`, undefined, [
		...volatileKeys('time', 'text', 'next'),
	]);
	await call('log after now', 'GET', `${ONE}/logs?service=all&since=2099-01-01T00:00:00Z`);
	await call('refused log', 'GET', `${ONE}/logs?service=../x&since=yesterday&lines=0`);
	await call('an unknown task', 'POST', `${ONE}/tasks`, { action: 'shell' });
	await call('a version out of format', 'POST', `${ONE}/tasks`, { action: 'update', version: ';' });
	await call('a dump of an app without a database', 'POST', `${ONE}/tasks`, { action: 'snapshot' });
	await call('the app after its jobs', 'GET', ONE);
	await call('an unknown action', 'POST', `${ONE}/kill`, {});
	await call('delete', 'DELETE', ONE, {});
	await open('page of a deleted app', PAGE);
	await call('a deleted app as JSON', 'GET', ONE);
	await call('delete it again', 'DELETE', ONE, { keep_data: true });
	browser.token = 'wrong';
	await call('a wrong token', 'POST', `${ONE}/stop`, {});
});

test('a package without Docker apps, and other tenants', async () => {
	const user = await island('demouser', '/docker/demouser/apps');
	await user.open('without the grant: list', '/docker/demouser/apps');
	await user.open('without the grant: store', '/docker/demouser/store/redis');
	const mine = '/docker/demouser/api/apps';
	await user.call('without the grant: install', 'POST', mine, { slug: 'redis', name: 'cache' });
	await user.call('without the grant: task', 'POST', `${mine}/x1/tasks`, { action: 'update' });
	await user.call('without the grant: refused task', 'POST', `${mine}/x1/tasks`, {});
	await user.open('another tenant: list', LIST);
	await user.call('another tenant: stop', 'POST', `${ONE}/stop`, {});
	const reseller = await island('demoreseller', '/docker/demoreseller/apps');
	await reseller.open('reseller: its customer', '/docker/democustomer/apps');
	await reseller.call('reseller: another tenant', 'GET', APPS);
	await reseller.open('reseller: engine', '/server/docker');
	await reseller.call('reseller: state of the engine', 'GET', '/server/docker/api/status');
	await reseller.call('reseller: install the engine', 'POST', '/server/docker/api/install', {});
});

test('administrator: the engine and the apps of another user', async () => {
	const admin = await island('demoadmin');
	await admin.open('engine', '/server/docker');
	await admin.call('state of the engine', 'GET', '/server/docker/api/status');
	await admin.open('administrator: list', LIST);
	await admin.open('administrator: store', STORE);
	await admin.call('administrator: catalog', 'GET', `${API}/catalog`);
	await admin.open('administrator: nobody', '/docker/ctrnobody/apps');
});

test('user: a suspended account reads only', async () => {
	const { open, call } = await island(OWNER);
	cli('v-suspend-user', [OWNER]);
	await open('suspended: list', LIST);
	await open('suspended: store', `${STORE}/redis`);
	await call('suspended: install', 'POST', APPS, { slug: 'redis', name: 'cache' });
	await call('suspended: stop', 'POST', `${ONE}/stop`, {});
	await call('suspended: task without values', 'POST', `${ONE}/tasks`, {});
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
	await open('German: store', STORE);
	await open('German: form', `${STORE}/uptime-kuma`);
	await call('German: refused', 'POST', APPS, { slug: 'redis', name: 'Bad Name' });
	await call('German: refused variables', 'POST', APPS, {
		slug: 'redis',
		name: 'cache',
		vars: { TZ: "it's", lower: 'x' },
	});
	await browser.change('language back', 'POST', '/_language', {
		page: LIST,
		form: { language: 'en' },
		volatileAfter: volatile,
	});
});
