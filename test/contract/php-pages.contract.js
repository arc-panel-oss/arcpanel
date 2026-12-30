// The PHP pages of the server (E53 T16): the versions, the tabs of the default version, the
// profiles and the refusals of each form. One extension, one directive and one profile change and
// come back; an install, a removal and another default version are compared on their refusals only
// (spec §6.4).
// Follows: web-app/app/Http/Controllers/Server/{PhpController,PhpProfileController}.php
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time', 'id'] });

const PAGE = '/server/php';
const NAME = 'contract-e53';
/** The time of a backup is the time of the run. */
const volatile = [
	[/\d{8}-\d{6}(?:-\d+)?/g, '{backup}'],
	[/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g, '{time}'],
	[/Backups \(\d+\)/g, 'Backups ({n})'],
	// Each save makes one more, up to ten
	[/<div class="ap-row ap-php-backup"[\s\S]*?<\/form>\s*<\/div>/g, '{backup row}'],
	[/(?:\{backup row\}\s*)+/g, '{backups}'],
	// The first run of a server finds none
	[/<div class="ap-empty">(?:(?!<\/p>)[\s\S])*No backups yet[\s\S]*?<\/p>\s*<\/div>/g, '{backups}'],
];
const redact = [[/\d{8}-\d{6}(?:-\d+)?/g, '{backup}']];
let version;
let file;
let original;

before(() => {
	const versions = cli('v-list-sys-php-versions', ['json'], true);
	[version] = Object.entries(versions).find(([, row]) => row.DEFAULT === 'yes');
	file = `/etc/php/${version}/cli/php.ini`;
	original = readFileSync(file, 'utf8');
});

after(() => {
	if (readFileSync(file, 'utf8') !== original) writeFileSync(file, original);
	const profiles = cli('v-list-sys-php-profiles', ['json'], true);
	if (NAME in profiles) cli('v-delete-sys-php-profile', [NAME]);
	assert.equal(readFileSync(file, 'utf8'), original);
});

test('demoadmin: the pages', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('the versions', 'GET', PAGE);
	for (const tab of ['', '/overview', '/extensions', '/ini-fpm', '/ini-cli', '/nope', '/reload']) {
		await browser.send(`tab ${tab}`, 'GET', `${PAGE}/${version}${tab}`, { volatile });
	}
	for (const path of ['9.9', '7.3/extensions', 'x', 'versions', 'default', '8.4/ini/fpm']) {
		await browser.send(path, 'GET', `${PAGE}/${path}`);
	}
	await browser.send('the profiles', 'GET', `${PAGE}/profiles`);
	await browser.send('a new profile', 'GET', `${PAGE}/profiles/create`);
	for (const profile of ['default', 'small', 'medium', 'large', 'nosuch', 'Bad_Name']) {
		await browser.send(`profile ${profile}`, 'GET', `${PAGE}/profiles/${profile}/edit`);
	}
});

test('versions', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = (step, action, form) =>
		browser.change(step, 'POST', `${PAGE}/${action}`, { page: PAGE, form });
	await post('nothing given', 'versions', {});
	await post('a wrong action', 'versions', { action: 'purge', version: '8;id' });
	await post('an unknown version', 'versions', { action: 'install', version: '9.9' });
	await post('the default version stays', 'versions', { action: 'remove', version });
	await post('no default', 'default', {});
	await post('a default that is not installed', 'default', { version: '9.9' });
	await browser.change('reload', 'POST', `${PAGE}/${version}/reload`, {
		page: `${PAGE}/${version}`,
	});
	await browser.change('reload of a missing one', 'POST', `${PAGE}/9.9/reload`, { page: PAGE });
});

test('extensions', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const path = `${PAGE}/${version}/extensions`;
	const post = (step, form) => browser.change(step, 'POST', path, { page: path, form });
	await post('nothing given', {});
	await post('wrong values', { action: 'x', name: 'A-b' });
	await post('an unknown extension', { action: 'install', name: 'nosuch' });
	await post('a module of the server', { action: 'remove', name: 'ctype' });
	await post('a required one', { action: 'remove', name: 'curl' });
	const toggle = (step, name, body) => browser.json(step, 'POST', `${path}/${name}`, body);
	await toggle('no state', 'opcache', {});
	await toggle('wrong values', 'opcache', { state: 'maybe', sapi: 'apache' });
	await toggle('an unknown one', 'nosuch', { state: 'on' });
	await toggle('a wrong name', 'A-b', { state: 'on' });
	await toggle('a required one stays', 'curl', { state: 'off', sapi: 'cli' });
	const extensions = cli('v-list-sys-php-extensions', [version, 'json'], true);
	const [name, row] = Object.entries(extensions).find(
		([, ext]) =>
			ext.CATALOG === 'yes' &&
			ext.INSTALLED === 'yes' &&
			ext.REQUIRED !== 'yes' &&
			ext.BUILTIN !== 'yes' &&
			ext.CLI === 'on',
	);
	assert.ok(row);
	await toggle('off for the command line', name, { state: 'off', sapi: 'cli' });
	await toggle('on again', name, { state: 'on', sapi: 'cli' });
});

