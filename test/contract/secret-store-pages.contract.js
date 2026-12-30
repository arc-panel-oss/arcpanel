// The secret store pages (E53 T6): the lists for each role, a secret from creation to deletion with
// its value, versions, reference and description, refused forms, and the refusals. No record holds
// a value, because no page shows one. The secrets of the suite are deleted at the end.
// Follows: web-app/app/Http/Controllers/Keys/SecretController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['id'] });

const LIST = '/secrets/demouser';
/** A text of this file, no secret of anyone. */
const VALUE = 'contract value';
const VOLATILE = [
	[/\b20\d\d-\d\d-\d\d\b/g, '{day}'],
	[/\b\d\d:\d\d:\d\d\b/g, '{time}'],
	// Two servers never give one value the same fingerprint
	[/(?<=>)[0-9a-f]{8}(?=<\/)/g, '{fingerprint}'],
];

function reset() {
	const secrets = cli('v-list-user-secret-store', ['demouser', 'json'], true);
	for (const name of Object.keys(secrets).filter((name) => name.startsWith('/ctrpages/'))) {
		cli('v-delete-user-secret', ['demouser', name, 'yes']);
	}
}

before(reset);
after(reset);

const item = (name) => `${LIST}/item?name=${encodeURIComponent(name)}`;

const page = (browser, step, path) => browser.send(step, 'GET', path, { volatile: VOLATILE });

/** Sends a form and records the page it leads to. */
async function change(browser, step, path, form, back, method) {
	const answer = await browser.send(step, 'POST', path, {
		form: { ...(method && { _method: method }), ...form },
		headers: { Referer: `${process.env.CONTRACT_BASE}${back}` },
		volatile: VOLATILE,
	});
	await page(browser, `${step}: the page after it`, back);
	return answer;
}

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the lists`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			'/secrets',
			'/secrets?owner=demouser',
			`/secrets/${user}`,
			LIST,
			'/secrets/democustomer',
			'/secrets/nosuchuser',
			item('/ctrpages/missing'),
			item('bad name'),
			`${LIST}/item`,
		]) {
			await page(browser, `GET ${path}`, path);
		}
	});
}

test('a secret from creation to deletion', async () => {
	const browser = await new Browser().signIn('demouser');
	const name = '/ctrpages/db_password';
	const one = item(name);
	const made = await change(
		browser,
		'create',
		LIST,
		{ name, value: VALUE, description: 'Contract database' },
		one,
	);
	assert.equal(made.status, 302);
	await page(browser, 'the list with it', LIST);
	const again = { name, value: VALUE, description: 'Again' };
	await change(browser, 'create it again', LIST, again, LIST);
	const post = (step, action, form, method) =>
		change(browser, step, `${LIST}/item${action}`, { name, ...form }, one, method);
	await post('another value', '/value', { value: ' two\nlines ', restart: '1' });
	await post('the same value again', '/value', { value: VALUE });
	await post('an empty value', '/value', { value: '' });
	await post('a wrong restart', '/value', { value: VALUE, restart: 'maybe' });
	await post('roll back', '/rollback', { version: '1' });
	await post('roll back to a version that is not there', '/rollback', { version: '77' });
	await post('a wrong version', '/rollback', { version: 'x' });
	await post('describe', '', { description: 'Shop & more' }, 'PATCH');
	await post('a wrong description', '', { description: "it's" }, 'PATCH');
	await post('no description', '', { description: '' }, 'PATCH');
	const gone = { name: '/ctrpages/ghost' };
	await change(browser, 'delete a missing one', `${LIST}/item`, gone, LIST, 'DELETE');
	const form = { name, force: '1' };
	await change(browser, 'delete', `${LIST}/item`, form, LIST, 'DELETE');
});

test('refused forms', async () => {
	const browser = await new Browser().signIn('demouser');
	const long = 'x'.repeat(256);
	for (const [step, form] of [
		['nothing', {}],
		['a name without a slash', { name: 'no-slash', value: VALUE }],
		['a name with dots', { name: '/a/../b', value: VALUE }],
		['a name of six parts', { name: '/a/b/c/d/e/f', value: VALUE }],
		['no value', { name: '/ctrpages/a', value: '' }],
		['a value that is too long', { name: '/ctrpages/a', value: 'x'.repeat(32769) }],
		['a quote', { name: '/ctrpages/a', value: VALUE, description: "it's" }],
		['a pipe', { name: '/ctrpages/a', value: VALUE, description: 'db|prod' }],
		['a long description', { name: '/ctrpages/a', value: VALUE, description: long }],
	]) {
		await change(browser, step, LIST, form, LIST);
	}
});

test('a reseller changes nothing outside its tree', async () => {
	const browser = await new Browser().signIn('demoreseller');
	const form = { name: '/ctrpages/x', value: VALUE };
	await browser.send('create', 'POST', LIST, { form });
	await browser.send('delete', 'POST', `${LIST}/item`, { form: { ...form, _method: 'DELETE' } });
});
