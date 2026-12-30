// The settings of the server (E53 T13): every tab for each role, the refusals of each form, and
// changes that the suite takes back. The host name, the time zone, the certificate of the panel,
// the default PHP version, the password of a database host, the plugins and the logo are compared
// on their refusals only (spec §6.4).
// Follows: web-app/app/Http/Controllers/Server/ServerSettingsController.php
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server', 'time', 'id'] });

const PAGE = '/server/settings';
const TABS = [
	'general',
	'web',
	'dns',
	'mail',
	'databases',
	'backups',
	'ssl',
	'security',
	'plugins',
	'white-label',
];
const CONF = '/usr/local/arcpanel/conf/arcpanel.conf';
const original = readFileSync(CONF, 'utf8');
/** The size of the audit log, and the ids of the password dialogs: PHP hashes the host name. */
const volatile = [
	[/The log takes [\d.,]+ MB now/g, 'The log takes {size} MB now'],
	[/dbhost-[0-9a-f]+/g, 'dbhost-{id}'],
];
let config;
let deploy;
let system;

before(() => {
	config = cli('v-list-sys-config', ['json'], true).config;
	deploy = cli('v-list-sys-deploy', ['json'], true);
	const info = cli('v-list-sys-info', ['json'], true).sysinfo;
	system = { hostname: info.HOSTNAME, timezone: cli('v-get-sys-timezone', []).trim() };
});

after(() => {
	// Every change below is taken back by its command; the file also gets its order again
	if (readFileSync(CONF, 'utf8') !== original) writeFileSync(CONF, original);
});

const poster = (browser, tab) => (step, action, fields) =>
	browser.change(step, 'POST', `${PAGE}/${action}`, {
		page: `${PAGE}/${tab}`,
		form: fields,
		volatileAfter: volatile,
	});

test('demoadmin: the pages', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('without a tab', 'GET', PAGE);
	for (const tab of [...TABS, 'nope']) {
		await browser.send(tab, 'GET', `${PAGE}/${tab}`, { volatile });
	}
});

test('general', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'general');
	const form = (changes = {}) => ({
		...system,
		language: config.LANGUAGE,
		theme: config.THEME,
		...(config.POLICY_USER_CHANGE_THEME !== 'no' && { user_theme: '1' }),
		...(config.DEBUG_MODE === 'true' && { debug: '1' }),
		...(config.POLICY_SYSTEM_ENABLE_BACON === 'true' && { experimental: '1' }),
		...changes,
	});
	await post('nothing given', 'general', {});
	await post('a wrong host name', 'general', form({ hostname: 'not a host' }));
	await post(
		'unknown choices',
		'general',
		form({ timezone: 'Mars/Base', language: 'xx', theme: 'pink' }),
	);
	await post('wrong patterns', 'general', form({ timezone: 'a b', language: 'EN', theme: 'a/b' }));
	await post('nothing changed', 'general', form());
	const other = config.DEBUG_MODE === 'true' ? { debug: '' } : { debug: '1' };
	await post('the debug mode', 'general', form(other));
	await post('the debug mode as before', 'general', form());
});

