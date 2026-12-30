// The users and account pages (E53 T2): the list and the page of a user for each role, the add
// form with its first domain and database, the five tabs of the edit page, the own account with
// its password confirmations, and single and bulk actions. Accounts are made under names that
// start with `ctrp`, one name per test: both apps keep the list of users for a minute, so a name
// of an earlier test could still be in it.
// Follows: web-app/app/Http/Controllers/Users/{UserController,UserEditController,UserActionController}.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, password, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day'] });

const PASSWORD = 'Contract-123';

/** Deletes the accounts of this suite: customers first, a reseller with customers stays. */
function reset() {
	const owners = cli('v-list-user-owners', ['json'], true);
	const own = Object.keys(owners).filter((user) => user.startsWith('ctrp'));
	own.sort((a, b) => (owners[a].ROLE === 'reseller') - (owners[b].ROLE === 'reseller'));
	for (const user of own) {
		cli('v-delete-user', [user]);
	}
}

before(() => {
	reset();
	// The account of the last test starts every run with the name setup-accounts.sh gives it.
	cli('v-change-user-name', ['ctrnote', 'Contract Owner']);
});
after(reset);

function add(name) {
	cli('v-add-user', [name, PASSWORD, `${name}@example.com`, 'default', 'Contract']);
}

/** The fields of the add form. */
function account(username, more = {}) {
	return {
		username,
		password: PASSWORD,
		email: `${username}@example.com`,
		name: `Contract ${username}`,
		language: 'en',
		package: 'default',
		...more,
	};
}

