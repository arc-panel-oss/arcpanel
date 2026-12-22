// The forms of the edit page that need work around them (E52 B1, T11–T13): the PHP tab with its
// rate limit, the CSR generator, the Deploy tab in both modes and the Quick Install pages.
// Pull mode deploys from a bare repository of the throw-away system user `ctrgit` over SSH to
// localhost; nothing leaves the server. No application is installed: the suite compares the
// pages and the refusals, and Playwright installs DokuWiki (E52 spec §7.2).
// Follows: web-app/app/Http/Controllers/WebDomains/{WebDomainPhpController,WebDomainPhpSettingsController,WebDomainDeployController,QuickInstallController}.php,
// web-app/app/Http/Controllers/CsrController.php
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const OWNER = 'ctrnote';
const DOMAIN = 'ctrtab.test';
const LIST = '/web/domains';
const BASE = `${LIST}/${OWNER}/${DOMAIN}`;
const EDIT = `${BASE}/edit`;
const INSTALL = `${BASE}/install`;
const GIT_USER = 'ctrgit';
const REPOSITORY = `/home/${GIT_USER}/site.git`;
const REPOSITORY_URL = `ssh://${GIT_USER}@localhost${REPOSITORY}`;
const GITHUB = 'https://token.actions.githubusercontent.com';
const IP = Object.keys(cli('v-list-user-ips', [OWNER, 'json'], true))[0];

const deploy = () => cli('v-list-web-domain-deploy', [OWNER, DOMAIN, 'json'], true)[DOMAIN];

/** The panel keeps the jobs of a deleted domain, and the second app would show the first one's. */
function removeJobs() {
	const jobs = '/usr/local/arcpanel/data/jobs';
	const files = readdirSync(jobs);
	for (const file of files.filter((name) => /^\d{14}\.conf$/.test(name))) {
		const record = readFileSync(join(jobs, file), 'utf8');
		if (record.includes(` OBJECT='deploy:${DOMAIN}' `)) {
			const id = `${file.slice(0, 14)}.`;
			for (const part of files.filter((name) => name.startsWith(id))) {
				rmSync(join(jobs, part), { force: true });
			}
		}
	}
}

function reset() {
	cli('v-unsuspend-user', [OWNER]);
	if (DOMAIN in cli('v-list-web-domains', [OWNER, 'json'], true)) {
		if (deploy()?.STATE !== 'off') {
			cli('v-delete-web-domain-deploy', [OWNER, DOMAIN]);
		}
		cli('v-delete-web-domain', [OWNER, DOMAIN]);
	}
	removeJobs();
}

beforeEach(() => {
	reset();
	cli('v-add-web-domain', [OWNER, DOMAIN, IP]);
});
after(() => {
	reset();
	removeRepository();
});

function removeRepository() {
	try {
		execFileSync('userdel', ['-r', GIT_USER], { stdio: 'ignore' });
	} catch {
		// It was not there.
	}
}