test('web', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'web');
	await post('no version', 'web', {});
	await post('a version that is not installed', 'web', { php_default: '4.4' });
	await post('a wrong version to install', 'web/php', { 'versions[]': ['8.4;id'] });
	const form = (changes = {}) => ({
		port: deploy.DEPLOY_PORT,
		max_artifact: deploy.DEPLOY_MAX_ARTIFACT,
		timeout: String(Math.round(Number(deploy.DEPLOY_BUILD_TIMEOUT) / 60)),
		new_issuer: '',
		...changes,
	});
	await post('nothing changed', 'web/deploy', form());
	for (const changes of [
		{ port: '80' },
		{ port: 'abc' },
		{ max_artifact: '512' },
		{ max_artifact: '2G' },
		{ max_artifact: '' },
		{ timeout: '0' },
		{ timeout: '121' },
		{ new_issuer: 'http://gitlab.example.invalid' },
		{ new_issuer: 'https://gitlab.example.invalid/?x=1' },
	]) {
		await post(`refused ${JSON.stringify(changes)}`, 'web/deploy', form(changes));
	}
	await post('a smaller upload', 'web/deploy', form({ max_artifact: '256m', timeout: '20' }));
	await post('the upload as before', 'web/deploy', form());
	const issuer = 'https://gitlab.example.invalid';
	await post('a CI provider', 'web/deploy', form({ new_issuer: `${issuer}/` }));
	await post('the same provider', 'web/deploy', form({ new_issuer: issuer }));
	for (const [step, name] of [
		['a built-in provider stays', 'https://gitlab.com'],
		['the added provider goes', issuer],
		['it is gone', issuer],
	]) {
		await browser.change(step, 'DELETE', `${PAGE}/web/deploy/issuers`, {
			page: `${PAGE}/web`,
			form: { issuer: name },
		});
	}
});

test('mail', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'mail');
	const form = (changes = {}) => ({
		webmail_alias: config.WEBMAIL_ALIAS,
		webmail_port: config.WEBMAIL_PORT ?? '',
		webmail_link: config.WEBMAIL_LINK || 'port',
		...changes,
	});
	await post('nothing changed', 'mail', form());
	await post(
		'wrong values',
		'mail',
		form({
			webmail_alias: 'Web_mail',
			webmail_port: '80',
			webmail_link: 'both',
			relay_host: 'a b',
			relay_port: '70000',
			relay_user: "a'b",
			relay_password: 'a"b',
		}),
	);
	await post('a relay without a host', 'mail', form({ relay: '1' }));
	const relay = { relay: '1', relay_host: 'smtp.example.invalid', relay_user: 'me' };
	await post('a relay without a password', 'mail', form(relay));
	const link = (config.WEBMAIL_LINK || 'port') === 'port' ? 'domain' : 'port';
	await post('the other webmail link', 'mail', form({ webmail_link: link }));
	await post('the link as before', 'mail', form());
});

test('databases', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'databases');
	await post('nothing shown', 'databases', {});
	await post('wrong values', 'databases', { pma_alias: 'a b', db_admin_port: '80' });
	const shown = { pma_alias: config.DB_PMA_ALIAS, db_admin_port: config.DB_ADMIN_PORT ?? '' };
	await post('nothing changed', 'databases', shown);
	const hosts = 'databases/hosts';
	const login = { user: 'root', password: 'Example-pass-word' };
	await post('a short password', `${hosts}/mysql/localhost/password`, {
		host: 'localhost',
		user: 'ro ot',
		password: 'short',
	});
	await post('an unknown host', `${hosts}/mysql/db9.example.invalid/password`, login);
	await post('a host of PostgreSQL', `${hosts}/pgsql/localhost/password`, login);
	await post('another system', `${hosts}/mongo/localhost/password`, login);
});

test('ssl', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'ssl');
	await post('no certificate', 'ssl', {});
	// PHP shows the refused key again; Rust keeps no private key (E53 spec §4.2)
	await browser.change('no PEM', 'POST', `${PAGE}/ssl`, {
		page: `${PAGE}/ssl`,
		form: { certificate: 'nope', key: 'nope' },
		volatileAfter: [...volatile, [/(<textarea[^>]*name="key"[^>]*>)nope(?=<)/g, '$1']],
	});
	await post('a request without a domain', 'ssl/csr', {});
});