/** Posts a form and records the page it leads back to. */
async function change(browser, step, path, form, back) {
	const answer = await browser.send(step, 'POST', path, {
		form,
		headers: { Referer: `${process.env.CONTRACT_BASE}${back}` },
	});
	await browser.send(`${step}: the page after it`, 'GET', back);
	return answer;
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	for (const path of ['/users', '/users/create', '/users/demouser', '/account']) {
		await browser.send(`get ${path}`, 'GET', path);
	}
	await browser.send('post', 'POST', '/users', { form: {} });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages it sees`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('list', 'GET', '/users');
		await browser.send('list of a role', 'GET', '/users?role=reseller');
		await browser.send('list of an owner', 'GET', '/users?owner=demoreseller');
		await browser.send('list without a match', 'GET', '/users?role=nosuch&owner=nosuch');
		await browser.send('add form', 'GET', '/users/create');
		await browser.send('own account', 'GET', '/account');
		for (const name of ['demoadmin', 'demoreseller', 'democustomer', 'demouser', 'nosuchuser']) {
			await browser.send(`the page of ${name}`, 'GET', `/users/${name}`);
			await browser.send(`the edit page of ${name}`, 'GET', `/users/${name}/edit`);
		}
		await browser.send('a name no account can have', 'GET', '/users/-bad-');
		for (const query of [
			'package=default',
			'package=nosuch',
			'package=default&owner=demoreseller',
			'package=a/b',
			'',
		]) {
			await browser.send(`quota ${query}`, 'GET', `/users/quota?${query}`);
		}
	});
}

test('administrator: refused forms of a new user', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const refuse = (step, form) => change(browser, step, '/users', form, '/users/create');
	await refuse('nothing', {});
	await refuse('a short name', account('x'));
	await refuse('an existing name', account(' DemoUser '));
	await refuse('a weak password', account('ctrpval', { password: 'weak' }));
	await refuse('a full name with markup', account('ctrpval', { name: '<b>x</b>' }));
	await refuse('an unknown package', account('ctrpval', { package: 'nosuchpackage' }));
	await refuse('an unknown language', account('ctrpval', { language: 'xx' }));
	await refuse('an unknown owner', account('ctrpval', { owner: 'demouser' }));
	await refuse('a reseller without customers', account('ctrpval', { role: 'reseller' }));
	await refuse('a wrong domain', account('ctrpval', { domain: 'a b', notify: 'x' }));
	await refuse('a database without a user', account('ctrpval', { database: 'wp' }));
	await refuse('several fields', account('ctrpval', { email: 'x', package: '-', language: '1' }));
});

test('administrator: a new user with a domain and a database, then its deletion', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const made = await browser.send('create', 'POST', '/users', {
		form: account('CtrpNew', {
			language: 'de',
			domain: 'www.Ctrpnew.invalid',
			database: 'wp',
			db_user: 'wp',
			db_password: PASSWORD,
			login_disabled: '1',
		}),
	});
	assert.equal(made.status, 302);
	await browser.send('its page', 'GET', '/users/ctrpnew');
	await browser.send('its edit page', 'GET', '/users/ctrpnew/edit');
	await browser.change('delete', 'DELETE', '/users/ctrpnew', { page: '/users' });
	await browser.send('list after the deletion', 'GET', '/users');
});

test('administrator: a later step that fails', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('create', 'POST', '/users', {
		form: account('ctrpstep', { domain: 'localhost.localdomain.-x' }),
	});
	// A domain another account has: the account stays, the step is named.
	cli('v-add-user', ['ctrpfirst', PASSWORD, 'ctrpfirst@example.com', 'default', 'Contract']);
	cli('v-add-web-domain', ['ctrpfirst', 'ctrptaken.invalid']);
	const partial = await browser.send('create with a taken domain', 'POST', '/users', {
		form: account('ctrppart', { domain: 'ctrptaken.invalid' }),
	});
	assert.match(partial.headers.get('location'), /ctrppart/);
	await browser.send('the page with the failed step', 'GET', '/users/ctrppart');
});

test('administrator: the tabs of a user', async () => {
	add('ctrptabs');
	const browser = await new Browser().signIn('demoadmin');
	const page = '/users/ctrptabs/edit';
	const save = (step, tab, form) => change(browser, step, `/users/ctrptabs/${tab}`, form, page);
	const general = { name: 'New Name', email: 'new@example.com', language: 'de' };
	await save('general: nothing', 'general', {});
	await save('general: a wrong address', 'general', { ...general, email: 'x' });
	await save('general: an unknown language', 'general', { ...general, language: 'xx' });
	await save('general: save', 'general', { ...general, password: 'Contract-456' });
	await save('general: save again', 'general', general);
	await save('package: an unknown one', 'package', { package: 'nosuch' });
	await save('package: a malformed one', 'package', { package: '-' });
	await save('package: the same', 'package', { package: 'default' });
	await save('name servers: one', 'nameservers', { nameservers: 'ns1.example.com' });
	await save('name servers: malformed', 'nameservers', { nameservers: 'a b' });
	await save('name servers: save', 'nameservers', {
		nameservers: 'NS1.example.com\r\nns2.example.com, ns3.example.com',
	});
	await save('security: a list without addresses', 'security', { use_iplist: '1' });
	await save('security: a network', 'security', { use_iplist: '1', allowed_ips: '10.0.0.0/8' });
	await save('security: save', 'security', {
		use_iplist: '1',
		allowed_ips: '10.0.0.1\r\n10.0.0.2',
		login_disabled: '1',
	});
	await save('security: back', 'security', {});
	await save('administration: a reseller without customers', 'administration', {
		role: 'reseller',
	});
	await save('administration: unknown values', 'administration', {
		owner: 'demouser',
		shell: 'nosuch',
		phpcli: '1.0',
	});
	await save('administration: malformed values', 'administration', { role: 'x', phpcli: 'x' });
	await save('administration: save', 'administration', { owner: 'demoreseller', shell: 'bash' });
	await save('administration: nothing changed', 'administration', { shell: 'bash' });
});

test('administrator: single and bulk actions', async () => {
	for (const name of ['ctrpact', 'ctrpbulk']) {
		add(name);
	}
	const browser = await new Browser().signIn('demoadmin');
	const act = (step, method, path, form = {}) =>
		browser.change(step, method, path, { form, page: '/users' });
	await act('suspend', 'POST', '/users/ctrpact/suspend');
	await browser.send('the suspended user', 'GET', '/users/ctrpact');
	await act('unsuspend', 'POST', '/users/ctrpact/unsuspend');
	await act('delete a reseller with customers', 'DELETE', '/users/demoreseller');
	await browser.send('the list with the refusal', 'GET', '/users');
	await act('suspend an unknown user', 'POST', '/users/nosuchuser/suspend');
	await act('bulk without items', 'POST', '/users/bulk', { action: 'suspend' });
	await act('bulk of an unknown action', 'POST', '/users/bulk', {
		action: 'x',
		'items[]': 'ctrpbulk',
	});
	await act('bulk of a malformed name', 'POST', '/users/bulk', {
		action: 'delete',
		'items[]': '-bad-',
	});
	await act('bulk suspend', 'POST', '/users/bulk', { action: 'suspend', 'items[]': 'ctrpbulk' });
	await act('bulk delete', 'POST', '/users/bulk', { action: 'delete', 'items[]': 'ctrpbulk' });
	await browser.send('the list after them', 'GET', '/users');
});

test('reseller: a customer from creation to deletion', async () => {
	const browser = await new Browser().signIn('demoreseller');
	await change(browser, 'a package of the server', '/users', account('ctrpcust'), '/users/create');
	const page = await browser.send('', 'GET', '/users/create', { record: false });
	const options = /<select[^>]*name="package"[\s\S]*?<\/select>/.exec(page.body)?.[0] ?? '';
	const first = /<option value="([^"]+)"/.exec(options)?.[1] ?? 'default';
	await browser.send('create', 'POST', '/users', {
		form: account('ctrpcustomer', { package: first, role: 'admin', owner: 'demoadmin' }),
	});
	await browser.send('its page', 'GET', '/users/ctrpcustomer');
	await browser.send('its edit page', 'GET', '/users/ctrpcustomer/edit');
	const act = (step, method, path, form = {}) =>
		browser.change(step, method, path, { form, page: '/users' });
	await act('its administration', 'POST', '/users/ctrpcustomer/administration', { role: 'admin' });
	await act('suspend', 'POST', '/users/ctrpcustomer/suspend');
	await act('delete', 'DELETE', '/users/ctrpcustomer');
	await act('delete a foreign user', 'DELETE', '/users/demouser');
	await act('suspend a tree', 'POST', '/users/bulk', {
		action: 'suspend-tree',
		'items[]': 'democustomer',
	});
});

test('the own account and its password confirmations', async () => {
	const user = 'ctrnote';
	const browser = await new Browser().signIn(user);
	const save = (step, tab, form) =>
		change(browser, step, `/users/${user}/${tab}`, form, '/account');
	const record = cli('v-list-user', [user, 'json'], true)[user];
	const general = { name: record.NAME, email: record.CONTACT, language: 'en' };
	await save('the name alone', 'general', { ...general, name: 'Contract Note' });
	await save('another address', 'general', { ...general, email: 'other@example.com' });
	await save('the security tab', 'security', {});
	await save('another package', 'package', { package: 'default' });
	await browser.send('', 'GET', '/sudo', { record: false });
	await browser.send('confirm the password', 'POST', '/sudo', {
		form: { password: password(user) },
	});
	await save('the security tab, confirmed', 'security', {});
	await save('the values as they were', 'general', general);
	// The same password again: the session goes on under a new id.
	await save('a new password', 'general', { ...general, password: password(user) });
});
