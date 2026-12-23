// The access key and SSH key pages (E53 T5): the lists and forms for each role, a key with and
// without restrictions from creation to deletion, the bulk action, refused forms, and an SSH key.
// Every key of this suite belongs to demouser and is deleted at the end; the id and the secret
// of a new key reach no record.
// Follows: web-app/app/Http/Controllers/Keys/AccessKeyController.php,
// web-app/app/Http/Controllers/Keys/SshKeyController.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, password, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** The first word of the comment of every key this suite makes. */
const COMMENT = 'ctrpages';
const KEYS = '/access-keys/demouser';
const SSH = '/ssh-keys/demouser';
/** A public key made for this suite; nobody holds its private part. */
const ED25519 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAICAfHh0cGxoZGBcWFRQTEhEQDw4NDAsKCQgHBgUEAwIB';

function keysOf(user) {
	return Object.values(cli('v-list-access-keys', [user, 'json'], true));
}

function reset() {
	for (const key of keysOf('demouser')) {
		if (key.COMMENT.startsWith(COMMENT)) {
			cli('v-delete-access-key', [key.ACCESS_KEY_ID]);
		}
	}
	for (const key of Object.values(cli('v-list-user-ssh-key', ['demouser', 'json'], true))) {
		if (key.ID.startsWith(COMMENT)) {
			cli('v-delete-user-ssh-key', ['demouser', key.ID]);
		}
	}
}

before(reset);
after(reset);

/** The day and time a key was made, and the comment of an SSH key without one. */
const VOLATILE = [
	[/\b20\d\d-\d\d-\d\dT\d\d:\d\d/g, '{day and time}'],
	[/\b20\d\d-\d\d-\d\d\b/g, '{day}'],
	[/\b\d\d:\d\d(:\d\d)?\b/g, '{time}'],
	[/data-sort-value="1\d{9}"/g, 'data-sort-value="{expiry}"'],
	[/\b[0-9a-f]{32}\b/g, '{comment}'],
];

const page = (browser, step, path, options = {}) =>
	browser.send(step, 'GET', path, { volatile: VOLATILE, ...options });

/** Posts a form and records the page it leads back to. */
async function change(browser, step, path, form, back) {
	const answer = await browser.send(step, 'POST', path, {
		form,
		headers: { Referer: `${process.env.CONTRACT_BASE}${back}` },
		volatile: VOLATILE,
	});
	await page(browser, `${step}: the page after it`, back);
	return answer;
}

/** Signs in and confirms the password, as a new key needs it. */
async function confirmed(user) {
	const browser = await new Browser().signIn(user);
	await browser.send('form', 'GET', '/sudo', { record: false });
	await browser.send('confirm', 'POST', '/sudo', {
		form: { password: password(user) },
		record: false,
	});
	return browser;
}