/** The bare repository with one commit, the same one for both apps. */
function makeRepository() {
	removeRepository();
	execFileSync('useradd', ['-m', '-s', '/bin/bash', GIT_USER]);
	const work = mkdtempSync(join(tmpdir(), 'ctrtab-'));
	const date = '2026-01-01T00:00:00Z';
	const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
	const git = (...args) => execFileSync('git', ['-C', work, ...args], { stdio: 'ignore', env });
	try {
		git('init', '-q', '-b', 'main');
		writeFileSync(join(work, 'index.html'), 'contract\n');
		git('add', '-A');
		git('-c', 'user.name=ctr', '-c', 'user.email=ctr@example.invalid', 'commit', '-qm', 'one');
		execFileSync('git', ['clone', '-q', '--bare', work, REPOSITORY], { stdio: 'ignore' });
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
	trust('');
}

/** Lets the deploy key `key` read the repository. */
function trust(key) {
	const home = `/home/${GIT_USER}`;
	execFileSync('mkdir', ['-p', `${home}/.ssh`]);
	writeFileSync(`${home}/.ssh/authorized_keys`, `${key}\n`);
	execFileSync('chown', ['-R', `${GIT_USER}:${GIT_USER}`, home]);
	execFileSync('chmod', ['700', `${home}/.ssh`]);
	execFileSync('chmod', ['600', `${home}/.ssh/authorized_keys`]);
}

/** Waits until no deploy of the domain runs or waits. */
async function settled() {
	for (let i = 0; i < 240; i++) {
		const { tasks } = cli('v-list-web-domain-deploys', [OWNER, DOMAIN, 'json'], true);
		const open = tasks.some((task) => ['running', 'queued'].includes(task.STATUS));
		if (!open) {
			return;
		}
		await sleep(500);
	}
	throw new Error('the deploy did not end');
}

/** The ids, keys and times of a deploy differ between the runs. */
const DEPLOY = [
	[/ssh-ed25519 [A-Za-z0-9+/=]+/g, '{public key}'],
	[/(:8088(?:\\?\/)[a-z]+(?:\\?\/))[A-Za-z0-9]+/g, '$1{deploy}'],
	[/\d{8}-\d{6}/g, '{release}'],
	[/\b\d{14}\b/g, '{task}'],
	[/\b\d{1,2} [A-Z][a-z]{2}(?: \d{4})?, \d{2}:\d{2}\b/g, '{when}'],
	[/\b\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\b/g, '{time}'],
	[/((?:\{when\}| · branch [^<·]*| · rollback) · )\d+ s\b/g, '$1{seconds}'],
];
/** The windows of the rate limits start at different moments in the two runs. */
const LIMIT = ['retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset'];
/** The database names and users that the installers propose. */
const PROPOSED = [[/(value="[a-z0-9]+_)[0-9a-f]{10}(?=")/g, '$1{random}']];

const tab = (browser) => (step, path, form, options) =>
	browser.change(step, 'POST', `${BASE}${path}`, {
		page: EDIT,
		form,
		volatile: DEPLOY,
		volatileAfter: DEPLOY,
		...options,
	});

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('installers', 'GET', INSTALL);
	await browser.send('PHP', 'POST', `${BASE}/php`, { form: {} });
	await browser.send('deploy', 'POST', `${BASE}/deploy`, { form: {} });
	await browser.send('a signing request', 'POST', `${BASE}/ssl/generate`, { form: {} });
});

test('user: the PHP tab', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = tab(browser);
	const row = Object.values(cli('v-list-web-domain-php', [OWNER, DOMAIN, 'json'], true))[0];
	const now = { php_version: row.VERSION, php_profile: row.PROFILE };
	await save('PHP: unchanged', '/php', now);
	await save('PHP: an unknown version', '/php', { ...now, php_version: '5.2' });
	await save('PHP: an unknown profile', '/php', { ...now, php_profile: 'ctrnone' });
	await save('PHP: no fields', '/php', {});
	await save('settings: unchanged', '/php/settings', { 'settings[memory_limit]': '' });
	await save('settings: changed', '/php/settings', {
		'settings[memory_limit]': '256M',
		'settings[max_input_vars]': '2000',
		'settings[date_timezone]': 'Europe/Berlin',
	});
	await save(
		'a seventh change in a minute',
		'/php/settings/reset',
		{},
		{ volatileHeaders: ['retry-after', 'x-ratelimit-reset'] },
	);
	await sleep(61_000);
	await save('settings: out of format', '/php/settings', {
		'settings[memory_limit]': '0M',
		'settings[max_execution_time]': 'x',
		'settings[date_timezone]': 'Mars/One',
	});
	await save('settings: no fields', '/php/settings', {});
	await save('settings: reset', '/php/settings/reset', {});
	const url = (user, domain, path) => `${LIST}/${user}/${domain}${path}`;
	for (const path of ['/php', '/php/settings', '/php/settings/reset']) {
		await browser.change(`${path}: another tenant`, 'POST', url('demouser', DOMAIN, path), {
			page: LIST,
			form: now,
		});
	}
	await browser.change('PHP: an unknown domain', 'POST', url(OWNER, 'ctrnone.test', '/php'), {
		page: LIST,
		form: now,
	});
	await browser.change('PHP: without a token', 'POST', url(OWNER, DOMAIN, '/php'), {
		page: EDIT,
		form: { ...now, _token: '' },
	});
});

