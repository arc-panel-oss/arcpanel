// The web domain pages (E52 B1, T9 and T10): the list, the add form, single and bulk actions, the
// access and error log, and the edit page with its General, SSL, Redirect, Advanced, FTP and
// Statistics tabs, for the administrator, a reseller and a user, with the refusals: no token
// (419), another tenant (404), a suspended owner (403), validation errors. Domains are made for
// `ctrnote` (setup-accounts.sh).
// Let's Encrypt is never asked: the suite compares the page and the refusals of its form, and the
// Rust tests compare the arguments of the command (E52 spec §7.2).
// A private key is posted only in forms that succeed: PHP shows a refused one again, the Rust
// panel does not (E52 spec, as-built notes of T7).
// Follows: web-app/app/Http/Controllers/WebDomains/{WebDomainController,WebDomainEditController,WebDomainActionController,WebDomainLogController}.php
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server'], volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctrweb.test';
const OTHER = 'ctrweb2.test';
const LIST = '/web/domains';
const CREATE = `${LIST}/create`;
const BASE = `${LIST}/${OWNER}/${DOMAIN}`;
const EDIT = `${BASE}/edit`;
/** The first address of the owner, which every new domain gets. */
const IP = Object.keys(cli('v-list-user-ips', [OWNER, 'json'], true))[0];

/** The owner starts every test and ends without the domains of this suite and suspension. */
function reset() {
	cli('v-unsuspend-user', [OWNER]);
	for (const [list, remove] of [
		['v-list-web-domains', 'v-delete-web-domain'],
		['v-list-dns-domains', 'v-delete-dns-domain'],
		['v-list-mail-domains', 'v-delete-mail-domain'],
	]) {
		const domains = cli(list, [OWNER, 'json'], true);
		for (const domain of [DOMAIN, OTHER]) {
			if (domain in domains) {
				cli(remove, [OWNER, domain]);
			}
		}
	}
}

function addDomain(domain = DOMAIN) {
	cli('v-add-web-domain', [OWNER, domain, IP]);
}

/** A self-signed certificate of the domain; each app gets its own. */
function certificate() {
	const dir = mkdtempSync(join(tmpdir(), 'ctrweb-'));
	const files = { certificate: join(dir, 'crt'), key: join(dir, 'pem') };
	try {
		execFileSync(
			'openssl',
			[
				...['req', '-new', '-x509', '-newkey', 'rsa:2048', '-noenc', '-days', '7'],
				...['-subj', `/CN=${DOMAIN}`, '-addext', `subjectAltName=DNS:${DOMAIN}`],
				...['-keyout', files.key, '-out', files.certificate],
			],
			{ stdio: 'ignore' },
		);
		return Object.fromEntries(
			Object.entries(files).map(([name, file]) => [name, readFileSync(file, 'utf8')]),
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

/** The certificate and its dates differ between the runs. */
const CERTIFICATE = [
	[/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g, '{certificate}'],
	[/(<dt>Valid (?:From|To)<\/dt>\s*<dd>)[^<]*/g, '$1{date}'],
];

const newPassword = () => `Ct9!${randomBytes(12).toString('hex')}`;

const general = (changes = {}) => ({ aliases: `www.${DOMAIN}`, ip: IP, ...changes });

beforeEach(reset);
after(reset);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', LIST);
	await browser.send('add page', 'GET', CREATE);
	await browser.send('edit page', 'GET', EDIT);
	await browser.send('access log', 'GET', `${BASE}/logs/access`);
	await browser.send('store', 'POST', LIST, { form: { domain: DOMAIN } });
	await browser.send('bulk', 'POST', `${LIST}/bulk`, { form: {} });
});

test('user: a domain from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('list without domains', 'GET', LIST);
	await browser.send('add page', 'GET', CREATE);
	await browser.change('create', 'POST', LIST, {
		page: CREATE,
		form: {
			owner: OWNER,
			domain: `WWW.${DOMAIN.toUpperCase()}`,
			ip: IP,
			aliases: `a.${DOMAIN}\r\nb.${DOMAIN}`,
			dns: '1',
			mail: '1',
		},
	});
	await browser.send('list with the domain', 'GET', LIST);
	await browser.change('suspend', 'POST', `${BASE}/suspend`, { page: LIST });
	await browser.change('suspend it again, which fails', 'POST', `${BASE}/suspend`, { page: EDIT });
	await browser.send('list with a suspended domain', 'GET', LIST);
	await browser.change('unsuspend', 'POST', `${BASE}/unsuspend`, { page: EDIT });
	await browser.change('purge the cache', 'POST', `${BASE}/purge-cache`, { page: EDIT });
	await browser.change('rebuild as a user', 'POST', `${BASE}/rebuild`, { page: EDIT });
	await browser.change('create it again, which fails', 'POST', LIST, {
		page: CREATE,
		form: { owner: OWNER, domain: DOMAIN, ip: IP },
	});
	await browser.change('delete', 'DELETE', BASE, { page: EDIT });
	await browser.change('delete it again', 'DELETE', BASE, { page: LIST });
});

