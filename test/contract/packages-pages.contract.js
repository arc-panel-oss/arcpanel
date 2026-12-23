// The packages pages (E53 T4): the list and the form for each role, a package from creation to
// deletion with every group of the form, refused forms, and the limits of a reseller. Packages are
// made under names that start with `ctrk`, one name per test: both apps keep the list of users
// for a minute.
// Follows: web-app/app/Http/Controllers/Packages/PackageController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

function reset() {
	const packages = Object.keys(cli('v-list-package-tenancy', ['all', 'json'], true));
	for (const name of packages.filter((name) => /^(demoreseller_)?ctrk/.test(name))) {
		cli('v-delete-user-package', [name]);
		cli('v-delete-package-tenancy', [name]);
	}
}

before(reset);
after(reset);

/** The fields of the form. */
function fields(name, more = {}) {
	return {
		name,
		shell: 'nologin',
		web_template: 'default',
		backend_template: 'default',
		proxy_template: 'default',
		dns_template: 'default',
		web_domains: '1',
		web_aliases: '1',
		dns_domains: '1',
		dns_records: '1',
		mail_domains: '1',
		mail_accounts: '1',
		databases: '1',
		cron_jobs: '1',
		disk_quota: '100',
		bandwidth: '100',
		rate_limit: '10',
		backups: '1',
		nameservers: 'NS1.contract.example\r\nns2.contract.example, bad_name',
		...more,
	};
}

