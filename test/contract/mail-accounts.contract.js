// The mail account pages (E52 B1, T8): the accounts of a domain, the add form, the general,
// forwarding and autoreply tabs, single and bulk actions, and the sign-on to Roundcube, for the
// administrator, a reseller and a user, with the refusals: no token (419), another tenant (404), a
// suspended owner (403), validation errors. The domain is made for `ctrnote` (setup-accounts.sh).
// No record keeps a password of an account or a ticket: they are replaced before it is written.
// Follows: web-app/app/Http/Controllers/Mail/{MailAccountController,MailActionController}.php
import { randomBytes } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const DOMAIN = 'ctrmaila.test';
const LIST = `/mail/${OWNER}/${DOMAIN}/accounts`;
const CREATE = `${LIST}/create`;
const EDIT = `${LIST}/box/edit`;
const SECRET = `Ct9${randomBytes(12).toString('hex')}X`;
const redact = [[new RegExp(SECRET, 'g'), '{password}']];

/** The owner starts every test with the domain and the account `box`, and ends without them. */
function clean() {
	cli('v-unsuspend-user', [OWNER]);
	if (DOMAIN in cli('v-list-mail-domains', [OWNER, 'json'], true)) {
		cli('v-delete-mail-domain', [OWNER, DOMAIN]);
	}
}

function reset() {
	clean();
	cli('v-add-mail-domain', [OWNER, DOMAIN]);
	cli('v-add-mail-account', [OWNER, DOMAIN, 'box', SECRET, '100']);
}

/** A change whose answer never shows the password of the run. */
async function change(browser, step, method, path, options) {
	const { answer, page } = await browser.change(step, method, path, { redact, ...options });
	if (`${answer.body}${page?.body ?? ''}`.includes(SECRET)) {
		throw new Error(`${step}: the password is shown again`);
	}
	return answer;
}

const account = (changes = {}) => ({ account: 'new', password: SECRET, ...changes });

beforeEach(reset);
after(clean);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', LIST);
	await browser.send('add page', 'GET', CREATE);
	await browser.send('edit page', 'GET', EDIT);
	await browser.send('store', 'POST', LIST, { form: { account: 'new' } });
	await browser.send('sign-on', 'POST', `${LIST}/box/webmail`, { form: {} });
});

test('user: an account from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.send('list', 'GET', LIST);
	await browser.send('add page', 'GET', CREATE);
	await change(browser, 'create', 'POST', LIST, {
		page: CREATE,
		form: account({
			account: ' New ',
			quota: '200',
			aliases: 'sales\r\nhello, support sales',
			forward: 'a@ctr.test b@ctr.test',
			fwd_only: '1',
			rate: '30',
		}),
	});
	await browser.send('edit page', 'GET', `${LIST}/new/edit`);
	await change(browser, 'suspend', 'POST', `${LIST}/new/suspend`, { page: LIST });
	await change(browser, 'suspend it again, which fails', 'POST', `${LIST}/new/suspend`, {
		page: LIST,
	});
	await browser.send('edit page of a suspended account', 'GET', `${LIST}/new/edit`);
	await change(browser, 'unsuspend from the edit page', 'POST', `${LIST}/new/unsuspend`, {
		page: `${LIST}/new/edit`,
	});
	await change(browser, 'create it again, which fails', 'POST', LIST, {
		page: CREATE,
		form: account({ blackhole: '1', quota_unlimited: '1' }),
	});
	await change(browser, 'delete', 'DELETE', `${LIST}/new`, { page: `${LIST}/new/edit` });
	await change(browser, 'delete it again', 'DELETE', `${LIST}/new`, { page: LIST });
});

test('user: accounts that discard or only forward', async () => {
	const browser = await new Browser().signIn(OWNER);
	await change(browser, 'discard all mail', 'POST', LIST, {
		page: CREATE,
		form: account({
			quota: '5',
			quota_unlimited: '1',
			blackhole: '1',
			forward: 'a@ctr.test',
		}),
	});
	await browser.send('edit page of a discarding account', 'GET', `${LIST}/new/edit`);
	await change(browser, 'a later step fails', 'POST', LIST, {
		page: CREATE,
		form: account({ account: 'late', aliases: 'box' }),
	});
	await change(browser, 'forward only without a password', 'POST', LIST, {
		page: CREATE,
		form: { account: 'relay', fwd_only: '1', forward: 'a@ctr.test' },
	});
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'a weak password': account({ password: 'weak' }),
		'a blank in the account': account({ account: 'a b' }),
		'an address out of format': account({ email: 'nope' }),
		'an address with a blank': account({ email: 'a b@ctr.test' }),
		'limits out of format': account({ quota: '-1', rate: '1x' }),
		'boxes with another value': account({ blackhole: 'on', fwd_only: 'maybe' }),
		'long lists': account({ aliases: 'a'.repeat(10001), forward: 'a'.repeat(10001) }),
	};
	for (const [name, form] of Object.entries(cases)) {
		await change(browser, `create: ${name}`, 'POST', LIST, { page: CREATE, form });
	}
	await browser.send('create as JSON', 'POST', LIST, {
		form: { account: '' },
		headers: { Accept: 'application/json' },
	});
});

