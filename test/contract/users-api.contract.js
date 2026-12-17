// The Users group of REST API v2 (E51 T12): the lists, one account from creation to deletion
// with every refusal, the dry runs and every tab of a change, for the administrator, a reseller
// and a user. Accounts are made under names that start with `ctru`, one name per test: both apps
// keep the list of users for a minute, so a name of an earlier test could still be in it.
// Follows: web-app/app/Http/Controllers/Api/V2/UserController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** The time an account was made. */
const MOMENT = [[/"created_at":"[^"]*"/g, '"created_at":"{time}"']];
const PASSWORD = 'Contract-123';

/** Deletes the accounts of this suite: customers first, a reseller with customers stays. */
function reset() {
	const owners = cli('v-list-user-owners', ['json'], true);
	const own = Object.keys(owners).filter((user) => user.startsWith('ctru'));
	own.sort((a, b) => (owners[a].ROLE === 'reseller') - (owners[b].ROLE === 'reseller'));
	for (const user of own) {
		cli('v-delete-user', [user]);
	}
}

function headers(user, kind = 'write') {
	return {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
}

function json(client, step, method, path, auth, body) {
	return client.send(step, method, path, {
		headers: auth,
		...(body !== undefined && { body: JSON.stringify(body) }),
		volatile: MOMENT,
	});
}

function account(username, more = {}) {
	return {
		username,
		password: PASSWORD,
		email: `${username}@example.com`,
		name: `Contract ${username}`,
		package: 'default',
		...more,
	};
}

before(reset);
after(reset);

// Each test stays well under a minute, so the window of its key's limiter never turns over in
// one run and not in the other.

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the lists and the accounts it reads`, async () => {
		const client = new Browser();
		const auth = headers(user, 'read');
		await json(client, 'a role', 'GET', '/api/v2/users?role=reseller', auth);
		await json(client, 'an empty role', 'GET', '/api/v2/users?role=&owner=demoreseller', auth);
		await json(client, 'an unknown role', 'GET', '/api/v2/users?role=root', auth);
		await json(client, 'a list as role', 'GET', '/api/v2/users?role[]=user', auth);
		await json(client, 'an owner', 'GET', '/api/v2/users?owner=demoreseller', auth);
		await json(client, 'an unknown owner', 'GET', '/api/v2/users?owner=nosuchuser', auth);
		await json(client, 'an owner with a slash', 'GET', '/api/v2/users?owner=a/b', auth);
		await json(client, 'a page', 'GET', '/api/v2/users?role=user&owner=demoreseller&limit=1', auth);
		await json(client, 'a limit of 0', 'GET', '/api/v2/users?limit=0', auth);
		for (const name of ['demoadmin', 'demoreseller', 'democustomer', 'demouser', 'nosuchuser']) {
			await json(client, `the account ${name}`, 'GET', `/api/v2/users/${name}`, auth);
		}
		await json(client, 'a name no account can have', 'GET', '/api/v2/users/-bad-', auth);
	});
}

test('administrator: create an account', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const body = account('ctruadmin', {
		language: 'de',
		login_disabled: true,
		owner: 'demoreseller',
	});
	await json(client, 'plan a create', 'POST', '/api/v2/users?dry_run=1', auth, body);
	const made = await json(client, 'create', 'POST', '/api/v2/users', auth, body);
	assert.equal(made.status, 201);
	await json(client, 'create it again', 'POST', '/api/v2/users', auth, body);
	await json(client, 'read it', 'GET', '/api/v2/users/ctruadmin', auth);
	await json(client, 'plan a deletion', 'DELETE', '/api/v2/users/ctruadmin?dry_run=1', auth);
	await json(client, 'delete', 'DELETE', '/api/v2/users/ctruadmin', auth);
	await json(client, 'delete it again', 'DELETE', '/api/v2/users/ctruadmin', auth);
});

test('administrator: validation of a create', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const create = (step, body) => json(client, step, 'POST', '/api/v2/users', auth, body);
	await create('nothing', {});
	await create('a short name', account('x'));
	await create('capitals and spaces around an existing name', account(' DemoUser '));
	await create('a name that ends with a dash', account('ctru-'));
	await create('a weak password', account('ctruval', { password: 'weak' }));
	await create('a password without a digit', account('ctruval', { password: 'Contract-abc' }));
	await create('an invalid address', account('ctruval', { email: 'not-an-address' }));
	await create('a full name with markup', account('ctruval', { name: '<b>x</b>' }));
	await create('a full name with a line break', account('ctruval', { name: 'a\nb' }));
	await create('an unknown package', account('ctruval', { package: 'nosuchpackage' }));
	await create('the package of the system', account('ctruval', { package: 'system' }));
	await create('an unknown language', account('ctruval', { language: 'xx' }));
	await create('an unknown owner', account('ctruval', { owner: 'demouser' }));
	await create('an unknown role', account('ctruval', { role: 'root' }));
	await create('a reseller without customers', account('ctruval', { role: 'reseller' }));
	await create(
		'several choices',
		account('ctruval', { package: 'nosuchpackage', language: 'xx', owner: 'demouser' }),
	);
	await create('values of other types', {
		username: 5,
		password: [],
		email: true,
		name: {},
		package: 7,
		language: 1,
		owner: ['a'],
		login_disabled: 'maybe',
	});
});

test('administrator: the general fields and name servers', async () => {
	cli('v-add-user', ['ctrugen', PASSWORD, 'ctrugen@example.com', 'default', 'Contract']);
	const client = new Browser();
	const auth = headers('demoadmin');
	const path = '/api/v2/users/ctrugen';
	const change = (step, body, query = '') =>
		json(client, step, 'PATCH', `${path}${query}`, auth, body);
	const nameservers = ['NS1.Contract.example', ' ns2.contract.example '];
	await change('plan', { name: 'New', email: 'new@example.com', language: 'de' }, '?dry_run=1');
	await change('change nothing', {});
	await change('the name, address and language', {
		name: 'New',
		email: 'new@example.com',
		language: 'de',
	});
	await change('name servers', { nameservers });
	await change('the same name servers', { nameservers });
	await change('one name server', { nameservers: ['ns1.contract.example'] });
	await change('an invalid name server', { nameservers: ['ns1.contract.example', 'not a host'] });
	await change('name servers by key', { nameservers: { a: 'ns1.a.example', b: 'ns2.a.example' } });
	await change('empty fields', { name: '', email: null, language: '' });
	await change('an unknown language', { language: 'xx' });
});

test('administrator: the login of an account', async () => {
	cli('v-add-user', ['ctrusec', PASSWORD, 'ctrusec@example.com', 'default', 'Contract']);
	const client = new Browser();
	const auth = headers('demoadmin');
	const path = '/api/v2/users/ctrusec';
	const change = (step, body) => json(client, step, 'PATCH', path, auth, body);
	await change('allowed addresses', { allowed_ips: ['203.0.113.5', '198.51.100.7'] });
	await change('a network', { allowed_ips: ['198.51.100.0/24'] });
	await change('an address twice', { allowed_ips: ['203.0.113.5', '203.0.113.5'] });
	await change('no address', { allowed_ips: [] });
	await change('every address', { allowed_ips: null });
	await change('disable the login', { login_disabled: true });
	await change('not a boolean', { login_disabled: 'maybe' });
	await change('enable the login', { login_disabled: false });
	await json(client, 'two-factor is off', 'DELETE', `${path}/two-factor`, auth);
	await json(client, 'plan it', 'DELETE', `${path}/two-factor?dry_run=1`, auth);
	const password = (step, value, query = '') =>
		json(client, step, 'PUT', `${path}/password${query}`, auth, { password: value });
	await password('plan a password', 'Contract-456', '?dry_run=1');
	await password('a password', 'Contract-456');
	await password('a weak password', 'weak');
	await password('no password', null);
});

test('administrator: the administration fields', async () => {
	cli('v-add-user', ['ctrutab', PASSWORD, 'ctrutab@example.com', 'default', 'Contract']);
	const client = new Browser();
	const auth = headers('demoadmin');
	const change = (step, body, user = 'ctrutab') =>
		json(client, step, 'PATCH', `/api/v2/users/${user}`, auth, body);
	await change('the shell', { shell: 'bash' });
	await change('an unknown shell', { shell: 'zsh99' });
	await change('the PHP version', { php_cli: '8.4' });
	await change('an unknown PHP version', { php_cli: '5.6' });
	await change('a PHP version of another form', { php_cli: 'eight' });
	await change('an owner', { owner: 'demoreseller' });
	await change('an unknown owner', { owner: 'demouser' });
	await change('a reseller without customers', { role: 'reseller' });
	await change('several', { role: 'reseller', owner: 'demouser', shell: 'x', php_cli: '5.6' });
	await change('an unknown role', { role: 'root' });
	await change('no role', { role: null });
	await change('a reseller with customers', { role: 'user' }, 'demoreseller');
	await change('its own role', { role: 'user' }, 'demoadmin');
	await change('its own login', { login_disabled: true }, 'demoadmin');
	await change('the owner of a reseller', { owner: 'demoreseller' }, 'demoreseller');
});

test('administrator: package, suspension and a reseller that cannot go', async () => {
	cli('v-add-user', ['ctrupkg', PASSWORD, 'ctrupkg@example.com', 'default', 'Contract']);
	const client = new Browser();
	const auth = headers('demoadmin');
	const path = '/api/v2/users/ctrupkg';
	const put = (step, value, query = '') =>
		json(client, step, 'PUT', `${path}/package${query}`, auth, { package: value });
	await put('plan a package', 'demo-reseller', '?dry_run=1');
	await put('the same package', 'default');
	await put('another package', 'demo-reseller');
	await put('an unknown package', 'nosuchpackage');
	await put('no package', '');
	await json(client, 'plan a suspension', 'POST', `${path}/suspend?dry_run=1`, auth);
	await json(client, 'suspend', 'POST', `${path}/suspend`, auth);
	await json(client, 'suspend it again', 'POST', `${path}/suspend`, auth);
	await json(client, 'unsuspend', 'POST', `${path}/unsuspend`, auth);
	await json(client, 'unsuspend it again', 'POST', `${path}/unsuspend`, auth);
	await json(client, 'delete a reseller', 'DELETE', '/api/v2/users/demoreseller', auth);
});

test('administrator: the root administrator', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const root = cli('v-list-sys-config', ['json'], true).config.ROOT_USER;
	const path = `/api/v2/users/${root}`;
	await json(client, 'its role', 'PATCH', path, auth, { role: 'user' });
	await json(client, 'its shell', 'PATCH', path, auth, { shell: 'bash' });
	await json(client, 'suspend it', 'POST', `${path}/suspend`, auth);
	await json(client, 'delete it', 'DELETE', path, auth);
});

test('reseller: a customer of its own', async () => {
	const client = new Browser();
	const auth = headers('demoreseller');
	const body = account('ctrures', { role: 'admin', owner: 'demouser', login_disabled: true });
	await json(client, 'plan a create', 'POST', '/api/v2/users?dry_run=1', auth, body);
	const made = await json(client, 'create', 'POST', '/api/v2/users', auth, body);
	assert.equal(made.status, 201);
	const path = '/api/v2/users/ctrures';
	await json(client, 'change it', 'PATCH', path, auth, {
		name: 'Customer',
		nameservers: ['ns1.contract.example', 'ns2.contract.example'],
	});
	for (const [field, value] of Object.entries({
		login_disabled: true,
		role: 'user',
		owner: 'demoreseller',
		shell: 'bash',
		php_cli: '8.4',
	})) {
		await json(client, `it may not change ${field}`, 'PATCH', path, auth, { [field]: value });
	}
	await json(client, 'two-factor', 'DELETE', `${path}/two-factor`, auth);
	await json(client, 'a package it may not give', 'PUT', `${path}/package`, auth, {
		package: 'demo-reseller',
	});
	await json(client, 'suspend', 'POST', `${path}/suspend`, auth);
	await json(client, 'unsuspend', 'POST', `${path}/unsuspend`, auth);
	await json(client, 'delete', 'DELETE', path, auth);
});

test('reseller: outside its tree, and itself', async () => {
	const client = new Browser();
	const auth = headers('demoreseller');
	const outside = '/api/v2/users/demouser';
	await json(client, 'change', 'PATCH', outside, auth, { name: 'X' });
	await json(client, 'the password', 'PUT', `${outside}/password`, auth, { password: PASSWORD });
	await json(client, 'the package', 'PUT', `${outside}/package`, auth, { package: 'default' });
	await json(client, 'suspend', 'POST', `${outside}/suspend`, auth);
	await json(client, 'two-factor', 'DELETE', `${outside}/two-factor`, auth);
	await json(client, 'delete', 'DELETE', outside, auth);
	const own = '/api/v2/users/demoreseller';
	await json(client, 'its own package', 'PUT', `${own}/package`, auth, { package: 'default' });
	await json(client, 'suspend itself', 'POST', `${own}/suspend`, auth);
	await json(client, 'delete itself', 'DELETE', own, auth);
});

test('user: its own account only', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const own = '/api/v2/users/demouser';
	await json(client, 'create', 'POST', '/api/v2/users', auth, account('ctruuser'));
	await json(client, 'plan its name', 'PATCH', `${own}?dry_run=1`, auth, { name: 'Other' });
	await json(client, 'its name servers', 'PATCH', own, auth, {
		nameservers: ['ns1.a.example', 'ns2.a.example'],
	});
	await json(client, 'its shell', 'PATCH', own, auth, { shell: 'bash' });
	await json(client, 'its package', 'PUT', `${own}/package`, auth, { package: 'default' });
	await json(client, 'suspend itself', 'POST', `${own}/suspend`, auth);
	await json(client, 'delete itself', 'DELETE', own, auth);
	await json(client, 'another account', 'PATCH', '/api/v2/users/democustomer', auth, { name: 'X' });
	await json(client, 'plan two-factor', 'DELETE', `${own}/two-factor?dry_run=1`, auth);
});

test('keys without the commands of a plan', async () => {
	const client = new Browser();
	const read = headers('demoadmin', 'read');
	await json(client, 'a read key creates', 'POST', '/api/v2/users', read, account('ctruread'));
	await json(client, 'a read key changes', 'PATCH', '/api/v2/users/demouser', read, {
		name: 'X',
		login_disabled: true,
		shell: 'nologin',
	});
	await json(client, 'a read key suspends', 'POST', '/api/v2/users/demouser/suspend', read);
	await json(
		client,
		'a read key plans a deletion',
		'DELETE',
		'/api/v2/users/demouser?dry_run=1',
		read,
	);
	const reseller = headers('demoreseller', 'read');
	await json(client, 'a reseller creates', 'POST', '/api/v2/users', reseller, account('ctruread'));
	const area = headers('demoadmin', 'area');
	await json(client, 'a key of another area changes', 'PATCH', '/api/v2/users/demouser', area, {
		name: 'X',
	});
});