test('user: a zone that exists stops the later steps', async () => {
	cli('v-add-dns-domain', [OWNER, DOMAIN, IP]);
	const browser = await new Browser().signIn(OWNER);
	await browser.change('create', 'POST', LIST, {
		page: CREATE,
		form: { domain: DOMAIN, ip: IP, dns: '1', mail: '1' },
	});
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'a blank in the domain': { domain: 'a b.test', ip: IP },
		'a domain without a dot': { domain: 'ctrnodots', ip: IP },
		'a domain that starts with a hyphen': { domain: '-a.test', ip: IP },
		'no address': { domain: DOMAIN },
		'an address out of format': { domain: DOMAIN, ip: '1.2.3' },
		'an address of nobody': { domain: DOMAIN, ip: '192.0.2.99' },
		'aliases out of format': { domain: DOMAIN, ip: IP, aliases: 'a/b' },
		'a box with another value': { domain: DOMAIN, ip: IP, dns: 'on' },
		'an owner out of format': { domain: DOMAIN, ip: IP, owner: '../etc' },
		'templates out of format': { domain: DOMAIN, ip: IP, template: 'a b', backend_port: 'x' },
	};
	for (const [name, form] of Object.entries(cases)) {
		await browser.change(`create: ${name}`, 'POST', LIST, { page: CREATE, form });
	}
	await browser.send('create as JSON', 'POST', LIST, {
		form: { domain: '' },
		headers: { Accept: 'application/json' },
	});
});

test('user: the logs', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const json = { headers: { Accept: 'application/json' } };
	for (const type of ['access', 'error']) {
		await browser.send(`${type} log`, 'GET', `${BASE}/logs/${type}`);
		await browser.send(`${type} log as JSON`, 'GET', `${BASE}/logs/${type}`, json);
		await browser.send(`${type} log as a file`, 'GET', `${BASE}/logs/${type}/download`);
	}
	await browser.send('another log', 'GET', `${BASE}/logs/other`);
	await browser.send('the log of an unknown domain', 'GET', `${LIST}/${OWNER}/no.test/logs/access`);
	await browser.send("another tenant's log", 'GET', `${LIST}/demouser/${DOMAIN}/logs/access`);
});

test('user: the general tab', async () => {
	addDomain();
	addDomain(OTHER);
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`general: ${step}`, 'POST', `${BASE}/general`, { page: EDIT, form });
	await save('unchanged', general());
	await save('two aliases', general({ aliases: `www.${DOMAIN}\r\nc.${DOMAIN}, d.${DOMAIN}` }));
	await save('no alias', general({ aliases: '' }));
	await save('an alias of another domain, which fails', general({ aliases: OTHER }));
	await save(
		'the root of another domain',
		general({ docroot_custom: '1', docroot_domain: OTHER, docroot_folder: '' }),
	);
	await save(
		'a folder that is not there',
		general({ docroot_custom: '1', docroot_domain: DOMAIN, docroot_folder: 'public' }),
	);
	await save('the own root', general());
	await save(
		"another user's domain",
		general({ docroot_custom: '1', docroot_domain: 'example.org' }),
	);
	await save('no target', general({ docroot_custom: '1', docroot_domain: '' }));
	await save('an address of nobody', general({ ip: '192.0.2.99' }));
	await save(
		'fields out of format',
		general({ aliases: 'a/b', ip: 'x', docroot_custom: 'on', docroot_folder: '../x' }),
	);
});

