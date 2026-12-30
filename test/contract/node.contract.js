// The Node.js pages and the JSON routes of their islands (E52 B2, T16 and T17): the runtimes and
// global packages of an account, and an app from the wizard to its deletion with its environment,
// logs, install and build, for the administrator, a reseller and a user, with the refusals: no
// token (419), another tenant (404), a package without Node.js and a suspended owner (403), and
// validation errors. The owner is `ctrnote` (setup-accounts.sh) on the package developer; the
// runtime and its packages come from nodejs.org and npm.
// Follows: web-app/app/Http/Controllers/Node/{NodeController,NodeAppController,NodeAppPageController}.php
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, keptUsers, removeJobs, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time'], volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctr-node.invalid';
const NODE = `/node/${OWNER}`;
const API = `${NODE}/api`;
const LIST = `${NODE}/apps`;
const APPS = `${API}/apps`;
const ONE = `${APPS}/${DOMAIN}`;
const PAGE = `${LIST}/${DOMAIN}`;
const volatile = [
	...volatileKeys('pid', 'cpu', 'memoryMb', 'uptime', 'sizeMb', 'log', 'restarts'),
	[/\b\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?\b/g, '{time}'],
	[/\b\d{14,20}\b/g, '{id}'],
];

function clean() {
	cli('v-unsuspend-user', [OWNER]);
	for (const row of cli('v-list-node-apps', [OWNER, 'json'], true).APPS ?? []) {
		cli('v-delete-node-app', [OWNER, row.DOMAIN]);
	}
	if (DOMAIN in cli('v-list-web-domains', [OWNER, 'json'], true)) {
		cli('v-delete-web-domain', [OWNER, DOMAIN]);
	}
	removeJobs(`USER='${OWNER}'`);
}

/** Writes FILE of the domain as its owner. */
function put(file, content) {
	const path = `/home/${OWNER}/web/${DOMAIN}/public_html/${file}`;
	execFileSync('runuser', ['-u', OWNER, '--', 'tee', path], {
		input: content,
		stdio: ['pipe', 'ignore', 'inherit'],
	});
}

before(() => {
	clean();
	cli('v-change-user-package', [OWNER, 'developer']);
	cli('v-add-web-domain', [OWNER, DOMAIN]);
	put(
		'package.json',
		JSON.stringify({
			name: 'ctr-node',
			private: true,
			scripts: { start: 'node server.js', build: 'node --version' },
		}),
	);
	put(
		'server.js',
		"require('http').createServer((q, r) => r.end('ok')).listen(process.env.PORT, process.env.HOST);\n",
	);
});
after(() => {
	clean();
	try {
		cli('v-delete-user-nvm', [OWNER]);
	} catch {
		// Node.js was not enabled.
	}
	cli('v-change-user-package', [OWNER, 'default']);
});

/** A signed-in browser whose exchanges replace what differs by nature. */
async function island(user, page = NODE) {
	const browser = await new Browser().signIn(user);
	const open = (step, path) => browser.send(step, 'GET', path, { volatile });
	const call = (step, method, path, data) => browser.json(step, method, path, data, { volatile });
	await browser.send('', 'GET', page, { record: false });
	return { browser, open, call };
}

/** Starts a job, which is not recorded: it may be done or not when it answers; waits for it. */
async function job(browser, method, path, data) {
	const answer = await browser.json('', method, path, data, { record: false });
	if (answer.status !== 202 || !/^\d+$/.test(answer.data?.id ?? '')) {
		throw new Error(`${path} started no job: ${answer.status} ${answer.body}`);
	}
	for (let turn = 0; turn < 300; turn++) {
		const task = cli('v-list-user-node-task', [OWNER, '20', 'json'], true);
		if (task.STATUS !== 'running') {
			if (task.EXIT !== '0') {
				throw new Error(`${path} failed: ${task.LOG}`);
			}
			return;
		}
		await sleep(1000);
	}
	throw new Error(`${path} took more than 5 minutes`);
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('runtimes', 'GET', '/node');
	await browser.send('apps', 'GET', '/node-apps');
	await browser.send('page', 'GET', NODE);
	await browser.json('overview', 'GET', `${API}/overview`);
	await browser.json('enable without a token', 'POST', `${API}/enable`, {});
});

test('user: refused values', async () => {
	const { browser, call } = await island(OWNER);
	for (const spec of [undefined, 'latest', '22; id', '1.2']) {
		await call(`version: ${spec}`, 'POST', `${API}/versions`, { spec });
	}
	await call('version: not installed', 'POST', `${API}/versions/22.0.0/default`, {});
	await call('version: remove an unknown one', 'DELETE', `${API}/versions/22.0.0`, {});
	await call('packages of an unknown version', 'GET', `${API}/versions/22.0.0/packages`);
	await call('package: out of format', 'POST', `${API}/versions/22.0.0/packages`, { spec: 'A b' });
	for (const [name, body] of Object.entries({
		nothing: {},
		'values out of format': {
			domain: 'a b',
			start: '../x',
			version: 'lts',
			port: '80',
			cwd: '../x',
			instances: 0,
			template: 'a/b',
			name: 'a b',
		},
		'an unknown domain': { domain: 'none.invalid', start: 'server.js' },
	})) {
		await call(`create: ${name}`, 'POST', APPS, body);
	}
	await call('environment: refused', 'PUT', `${ONE}/env`, {
		vars: [
			{ key: 'PORT', value: '1' },
			{ key: '1A', value: 'x' },
			{ key: 'B', value: 'a\nb' },
		],
	});
	await call('scale: refused', 'PUT', `${ONE}/scale`, { instances: 0, memory: 1 });
	await call('start: refused', 'PUT', `${ONE}/start`, {});
	await call('version of the app: refused', 'PUT', `${ONE}/version`, { version: 'lts' });
	await call('build: refused', 'POST', `${ONE}/build`, { script: 'a b' });
	await call('logs: refused', 'GET', `${ONE}/logs?stream=x&lines=0&offset=x`);
	await call('an unknown action', 'POST', `${ONE}/explode`, {});
	browser.token = 'wrong';
	await call('a wrong token', 'POST', `${API}/enable`, {});
});

