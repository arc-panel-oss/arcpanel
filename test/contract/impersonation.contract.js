// Impersonation (E50 S4, T21): an administrator and a reseller act as a customer and stop, the
// user switcher's form, the refusals (403 by role or tree, 404 for an unknown user, 419), and
// the shell while impersonating, seen through the palette and a page that does not exist.
// Follows: web-app/app/Http/Controllers/ImpersonationController.php,
// app/Policies/ImpersonationPolicy.php
import { test } from 'node:test';

import { Browser, RUN, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const NOBODY = `ctr${RUN}`.toLowerCase().slice(0, 24);
const JSON_ACCEPT = {
	headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
};

/** The shell as the effective user sees it. */
async function shell(browser, prefix) {
	await browser.send(`${prefix}: palette`, 'GET', '/_palette?q=demo', JSON_ACCEPT);
	await browser.send(`${prefix}: a page that does not exist`, 'GET', '/no-such-page');
}

test('a guest is sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('login page', 'GET', '/login', { record: false });
	await browser.send('start', 'POST', '/impersonate/demouser', { form: {} });
	await browser.send('stop', 'POST', '/impersonate/stop', { form: {} });
});

test('demoadmin acts as demouser and stops', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('without the CSRF token', 'POST', '/impersonate/demouser', {
		form: { _token: '' },
	});
	await browser.send('start', 'POST', '/impersonate/demouser', { form: {} });
	await shell(browser, 'as demouser');
	await browser.send('stop', 'POST', '/impersonate/stop', { form: {} });
	await shell(browser, 'after stop');
	await browser.send('stop again', 'POST', '/impersonate/stop', { form: {} });
	await browser.send('a GET of the route', 'GET', '/impersonate/demouser');
});

test('demoadmin uses the user switcher', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('a name out of format', 'POST', '/impersonate', {
		form: { user: 'bad user' },
	});
	await browser.send('a missing name', 'POST', '/impersonate', { form: {} });
	await browser.send('the switcher', 'POST', '/impersonate', { form: { user: 'demoreseller' } });
	await shell(browser, 'as demoreseller');
	await browser.send('a second start while impersonating', 'POST', '/impersonate/demouser', {
		form: {},
	});
	await shell(browser, 'as demouser');
	await browser.send('stop', 'POST', '/impersonate/stop', { form: {} });
});

test('demoadmin is refused for itself and unknown users', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('itself', 'POST', '/impersonate/demoadmin', { form: {} });
	await browser.send('an unknown user', 'POST', '/impersonate/' + NOBODY, { form: {} });
	await browser.send('the switcher with an unknown user', 'POST', '/impersonate', {
		form: { user: NOBODY },
	});
});

test('demoreseller acts as its customer only', async () => {
	const browser = await new Browser().signIn('demoreseller');
	await browser.send('a user outside the tree', 'POST', '/impersonate/demouser', { form: {} });
	await browser.send('the administrator', 'POST', '/impersonate/demoadmin', { form: {} });
	await browser.send('an unknown user', 'POST', '/impersonate/' + NOBODY, { form: {} });
	await browser.send('its customer', 'POST', '/impersonate/democustomer', { form: {} });
	await shell(browser, 'as democustomer');
	await browser.send('stop', 'POST', '/impersonate/stop', { form: {} });
	await shell(browser, 'after stop');
});

test('demouser may not impersonate', async () => {
	const browser = await new Browser().signIn('demouser');
	await browser.send('start', 'POST', '/impersonate/democustomer', { form: {} });
	await browser.send('the switcher', 'POST', '/impersonate', { form: { user: 'democustomer' } });
	await browser.send('stop without an impersonation', 'POST', '/impersonate/stop', { form: {} });
});
