// The DNS pages (E52 B1, T6): the zone list, creation, edit, the DNSSEC key, the records with
// their drawer, single and bulk actions on zones and records, for the administrator, a reseller
// and a user, with the refusals: no token (419), another tenant (404), a suspended owner (403),
// validation errors. Zones are made for `ctrnote` (setup-accounts.sh), which has none before and
// after each run.
// Follows: web-app/app/Http/Controllers/Dns/{DnsController,DnsRecordController,DnsActionController}.php
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

/** The date the form offers is a year from today in UTC, while the server counts its own days. */
const nextYear = new Date();
nextYear.setUTCFullYear(nextYear.getUTCFullYear() + 1);
const EXPIRY = [
	[
		new RegExp(`(id="f-exp"[^>]*value=")${nextYear.toISOString().slice(0, 10)}`, 'g'),
		'$1{in a year}',
	],
];

suiteName(import.meta.url, {
	differs: ['day', 'server'],
	volatile: [...EXPIRY, ...keptUsers('ctrnote')],
});

const OWNER = 'ctrnote';
const ZONE = 'ctrzone.test';
const OTHER = 'ctrzone2.test';
const BASE = `/dns/${OWNER}/${ZONE}`;

/** The first address of the owner, as the add page offers it (the NAT address where set). */
function address() {
	const [ip, row] = Object.entries(cli('v-list-user-ips', [OWNER, 'json'], true))[0] ?? ['', {}];
	return row?.NAT || ip;
}

/** The owner starts every test and ends without zones and suspension. */
function reset() {
	cli('v-unsuspend-user', [OWNER]);
	for (const zone of Object.keys(cli('v-list-dns-domains', [OWNER, 'json'], true))) {
		cli('v-delete-dns-domain', [OWNER, zone]);
	}
}

function addZone(domain = ZONE) {
	cli('v-add-dns-domain', [OWNER, domain, address()]);
}

beforeEach(reset);
after(reset);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', '/dns');
	await browser.send('add page', 'GET', '/dns/create');
	await browser.send('edit page', 'GET', `${BASE}/edit`);
	await browser.send('records', 'GET', `${BASE}/records`);
	await browser.send('store', 'POST', '/dns', { form: { domain: ZONE } });
	await browser.send('bulk', 'POST', '/dns/bulk', { form: {} });
});

test('user: the empty list, a zone from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('empty list', 'GET', '/dns');
	await browser.send('add page', 'GET', '/dns/create');
	await browser.change('create', 'POST', '/dns', {
		page: '/dns/create',
		form: {
			owner: OWNER,
			domain: `WWW.${ZONE.toUpperCase()}`,
			ip: address(),
			ttl: '3600',
			'ns[]': ['ns1.ctr.test', '', 'ns3.ctr.test'],
		},
	});
	await browser.send('list with a zone', 'GET', '/dns');
	await browser.send('edit page', 'GET', `${BASE}/edit`);
	await browser.change('update', 'POST', `${BASE}/edit`, {
		page: `${BASE}/edit`,
		form: { ip: address(), soa: 'ns9.ctr.test', exp: '2030-01-31', ttl: '7200' },
	});
	await browser.change('update unchanged', 'POST', `${BASE}/edit`, {
		page: `${BASE}/edit`,
		form: { ip: address(), soa: 'ns9.ctr.test', exp: '2030-01-31', ttl: '7200' },
	});
	await browser.change('update that the command refuses', 'POST', `${BASE}/edit`, {
		page: `${BASE}/edit`,
		form: { ip: address(), soa: 'ns9.ctr.test', exp: 'never', ttl: '7200' },
	});
	await browser.send('DNSSEC page without DNSSEC', 'GET', `${BASE}/dnssec`);
	await browser.change('suspend', 'POST', `${BASE}/suspend`, { page: '/dns' });
	await browser.change('suspend it again, which fails', 'POST', `${BASE}/suspend`, {
		page: '/dns',
	});
	await browser.send('records of a suspended zone', 'GET', `${BASE}/records`);
	await browser.change('unsuspend from the edit page', 'POST', `${BASE}/unsuspend`, {
		page: `${BASE}/edit`,
	});
	await browser.change('create it again, which fails', 'POST', '/dns', {
		page: '/dns/create',
		form: { owner: OWNER, domain: ZONE, ip: address() },
	});
	await browser.change('delete', 'DELETE', BASE, { page: `${BASE}/edit` });
	await browser.change('delete it again', 'DELETE', BASE, { page: '/dns' });
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'blanks in the values': { domain: 'a b.test', ip: ' ', ttl: '1 2', exp: 'x y' },
		'a slash in the domain': { domain: 'a/b.test', ip: address() },
		'nine name servers': { domain: ZONE, ip: address(), 'ns[]': Array(9).fill('ns.ctr.test') },
		'a template out of format': { domain: ZONE, ip: address(), template: 'a b' },
		'DNSSEC with another value': { domain: ZONE, ip: address(), dnssec: 'on' },
		'an owner out of format': { domain: ZONE, ip: address(), owner: '../etc' },
	};
	for (const [name, form] of Object.entries(cases)) {
		await browser.change(`create: ${name}`, 'POST', '/dns', { page: '/dns/create', form });
	}
	addZone();
	await browser.change('update without SOA and TTL', 'POST', `${BASE}/edit`, {
		page: `${BASE}/edit`,
		form: { ip: address(), soa: '', exp: '2030-01-31', ttl: '' },
	});
	await browser.send('create as JSON', 'POST', '/dns', {
		form: { domain: '' },
		headers: { Accept: 'application/json' },
	});
});