test('user: runtimes and global packages', async () => {
	const { browser, open, call } = await island(OWNER);
	await open('entry', '/node');
	await open('page before Node.js', NODE);
	await call('overview before Node.js', 'GET', `${API}/overview`);
	await call('enable', 'POST', `${API}/enable`, {});
	await job(browser, 'POST', `${API}/versions`, { spec: '22' });
	// After the installation: the first pass leaves the release in the cache of the server.
	await call('releases', 'GET', `${API}/releases`);
	await open('page', NODE);
	const { data } = await call('overview', 'GET', `${API}/overview`);
	const [{ version }] = data.account.runtimes;
	const packages = `${API}/versions/${version}/packages`;
	await call('make it the default', 'POST', `${API}/versions/${version}/default`, {});
	await call('packages', 'GET', packages);
	await job(browser, 'POST', packages, { spec: 'is-odd@3.0.0' });
	await call('packages with a new one', 'GET', packages);
	await job(browser, 'POST', `${packages}/outdated`, {});
	await call('packages after the check', 'GET', packages);
	await job(browser, 'POST', `${packages}/update`, {});
	await call('remove a package', 'DELETE', `${packages}/is-odd`, {});
	await call('packages without it', 'GET', packages);
});

test('user: an app from the wizard to its deletion', async () => {
	const { browser, open, call } = await island(OWNER, LIST);
	await open('apps entry', '/node-apps');
	await open('empty app list', LIST);
	await open('wizard', `${LIST}/create?domain=CTR-node.invalid`);
	await call('options', 'GET', `${APPS}/options`);
	await call('detect', 'GET', `${APPS}/detect/${DOMAIN}`);
	await call('detect in a folder', 'GET', `${APPS}/detect/${DOMAIN}?cwd=../x`);
	await call('create', 'POST', APPS, { domain: DOMAIN, start: 'server.js', name: 'ctr-node' });
	await call('create it again', 'POST', APPS, { domain: DOMAIN, start: 'server.js' });
	await open('app list', LIST);
	await open('app page', PAGE);
	await call('app list as JSON', 'GET', APPS);
	await call('app as JSON', 'GET', ONE);
	await call('environment', 'GET', `${ONE}/env`);
	await call('save the environment', 'PUT', `${ONE}/env`, {
		vars: [
			{ key: 'GREETING', value: 'hello' },
			{ key: 'EMPTY', value: null },
		],
	});
	await call('scale', 'PUT', `${ONE}/scale`, { instances: 1, memory: 128 });
	await call('change the start', 'PUT', `${ONE}/start`, { start: 'server.js', cwd: 'public_html' });
	await call('change the version', 'PUT', `${ONE}/version`, { version: 'default' });
	for (const action of ['stop', 'start', 'restart', 'reload']) {
		await call(action, 'POST', `${ONE}/${action}`, {});
	}
	await call('logs', 'GET', `${ONE}/logs`);
	await call('error log', 'GET', `${ONE}/logs?stream=error&lines=5`);
	await job(browser, 'POST', `${ONE}/install`, {});
	await job(browser, 'POST', `${ONE}/build`, { script: 'build' });
	await call('after the build', 'GET', ONE);
	await call('delete', 'DELETE', ONE, { keep_files: true });
	await open('page of a deleted app', PAGE);
	await call('disable Node.js', 'DELETE', `${API}/enable`, {});
	await open('page after Node.js', NODE);
});

test('a package without Node.js, and other tenants', async () => {
	const user = await island('demouser', '/node/demouser');
	await user.open('without the grant: page', '/node/demouser');
	await user.open('without the grant: apps', '/node/demouser/apps');
	await user.open('without the grant: wizard', '/node/demouser/apps/create');
	await user.call('without the grant: enable', 'POST', '/node/demouser/api/enable', {});
	await user.open('another tenant: page', NODE);
	await user.open('another tenant: app', PAGE);
	await user.call('another tenant: enable', 'POST', `${API}/enable`, {});
	const reseller = await island('demoreseller', '/node/demoreseller');
	await reseller.open('reseller: its customer', '/node/democustomer');
	await reseller.call('reseller: another tenant', 'GET', `${API}/overview`);
	const admin = await island('demoadmin');
	await admin.open('administrator: page', NODE);
	await admin.open('administrator: apps', LIST);
	await admin.open('administrator: nobody', '/node/ctrnobody');
});

test('user: a suspended account reads only', async () => {
	const { open, call } = await island(OWNER);
	cli('v-suspend-user', [OWNER]);
	await open('suspended: page', NODE);
	await open('suspended: apps', LIST);
	await open('suspended: wizard', `${LIST}/create`);
	await call('suspended: enable', 'POST', `${API}/enable`, {});
	await call('suspended: create', 'POST', APPS, {});
	cli('v-unsuspend-user', [OWNER]);
});

test('another language', async () => {
	const { browser, open, call } = await island(OWNER);
	await browser.change('language', 'POST', '/_language', {
		page: NODE,
		form: { language: 'de' },
		volatileAfter: volatile,
	});
	await open('German: page', NODE);
	await open('German: apps', LIST);
	await open('German: wizard', `${LIST}/create`);
	await call('German: refused', 'POST', APPS, {});
	await browser.change('language back', 'POST', '/_language', {
		page: NODE,
		form: { language: 'en' },
		volatileAfter: volatile,
	});
});