test('user: the CSR generator', async () => {
	const browser = await new Browser().signIn(OWNER);
	const fields = {
		domain: DOMAIN,
		aliases: `www.${DOMAIN}`,
		email: `info@${DOMAIN}`,
		country: 'de',
		state: 'Berlin',
		locality: 'Berlin',
		org: 'Contract & Co',
		key_algo: 'ecdsa-256',
	};
	const generate = (step, form, path = BASE, accept = 'application/json') =>
		browser.change(step, 'POST', `${path}/ssl/generate`, {
			page: EDIT,
			form,
			headers: { Accept: accept },
			redact: [[/"(crt|key|csr)":"(?:[^"\\]|\\.)+"/g, '"$1":"{generated}"']],
		});
	await generate('a signing request', fields);
	await generate('no fields', {});
	await generate('no fields, from a browser', {}, BASE, 'text/html');
	await generate('fields out of format', {
		...fields,
		domain: 'a b',
		aliases: 'x y',
		email: 'x',
		country: 'deu',
		key_algo: 'rsa-1',
	});
	await generate("another tenant's domain", fields, `${LIST}/demouser/${DOMAIN}`);
	await generate('an unknown domain', fields, `${LIST}/${OWNER}/ctrnone.test`);
});

test('user: deploy in pull mode', async () => {
	makeRepository();
	const browser = await new Browser().signIn(OWNER);
	const save = tab(browser);
	const pull = {
		mode: 'pull',
		url: REPOSITORY_URL,
		branch: 'main',
		auth: 'key',
		token: '',
		preset: 'none',
		webroot: '.',
	};
	const webhook = { webhook: /id="deploy-(?:hook|new)secret"[^>]*? value="([^"]+)"/ };
	await save('pull: no fields', '/deploy', { mode: 'pull' });
	await save('pull: fields out of format', '/deploy', {
		...pull,
		url: 'file:///tmp/repo',
		branch: 'a..b',
		auth: 'x',
		preset: 'x',
		webroot: '../up',
	});
	await save('pull: an unknown mode', '/deploy', { mode: 'x' });
	await save('run before the setup', '/deploy/run', {}, { volatileHeaders: LIMIT });
	const { answer } = await save('pull: on', '/deploy', pull, { once: webhook });
	assert.equal(answer.status, 200);
	await save('pull: on again', '/deploy', pull);
	trust(deploy().PUBLIC_KEY);
	// The page right after a request shows its job at a moment that differs, so the next page
	// recorded is the one after the job.
	const start = async (step, path) => {
		await browser.send('', 'GET', EDIT, { record: false });
		const answer = await browser.send(step, 'POST', `${BASE}${path}`, {
			form: {},
			volatileHeaders: LIMIT,
			volatile: DEPLOY,
		});
		assert.equal(answer.status, 302);
		await settled();
	};
	await start('run', '/deploy/run');
	assert.equal(deploy().STATE, 'active');
	await browser.send('the first release', 'GET', EDIT, { volatile: DEPLOY });
	const release = deploy().CURRENT;
	// A release is named after its second.
	await sleep(1100);
	await start('run again', '/deploy/run');
	await browser.send('two releases', 'GET', EDIT, { volatile: DEPLOY });
	await start('roll back', `/deploy/rollback/${release}`);
	assert.equal(deploy().CURRENT, release);
	await browser.send('the first release again', 'GET', EDIT, { volatile: DEPLOY });
	await browser.change('roll back to nothing', 'POST', `${BASE}/deploy/rollback/20200101-000000`, {
		page: EDIT,
		form: {},
		volatileHeaders: LIMIT,
		volatileAfter: DEPLOY,
	});
	const settings = {
		branch: 'main',
		preset: 'none',
		webroot: '.',
		keep: '3',
		shared: 'storage .env',
		health_path: '',
		migrate: '1',
	};
	await save('settings: saved', '/deploy/settings', settings);
	await save('settings: unchanged', '/deploy/settings', settings);
	await save('settings: out of format', '/deploy/settings', {
		...settings,
		branch: '-x',
		keep: '99',
		shared: '../up',
		health_path: 'up',
	});
	await save('a new webhook secret', '/deploy/credential/webhook', {}, { once: webhook });
	await save('a new key', '/deploy/credential/key', {});
	await save('a new id', '/deploy/credential/id', {});
	await save('no token', '/deploy/credential/token', { token: '' });
	await save('an unknown credential', '/deploy/credential/x', {});
	await save('off', '/deploy', { _method: 'DELETE' });
	await save('off again', '/deploy', { _method: 'DELETE' });
});