test('user: records from creation to deletion', async () => {
	addZone();
	const browser = await new Browser().signIn(OWNER);
	const records = `${BASE}/records`;
	await browser.send('records', 'GET', records);
	await browser.send('the add drawer', 'GET', `${records}?add=1`);
	await browser.change('add a record', 'POST', records, {
		page: `${records}?add=1`,
		form: { record: 'shop', type: 'A', value: '192.0.2.20', ttl: '' },
	});
	await browser.change('add an MX record', 'POST', records, {
		page: `${records}?add=1`,
		form: { record: '@', type: 'MX', value: 'mx.ctr.test', priority: '20', ttl: '600' },
	});
	await browser.change('add a record the command refuses', 'POST', records, {
		page: `${records}?add=1`,
		form: { record: 'bad', type: 'A', value: 'x' },
	});
	await browser.change('add without fields', 'POST', records, {
		page: `${records}?add=1`,
		form: {},
	});
	const ids = Object.keys(cli('v-list-dns-records', [OWNER, ZONE, 'json'], true));
	const last = ids[ids.length - 1];
	await browser.send('the edit drawer', 'GET', `${records}?edit=${last}`);
	await browser.send('the edit drawer of an unknown record', 'GET', `${records}?edit=999`);
	await browser.send('the edit drawer of a record out of format', 'GET', `${records}?edit=abc`);
	const edit = `${records}?edit=${last}`;
	await browser.change('update unchanged', 'POST', `${records}/${last}`, {
		page: edit,
		form: { record: '@', type: 'MX', value: 'mx.ctr.test.', priority: '20', ttl: '600', id: last },
	});
	await browser.change('update the priority', 'POST', `${records}/${last}`, {
		page: edit,
		form: { record: '@', type: 'MX', value: 'mx.ctr.test.', priority: '5', ttl: '600', id: last },
	});
	await browser.change('update the id', 'POST', `${records}/${last}`, {
		page: edit,
		form: { record: '@', type: 'MX', value: 'mx.ctr.test.', priority: '5', ttl: '600', id: '90' },
	});
	await browser.change('update with an id out of format', 'POST', `${records}/90`, {
		page: `${records}?edit=90`,
		form: { record: '@', type: 'MX', value: 'mx.ctr.test.', id: '0' },
	});
	await browser.change('update that the command refuses', 'POST', `${records}/90`, {
		page: `${records}?edit=90`,
		form: { record: 'a b', type: 'MX', value: 'mx.ctr.test.', priority: '5', id: '90' },
	});
	await browser.change('update an unknown record', 'POST', `${records}/999`, {
		page: records,
		form: { record: 'x', type: 'A', value: '192.0.2.1' },
	});
	await browser.change('suspend a record', 'POST', `${records}/90/suspend`, { page: records });
	await browser.change('unsuspend a record', 'POST', `${records}/90/unsuspend`, { page: records });
	await browser.change('delete a record', 'DELETE', `${records}/90`, { page: records });
	await browser.change('delete it again', 'DELETE', `${records}/90`, { page: records });
});