test('user: the SSL tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`ssl: ${step}`, 'POST', `${BASE}/ssl`, {
			page: EDIT,
			form,
			volatileAfter: CERTIFICATE,
		});
	await save('unchanged', {});
	await save('without its files', { ssl: '1' });
	await save('an unknown key type', { ssl: '1', letsencrypt: '1', key_algo: 'dsa' });
	await save('boxes with another value', { ssl: 'on', force: 'on' });
	const files = certificate();
	await save('a certificate with HTTPS forced', { ssl: '1', ...files, force: '1', hsts: '1' });
	await save('unchanged with a certificate', {
		ssl: '1',
		certificate: files.certificate,
		force: '1',
		hsts: '1',
	});
	await save('another certificate', { ssl: '1', ...certificate() });
	await browser.send('list with SSL', 'GET', LIST);
	await save('off', {});
});

test('user: the redirect tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`redirect: ${step}`, 'POST', `${BASE}/redirect`, { page: EDIT, form });
	await save('unchanged', {});
	await save('to www', { enabled: '1', target: 'www', code: '301' });
	await save('to the bare domain', { enabled: '1', target: 'bare', code: '302' });
	await save('to a URL', { enabled: '1', target: 'custom', custom: 'https://ctr.test/x' });
	await save('unchanged with a URL', {
		enabled: '1',
		target: 'custom',
		custom: 'https://ctr.test/x',
		code: '301',
	});
	await save('without a URL', { enabled: '1', target: 'custom', custom: '' });
	await save('fields out of format', { enabled: 'on', target: 'x', custom: 'a b', code: '200' });
	await save('a URL the command refuses', { enabled: '1', target: 'custom', custom: 'nodots' });
	await save('off', {});
});

test('user: the FTP tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`ftp: ${step}`, 'POST', `${BASE}/ftp`, { page: EDIT, form });
	const add = (user, changes = {}) => ({
		'new[user]': user,
		'new[password]': newPassword(),
		'new[path]': '',
		...changes,
	});
	await save('unchanged', {});
	await save('an account', add('one', { 'new[path]': 'public_html' }));
	await save('an account with its prefix', add(`${OWNER}_two`));
	await save('an account that exists', add('one'));
	await save('an account without a password', { 'new[user]': 'three' });
	await save('an account out of format', add('a b', { 'new[path]': '../x', 'new[email]': 'x' }));
	const edit = (changes) => ({ 'accounts[0][user]': `${OWNER}_one`, ...changes });
	await save('another path', edit({ 'accounts[0][path]': 'private' }));
	await save(
		'another password',
		edit({ 'accounts[0][path]': 'private', 'accounts[0][password]': newPassword() }),
	);
	await save('an edit out of format', edit({ 'accounts[0][path]': 'a?b' }));
	await save('an unknown account', { 'accounts[0][user]': `${OWNER}_nobody` });
	await save('delete one', { action: 'delete', 'items[]': `${OWNER}_one` });
	await save('an unknown action', { action: 'suspend', 'items[]': `${OWNER}_two` });
	await save('delete the rest', { action: 'delete', 'items[]': [`${OWNER}_one`, `${OWNER}_two`] });
});

test('user: the statistics tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`stats: ${step}`, 'POST', `${BASE}/stats`, { page: EDIT, form });
	await save('unchanged', { type: 'none' });
	await save('on', { type: 'awstats' });
	await save('a login without a password', { type: 'awstats', auth: '1', user: 'ctr' });
	await save('a login', { type: 'awstats', auth: '1', user: 'ctr', password: newPassword() });
	await save('the login unchanged', { type: 'awstats', auth: '1', user: 'ctr' });
	await save('a login without a name', { type: 'awstats', auth: '1' });
	await save('an unknown engine', { type: 'webalizer9' });
	await save('fields out of format', { type: 'a b', auth: 'on', user: 'a b' });
	await save('no engine', {});
	await save('off', { type: 'none' });
});

