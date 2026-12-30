// The mail domain pages (E52 B1, T7): the domain list, the add form, the general, SSL and relay
// tabs of the edit page, the DNS records, single and bulk actions, for the administrator, a
// reseller and a user, with the refusals: no token (419), another tenant (404), a suspended owner
// (403), validation errors. Domains are made for `ctrnote` (setup-accounts.sh).
// Let's Encrypt is never asked: the suite compares the page and the refusals of its form, and the
// Rust tests compare the arguments of the command (E52 spec §7.2).
// A private key is posted only in forms that succeed: PHP shows a refused one again, the Rust
// panel does not (E52 spec, as-built notes of T7).
// Follows: web-app/app/Http/Controllers/Mail/{MailDomainController,MailDomainEditController,MailActionController}.php
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server'], volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctrmailp.test';
const OTHER = 'ctrmailp2.test';
/** A name the command accepts although it has no dot. */
const PLAIN = 'ctrnodots';
const BASE = `/mail/${OWNER}/${DOMAIN}`;
const EDIT = `${BASE}/edit`;

/** The owner starts every test and ends without the domains of this suite and suspension. */
function reset() {
	cli('v-unsuspend-user', [OWNER]);
	const domains = cli('v-list-mail-domains', [OWNER, 'json'], true);
	for (const domain of [DOMAIN, OTHER, PLAIN]) {
		if (domain in domains) {
			cli('v-delete-mail-domain', [OWNER, domain]);
		}
	}
}

function addDomain(domain = DOMAIN) {
	cli('v-add-mail-domain', [OWNER, domain]);
}

/** A self-signed certificate of the domain; each app gets its own. */
function certificate() {
	const dir = mkdtempSync(join(tmpdir(), 'ctrmailp-'));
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
	[/(<dt>Not (?:Before|After)<\/dt>\s*<dd>)[^<]*/g, '$1{date}'],
];

/** The DKIM key of a new domain differs between the runs. */
const DKIM = [[/p=MII[A-Za-z0-9+/=]+/g, 'p={dkim}']];

const relay = (changes = {}) => ({
	relay: '1',
	relay_host: 'relay.invalid',
	relay_port: '2525',
	relay_user: 'contract',
	...changes,
});

const general = (changes = {}) => ({
	webmail: 'roundcube',
	catchall: '',
	antispam: '1',
	antivirus: '1',
	dkim: '1',
	...changes,
});

beforeEach(reset);
after(reset);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', '/mail');
	await browser.send('add page', 'GET', '/mail/create');
	await browser.send('edit page', 'GET', EDIT);
	await browser.send('DNS records', 'GET', `${BASE}/dns`);
	await browser.send('store', 'POST', '/mail', { form: { domain: DOMAIN } });
	await browser.send('bulk', 'POST', '/mail/bulk', { form: {} });
});

test('user: a domain from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('list', 'GET', '/mail');
	await browser.send('add page', 'GET', '/mail/create');
	await browser.change('create', 'POST', '/mail', {
		page: '/mail/create',
		form: { owner: OWNER, domain: `WWW.${DOMAIN.toUpperCase()}`, ...general({ reject: '1' }) },
	});
	await browser.send('list with the domain', 'GET', '/mail');
	await browser.send('edit page', 'GET', EDIT);
	await browser.send('DNS records', 'GET', `${BASE}/dns`, { volatile: DKIM });
	await browser.change('suspend', 'POST', `${BASE}/suspend`, { page: '/mail' });
	await browser.change('suspend it again, which fails', 'POST', `${BASE}/suspend`, {
		page: '/mail',
	});
	await browser.send('edit page of a suspended domain', 'GET', EDIT);
	await browser.change('unsuspend from the edit page', 'POST', `${BASE}/unsuspend`, { page: EDIT });
	await browser.change('create it again, which fails', 'POST', '/mail', {
		page: '/mail/create',
		form: { owner: OWNER, domain: DOMAIN, ...general() },
	});
	await browser.change('delete', 'DELETE', BASE, { page: EDIT });
	await browser.change('delete it again', 'DELETE', BASE, { page: '/mail' });
});

