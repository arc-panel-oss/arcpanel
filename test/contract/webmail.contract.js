// The endpoints of the webmail clients (E50 S4, T22), run from the server itself as the
// clients call them: the password change (`POST /reset/mail`) of a mail account of ctrnote
// (setup-accounts.sh) and the sign-on exchange (`POST /sso/mail`). nginx passes the client's
// own X-Real-IP to the Rust app as X-ArcPanel-Client-Real-IP (E50 spec D9), so a client that
// sends one is refused by both apps, and a forged X-ArcPanel-Server-Addr is overwritten.
// Neither route starts a session in Rust: the PHP cookie is a listed difference (compare.js).
// Follows: web-app/app/Http/Controllers/Auth/MailPasswordController.php,
// web-app/app/Http/Controllers/Auth/MailSsoController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, cli, password, RUN, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const DOMAIN = 'ctrmail.invalid';
const ACCOUNT = 'info';
const EMAIL = `${ACCOUNT}@${DOMAIN}`;
/** An address of no domain on the server, the same in both runs. */
const UNKNOWN = `ctr${RUN}@ctr${RUN}.invalid`;
/** The address of the limit test, counted from zero. */
const LIMITED = `ctr${RUN}x@ctr${RUN}.invalid`;
const OTHER = 'Contract-Mail-2';

function change(browser, step, form, headers = {}) {
	return browser.send(step, 'POST', '/reset/mail', { form, headers });
}

test('the 1.x answers of the password change', async () => {
	const browser = new Browser();
	const old = password(`${ACCOUNT}.${DOMAIN}`);
	await change(browser, 'no address', { password: old, new: 'x' });
	await change(browser, 'no old password', { email: EMAIL, new: 'x' });
	await change(browser, 'no new password', { email: EMAIL, password: old });
	await change(browser, 'not an address', { email: ACCOUNT, password: old, new: 'x' });
	await change(browser, 'unknown domain', { email: UNKNOWN, password: old, new: 'x' });
	await change(browser, 'wrong old password', { email: EMAIL, password: 'wrong', new: 'x' });
	const changed = await change(browser, 'the change', { email: EMAIL, password: old, new: OTHER });
	const restored = await change(browser, 'the change back', {
		email: ` ${EMAIL} `,
		password: OTHER,
		new: old,
	});
	await browser.send('a GET of the route', 'GET', '/reset/mail');
	assert.equal(changed.body, '==ok==');
	assert.equal(restored.body, '==ok==');
});

test('the password change refuses proxied requests', async () => {
	const browser = new Browser();
	const form = { email: EMAIL, password: 'x', new: 'y' };
	await change(browser, 'a client X-Real-IP', form, { 'X-Real-IP': '127.0.0.1' });
	await change(browser, 'a client X-Forwarded-For', form, { 'X-Forwarded-For': '127.0.0.1' });
	await change(
		browser,
		'a forged server address',
		{ email: UNKNOWN, password: 'x', new: 'y' },
		{
			'X-ArcPanel-Server-Addr': '203.0.113.9',
		},
	);
});

test('five failures stop an address', async () => {
	const browser = new Browser();
	for (let attempt = 1; attempt <= 5; attempt++) {
		await change(browser, `failure ${attempt}`, { email: LIMITED, password: 'x', new: 'y' });
	}
	await change(browser, 'sixth attempt answers 429', {
		email: LIMITED.toUpperCase(),
		password: 'x',
		new: 'y',
	});
});

test('the sign-on exchange', async () => {
	const browser = new Browser();
	const exchange = (step, form, headers = {}) =>
		browser.send(step, 'POST', '/sso/mail', {
			form,
			headers,
			redact: [[/"password":"[^"]*"/g, '"password":"{session password}"']],
		});
	const ticket = () =>
		cli('v-add-mail-account-sso', ['ctrnote', DOMAIN, ACCOUNT, 'ctrnote', '203.0.113.9']).trim();
	const accepted = await exchange('a ticket', { ticket: ticket(), client_ip: '203.0.113.9' });
	await exchange('a short ticket', { ticket: 'short', client_ip: '203.0.113.9' });
	await exchange('no client address', { ticket: ticket() });
	await exchange('another client address', { ticket: ticket(), client_ip: '198.51.100.1' });
	await exchange('an unknown ticket', { ticket: 'A'.repeat(43), client_ip: '203.0.113.9' });
	await exchange(
		'a client X-Real-IP',
		{ ticket: 'A'.repeat(43), client_ip: '203.0.113.9' },
		{
			'X-Real-IP': '127.0.0.1',
		},
	);
	await exchange(
		'a client X-Forwarded-For',
		{ ticket: 'A'.repeat(43), client_ip: '203.0.113.9' },
		{
			'X-Forwarded-For': '127.0.0.1',
		},
	);
	await browser.send('a GET of the route', 'GET', '/sso/mail');
	assert.equal(accepted.status, 200);
});