test('user: bulk actions', async () => {
	addDomain();
	addDomain(OTHER);
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, form, path = `${LIST}/bulk`) =>
		browser.change(`bulk: ${step}`, 'POST', path, { page: LIST, form });
	const both = [`${OWNER}/${DOMAIN}`, `${OWNER}/${OTHER}`];
	await bulk('suspend two', { action: 'suspend', 'items[]': both });
	await bulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': [both[0], `${OWNER}/ctrnone.test`],
	});
	await bulk('purge', { action: 'purge', 'items[]': [both[0]] });
	await bulk('rebuild as a user', { action: 'rebuild', 'items[]': [both[0]] });
	await bulk('no items', { action: 'delete' });
	await bulk('an unknown action', { action: 'restart', 'items[]': [both[0]] });
	await bulk('a malformed item', { action: 'delete', 'items[]': [both[0], 'x'] });
	await bulk("another tenant's domain", {
		action: 'delete',
		'items[]': [both[0], `demouser/${DOMAIN}`],
	});
	await bulk(
		'delete both, with the owner kept',
		{ action: 'delete', 'items[]': both },
		`${LIST}/bulk?owner=${OWNER}`,
	);
});

/** Every change of an existing domain, with a form that is valid. */
const CHANGES = [
	['general', 'POST', '/general', general()],
	['ssl', 'POST', '/ssl', {}],
	['redirect', 'POST', '/redirect', {}],
	['advanced', 'POST', '/advanced', { template: 'default' }],
	['ftp', 'POST', '/ftp', {}],
	['stats', 'POST', '/stats', { type: 'none' }],
	['suspend', 'POST', '/suspend', {}],
	['purge the cache', 'POST', '/purge-cache', {}],
	['delete', 'DELETE', '', {}],
];

test('user: refusals', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('create without a token', 'POST', LIST, {
		page: CREATE,
		form: { domain: OTHER, ip: IP, _token: '' },
	});
	await browser.change('delete without a token', 'DELETE', BASE, {
		page: LIST,
		form: { _token: '' },
	});
	await browser.send("another tenant's list", 'GET', `${LIST}?owner=demouser`);
	await browser.send('the list of an unknown owner', 'GET', `${LIST}?owner=ctrnobody`);
	await browser.send('the own list by name', 'GET', `${LIST}?owner=${OWNER}`);
	await browser.send('a page out of range', 'GET', `${LIST}?page=99`);
	await browser.send('add page for another tenant', 'GET', `${CREATE}?owner=demouser`);
	await browser.change('create for another tenant', 'POST', LIST, {
		page: CREATE,
		form: { domain: OTHER, ip: IP, owner: 'demouser' },
	});
	await browser.send("another tenant's domain", 'GET', `${LIST}/demouser/${DOMAIN}/edit`);
	await browser.send('an unknown domain', 'GET', `${LIST}/${OWNER}/ctrnone.test/edit`);
	await browser.send('a method the route does not take', 'GET', `${BASE}/suspend`);
	await browser.change('advanced without the policy', 'POST', `${BASE}/advanced`, {
		page: EDIT,
		form: { template: 'default' },
	});
	for (const [step, method, path, form] of CHANGES) {
		const page = LIST;
		const foreign = `${LIST}/demouser/${DOMAIN}${path}`;
		await browser.change(`${step}: another tenant`, method, foreign, { page, form });
		const unknown = `${LIST}/${OWNER}/ctrnone.test${path}`;
		await browser.change(`${step}: an unknown domain`, method, unknown, { page, form });
	}
});

test('administrator: other owners and templates', async () => {
	addDomain();
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator: every owner', 'GET', LIST);
	await admin.send('administrator: one owner', 'GET', `${LIST}?owner=${OWNER}`);
	await admin.send('administrator: an owner without domains', 'GET', `${LIST}?owner=ctr2fa`);
	await admin.send('administrator: add page', 'GET', CREATE);
	await admin.send('administrator: add page for an owner', 'GET', `${CREATE}?owner=${OWNER}`);
	const page = `${CREATE}?owner=${OWNER}`;
	const create = (step, form) =>
		admin.change(`administrator: create ${step}`, 'POST', LIST, {
			page,
			form: { owner: OWNER, domain: OTHER, ip: IP, ...form },
		});
	await create('with a template out of format', { template: 'a b' });
	await create('with a port of nobody', { proxy_template: 'nodejs-proxy', backend_port: '1' });
	await create('with templates', {
		template: 'wordpress',
		proxy_template: 'default',
		proxy_extensions: 'css, js',
	});
	await admin.change('administrator: create for an unknown owner', 'POST', LIST, {
		page: CREATE,
		form: { owner: 'ctrnobody', domain: OTHER, ip: IP },
	});
	await admin.send('administrator: edit page', 'GET', EDIT);
	await admin.change('administrator: rebuild', 'POST', `${BASE}/rebuild`, { page: EDIT });
	const bulk = `${LIST}/bulk?owner=${OWNER}`;
	await admin.change('administrator: rebuild with the filter kept', 'POST', bulk, {
		page: `${LIST}?owner=${OWNER}`,
		form: { action: 'rebuild', 'items[]': [`${OWNER}/${DOMAIN}`, `${OWNER}/${OTHER}`] },
	});
});