test('user: a new domain without webmail and with a relay', async () => {
	const browser = await new Browser().signIn(OWNER);
	const secret = `Ct9!${randomBytes(12).toString('hex')}`;
	const { answer } = await browser.change('create', 'POST', '/mail', {
		page: '/mail/create',
		form: {
			domain: DOMAIN,
			webmail: 'disabled',
			...relay({ relay_port: '', relay_password: secret }),
		},
		redact: [[new RegExp(secret, 'g'), '{relay-password}']],
	});
	const page = await browser.send('edit page', 'GET', EDIT, {
		redact: [[new RegExp(secret, 'g'), '{relay-password}']],
	});
	if (`${answer.body}${page.body}`.includes(secret)) {
		throw new Error('the relay password is shown again');
	}
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'a blank in the domain': { domain: 'a b.test', ...general() },
		'a slash in the domain': { domain: 'a/b.test' },
		'a domain without a dot, which is added': { domain: PLAIN, ...general() },
		'an unknown webmail client': { domain: DOMAIN, webmail: 'squirrel' },
		'a webmail client out of format': { domain: DOMAIN, webmail: 'a b' },
		'a box with another value': { domain: DOMAIN, dkim: 'on' },
		'a relay out of format': {
			domain: DOMAIN,
			...relay({ relay_host: 'a b', relay_port: '587x', relay_user: 'a b' }),
		},
		'an owner out of format': { domain: DOMAIN, owner: '../etc' },
	};
	for (const [name, form] of Object.entries(cases)) {
		await browser.change(`create: ${name}`, 'POST', '/mail', { page: '/mail/create', form });
	}
	await browser.send('create as JSON', 'POST', '/mail', {
		form: { domain: '' },
		headers: { Accept: 'application/json' },
	});
});

test('user: the general tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`general: ${step}`, 'POST', `${EDIT}/general`, { page: EDIT, form });
	await save('unchanged', general());
	await save('a catch-all and no DKIM', { webmail: 'roundcube', catchall: 'all@ctr.test' });
	await save('webmail off, DKIM on', general({ webmail: 'disabled' }));
	await save('webmail on, the rate of a user ignored', general({ rate: '7' }));
	await save('an unknown webmail client', general({ webmail: 'squirrel' }));
	await save('fields out of format', general({ catchall: 'a b', rate: '1x', dkim: 'on' }));
	await save('a catch-all the command refuses', general({ catchall: 'nobody' }));
});

test('user: the SSL tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`ssl: ${step}`, 'POST', `${EDIT}/ssl`, {
			page: EDIT,
			form,
			volatileAfter: CERTIFICATE,
		});
	await save('unchanged', {});
	await save('without its files', { ssl: '1' });
	await save('an unknown key type', { ssl: '1', letsencrypt: '1', key_algo: 'dsa' });
	const files = certificate();
	await save('a certificate', { ssl: '1', ...files });
	await save('the stored key kept', { ssl: '1', certificate: files.certificate, key: '' });
	await browser.send('list with SSL', 'GET', '/mail');
	await save('off', {});
});

test('user: the relay tab', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		browser.change(`relay: ${step}`, 'POST', `${EDIT}/relay`, { page: EDIT, form });
	const secret = `Ct9!${randomBytes(12).toString('hex')}`;
	await save('unchanged', {});
	await save('on', relay({ relay_password: secret }));
	await save('unchanged without a password', relay());
	await save('another port', relay({ relay_port: '587', relay_password: secret }));
	await save('fields out of format', relay({ relay_host: 'a b', relay_port: '1x' }));
	await save('off', {});
});

test('user: bulk actions', async () => {
	addDomain();
	addDomain(OTHER);
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, form, path = '/mail/bulk') =>
		browser.change(`bulk: ${step}`, 'POST', path, { page: '/mail', form });
	const both = [`${OWNER}/${DOMAIN}`, `${OWNER}/${OTHER}`];
	await bulk('suspend two', { action: 'suspend', 'items[]': both });
	await bulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': [both[0], `${OWNER}/ctrnone.test`],
	});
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
		`/mail/bulk?owner=${OWNER}`,
	);
});

test('user: refusals', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('create without a token', 'POST', '/mail', {
		page: '/mail/create',
		form: { domain: OTHER, _token: '' },
	});
	await browser.change('delete without a token', 'DELETE', BASE, {
		page: '/mail',
		form: { _token: '' },
	});
	await browser.send("another tenant's list", 'GET', '/mail?owner=demouser');
	await browser.send('the list of an unknown owner', 'GET', '/mail?owner=ctrnobody');
	await browser.send('the own list by name', 'GET', `/mail?owner=${OWNER}`);
	await browser.send('a page out of range', 'GET', '/mail?page=99');
	await browser.send('add page for another tenant', 'GET', '/mail/create?owner=demouser');
	await browser.change('create for another tenant', 'POST', '/mail', {
		page: '/mail/create',
		form: { domain: OTHER, owner: 'demouser' },
	});
	await browser.send("another tenant's domain", 'GET', `/mail/demouser/${DOMAIN}/edit`);
	await browser.send("another tenant's DNS records", 'GET', `/mail/demouser/${DOMAIN}/dns`);
	await browser.send('an unknown domain', 'GET', `/mail/${OWNER}/ctrnone.test/edit`);
	await browser.send('its DNS records', 'GET', `/mail/${OWNER}/ctrnone.test/dns`);
	await browser.send('a method the route does not take', 'GET', `${BASE}/suspend`);
	for (const [step, method, path, form] of [
		['general', 'POST', `/mail/demouser/${DOMAIN}/edit/general`, general()],
		['ssl', 'POST', `/mail/demouser/${DOMAIN}/edit/ssl`, {}],
		['relay', 'POST', `/mail/demouser/${DOMAIN}/edit/relay`, {}],
		['suspend', 'POST', `/mail/demouser/${DOMAIN}/suspend`, {}],
		['delete', 'DELETE', `/mail/demouser/${DOMAIN}`, {}],
		['general of an unknown domain', 'POST', `/mail/${OWNER}/ctrnone.test/edit/general`, general()],
	]) {
		await browser.change(`${step}: another tenant`, method, path, { page: '/mail', form });
	}
});