/** `days` from now as the field of the form sends it. */
function inDays(days) {
	return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 16);
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	for (const path of ['/access-keys', KEYS, `${KEYS}/create`, '/ssh-keys', SSH]) {
		await browser.send(`get ${path}`, 'GET', path);
	}
	await browser.send('post', 'POST', KEYS, { form: {} });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages it sees`, async () => {
		const browser = await new Browser().signIn(user);
		for (const group of ['access-keys', 'ssh-keys']) {
			await page(browser, group, `/${group}`);
			await page(browser, `${group} of a picked owner`, `/${group}?owner=demouser`);
			await page(browser, `${group} of nobody`, `/${group}?owner=nosuchuser`);
			for (const owner of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
				// The keys the other suites call the API with differ from run to run.
				const record = group === 'ssh-keys' || keysOf(owner).length === 0;
				await page(browser, `${group} of ${owner}`, `/${group}/${owner}`, { record });
			}
		}
		for (const owner of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
			await page(browser, `add form for ${owner}`, `/access-keys/${owner}/create`);
		}
		await page(browser, 'a key that is missing', `${KEYS}/Nosuchkey00000000000`);
		await page(browser, 'a short id', `${KEYS}/short`);
	});
}

test('a change without the password goes to its form', async () => {
	const browser = await new Browser().signIn('demouser');
	await change(browser, 'an access key', KEYS, { 'sets[]': 'v2-read' }, `${KEYS}/create`);
	await change(browser, 'an SSH key', SSH, { key: `${ED25519} ${COMMENT}` }, SSH);
	await page(browser, 'the password form', '/sudo');
});

test('demouser: refused access key forms', async () => {
	const browser = await confirmed('demouser');
	const sets = { 'sets[]': 'v2-read' };
	const refuse = (step, form) => change(browser, step, KEYS, form, `${KEYS}/create`);
	await refuse('nothing', {});
	await refuse('a set of administrators', { 'sets[]': 'billing', comment: COMMENT });
	await refuse('a set that is missing', { 'sets[]': 'nosuchset' });
	await refuse('a short comment', { ...sets, comment: 'x' });
	await refuse('a long comment', { ...sets, comment: 'a'.repeat(67) });
	await refuse('a wrong address', { ...sets, allowed_ips: '203.0.113.7\nexample.com' });
	await refuse('an address twice', { ...sets, allowed_ips: '::1, ::1' });
	const many = Array.from({ length: 21 }, (_, at) => `198.51.100.${at + 1}`).join('\n');
	await refuse('too many addresses', { ...sets, allowed_ips: many });
	await refuse('too many addresses, one wrong', { ...sets, allowed_ips: `${many}\nx` });
	await refuse('an expiry in the past', { ...sets, expires_at: '2020-01-01T00:00' });
	await refuse('an expiry that is no time', { ...sets, expires_at: 'soon' });
	await refuse('an expiry that is too late', { ...sets, expires_at: inDays(1200) });
	const json = await browser.send('as JSON', 'POST', KEYS, {
		form: { comment: 'x', allowed_ips: `${many}\nx`, expires_at: 'soon' },
		headers: { Accept: 'application/json' },
	});
	assert.equal(json.status, 422);
});

/** The id and the secret on the page of a new key. */
const ONCE = {
	id: /id="access-key-id"[^>]*\svalue="([A-Za-z0-9]{20})"/,
	value: /id="access-key-secret"[^>]*\svalue="([^"]+)"/,
};

test('demouser: access keys from creation to deletion', async () => {
	const browser = await confirmed('demouser');
	const create = async (step, form) => {
		const answer = await browser.send(step, 'POST', KEYS, {
			form,
			volatile: VOLATILE,
			once: ONCE,
		});
		assert.equal(answer.status, 200, step);
		return ONCE.id.exec(answer.body)[1];
	};
	const plain = await create('a key of API v1', {
		'sets[]': ['purge-nginx-cache', 'update-dns-records'],
		comment: `${COMMENT} one`,
	});
	const limited = await create('a key with restrictions', {
		'sets[]': ['v2-dns', 'v2-web', 'v2-mail', 'v2-db'],
		comment: `${COMMENT} two`,
		allowed_ips: '203.0.113.7, 2001:db8::/48\r\n198.51.100.0/24',
		expires_at: inDays(5),
	});
	assert.equal(keysOf('demouser').filter((key) => key.COMMENT.startsWith(COMMENT)).length, 2);
	await page(browser, 'the first key', `${KEYS}/${plain}`);
	await page(browser, 'the second key', `${KEYS}/${limited}`);
	const other = await new Browser().signIn('demoreseller');
	await page(other, 'the key as a reseller', `${KEYS}/${plain}`);

	const remove = { _method: 'DELETE' };
	await change(browser, 'delete the first', `${KEYS}/${plain}`, remove, `${KEYS}/create`);
	await change(browser, 'delete it again', `${KEYS}/${plain}`, remove, `${KEYS}/create`);
	const bulk = (step, form) => change(browser, step, `${KEYS}/bulk`, form, `${KEYS}/create`);
	await bulk('bulk without items', { action: 'delete' });
	await bulk('bulk with another action', { action: 'x', 'items[]': limited });
	await bulk('bulk with a key that is gone', { action: 'delete', 'items[]': [limited, plain] });
	await bulk('bulk', { action: 'delete', 'items[]': limited });
	assert.equal(keysOf('demouser').filter((key) => key.COMMENT.startsWith(COMMENT)).length, 0);
});

test('demouser: an SSH key from creation to deletion', async () => {
	const browser = await confirmed('demouser');
	const post = (step, form) => change(browser, step, SSH, form, SSH);
	await post('nothing', { key: '' });
	await post('two lines', { key: `${ED25519} a\n${ED25519} b` });
	await post('no key', { key: `ssh-ed25519 nokey ${COMMENT}` });
	await post('a key', { key: `${ED25519} ${COMMENT}` });
	await post('the same key', { key: `${ED25519} ${COMMENT}2` });
	const one = `${SSH}/${COMMENT}`;
	await change(browser, 'delete', one, { _method: 'DELETE' }, SSH);
	await change(browser, 'delete it again', one, { _method: 'DELETE' }, SSH);
});
