// Password reset (E50 S4, T19): the request, code and confirm pages, their validation, the
// same answer for every name, a code held in the session, a valid code and the limit of five
// requests per address. run.sh turns POLICY_SYSTEM_PASSWORD_RESET on for the run.
// The limit counts every validated POST to /reset and /reset/confirm from 127.0.0.1, so the
// tests below make exactly five before the last one, which answers 429.
// Follows: web-app/app/Http/Controllers/Auth/ResetController.php, app/Auth/PasswordReset.php
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import { Browser, cli, password, RUN, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** A user name that exists on no server, the same in both runs. */
const NOBODY = `ctr${RUN}`.toLowerCase().slice(0, 24);
/** The account whose reset key the test sets (setup-accounts.sh). */
const USER = 'ctrnote';
const CODE = 'Contract2345';
/** "Too many attempts. Try again in N minutes." */
const WAIT = [/\b\d+ (second|minute)s?\b/g, '{wait}'];

/** The bcrypt hash of `code`, as PHP's password_hash writes it. */
function hashOf(code) {
	return execFileSync(
		'/usr/local/arcpanel/php/bin/php',
		['-r', 'echo password_hash($argv[1], PASSWORD_DEFAULT);', code],
		{ encoding: 'utf8' },
	);
}

test('the reset pages as a guest', async () => {
	const browser = new Browser();
	await browser.send('request page', 'GET', '/reset');
	await browser.send('request page with a trailing slash', 'GET', '/reset/');
	await browser.send('code page', 'GET', '/reset/code');
	await browser.send('code page for a user', 'GET', `/reset/code?user=${NOBODY}`);
	await browser.send('confirm page without a code', 'GET', '/reset/confirm');
	await browser.send('the removed 2FA reset', 'GET', '/reset2fa');
	await browser.send('request page', 'GET', '/reset', { record: false });
	await browser.send('a post to the removed 2FA reset', 'POST', '/reset2fa', {
		form: { user: NOBODY, twofa: 'ABCDEF123456' },
	});
	await browser.send('a post without the CSRF token', 'POST', '/reset', {
		form: { _token: '', user: NOBODY, email: 'x@example.invalid' },
	});
	await browser.send('a method the route does not take', 'PUT', '/reset', { form: {} });
});

test('validation of the three forms (not counted by the limit)', async () => {
	const browser = new Browser();
	await browser.send('request page', 'GET', '/reset', { record: false });
	await browser.send('request without fields', 'POST', '/reset', { form: {} });
	await browser.send('request page with the errors', 'GET', '/reset');
	await browser.send('request with a long name', 'POST', '/reset', {
		form: { user: 'a'.repeat(65), email: 'x@example.invalid' },
	});
	await browser.send('request page keeps the input', 'GET', '/reset');
	await browser.send('code without a code', 'POST', '/reset/code', { form: { user: NOBODY } });
	await browser.send('code page with the error', 'GET', `/reset/code?user=${NOBODY}`);
	await browser.send('confirm without fields', 'POST', '/reset/confirm', { form: {} });
	await browser.send('confirm page after the error', 'GET', '/reset/confirm');
});

test('the same answer for every name (two counted requests)', async () => {
	const browser = new Browser();
	await browser.send('request page', 'GET', '/reset', { record: false });
	await browser.send('an unknown name', 'POST', '/reset', {
		form: { user: NOBODY, email: 'x@example.invalid' },
	});
	await browser.send('code page with the answer', 'GET', `/reset/code?user=${NOBODY}`);
	await browser.send('a known name with another address', 'POST', '/reset', {
		form: { user: 'demouser', email: 'wrong@example.invalid' },
	});
	await browser.send('code page for demouser', 'GET', '/reset/code?user=demouser');
});

test('a code moves into the session and a wrong one is refused (two counted requests)', async () => {
	const browser = new Browser();
	await browser.send(
		'the link of the e-mail',
		'GET',
		`/reset/?action=confirm&user=${USER}&code=Wrong1234567`,
	);
	await browser.send('confirm page with the code', 'GET', '/reset/confirm');
	await browser.send(
		'the older confirm link',
		'GET',
		`/reset/confirm?user=${USER}&code=Other1234567`,
	);
	await browser.send('the code typed on the code page', 'POST', '/reset/code', {
		form: { user: USER, code: 'Typed1234567' },
	});
	await browser.send('confirm page with the typed code', 'GET', '/reset/confirm');
	await browser.send('a wrong code', 'POST', '/reset/confirm', {
		form: { user: USER, code: 'Typed1234567', password: 'x', password_confirm: 'x' },
	});
	await browser.send('confirm page with the error', 'GET', '/reset/confirm');
	await browser.send('passwords that differ', 'POST', '/reset/confirm', {
		form: { user: USER, code: 'Typed1234567', password: 'x', password_confirm: 'y' },
	});
	await browser.send('confirm page with the mismatch', 'GET', '/reset/confirm');
});

test('a valid code sets the password (one counted request)', async () => {
	cli('v-change-user-rkey', [USER, hashOf(CODE)]);
	const same = password(USER);
	const browser = new Browser();
	await browser.send(
		'the link of the e-mail',
		'GET',
		`/reset/?action=confirm&user=${USER}&code=${CODE}`,
	);
	await browser.send('confirm page with the code', 'GET', '/reset/confirm');
	await browser.send('the new password', 'POST', '/reset/confirm', {
		form: { user: USER, code: CODE, password: same, password_confirm: same },
	});
	await browser.send('login page with the answer', 'GET', '/login');
	await browser.send(
		'the used code again',
		'GET',
		`/reset/?action=confirm&user=${USER}&code=${CODE}`,
		{
			record: false,
		},
	);
});

test('the sixth request from the address answers 429', async () => {
	const browser = new Browser();
	await browser.send('request page', 'GET', '/reset', { record: false });
	await browser.send('sixth request', 'POST', '/reset', {
		form: { user: NOBODY, email: 'x@example.invalid' },
		volatile: [WAIT],
	});
	await browser.send('confirm page', 'GET', '/reset/confirm', { record: false });
	await browser.send('a confirm while limited', 'POST', '/reset/confirm', {
		form: { user: USER, code: CODE, password: 'x', password_confirm: 'x' },
		volatile: [WAIT],
	});
});