test('administrator: other owners', async () => {
	addDomain();
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator: every owner', 'GET', '/mail');
	await admin.send('administrator: one owner', 'GET', `/mail?owner=${OWNER}`);
	await admin.send('administrator: an owner without domains', 'GET', '/mail?owner=ctr2fa');
	await admin.send('administrator: add page', 'GET', '/mail/create');
	await admin.send('administrator: add page for an owner', 'GET', `/mail/create?owner=${OWNER}`);
	await admin.change('administrator: create for an owner', 'POST', '/mail', {
		page: `/mail/create?owner=${OWNER}`,
		form: { owner: OWNER, domain: OTHER, ...general() },
	});
	await admin.change('administrator: create for an unknown owner', 'POST', '/mail', {
		page: '/mail/create',
		form: { owner: 'ctrnobody', domain: OTHER },
	});
	await admin.send('administrator: edit page', 'GET', EDIT);
	await admin.change('administrator: the rate limit', 'POST', `${EDIT}/general`, {
		page: EDIT,
		form: general({ rate: '50' }),
	});
	await admin.change(
		'administrator: rebuild with the filter kept',
		'POST',
		`/mail/bulk?owner=${OWNER}`,
		{
			page: `/mail?owner=${OWNER}`,
			form: { action: 'rebuild', 'items[]': [`${OWNER}/${DOMAIN}`, `${OWNER}/${OTHER}`] },
		},
	);

	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: a suspended owner', 'GET', `/mail?owner=${OWNER}`);
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', '/mail');
	await admin.send('acting as a suspended user: edit page', 'GET', EDIT);
	await admin.change('acting as a suspended user: delete', 'DELETE', BASE, { page: '/mail' });
});

test('user: a suspended account reads only', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', '/mail');
	await browser.send('suspended: add page', 'GET', '/mail/create');
	await browser.send('suspended: edit page', 'GET', EDIT);
	await browser.send('suspended: DNS records', 'GET', `${BASE}/dns`, { volatile: DKIM });
	for (const [step, method, path, form] of [
		['create', 'POST', '/mail', { domain: OTHER }],
		['general', 'POST', `${EDIT}/general`, general()],
		['ssl', 'POST', `${EDIT}/ssl`, {}],
		['relay', 'POST', `${EDIT}/relay`, {}],
		['suspend', 'POST', `${BASE}/suspend`, {}],
		['delete', 'DELETE', BASE, {}],
		['bulk', 'POST', '/mail/bulk', { action: 'delete', 'items[]': [`${OWNER}/${DOMAIN}`] }],
	]) {
		await browser.change(`suspended: ${step}`, method, path, { page: '/mail', form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: its customers', 'GET', '/mail');
	await reseller.send('reseller: one customer', 'GET', '/mail?owner=democustomer');
	await reseller.send('reseller: outside its tree', 'GET', `/mail?owner=${OWNER}`);
	await reseller.send('reseller: a domain outside its tree', 'GET', EDIT);
	await reseller.send('reseller: add page', 'GET', '/mail/create');
	await reseller.send(
		'reseller: add page for a customer',
		'GET',
		'/mail/create?owner=democustomer',
	);
});

test('another language', async () => {
	addDomain();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', {
		page: '/mail',
		form: { language: 'de' },
	});
	await browser.send('German: list', 'GET', '/mail');
	await browser.send('German: edit page', 'GET', EDIT);
	await browser.send('German: DNS records', 'GET', `${BASE}/dns`, { volatile: DKIM });
	await browser.change('German: no fields', 'POST', '/mail', { page: '/mail/create', form: {} });
	await browser.change('German: the certificate is missing', 'POST', `${EDIT}/ssl`, {
		page: EDIT,
		form: { ssl: '1' },
	});
	await browser.change('German: the command refuses', 'POST', `${EDIT}/general`, {
		page: EDIT,
		form: general({ catchall: 'nobody' }),
	});
	await browser.change('German: suspend', 'POST', `${BASE}/suspend`, { page: '/mail' });
	await browser.change('German: delete', 'DELETE', BASE, { page: '/mail' });
	await browser.change('language back', 'POST', '/_language', {
		page: '/mail',
		form: { language: 'en' },
	});
});
