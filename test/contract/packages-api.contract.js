// The Packages group of REST API v2 (E51 T13): the lists, a package from creation to deletion,
// every field with its refusals, and the limits of a reseller. Packages are made under names that
// start with `ctrp`, one name per test: both apps keep the list of users for a minute.
// Follows: web-app/app/Http/Controllers/Api/V2/PackageController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** The time a package was made. */
const MOMENT = [[/"created_at":"[^"]*"/g, '"created_at":"{time}"']];
const PATH = '/api/v2/packages';

function reset() {
	const packages = Object.keys(cli('v-list-package-tenancy', ['all', 'json'], true));
	for (const name of packages.filter((name) => /^(demoreseller_)?ctrp/.test(name))) {
		cli('v-delete-user-package', [name]);
		cli('v-delete-package-tenancy', [name]);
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

before(reset);
after(reset);

// Each test stays well under a minute, so the window of its key's limiter never turns over in
// one run and not in the other.

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the packages it reads`, async () => {
		const client = new Browser();
		const auth = headers(user, 'read');
		await json(client, 'the list', 'GET', PATH, auth);
		await json(client, 'a page', 'GET', `${PATH}?limit=1&offset=1`, auth);
		await json(client, 'a limit of 0', 'GET', `${PATH}?limit=0`, auth);
		for (const name of ['default', 'system', 'nosuchpackage', '-bad-', 'a%2Fb']) {
			await json(client, `the package ${name}`, 'GET', `${PATH}/${name}`, auth);
		}
	});
}

test('administrator: a package from creation to deletion', async () => {
	const client = new Browser();
	let auth = headers('demoadmin');
	const body = {
		name: 'ctrpfull',
		templates: { web: 'default', backend: 'default', proxy: 'default', dns: 'default' },
		limits: { web_domains: 3, mail_accounts: null, databases: '7', rate_limit: 50, backups: 2 },
		resources: { cpu_quota: '50%', memory_limit: '1G', swap_limit: null },
		shell: 'nologin',
		nameservers: ['NS1.Contract.example', ' ns2.contract.example ', 'ns1.contract.example'],
		backups_incremental: false,
		reseller: { users: 10, packages: ['default', 'reseller', 'default'], visible: true },
		ports: 5,
		node: { enabled: true, versions: 1, allowed: '20,22', apps: null },
		docker: { enabled: true, apps: 2, cpus: '1.5', memory: '512M' },
		app_processes: { enabled: true, max: 4, memory: '1G', cpus: null },
		object_storage: { enabled: true, buckets: null, quota: '50G', backup: true },
		backup_frequency: 'weekly',
		git_deploy: false,
		php: { versions: '*', max_memory: '1G', max_upload: null, max_execution_time: 600 },
	};
	await json(client, 'plan a create', 'POST', `${PATH}?dry_run=1`, auth, body);
	const made = await json(client, 'create', 'POST', PATH, auth, body);
	assert.equal(made.status, 201);
	await json(client, 'create it again', 'POST', PATH, auth, body);
	await json(client, 'read it', 'GET', `${PATH}/ctrpfull`, auth);
	await json(client, 'change nothing', 'PATCH', `${PATH}/ctrpfull?dry_run=1`, auth, {});
	// Expensive writes can put PHP and Rust on different sides of a limiter window.
	auth = headers('demoadmin');
	await json(client, 'plan a copy', 'POST', `${PATH}/ctrpfull/copy?dry_run=1`, auth, {
		name: 'ctrpcopy',
	});
	await json(client, 'copy', 'POST', `${PATH}/ctrpfull/copy`, auth, { name: 'ctrpcopy' });
	await json(client, 'copy onto a name', 'POST', `${PATH}/ctrpfull/copy`, auth, {
		name: 'default',
	});
	await json(client, 'copy without a name', 'POST', `${PATH}/ctrpfull/copy`, auth, {});
	await json(client, 'copy no package', 'POST', `${PATH}/ctrpnone/copy`, auth, { name: 'ctrpx' });
	auth = headers('demoadmin');
	await json(client, 'plan a rename', 'PATCH', `${PATH}/ctrpcopy?dry_run=1`, auth, {
		name: 'ctrpnew',
		limits: { web_domains: 4 },
	});
	await json(client, 'rename', 'PATCH', `${PATH}/ctrpcopy`, auth, {
		name: 'ctrpnew',
		limits: { web_domains: 4 },
	});
	await json(client, 'the old name', 'GET', `${PATH}/ctrpcopy`, auth);
	await json(client, 'rename to a name', 'PATCH', `${PATH}/ctrpnew`, auth, { name: 'default' });
	auth = headers('demoadmin');
	await json(client, 'plan a deletion', 'DELETE', `${PATH}/ctrpnew?dry_run=1`, auth);
	await json(client, 'delete', 'DELETE', `${PATH}/ctrpnew`, auth);
	await json(client, 'delete it again', 'DELETE', `${PATH}/ctrpnew`, auth);
	await json(client, 'delete the default', 'DELETE', `${PATH}/default`, auth);
});

test('administrator: the groups of a change', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	await json(client, 'create', 'POST', PATH, auth, { name: 'ctrpedit' });
	const change = (step, body, query = '') =>
		json(client, step, 'PATCH', `${PATH}/ctrpedit${query}`, auth, body);
	await change('limits', { limits: { disk_mb: null, bandwidth_mb: 0, dns_records: 10 } });
	await change('limits under other names', { 'limits.web_domains': 9, limits: { other: 1 } });
	await change('resources', { resources: { cpu_quota: '20%', cpu_quota_period: '100ms' } });
	await change('reseller', { reseller: { users: null, packages: [], visible: '1' } });
	await change('name servers as an object', {
		nameservers: { a: 'ns3.contract.example', b: 'ns4.contract.example' },
	});
	await change('an empty php', { php: {} });
	await change('php limits', { php: { max_input_vars: null, max_upload: '64M' } });
	await change('node and docker off', { node: { enabled: false }, docker: { enabled: 'off' } });
	await change('git deploy', { git_deploy: 'no' }, '?dry_run=1');
	await change('git deploy off', { git_deploy: 0 });
	await change('the shell', { shell: 'bash' });
	await json(client, 'read it', 'GET', `${PATH}/ctrpedit`, auth);
	await json(client, 'delete', 'DELETE', `${PATH}/ctrpedit`, auth);
});

/** Plans the package `ctrpval` with one key of the administrator. */
function planner() {
	const client = new Browser();
	const auth = headers('demoadmin');
	return (step, body) =>
		json(client, step, 'POST', `${PATH}?dry_run=1`, auth, { name: 'ctrpval', ...body });
}

test('administrator: names, name servers and choices', async () => {
	const create = planner();
	await create('no name', { name: null });
	await create('a name with a space', { name: 'a b' });
	await create('a name with a line break', { name: 'ctrp\n' });
	await create('a long name', { name: 'a'.repeat(61) });
	await create('one name server', { nameservers: ['ns1.a.example'] });
	await create('no name servers', { nameservers: [] });
	await create('the same name server twice', { nameservers: ['ns1.a.example', 'ns1.a.example'] });
	await create('name servers of other types', { nameservers: [1, null, { a: 1 }] });
	await create('a text as name servers', { nameservers: 'ns1.a.example,ns2.a.example' });
	await create('an unknown template', { templates: { web: 'nosuch', dns: 'nosuch' } });
	await create('templates that are no names', { templates: { web: '../x', backend: 5 } });
	await create('an unknown shell', { shell: 'nosuch' });
});

test('administrator: limits and features', async () => {
	const create = planner();
	await create('limits out of range', {
		limits: { web_domains: -1, rate_limit: 1000001, backups: null, databases: 1.5 },
	});
	await create('resources', { resources: { cpu_quota: 'half', memory_limit: 512 } });
	await create('node', { node: { enabled: 'maybe', versions: 1000, allowed: 'all' } });
	await create('docker', { docker: { apps: -1, cpus: 'all', memory: '1T' } });
	await create('app processes', { app_processes: { max: 'x', memory: '1T', cpus: '100' } });
	await create('object storage', { object_storage: { quota: '50 GB', buckets: 1000 } });
	await create('the frequency of backups', { backup_frequency: 'monthly' });
});

test('administrator: reseller, php and groups', async () => {
	const create = planner();
	await create('reseller', { reseller: { users: -1, packages: ['a b'], visible: 'x' } });
	await create('php', {
		php: { versions: '8', profiles: 'A', default_profile: '*', max_memory: '0M' },
	});
	await create('a default profile that is not allowed', { php: { profiles: 'fast' } });
	await create('groups that are no objects', { limits: 'x', node: 1, php: null, docker: [] });
});

test('reseller: packages within its plan', async () => {
	const client = new Browser();
	const auth = headers('demoreseller');
	const create = (step, body) =>
		json(client, step, 'POST', `${PATH}?dry_run=1`, auth, { name: 'ctrpown', ...body });
	await create('plan a create', {});
	await create('beyond the limits', {
		limits: { web_domains: 100000, disk_mb: null, rate_limit: 1000000, backups: 1000 },
		backups_incremental: true,
	});
	await create('a shell of the server', { shell: 'bash' });
	await create('another template', { templates: { web: 'nosuch' } });
	await create('ports', { ports: null });
	await create('node', { node: { enabled: true, versions: 99, apps: null, allowed: '*' } });
	await create('docker', { docker: { enabled: true, apps: 99, memory: '64G' } });
	await create('php', { php: { versions: '*', profiles: '*', max_memory: null } });
});

test('reseller: its own package', async () => {
	const client = new Browser();
	const auth = headers('demoreseller');
	const create = (step, body, query = '?dry_run=1') =>
		json(client, step, 'POST', `${PATH}${query}`, auth, { name: 'ctrpown', ...body });
	await create('app processes', { app_processes: { enabled: true, max: null } });
	await create('object storage', { object_storage: { enabled: true, quota: null } });
	await create('backups every hour', { backup_frequency: 'hourly' });
	await create('create', { reseller: { users: 99 } }, '');
	await create('create it again', {}, '');
	const own = `${PATH}/demoreseller_ctrpown`;
	await json(client, 'read it', 'GET', own, auth);
	await json(client, 'change it', 'PATCH', own, auth, { name: 'other', limits: { databases: 0 } });
	await json(client, 'copy it', 'POST', `${own}/copy`, auth, { name: 'ctrpother' });
	await json(client, 'change the default', 'PATCH', `${PATH}/default`, auth, { ports: 0 });
	await json(client, 'delete the default', 'DELETE', `${PATH}/default`, auth);
	await json(client, 'plan a deletion', 'DELETE', `${own}?dry_run=1`, auth);
	await json(client, 'delete', 'DELETE', own, auth);
});

test('users and keys without the commands', async () => {
	const client = new Browser();
	const user = headers('demouser');
	await json(client, 'a user creates', 'POST', PATH, user, { name: 'ctrpuser' });
	await json(client, 'a user changes', 'PATCH', `${PATH}/default`, user, { ports: 1 });
	await json(client, 'a user deletes', 'DELETE', `${PATH}/default`, user);
	const read = headers('demoadmin', 'read');
	await json(client, 'a read key creates', 'POST', PATH, read, { name: 'ctrpread', ports: 9 });
	await json(client, 'a read key changes', 'PATCH', `${PATH}/default`, read, { ports: 9 });
	await json(client, 'a read key copies', 'POST', `${PATH}/default/copy`, read, { name: 'ctrpx' });
	const area = headers('demoadmin', 'area');
	await json(client, 'a key of another area', 'GET', PATH, area);
});