test('security', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = poster(browser, 'security');
	const form = (changes = {}) => ({
		API_SYSTEM: config.API_SYSTEM,
		API: config.API,
		API_V1: config.API_V1,
		API_ALLOWED_IP: (config.API_ALLOWED_IP ?? '').replaceAll(',', '\n'),
		LOGIN_STYLE: config.LOGIN_STYLE,
		INACTIVE_SESSION_TIMEOUT: config.INACTIVE_SESSION_TIMEOUT,
		POLICY_CSRF_STRICTNESS: config.POLICY_CSRF_STRICTNESS,
		...changes,
	});
	await post('nothing given', 'security', {});
	await post('nothing changed', 'security', form());
	for (const changes of [
		{ API_SYSTEM: '3', API: 'maybe', API_V1: 'maybe' },
		{ API_ALLOWED_IP: 'not-an-ip\n203.0.113.5\n10.0.0.300' },
		{ LOGIN_STYLE: 'new', INACTIVE_SESSION_TIMEOUT: '0', POLICY_CSRF_STRICTNESS: '3' },
		{ PANEL_HSTS: 'maybe', TLS_LOGIN_ONLY: 'maybe', FILE_FETCH: 'maybe' },
		{ AUDIT_RETENTION_DAYS: '6', AUDIT_SYSLOG: 'maybe' },
		{ POLICY_RESELLER_PACKAGE_SHELLS: 'nologin,zsh9' },
		{ POLICY_RESELLER_PACKAGE_SHELLS: 'nologin,' },
	]) {
		await post(`refused ${JSON.stringify(changes)}`, 'security', form(changes));
	}
	// The protection of the system administrator is not for another administrator
	const kept = { POLICY_SYSTEM_HIDE_SERVICES: 'yes', PANEL_HSTS: 'yes' };
	await post('the protection stays', 'security', form(kept));
	const logs = config.POLICY_USER_VIEW_LOGS;
	const other = logs === 'no' ? 'yes' : 'no';
	await post('a policy', 'security', form({ POLICY_USER_VIEW_LOGS: other }));
	await post('the policy as before', 'security', form({ POLICY_USER_VIEW_LOGS: logs }));
});

test('plugins and white label', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const plugins = poster(browser, 'plugins');
	const on = config.PLUGIN_APP_INSTALLER !== 'false';
	await plugins('the installer', 'plugins', on ? {} : { app_installer: '1' });
	await plugins('the installer as before', 'plugins', on ? { app_installer: '1' } : {});
	await plugins('a wrong state', 'plugins/quota', { state: 'maybe' });
	await plugins('an unknown plugin', 'plugins/nope', { state: 'on' });
	const post = poster(browser, 'white-label');
	const form = (changes = {}) => ({
		APP_NAME: config.APP_NAME,
		TITLE: config.TITLE,
		SUBJECT_EMAIL: config.SUBJECT_EMAIL,
		HIDE_DOCS: config.HIDE_DOCS || 'no',
		FROM_NAME: config.FROM_NAME ?? '',
		FROM_EMAIL: config.FROM_EMAIL ?? '',
		...changes,
	});
	await post('nothing given', 'white-label', {});
	await post(
		'wrong values',
		'white-label',
		form({ APP_NAME: "a'b", FROM_EMAIL: 'x', HIDE_DOCS: 'x' }),
	);
	await post(
		'another name',
		'white-label',
		form({ APP_NAME: 'HostCo', TITLE: '{{page}} - {{appname}}' }),
	);
	await post('the name as before', 'white-label', form());
	await post('a wrong action', 'white-label/logo', { action: 'delete' });
	await post('no form for the backups', 'backups', { local: '1' });
});

for (const user of ['demoreseller', 'demouser']) {
	test(user, async () => {
		const browser = await new Browser().signIn(user);
		for (const tab of ['', '/general', '/web', '/nope']) {
			await browser.send(`the page ${tab}`, 'GET', `${PAGE}${tab}`);
		}
		for (const action of [
			'general',
			'web',
			'web/php',
			'web/deploy',
			'mail',
			'databases',
			'databases/hosts/mysql/localhost/password',
			'ssl',
			'ssl/csr',
			'security',
			'plugins',
			'plugins/quota',
			'white-label',
			'white-label/logo',
		]) {
			await browser.change(action, 'POST', `${PAGE}/${action}`, { page: '/account' });
		}
	});
}
