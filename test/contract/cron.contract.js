// The Cron pages (E52 B0, T4): list, creation, edit, single and bulk actions and the e-mail
// reports, for the administrator, a reseller and a user, with the refusals: no token (419),
// another tenant (404), a suspended owner (403), validation errors. Jobs are made for `ctrnote`
// (setup-accounts.sh), which has none before and after each run.
// One answer of PHP is an error (500) and is left out, see the E52 spec §7.2: the form shown again
// after a list was sent for a text field.
// Follows: web-app/app/Http/Controllers/Cron/CronController.php, CronActionController.php
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
/** The server's clock on the add and edit pages. */
const CLOCK = [[/<time class="mono" datetime="[^"]*">[^<]*<\/time>/g, '<time>{now}</time>']];
const JOB = { min: '*/5', hour: '1-5', day: '1,15', month: '*', wday: '0', cmd: 'echo ctr' };

/** The owner starts every test and ends without jobs, reports and suspension. */
function reset() {
	cli('v-unsuspend-user', [OWNER]);
	for (const job of Object.keys(cli('v-list-cron-jobs', [OWNER, 'json'], true))) {
		cli('v-delete-cron-job', [OWNER, job, 'no']);
	}
	cli('v-delete-cron-reports', [OWNER]);
}

function addJob(command) {
	cli('v-add-cron-job', [OWNER, '0', '3', '*', '*', '*', command]);
}

beforeEach(reset);
after(reset);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', '/cron');
	await browser.send('add page', 'GET', '/cron/create');
	await browser.send('edit page', 'GET', `/cron/${OWNER}/1/edit`);
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('store', 'POST', '/cron', { form: JOB });
	await browser.send('bulk', 'POST', '/cron/bulk', { form: {} });
});

test('user: the empty list, a job from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('empty list', 'GET', '/cron');
	await browser.send('empty list with a trailing slash', 'GET', '/cron/');
	await browser.send('add page', 'GET', '/cron/create', { volatile: CLOCK });
	await browser.change('create', 'POST', '/cron', { page: '/cron/create', form: JOB });
	await browser.change('create with a quote and markup', 'POST', '/cron', {
		page: '/cron/create',
		form: { ...JOB, wday: '7', cmd: `echo 'a' "b" <i>&amp;</i> %d :name` },
	});
	await browser.send('edit page', 'GET', `/cron/${OWNER}/2/edit`, { volatile: CLOCK });
	await browser.change('update', 'POST', `/cron/${OWNER}/1/edit`, {
		page: `/cron/${OWNER}/1/edit`,
		form: { ...JOB, hour: '6', cmd: 'echo changed' },
		volatileAfter: CLOCK,
	});
	await browser.change('suspend', 'POST', `/cron/${OWNER}/1/suspend`, { page: '/cron' });
	await browser.send('edit page of a suspended job', 'GET', `/cron/${OWNER}/1/edit`, {
		volatile: CLOCK,
	});
	await browser.change('suspend it again, which fails', 'POST', `/cron/${OWNER}/1/suspend`, {
		page: '/cron',
	});
	await browser.change('update a suspended job', 'POST', `/cron/${OWNER}/1/edit`, {
		page: `/cron/${OWNER}/1/edit`,
		form: JOB,
		volatileAfter: CLOCK,
	});
	await browser.change('unsuspend from the edit page', 'POST', `/cron/${OWNER}/1/unsuspend`, {
		page: `/cron/${OWNER}/1/edit`,
		volatileAfter: CLOCK,
	});
	await browser.change('delete', 'DELETE', `/cron/${OWNER}/1`, { page: `/cron/${OWNER}/1/edit` });
	await browser.change('delete it again', 'DELETE', `/cron/${OWNER}/1`, { page: '/cron' });
	await browser.change('delete the other', 'DELETE', `/cron/${OWNER}/2`, { page: '/cron' });
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'fields out of range': { min: '60', hour: '24', day: '0', month: '13', wday: '8', cmd: 'x' },
		'words, steps and blanks': {
			min: 'a',
			hour: '*/0',
			day: '5-1',
			month: ' 3 ',
			wday: ' ',
			cmd: ' ',
		},
		'a command of two lines': { ...JOB, cmd: 'echo a\necho b' },
		'long values': { ...JOB, min: '1,'.repeat(70), cmd: 'x'.repeat(4097) },
		'an owner out of format': { ...JOB, owner: '../etc' },
	};
	for (const [name, form] of Object.entries(cases)) {
		await browser.change(`create: ${name}`, 'POST', '/cron', {
			page: '/cron/create',
			form,
			volatileAfter: CLOCK,
		});
	}
	addJob('echo valid');
	await browser.change('update without a command', 'POST', `/cron/${OWNER}/1/edit`, {
		page: `/cron/${OWNER}/1/edit`,
		form: { ...JOB, cmd: '' },
		volatileAfter: CLOCK,
	});
	await browser.send('create as JSON', 'POST', '/cron', {
		form: { min: '60' },
		headers: { Accept: 'application/json' },
	});
});