test('user: bulk actions on zones and records', async () => {
	addZone();
	addZone(OTHER);
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, form, path = '/dns/bulk') =>
		browser.change(`bulk: ${step}`, 'POST', path, { page: '/dns', form });
	await bulk('suspend two', {
		action: 'suspend',
		'items[]': [`${OWNER}/${ZONE}`, `${OWNER}/${OTHER}`],
	});
	await bulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': [`${OWNER}/${ZONE}`, `${OWNER}/ctrnone.test`],
	});
	await bulk('rebuild as a user', { action: 'rebuild', 'items[]': [`${OWNER}/${ZONE}`] });
	await bulk('no items', { action: 'delete' });
	await bulk('an unknown action', { action: 'restart', 'items[]': [`${OWNER}/${ZONE}`] });
	await bulk('a malformed item', { action: 'delete', 'items[]': [`${OWNER}/${ZONE}`, 'x'] });
	await bulk("another tenant's zone", {
		action: 'delete',
		'items[]': [`${OWNER}/${ZONE}`, `demouser/${ZONE}`],
	});

	const records = `${BASE}/records`;
	const ids = Object.keys(cli('v-list-dns-records', [OWNER, ZONE, 'json'], true));
	const recordBulk = (step, form) =>
		browser.change(`record bulk: ${step}`, 'POST', `${records}/bulk`, { page: records, form });
	await recordBulk('suspend two', { action: 'suspend', 'items[]': ids.slice(0, 2) });
	await recordBulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': [ids[0], '999'],
	});
	await recordBulk('a repeated item', { action: 'delete', 'items[]': [ids[0], ids[0]] });
	await recordBulk('an unknown action', { action: 'rebuild', 'items[]': [ids[1]] });
	await recordBulk('a malformed item', { action: 'delete', 'items[]': ['1;x'] });
	await browser.change(
		'record bulk: another tenant',
		'POST',
		`/dns/demouser/${ZONE}/records/bulk`,
		{
			page: records,
			form: { action: 'suspend', 'items[]': ['1'] },
		},
	);
	await bulk(
		'delete both, with the owner kept',
		{ action: 'delete', 'items[]': [`${OWNER}/${ZONE}`, `${OWNER}/${OTHER}`] },
		`/dns/bulk?owner=${OWNER}`,
	);
});

test('user: refusals', async () => {
	addZone();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('create without a token', 'POST', '/dns', {
		page: '/dns/create',
		form: { domain: OTHER, ip: address(), _token: '' },
	});
	await browser.change('delete without a token', 'DELETE', BASE, {
		page: '/dns',
		form: { _token: '' },
	});
	await browser.send("another tenant's list", 'GET', '/dns?owner=demouser');
	await browser.send('the list of an unknown owner', 'GET', '/dns?owner=ctrnobody');
	await browser.send('the own list by name', 'GET', `/dns?owner=${OWNER}`);
	await browser.send('a page out of range', 'GET', '/dns?page=99');
	await browser.send('add page for another tenant', 'GET', '/dns/create?owner=demouser');
	await browser.change('create for another tenant', 'POST', '/dns', {
		page: '/dns/create',
		form: { domain: OTHER, ip: address(), owner: 'demouser' },
	});
	await browser.send("another tenant's zone", 'GET', `/dns/demouser/${ZONE}/edit`);
	await browser.send("another tenant's records", 'GET', `/dns/demouser/${ZONE}/records`);
	await browser.send("another tenant's DNSSEC key", 'GET', `/dns/demouser/${ZONE}/dnssec`);
	await browser.send('an unknown zone', 'GET', `/dns/${OWNER}/ctrnone.test/edit`);
	await browser.send('the records of an unknown zone', 'GET', `/dns/${OWNER}/ctrnone.test/records`);
	await browser.send('a method the route does not take', 'GET', `${BASE}/suspend`);
	for (const [step, method, path, form] of [
		[
			'update',
			'POST',
			`/dns/demouser/${ZONE}/edit`,
			{ ip: address(), soa: 'x', exp: 'x', ttl: '1' },
		],
		['suspend', 'POST', `/dns/demouser/${ZONE}/suspend`, {}],
		['delete', 'DELETE', `/dns/demouser/${ZONE}`, {}],
		[
			'add a record',
			'POST',
			`/dns/demouser/${ZONE}/records`,
			{ record: 'x', type: 'A', value: '192.0.2.1' },
		],
		['suspend an unknown zone', 'POST', `/dns/${OWNER}/ctrnone.test/suspend`, {}],
	]) {
		await browser.change(`${step} of another tenant`, method, path, { page: '/dns', form });
	}
});

