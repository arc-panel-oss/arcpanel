// Sign-in at the routes of Laravel (E49 P0, E50 S1): the login page, the password step, its
// validation, CSRF and limits, and sign-out.
// Follows: web-app/app/Http/Controllers/Auth/LoginController.php, LogoutController.php
import { test } from 'node:test';

import { Browser, freshTotp, password, RUN, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** A user name that exists on no server, the same in both runs. */
const NOBODY = `ctr${RUN}`.toLowerCase().slice(0, 24);
/** "Too many attempts. Try again in N seconds." */
const WAIT = [/\b\d+ (second|minute)s?\b/g, '{wait}'];

test('the login page as a guest', async () => {
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login');
	await browser.send('login page with a trailing slash', 'GET', '/login/');
	await browser.send('HEAD of the login page', 'HEAD', '/login');
});

test('a forged host name is refused before anything else', async () => {
	const forged = { Host: 'forged.example' };
	for (const path of ['/login', '/users', '/no-such-page', '/_health', '/api/v2/me']) {
		const guest = new Browser();
		await guest.send(`${path} for another host`, 'GET', path, { headers: forged });
		await guest.send(`${path} for another host as JSON`, 'GET', path, {
			headers: { ...forged, Accept: 'application/json' },
		});
	}
	const guest = new Browser();
	await guest.send('a sign-in for another host', 'POST', '/login', {
		headers: forged,
		form: { user: NOBODY, password: 'x' },
	});
	for (const host of ['localhost', '127.0.0.1', '192.0.2.99', 'localhost.forged.example']) {
		await guest.send(`the login page of ${host}`, 'GET', '/login', { headers: { Host: host } });
	}
});

test('a form without the CSRF token answers 419', async () => {
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('post without token', 'POST', '/login', {
		form: { _token: '', user: NOBODY, password: 'x' },
	});
});

test('validation of the password step', async () => {
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('post without fields', 'POST', '/login', { form: {} });
	await browser.send('page with the validation error', 'GET', '/login');
	await browser.send('post without password', 'POST', '/login', { form: { user: 'demouser' } });
	await browser.send('page keeps the user name', 'GET', '/login');
});

test('a wrong password, then the limit of five per minute', async () => {
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login', { record: false });
	for (let attempt = 1; attempt <= 5; attempt++) {
		await browser.send(`failure ${attempt}`, 'POST', '/login', {
			form: { user: NOBODY, password: 'wrong-password' },
		});
		await browser.send(`page after failure ${attempt}`, 'GET', '/login');
	}
	await browser.send('sixth attempt answers 429', 'POST', '/login', {
		form: { user: NOBODY, password: 'wrong-password' },
		volatile: [WAIT],
	});
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user} signs in and out`, async () => {
		const browser = new Browser();
		await browser.send('login page', 'GET', '/login', { record: false });
		await browser.send('password step', 'POST', '/login', {
			form: { user, password: password(user) },
		});
		await browser.send('login page when signed in', 'GET', '/login');
		await browser.send('styleguide', 'GET', '/_styleguide', { record: false });
		await browser.send('GET logout', 'GET', '/logout');
		await browser.send('POST logout', 'POST', '/logout', { form: {} });
		await browser.send('login page after sign-out', 'GET', '/login');
		await browser.send('POST logout as a guest', 'POST', '/logout', { form: {} });
	});
}

test('the second factor of an account with 2FA (setup-2fa.sh)', async () => {
	const user = 'ctr2fa';
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('password step goes to 2FA', 'POST', '/login', {
		form: { user, password: password(user) },
	});
	await browser.send('2FA page', 'GET', '/login/2fa');
	await browser.send('2FA recovery form', 'GET', '/login/2fa?recovery=1');
	await browser.send('2FA without a code', 'POST', '/login/2fa', { form: {} });
	await browser.send('2FA page with the validation error', 'GET', '/login/2fa');
	await browser.send('2FA with a wrong code', 'POST', '/login/2fa', { form: { twofa: '000000' } });
	await browser.send('2FA page with the error', 'GET', '/login/2fa');
	await browser.send('2FA with a wrong recovery code', 'POST', '/login/2fa', {
		form: { recovery_code: 'ABCD-EFGH-2345-6723' },
	});
	await browser.send('2FA with the right code', 'POST', '/login/2fa', {
		form: { twofa: await freshTotp(user) },
	});
	await browser.send('login page when signed in', 'GET', '/login');
	await browser.send('styleguide', 'GET', '/_styleguide', { record: false });
	await browser.send('POST logout', 'POST', '/logout', { form: {} });
});

test('the 2FA step without a pending sign-in', async () => {
	const browser = new Browser();
	await browser.send('2FA page', 'GET', '/login/2fa');
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('2FA post', 'POST', '/login/2fa', { form: { twofa: '123456' } });
});