test('user: bulk actions', async () => {
	for (const command of ['echo one', 'echo two', 'echo three']) {
		addJob(command);
	}
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, form, path = '/cron/bulk') =>
		browser.change(`bulk: ${step}`, 'POST', path, { page: '/cron', form });
	await bulk('suspend two', { action: 'suspend', 'items[]': [`${OWNER}/1`, `${OWNER}/2`] });
	await bulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': [`${OWNER}/1`, `${OWNER}/9`],
	});
	await bulk('every item fails', { action: 'suspend', 'items[]': [`${OWNER}/8`, `${OWNER}/9`] });
	await bulk('no items', { action: 'delete' });
	await bulk('an unknown action', { action: 'rebuild', 'items[]': [`${OWNER}/1`] });
	await bulk('a malformed item', { action: 'delete', 'items[]': [`${OWNER}/1`, 'x'] });
	await bulk("another tenant's job", {
		action: 'delete',
		'items[]': [`${OWNER}/1`, 'demouser/1'],
	});
	await bulk('a repeated item', { action: 'delete', 'items[]': [`${OWNER}/3`, `${OWNER}/3`] });
	await bulk(
		'delete the rest, with the owner kept',
		{ action: 'delete', 'items[]': [`${OWNER}/1`, `${OWNER}/2`] },
		`/cron/bulk?owner=${OWNER}`,
	);
});

test('user: e-mail reports', async () => {
	const browser = await new Browser().signIn(OWNER);
	const path = `/cron/${OWNER}/reports`;
	await browser.change('enable reports', 'POST', path, { page: '/cron' });
	await browser.change('disable reports', 'DELETE', path, { page: '/cron' });
	await browser.change("another tenant's reports", 'POST', '/cron/demouser/reports', {
		page: '/cron',
	});
});

test('user: refusals', async () => {
	addJob('echo refused');
	const browser = await new Browser().signIn(OWNER);
	const own = `/cron/${OWNER}/1`;
	await browser.change('create without a token', 'POST', '/cron', {
		page: '/cron/create',
		form: { ...JOB, _token: '' },
	});
	await browser.change('delete without a token', 'DELETE', own, {
		page: '/cron',
		form: { _token: '' },
	});
	await browser.send("another tenant's list", 'GET', '/cron?owner=demouser');
	await browser.send('the list of an unknown owner', 'GET', '/cron?owner=ctrnobody');
	await browser.send('the own list by name', 'GET', `/cron?owner=${OWNER}`);
	await browser.send('owner as a list', 'GET', '/cron?owner[]=demouser');
	await browser.send('a page out of range', 'GET', '/cron?page=99');
	await browser.send('a page that is no number', 'GET', '/cron?page=x');
	await browser.send('add page for another tenant', 'GET', '/cron/create?owner=demouser');
	await browser.change('create for another tenant', 'POST', '/cron', {
		page: '/cron/create',
		form: { ...JOB, owner: 'demouser' },
	});
	await browser.send("another tenant's job", 'GET', '/cron/demouser/1/edit');
	await browser.send('an unknown job', 'GET', `/cron/${OWNER}/77/edit`);
	await browser.send('a job out of format', 'GET', `/cron/${OWNER}/x/edit`);
	await browser.send('a method the route does not take', 'GET', `${own}/suspend`);
	for (const [step, method, path] of [
		['update', 'POST', '/cron/demouser/1/edit'],
		['suspend', 'POST', '/cron/demouser/1/suspend'],
		['delete', 'DELETE', '/cron/demouser/1'],
	]) {
		await browser.change(`${step} another tenant's job`, method, path, {
			page: '/cron',
			form: step === 'update' ? JOB : {},
		});
	}
});