const PHP = {
	php_group: '1',
	php_versions_all: '1',
	'php_profiles[]': 'default',
	php_default_profile: 'default',
};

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
	for (const path of ['/packages', '/packages/create', '/packages/default/edit']) {
		await browser.send(`get ${path}`, 'GET', path);
	}
	await browser.send('post', 'POST', '/packages', { form: {} });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages it sees`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('list', 'GET', '/packages');
		await browser.send('add form', 'GET', '/packages/create');
		for (const name of ['default', 'system', 'reseller', 'nosuchpackage', '-bad-']) {
			await browser.send(`the package ${name}`, 'GET', `/packages/${name}/edit`);
		}
	});
}

test('administrator: refused forms', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const refuse = (step, form) => change(browser, step, '/packages', form, '/packages/create');
	await refuse('nothing', {});
	await refuse('an existing name', fields('default'));
	await refuse('a wrong name', fields('a b'));
	await refuse(
		'choices the server does not have',
		fields('ctrkbad', {
			web_template: 'nosuch',
			dns_template: 'nosuch',
			shell: 'nosuch',
			nameservers: 'ns1.contract.example',
		}),
	);
	await refuse(
		'wrong numbers',
		fields('ctrkbad', { web_domains: '-1', disk_quota: 'x', ports: '70000', users: '-2' }),
	);
	await refuse(
		'wrong limits of the features',
		fields('ctrkbad', {
			node_versions: '1000',
			node_allowed: 'x',
			docker_cpus: 'all',
			docker_memory: '1T',
			app_processes_cpus: '100',
			object_storage_quota: '1 GB',
			backup_frequency: 'never',
			cpu_quota: 'x',
			reseller_packages: 'a b',
		}),
	);
	await refuse('PHP without a version', fields('ctrkbad', { php_group: '1' }));
	await refuse(
		'wrong limits of PHP',
		fields('ctrkbad', {
			...PHP,
			'php_versions[]': 'x',
			php_default_profile: 'other',
			php_max_memory: '0M',
			php_max_execution_time: '0',
			php_max_input_vars: 'x',
		}),
	);
	await refuse(
		'a default profile that is not allowed',
		fields('ctrkbad', { ...PHP, php_default_profile: 'medium' }),
	);
});

test('administrator: a package from creation to deletion', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = '/packages/ctrkfull/edit';
	const made = await change(
		browser,
		'create',
		'/packages',
		fields('ctrkfull', {
			...PHP,
			web_domains_unlimited: '1',
			backups_incremental: '1',
			git_deploy_group: '1',
			ports: '5',
			node: '1',
			node_versions: '2',
			node_apps_unlimited: '1',
			node_allowed: '22,24',
			docker: '1',
			docker_apps: '2',
			docker_cpus: '1.5',
			docker_memory: '512M',
			app_processes: '1',
			app_processes_max: '4',
			app_processes_memory: '256M',
			app_processes_cpus: '0.5',
			object_storage: '1',
			object_storage_buckets: '2',
			object_storage_quota: '5G',
			object_storage_backup: '1',
			backup_frequency: 'weekly',
			php_max_memory: '1G',
			users: '10',
			reseller_packages: 'default , reseller',
			reseller_visible: '1',
		}),
		'/packages',
	);
	assert.equal(made.status, 302);
	await browser.send('its form', 'GET', page);
	await change(browser, 'save plain values', '/packages/ctrkfull', fields('ctrkfull'), page);
	await change(
		browser,
		'save with an existing name',
		'/packages/ctrkfull',
		fields('default'),
		page,
	);
	await browser.send('rename', 'POST', '/packages/ctrkfull', { form: fields('ctrkrenamed') });
	const renamed = '/packages/ctrkrenamed/edit';
	await browser.send('its form under the new name', 'GET', renamed);
	const copy = (step, name) =>
		change(browser, step, '/packages/ctrkrenamed/copy', { name }, renamed);
	await copy('copy without a name', '');
	await copy('copy to an existing name', 'default');
	await copy('copy', 'ctrkcopy');
	await browser.send('the copy', 'GET', '/packages/ctrkcopy/edit');
	const remove = (name) =>
		browser.change(`delete ${name}`, 'DELETE', `/packages/${name}`, { page: '/packages' });
	for (const name of ['ctrkcopy', 'ctrkrenamed', 'default', 'nosuchpackage']) {
		await remove(name);
		await browser.send(`the list after ${name}`, 'GET', '/packages');
	}
});

test('reseller: its own package within its limits', async () => {
	const browser = await new Browser().signIn('demoreseller');
	const create = (step, form) => change(browser, step, '/packages', form, '/packages/create');
	await create(
		'beyond the plan',
		fields('ctrkres', { web_domains: '100000', disk_quota: '99999999', backups: '1000' }),
	);
	await create('ports beyond the plan', fields('ctrkres', { ports: '60000' }));
	await create('Node.js beyond the plan', fields('ctrkres', { node: '1', node_versions: '900' }));
	await create('Docker beyond the plan', fields('ctrkres', { docker: '1', docker_apps: '900' }));
	await create('PHP beyond the plan', fields('ctrkres', { ...PHP, php_profiles_all: '1' }));
	await create('create', fields('ctrkres', { users: '5', reseller_visible: '1' }));
	const page = '/packages/demoreseller_ctrkres/edit';
	await browser.send('its form', 'GET', page);
	await change(
		browser,
		'save',
		'/packages/demoreseller_ctrkres',
		fields('other', { databases: '2' }),
		page,
	);
	await browser.send('copy', 'POST', '/packages/demoreseller_ctrkres/copy', {
		form: { name: 'ctrkrescopy' },
	});
	await browser.send('save a package of the server', 'POST', '/packages/default', {
		form: fields('default'),
	});
	await browser.change('delete', 'DELETE', '/packages/demoreseller_ctrkres', { page: '/packages' });
	await browser.send('the list after it', 'GET', '/packages');
});

test('a user changes nothing', async () => {
	const browser = await new Browser().signIn('demouser');
	await browser.send('create', 'POST', '/packages', { form: fields('ctrkuser') });
	await browser.send('save', 'POST', '/packages/default', { form: fields('default') });
	await browser.send('copy', 'POST', '/packages/default/copy', { form: { name: 'ctrkuser' } });
	await browser.change('delete', 'DELETE', '/packages/default', { page: '/packages' });
});