test('user: the general tab', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		change(browser, `general: ${step}`, 'POST', `${EDIT}/general`, { page: EDIT, form });
	await save('unchanged', { quota: '100' });
	await save('a password', { quota: '100', password: SECRET });
	await save('no limit, the rate of a user ignored', { quota_unlimited: '1', rate: '7' });
	await save('an empty quota', { quota: '' });
	await save('a weak password', { quota: '50', password: 'weak' });
	await save('fields out of format', { quota: '1x', rate: 'x', email: 'nope' });
	await save('a quota the command refuses', { quota: '999999999', password: SECRET });
});

test('user: the forwarding tab', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		change(browser, `forwarding: ${step}`, 'POST', `${EDIT}/forwarding`, { page: EDIT, form });
	const lists = { aliases: 'sales\r\nhello', forward: 'a@ctr.test, b@ctr.test' };
	await save('unchanged', {});
	await save('aliases and forwards', lists);
	await save('the same again', lists);
	await save('other ones', { aliases: 'sales, support', forward: 'b@ctr.test c@ctr.test' });
	await save('without a local copy', {
		aliases: 'sales support',
		forward: 'b@ctr.test',
		fwd_only: '1',
	});
	await save('discard', { aliases: 'sales', forward: 'x@ctr.test', blackhole: '1' });
	await save('an alias the command refuses', { aliases: 'sales a/b', blackhole: '1' });
	await save('boxes with another value', { blackhole: 'on', fwd_only: 'maybe' });
	await save('nothing left', {});
});

test('user: the autoreply tab', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) =>
		change(browser, `autoreply: ${step}`, 'POST', `${EDIT}/autoreply`, { page: EDIT, form });
	await save('off as before', { message: 'x' });
	await save('on', { autoreply: '1', message: 'Away <b>\r\nback "soon"' });
	await save('the same again', { autoreply: '1', message: 'Away <b>\r\nback "soon"' });
	await save('another text', { autoreply: '1', message: 'Back' });
	await save('a lone carriage return', { autoreply: '1', message: 'a\rb' });
	await save('a box with another value', { autoreply: 'on', message: 'a' });
	await save('off', { message: 'Back' });
});

test('user: bulk actions', async () => {
	cli('v-add-mail-account', [OWNER, DOMAIN, 'two', SECRET]);
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, form, path = `${LIST}/bulk`) =>
		change(browser, `bulk: ${step}`, 'POST', path, { page: LIST, form });
	await bulk('suspend two', { action: 'suspend', 'items[]': ['box', 'two', 'box'] });
	await bulk('unsuspend with one that fails', {
		action: 'unsuspend',
		'items[]': ['box', 'none'],
	});
	await bulk('no items', { action: 'delete' });
	await bulk('an unknown action', { action: 'rebuild', 'items[]': ['box'] });
	await bulk('a malformed item', { action: 'delete', 'items[]': ['box', 'a b'] });
	const one = { action: 'delete', 'items[]': ['box'] };
	await bulk('another tenant', one, `/mail/demouser/${DOMAIN}/accounts/bulk`);
	await bulk('an unknown domain', one, `/mail/${OWNER}/ctrnone.test/accounts/bulk`);
	await bulk('delete both', { action: 'delete', 'items[]': ['box', 'two'] });
});

test('user: refusals', async () => {
	const browser = await new Browser().signIn(OWNER);
	await change(browser, 'create without a token', 'POST', LIST, {
		page: CREATE,
		form: account({ _token: '' }),
	});
	const foreign = `/mail/demouser/${DOMAIN}/accounts`;
	const unknown = `/mail/${OWNER}/ctrnone.test/accounts`;
	for (const [name, base] of Object.entries({ 'another tenant': foreign, 'no domain': unknown })) {
		await browser.send(`${name}: list`, 'GET', base);
		await browser.send(`${name}: add page`, 'GET', `${base}/create`);
		await browser.send(`${name}: edit page`, 'GET', `${base}/box/edit`);
		await change(browser, `${name}: create`, 'POST', base, { page: LIST, form: account() });
		await change(browser, `${name}: sign-on`, 'POST', `${base}/box/webmail`, { page: LIST });
	}
	await browser.send('an unknown account', 'GET', `${LIST}/none/edit`);
	await browser.send('a method the route does not take', 'GET', `${LIST}/box/suspend`);
	for (const [step, method, path, form] of [
		['general', 'POST', `${LIST}/none/edit/general`, { quota: '1' }],
		['forwarding', 'POST', `${LIST}/none/edit/forwarding`, {}],
		['autoreply', 'POST', `${LIST}/none/edit/autoreply`, {}],
		['suspend', 'POST', `${LIST}/none/suspend`, {}],
		['sign-on', 'POST', `${LIST}/none/webmail`, {}],
	]) {
		await change(browser, `an unknown account: ${step}`, method, path, { page: LIST, form });
	}
});