test('administrator: the advanced tab', async () => {
	addDomain();
	const admin = await new Browser().signIn('demoadmin');
	const save = (step, form) =>
		admin.change(`advanced: ${step}`, 'POST', `${BASE}/advanced`, { page: EDIT, form });
	const [record] = Object.values(cli('v-list-web-domain', [OWNER, DOMAIN, 'json'], true));
	const now = {
		template: record.TPL,
		backend_template: record.BACKEND,
		proxy: '1',
		proxy_template: record.PROXY || 'default',
		proxy_extensions: record.PROXY_EXT,
	};
	await save('unchanged', now);
	await save('another web template', { ...now, template: 'wordpress' });
	await save('fewer extensions', { ...now, proxy_extensions: 'css, js\r\npng' });
	await save('an unknown template', { ...now, template: 'ctrnone' });
	await save('an unknown backend template', { ...now, backend_template: 'ctrnone' });
	await save('fields out of format', {
		template: 'a b',
		proxy: 'on',
		proxy_extensions: 'a/b',
		backend_port: 'x',
		fastcgi_duration: '2 weeks',
	});
	await save('a port of nobody', { ...now, proxy_template: 'nodejs-proxy', backend_port: '1' });
	await save('a template with a port, but no pool', {
		...now,
		proxy_template: 'nodejs-proxy',
		backend_port: 'auto',
	});
	await save('the proxy off', { ...now, proxy: '0' });
	await save('the proxy on again', now);
});

test('administrator: a suspended owner', async () => {
	addDomain();
	const admin = await new Browser().signIn('demoadmin');
	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: list', 'GET', `${LIST}?owner=${OWNER}`);
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', LIST);
	await admin.send('acting as a suspended user: edit page', 'GET', EDIT);
	await admin.change('acting as a suspended user: delete', 'DELETE', BASE, { page: LIST });
});

test('user: a suspended account reads only', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', LIST);
	await browser.send('suspended: add page', 'GET', CREATE);
	await browser.send('suspended: edit page', 'GET', EDIT);
	await browser.send('suspended: access log', 'GET', `${BASE}/logs/access`);
	for (const [step, method, path, form] of [
		['create', 'POST', LIST, { domain: OTHER, ip: IP }],
		['bulk', 'POST', `${LIST}/bulk`, { action: 'delete', 'items[]': [`${OWNER}/${DOMAIN}`] }],
		...CHANGES.map(([step, method, path, form]) => [step, method, `${BASE}${path}`, form]),
	]) {
		await browser.change(`suspended: ${step}`, method, path, { page: LIST, form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: its customers', 'GET', LIST);
	await reseller.send('reseller: one customer', 'GET', `${LIST}?owner=democustomer`);
	await reseller.send('reseller: outside its tree', 'GET', `${LIST}?owner=${OWNER}`);
	await reseller.send('reseller: a domain outside its tree', 'GET', EDIT);
	await reseller.send('reseller: add page', 'GET', CREATE);
	await reseller.send('reseller: add page for a customer', 'GET', `${CREATE}?owner=democustomer`);
});

test('another language', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', { page: LIST, form: { language: 'de' } });
	await browser.send('German: list', 'GET', LIST);
	await browser.send('German: add page', 'GET', CREATE);
	await browser.send('German: edit page', 'GET', EDIT);
	await browser.send('German: access log', 'GET', `${BASE}/logs/access`);
	await browser.change('German: no fields', 'POST', LIST, { page: CREATE, form: {} });
	await browser.change('German: the certificate is missing', 'POST', `${BASE}/ssl`, {
		page: EDIT,
		form: { ssl: '1' },
	});
	await browser.change('German: suspend', 'POST', `${BASE}/suspend`, { page: LIST });
	await browser.change('German: delete', 'DELETE', BASE, { page: LIST });
	await browser.change('language back', 'POST', '/_language', {
		page: LIST,
		form: { language: 'en' },
	});
});