test('administrator: other owners', async () => {
	addZone();
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator: every owner', 'GET', '/dns');
	await admin.send('administrator: one owner', 'GET', `/dns?owner=${OWNER}`);
	await admin.send('administrator: an owner without zones', 'GET', '/dns?owner=ctr2fa');
	await admin.send('administrator: add page', 'GET', '/dns/create');
	await admin.send('administrator: add page for an owner', 'GET', `/dns/create?owner=${OWNER}`);
	await admin.change('administrator: create with an unknown template', 'POST', '/dns', {
		page: `/dns/create?owner=${OWNER}`,
		form: { owner: OWNER, domain: OTHER, ip: address(), template: 'ctrnone' },
	});
	await admin.change('administrator: create with a template', 'POST', '/dns', {
		page: `/dns/create?owner=${OWNER}`,
		form: { owner: OWNER, domain: OTHER, ip: address(), template: 'gmail', exp: '2031-03-01' },
	});
	await admin.send('administrator: edit page', 'GET', `/dns/${OWNER}/${OTHER}/edit`);
	await admin.change('administrator: change the template', 'POST', `/dns/${OWNER}/${OTHER}/edit`, {
		page: `/dns/${OWNER}/${OTHER}/edit`,
		form: {
			ip: address(),
			template: 'default',
			soa: 'ns1.ctr.test',
			exp: '2031-03-01',
			ttl: '14400',
		},
	});
	await admin.change('administrator: create for an unknown owner', 'POST', '/dns', {
		page: '/dns/create',
		form: { owner: 'ctrnobody', domain: OTHER, ip: address() },
	});
	await admin.change(
		'administrator: rebuild with the filter kept',
		'POST',
		`/dns/bulk?owner=${OWNER}`,
		{
			page: `/dns?owner=${OWNER}`,
			form: { action: 'rebuild', 'items[]': [`${OWNER}/${ZONE}`, `${OWNER}/${OTHER}`] },
		},
	);

	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: a suspended owner', 'GET', `/dns?owner=${OWNER}`);
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', '/dns');
	await admin.send('acting as a suspended user: records', 'GET', `${BASE}/records`);
	await admin.change('acting as a suspended user: delete', 'DELETE', BASE, { page: '/dns' });
});

test('user: a suspended account reads only', async () => {
	addZone();
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', '/dns');
	await browser.send('suspended: add page', 'GET', '/dns/create');
	await browser.send('suspended: edit page', 'GET', `${BASE}/edit`);
	await browser.send('suspended: records', 'GET', `${BASE}/records`);
	for (const [step, method, path, form] of [
		['create', 'POST', '/dns', { domain: OTHER, ip: address() }],
		['update', 'POST', `${BASE}/edit`, { ip: address(), soa: 'x', exp: 'x', ttl: '1' }],
		['suspend', 'POST', `${BASE}/suspend`, {}],
		['delete', 'DELETE', BASE, {}],
		['add a record', 'POST', `${BASE}/records`, { record: 'x', type: 'A', value: '192.0.2.1' }],
		[
			'change a record',
			'POST',
			`${BASE}/records/1`,
			{ record: 'x', type: 'A', value: '192.0.2.1' },
		],
		['suspend a record', 'POST', `${BASE}/records/1/suspend`, {}],
		['delete a record', 'DELETE', `${BASE}/records/1`, {}],
		['bulk', 'POST', '/dns/bulk', { action: 'delete', 'items[]': [`${OWNER}/${ZONE}`] }],
		['record bulk', 'POST', `${BASE}/records/bulk`, { action: 'delete', 'items[]': ['1'] }],
	]) {
		await browser.change(`suspended: ${step}`, method, path, { page: '/dns', form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: its customers', 'GET', '/dns');
	await reseller.send('reseller: one customer', 'GET', '/dns?owner=democustomer');
	await reseller.send('reseller: outside its tree', 'GET', `/dns?owner=${OWNER}`);
	await reseller.send('reseller: add page', 'GET', '/dns/create');
	await reseller.send('reseller: add page for a customer', 'GET', '/dns/create?owner=democustomer');
});

test('another language', async () => {
	addZone();
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', {
		page: '/dns',
		form: { language: 'de' },
	});
	await browser.send('German: list', 'GET', '/dns');
	await browser.send('German: records', 'GET', `${BASE}/records`);
	await browser.change('German: no fields', 'POST', '/dns', { page: '/dns/create', form: {} });
	await browser.change('German: suspend', 'POST', `${BASE}/suspend`, { page: '/dns' });
	await browser.change('German: delete', 'DELETE', BASE, { page: '/dns' });
	await browser.change('language back', 'POST', '/_language', {
		page: '/dns',
		form: { language: 'en' },
	});
});