test('php.ini', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = `${PAGE}/${version}/ini-cli`;
	const path = `${PAGE}/${version}/ini/cli`;
	const { VALUES } = cli('v-list-sys-php-ini', [version, 'cli', 'json'], true);
	const on = (value) =>
		['1', 'on', 'yes', 'true', 'stdout', 'stderr'].includes(value.toLowerCase());
	const switches = [
		'display_errors',
		'log_errors',
		'allow_url_fopen',
		'short_open_tag',
		'cgi.fix_pathinfo',
		'opcache.enable',
		'opcache.validate_timestamps',
	];
	const form = (changes = {}) => {
		const fields = {};
		for (const [directive, { VALUE }] of Object.entries(VALUES)) {
			const field = directive.replaceAll('.', '__');
			if (!switches.includes(directive)) fields[field] = VALUE;
			else if (on(VALUE)) fields[field] = '1';
		}
		return { ...fields, ...changes };
	};
	const post = (step, fields) =>
		browser.change(step, 'POST', path, { page, form: fields, volatile, volatileAfter: volatile });
	await post('nothing changed', form());
	await post('quotes', form({ memory_limit: '1"M', date__timezone: 'a$b', log_errors: 'x' }));
	const list = { disable_functions_editor: '1', 'disable_functions_list[]': ['exec', 'a-b'] };
	await post('a wrong function', form(list));
	await post('a value PHP refuses', form({ memory_limit: 'lots', post_max_size: 'much' }));
	const { VALUE } = VALUES.max_input_vars;
	await post('another value', form({ max_input_vars: `${Number(VALUE) + 1}` }));
	await post('the value as before', form());
	const check = (step, action, body) =>
		browser.json(step, 'POST', `${path}/${action}`, body, { redact });
	await check('no content', 'check', {});
	await check('a list', 'check', { content: ['x'] });
	await check('an unknown directive', 'check', { content: '[PHP]\r\narcbats.x = 1\r\n' });
	await check('a broken file', 'check', { content: '[PHP\nx' });
	await check('a broken file is not saved', 'file', { content: '[PHP\nx' });
	await check('the file as it is', 'file', { content: original });
	for (const backup of ['20200101-000000', 'x']) {
		await browser.change(`backup ${backup}`, 'POST', `${path}/backups/${backup}`, {
			page,
			volatile,
			volatileAfter: volatile,
		});
	}
	await browser.change('a wrong SAPI', 'POST', `${PAGE}/${version}/ini/apache`, { page: PAGE });
});

test('profiles', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const list = `${PAGE}/profiles`;
	const send = (step, method, path, fields, page = list) =>
		browser.change(step, method, `${list}${path}`, { page, form: fields });
	const create = `${list}/create`;
	const edit = `${list}/${NAME}/edit`;
	await send('nothing given', 'POST', '', {}, create);
	await send(
		'wrong values',
		'POST',
		'',
		{
			name: 'Bad Name',
			description: "a'b",
			pm: 'fast',
			max_children: '501',
			start_servers: 'x',
			max_requests: '-1',
			idle_timeout: '10',
			request_terminate_timeout: '123456s',
			memory_limit: '-2',
			upload_max_filesize: '-1',
			post_max_size: '1T',
			max_execution_time: '-1',
			max_input_vars: '0',
		},
		create,
	);
	const fields = { pm: 'static', max_children: '6', max_requests: '500', start_servers: '3' };
	await send('a name in use', 'POST', '', { ...fields, name: 'small' }, create);
	await send('a new one', 'POST', '', { ...fields, name: NAME, memory_limit: '256M' }, create);
	await browser.send('its page', 'GET', edit);
	const dynamic = { pm: 'dynamic', max_children: '3', max_requests: '1' };
	await send('no spare processes', 'PUT', `/${NAME}`, dynamic, edit);
	const relations = {
		...dynamic,
		start_servers: '4',
		min_spare: '5',
		max_spare: '6',
		upload_max_filesize: '1G',
		post_max_size: '512M',
	};
	await send('wrong relations', 'PUT', `/${NAME}`, relations, edit);
	await send('a name', 'PUT', `/${NAME}`, { ...fields, name: 'other' }, edit);
	await send('changed', 'PUT', `/${NAME}`, { ...fields, description: 'Contract' }, edit);
	await send('an unknown one', 'PUT', '/nosuch', fields);
	await send('delete it', 'DELETE', `/${NAME}`, {});
	await send('delete an unknown one', 'DELETE', '/nosuch', {});
	await send('the default profile stays', 'DELETE', '/default', { force: '1' });
});

for (const user of ['demoreseller', 'demouser']) {
	test(user, async () => {
		const browser = await new Browser().signIn(user);
		const pages = ['', `/${version}`, `/${version}/ini-fpm`, '/profiles', '/profiles/create'];
		for (const path of [...pages, '/profiles/small/edit', '/x']) {
			await browser.send(`the page ${path}`, 'GET', `${PAGE}${path}`);
		}
		for (const [method, path] of [
			['POST', 'versions'],
			['POST', 'default'],
			['POST', 'profiles'],
			['PUT', 'profiles/small'],
			['DELETE', 'profiles/small'],
			['POST', `${version}/reload`],
			['POST', `${version}/extensions`],
			['POST', `${version}/extensions/opcache`],
			['POST', `${version}/ini/fpm`],
			['POST', `${version}/ini/fpm/check`],
			['POST', `${version}/ini/fpm/file`],
			['POST', `${version}/ini/fpm/backups/20260101-000000`],
		]) {
			await browser.change(`${method} ${path}`, method, `${PAGE}/${path}`, { page: '/account' });
		}
	});
}