test('the sign-on posts a ticket to Roundcube', async () => {
	const once = { ticket: /name="_ticket" value="([^"]+)"/ };
	const path = `${LIST}/box/webmail`;
	const browser = await new Browser().signIn(OWNER);
	await browser.change('sign-on', 'POST', path, { page: LIST, once });
	cli('v-suspend-mail-account', [OWNER, DOMAIN, 'box']);
	await browser.change('sign-on of a suspended account', 'POST', path, { page: LIST });
	cli('v-unsuspend-mail-account', [OWNER, DOMAIN, 'box']);
	const admin = await new Browser().signIn('demoadmin');
	await admin.change('administrator: sign-on', 'POST', path, { page: LIST, once });
	cli('v-delete-mail-domain-webmail', [OWNER, DOMAIN]);
	await browser.send('list of a domain without webmail', 'GET', LIST);
	await browser.send('edit page of a domain without webmail', 'GET', EDIT);
	await browser.change('sign-on of a domain without webmail', 'POST', path, { page: LIST });
});

test('administrator: the accounts of another user', async () => {
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator: list', 'GET', LIST);
	await admin.send('administrator: add page', 'GET', CREATE);
	await change(admin, 'administrator: create with a rate limit', 'POST', LIST, {
		page: CREATE,
		form: account({ rate: '30' }),
	});
	const save = (step, form) =>
		change(admin, `administrator: ${step}`, 'POST', `${EDIT}/general`, { page: EDIT, form });
	await save('a rate limit', { quota: '100', rate: '40' });
	await save('the rate limit of the system', { quota: '100', rate: '' });

	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', LIST);
	await admin.send('acting as a suspended user: edit page', 'GET', EDIT);
	await admin.change('acting as a suspended user: sign-on', 'POST', `${LIST}/box/webmail`, {
		page: LIST,
	});
});

test('user: a suspended account reads only', async () => {
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', LIST);
	await browser.send('suspended: add page', 'GET', CREATE);
	await browser.send('suspended: edit page', 'GET', EDIT);
	for (const [step, method, path, form] of [
		['create', 'POST', LIST, account()],
		['general', 'POST', `${EDIT}/general`, {}],
		['forwarding', 'POST', `${EDIT}/forwarding`, {}],
		['autoreply', 'POST', `${EDIT}/autoreply`, {}],
		['suspend', 'POST', `${LIST}/box/suspend`, {}],
		['delete', 'DELETE', `${LIST}/box`, {}],
		['bulk', 'POST', `${LIST}/bulk`, { action: 'delete', 'items[]': ['box'] }],
		['sign-on', 'POST', `${LIST}/box/webmail`, {}],
	]) {
		await change(browser, `suspended: ${step}`, method, path, { page: LIST, form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: list', 'GET', LIST);
	await reseller.send('reseller: add page', 'GET', CREATE);
	await reseller.send('reseller: edit page', 'GET', EDIT);
	await reseller.change('reseller: sign-on', 'POST', `${LIST}/box/webmail`, { page: '/mail' });
});

test('another language', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', { page: LIST, form: { language: 'de' } });
	await browser.send('German: list', 'GET', LIST);
	await browser.send('German: add page', 'GET', CREATE);
	await browser.send('German: edit page', 'GET', EDIT);
	await change(browser, 'German: no fields', 'POST', LIST, { page: CREATE, form: {} });
	await change(browser, 'German: a later step fails', 'POST', LIST, {
		page: CREATE,
		form: account({ aliases: 'box' }),
	});
	await change(browser, 'German: an alias is refused', 'POST', `${EDIT}/forwarding`, {
		page: EDIT,
		form: { aliases: 'a/b' },
	});
	await browser.change('German: sign-on', 'POST', `${LIST}/box/webmail`, {
		page: LIST,
		once: { ticket: /name="_ticket" value="([^"]+)"/ },
	});
	await change(browser, 'German: suspend', 'POST', `${LIST}/box/suspend`, { page: LIST });
	await change(browser, 'German: delete', 'DELETE', `${LIST}/box`, { page: LIST });
	await browser.change('language back', 'POST', '/_language', {
		page: LIST,
		form: { language: 'en' },
	});
});