test('user: deploy in push mode', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = tab(browser);
	const publisher = { issuer: GITHUB, repo: 'contract/demo', ref: 'main' };
	await save('push: no publisher', '/deploy', { mode: 'push', webroot: '.' });
	await save('push: on', '/deploy', { mode: 'push', webroot: 'public', ...publisher });
	await save('push: a pull', '/deploy/run', {}, { volatileHeaders: LIMIT });
	await save('publisher: the same again', '/deploy/publishers', publisher);
	await save('publisher: an environment', '/deploy/publishers', {
		issuer: GITHUB,
		repo: 'contract/demo',
		environment: 'production',
		workflow: 'deploy.yml',
	});
	await save('publisher: out of format', '/deploy/publishers', {
		issuer: 'https://issuer.invalid',
		repo: 'x',
	});
	for (const { PUB } of Object.values(deploy().PUBLISHERS).slice(0, 1)) {
		await save('publisher: remove', `/deploy/publishers/${PUB}`, { _method: 'DELETE' });
		await save('publisher: remove it again', `/deploy/publishers/${PUB}`, { _method: 'DELETE' });
	}
	await save('push: settings', '/deploy/settings', { webroot: '.', keep: '4' });
	await save('push: off', '/deploy', { _method: 'DELETE' });
});

const DEPLOY_CHANGES = [
	['set up', '/deploy', { mode: 'push' }],
	['settings', '/deploy/settings', { webroot: '.', keep: '4' }],
	['run', '/deploy/run', {}],
	['roll back', '/deploy/rollback/20200101-000000', {}],
	['credential', '/deploy/credential/id', {}],
	['publisher', '/deploy/publishers', {}],
	['remove a publisher', '/deploy/publishers/p1', { _method: 'DELETE' }],
	['off', '/deploy', { _method: 'DELETE' }],
];

test('user: refusals of the Deploy tab', async () => {
	const browser = await new Browser().signIn(OWNER);
	for (const [step, path, form] of DEPLOY_CHANGES) {
		const options = { page: LIST, form, volatileHeaders: LIMIT };
		const foreign = `${LIST}/demouser/${DOMAIN}${path}`;
		await browser.change(`${step}: another tenant`, 'POST', foreign, options);
		const unknown = `${LIST}/${OWNER}/ctrnone.test${path}`;
		await browser.change(`${step}: an unknown domain`, 'POST', unknown, options);
	}
	cli('v-suspend-user', [OWNER]);
	for (const [step, path, form] of [
		...DEPLOY_CHANGES,
		['install', '/install/DokuWiki', {}],
		['PHP', '/php', {}],
	]) {
		const options = { page: LIST, form, volatileHeaders: LIMIT };
		await browser.change(`suspended: ${step}`, 'POST', `${BASE}${path}`, options);
	}
});

test('user: Quick Install', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('installers', 'GET', INSTALL);
	const apps = Object.keys(cli('v-list-quick-install-apps', ['json'], true));
	for (const app of apps) {
		await browser.send(`form: ${app}`, 'GET', `${INSTALL}/${app}`, { volatile: PROPOSED });
	}
	await browser.send('an unknown installer', 'GET', `${INSTALL}/CtrNone`);
	await browser.send('an installer out of format', 'GET', `${INSTALL}/ctr-none`);
	await browser.send("another tenant's domain", 'GET', `${LIST}/demouser/${DOMAIN}/install`);
	await browser.send('an unknown domain', 'GET', `${LIST}/${OWNER}/ctrnone.test/install`);
	const start = (step, form, app = 'DokuWiki') =>
		browser.change(`start: ${step}`, 'POST', `${INSTALL}/${app}`, {
			page: `${INSTALL}/DokuWiki`,
			form,
		});
	await start('no fields', {});
	await start('a field on two lines', { 'options[wiki_name]': 'a\nb', 'options[email]': 'kept' });
	await start('an unknown choice', { 'options[php_version]': '5.2' });
	await start('a list', { 'options[wiki_name][x]': 'a' });
	await start('an unknown installer', {}, 'CtrNone');
	await start('without a token', { _token: '' });
});

test('another language', async () => {
	const browser = await new Browser().signIn(OWNER);
	const language = (step, code) =>
		browser.change(step, 'POST', '/_language', { page: LIST, form: { language: code } });
	await language('language', 'de');
	await browser.send('German: installers', 'GET', INSTALL);
	await browser.send('German: a form', 'GET', `${INSTALL}/WordPress`, { volatile: PROPOSED });
	const save = tab(browser);
	await save('German: deploy without fields', '/deploy', { mode: 'pull' });
	await save('German: a publisher without fields', '/deploy/publishers', {});
	await language('language back', 'en');
});