test('administrator: other owners', async () => {
	addJob('echo of ctrnote');
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator: every owner', 'GET', '/cron');
	await admin.send('administrator: one owner', 'GET', `/cron?owner=${OWNER}`);
	await admin.send('administrator: an owner without jobs', 'GET', '/cron?owner=ctr2fa');
	await admin.send('administrator: add page', 'GET', '/cron/create', { volatile: CLOCK });
	await admin.send('administrator: add page for an owner', 'GET', `/cron/create?owner=${OWNER}`, {
		volatile: CLOCK,
	});
	await admin.change('administrator: create for an owner', 'POST', '/cron', {
		page: `/cron/create?owner=${OWNER}`,
		form: { ...JOB, owner: OWNER },
	});
	await admin.change('administrator: an unknown owner', 'POST', '/cron', {
		page: '/cron/create',
		form: { ...JOB, owner: 'ctrnobody' },
	});
	await admin.change(
		'administrator: bulk with the filter kept',
		'POST',
		`/cron/bulk?owner=${OWNER}`,
		{
			page: `/cron?owner=${OWNER}`,
			form: { action: 'suspend', 'items[]': [`${OWNER}/1`, `${OWNER}/2`] },
		},
	);
	await admin.change('administrator: reports', 'POST', `/cron/${OWNER}/reports?owner=${OWNER}`, {
		page: `/cron?owner=${OWNER}`,
	});

	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: a suspended owner', 'GET', `/cron?owner=${OWNER}`);
	await admin.change('administrator: create for a suspended owner', 'POST', '/cron', {
		page: `/cron/create?owner=${OWNER}`,
		form: { ...JOB, owner: OWNER },
		volatileAfter: CLOCK,
	});
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', '/cron');
	await admin.send('acting as a suspended user: edit page', 'GET', `/cron/${OWNER}/1/edit`, {
		volatile: CLOCK,
	});
	await admin.change('acting as a suspended user: create', 'POST', '/cron', {
		page: '/cron',
		form: JOB,
	});
	await admin.change('acting as a suspended user: delete', 'DELETE', `/cron/${OWNER}/1`, {
		page: '/cron',
	});
});

test('user: a suspended account reads only', async () => {
	addJob('echo suspended');
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', '/cron');
	await browser.send('suspended: add page', 'GET', '/cron/create');
	await browser.send('suspended: edit page', 'GET', `/cron/${OWNER}/1/edit`, { volatile: CLOCK });
	for (const [step, method, path, form] of [
		['create', 'POST', '/cron', JOB],
		['update', 'POST', `/cron/${OWNER}/1/edit`, JOB],
		['suspend', 'POST', `/cron/${OWNER}/1/suspend`, {}],
		['delete', 'DELETE', `/cron/${OWNER}/1`, {}],
		['bulk', 'POST', '/cron/bulk', { action: 'delete', 'items[]': [`${OWNER}/1`] }],
		['reports', 'POST', `/cron/${OWNER}/reports`, {}],
	]) {
		await browser.change(`suspended: ${step}`, method, path, { page: '/cron', form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: its customers', 'GET', '/cron');
	await reseller.send('reseller: one customer', 'GET', '/cron?owner=democustomer');
	await reseller.send('reseller: outside its tree', 'GET', `/cron?owner=${OWNER}`);
	await reseller.send('reseller: add page', 'GET', '/cron/create', { volatile: CLOCK });
	await reseller.send("reseller: a customer's job", 'GET', '/cron/democustomer/1/edit', {
		volatile: CLOCK,
	});
});

test('another language', async () => {
	addJob('echo translated');
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', {
		page: '/cron',
		form: { language: 'de' },
	});
	await browser.send('German: list', 'GET', '/cron');
	await browser.change('German: no fields', 'POST', '/cron', {
		page: '/cron/create',
		form: {},
		volatileAfter: CLOCK,
	});
	await browser.change('German: suspend', 'POST', `/cron/${OWNER}/1/suspend`, { page: '/cron' });
	await browser.change('German: delete', 'DELETE', `/cron/${OWNER}/1`, { page: '/cron' });
	await browser.change('language back', 'POST', '/_language', {
		page: '/cron',
		form: { language: 'en' },
	});
});
