// Sudo mode (E50 S4, T20): the password form for each role, a wrong and a right password, the
// login limits, and a guest. A wrong password counts as a failed login of the account.
// Follows: web-app/app/Http/Controllers/Auth/SudoController.php, app/Auth/SudoMode.php
import { test } from 'node:test';

import { Browser, password, suiteName } from './lib/client.js';

suiteName(import.meta.url);

/** "Too many attempts. Try again in N seconds." */
const WAIT = [/\b\d+ (second|minute)s?\b/g, '{wait}'];

test('a guest is sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('form', 'GET', '/sudo');
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('post', 'POST', '/sudo', { form: { password: 'x' } });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user} confirms the password`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('form', 'GET', '/sudo');
		await browser.send('without the CSRF token', 'POST', '/sudo', {
			form: { _token: '', password: 'x' },
		});
		await browser.send('an empty password', 'POST', '/sudo', { form: { password: '' } });
		await browser.send('form with the error', 'GET', '/sudo');
		await browser.send('a wrong password', 'POST', '/sudo', {
			form: { password: 'wrong-password' },
		});
		await browser.send('form after the wrong password', 'GET', '/sudo');
		await browser.send('the right password', 'POST', '/sudo', {
			form: { password: password(user) },
		});
		await browser.send('form while confirmed', 'GET', '/sudo');
		await browser.send('a method the route does not take', 'PUT', '/sudo', { form: {} });
	});
}

test('five wrong passwords stop the form like a login', async () => {
	const user = 'ctrnote';
	const browser = await new Browser().signIn(user);
	await browser.send('form', 'GET', '/sudo', { record: false });
	for (let attempt = 1; attempt <= 5; attempt++) {
		await browser.send(`failure ${attempt}`, 'POST', '/sudo', {
			form: { password: 'wrong-password' },
		});
	}
	await browser.send('sixth attempt answers 429', 'POST', '/sudo', {
		form: { password: password(user) },
		volatile: [WAIT],
	});
});
