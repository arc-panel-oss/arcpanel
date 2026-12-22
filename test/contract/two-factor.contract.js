// Two-factor setup (E53 T3): the introduction, the password confirmation before each step, the QR
// code page, wrong and right codes, new recovery codes, and the sign-in with the new second
// factor. The account is `ctrnote`, whose 2FA is off before and after each run. The key, the QR
// code and the recovery codes are taken out of every record.
// Follows: web-app/app/Http/Controllers/Users/TwoFactorSetupController.php
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { Browser, cli, freshTotp, password, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const USER = 'ctrnote';
const PAGE = '/account/two-factor';
const file = (kind) => join(process.env.CONTRACT_LOGINS, `${USER}.${kind}`);

/** What the pages show once, in each form they show it. */
const PRIVATE = [
	[/(class="ap-twofa-qr"\s+src=")[^"]*/g, '$1{qr}'],
	[/(class="ap-twofa-secret">)[^<]*/g, '$1{key}'],
	[/\b(?:[A-Z2-7]{4}-){3}[A-Z2-7]{4}\b/g, '{code}'],
	// In the link of the text file a code follows an encoded line feed, which is no word boundary.
	[/%0A(?:[A-Z2-7]{4}-){3}[A-Z2-7]{4}/g, '%0A{code}'],
];
const SECRET = { secret: /name="secret" value="([^"]+)"/, uri: /name="uri" value="([^"]+)"/ };

function reset() {
	if (cli('v-list-user', [USER, 'json'], true)[USER].TWOFA === 'yes') {
		cli('v-delete-user-2fa', [USER]);
	}
	for (const kind of ['totp', 'step']) {
		rmSync(file(kind), { force: true });
	}
}

before(reset);
after(reset);

/** Signs in and confirms the password, so the setup does not ask for it. */
async function confirmed(browser) {
	await browser.send('', 'GET', '/sudo', { record: false });
	const answer = await browser.send('confirm the password', 'POST', '/sudo', {
		form: { password: password(USER) },
	});
	assert.equal(answer.status, 302);
}

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('page', 'GET', PAGE);
	await browser.send('start', 'POST', PAGE, { form: {} });
});

test('an administrator acting as a user has no setup', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('own page', 'GET', PAGE);
	await browser.send('', 'POST', `/impersonate/${USER}`, { form: {}, record: false });
	await browser.send('page while impersonating', 'GET', PAGE);
	for (const step of ['', '/confirm', '/recovery-codes']) {
		await browser.change(`post ${step} while impersonating`, 'POST', `${PAGE}${step}`, {
			page: '/',
		});
	}
});

test('the setup, from the password to the sign-in with a code', async () => {
	const browser = await new Browser().signIn(USER);
	const post = (step, path, form = {}, options = {}) =>
		browser.send(step, 'POST', `${PAGE}${path}`, {
			form,
			headers: { Referer: `${process.env.CONTRACT_BASE}${PAGE}` },
			redact: PRIVATE,
			...options,
		});

	await browser.send('introduction', 'GET', PAGE);
	await post('start without a confirmation', '');
	await post('confirm without a confirmation', '/confirm', { code: '000000' });
	await post('recovery codes without a confirmation', '/recovery-codes');
	await browser.send('the password form', 'GET', '/sudo');
	await confirmed(browser);

	await post('recovery codes while 2FA is off', '/recovery-codes');
	const setup = await post('start', '', {}, { once: SECRET });
	assert.equal(setup.status, 200);
	const secret = SECRET.secret.exec(setup.body)[1];
	const uri = SECRET.uri.exec(setup.body)[1].replaceAll('&amp;', '&');
	const form = { secret, uri };

	await post('a wrong code', '/confirm', { ...form, code: '000000' });
	await post('a code of letters', '/confirm', { ...form, code: 'abcdef' });
	await post('no code', '/confirm', { ...form, code: '' });
	await browser.send('the page after no code', 'GET', PAGE);
	await post('a long code', '/confirm', { ...form, code: '1'.repeat(17) });
	await post('a malformed key', '/confirm', { uri, secret: 'abc', code: '000000' });
	await post('the URI of another key', '/confirm', {
		secret,
		uri: uri.replace(/secret=.{4}/, 'secret=AAAA'),
		code: '000000',
	});
	await browser.send('the page after the refusals', 'GET', PAGE);

	writeFileSync(file('totp'), `${secret}\n`, { mode: 0o600 });
	writeFileSync(file('step'), '0\n', { mode: 0o600 });
	const code = await freshTotp(USER);
	const codes = await post('the right code', '/confirm', {
		...form,
		code: `${code.slice(0, 3)} ${code.slice(3)}`,
	});
	assert.equal(codes.status, 200);
	assert.equal(codes.body.match(PRIVATE[2][0]).length >= 10, true);
	await browser.send('the page once 2FA is on', 'GET', PAGE);
	await post('start once 2FA is on', '');
	const fresh = await post('new recovery codes', '/recovery-codes');
	assert.equal(fresh.status, 200);

	const again = new Browser();
	await again.send('', 'GET', '/login', { record: false });
	await again.send('sign-in with the password', 'POST', '/login', {
		form: { user: USER, password: password(USER) },
	});
	await again.send('', 'GET', '/login/2fa', { record: false });
	const signedIn = await again.send('sign-in with a code', 'POST', '/login/2fa', {
		form: { twofa: await freshTotp(USER) },
	});
	assert.equal(signedIn.status, 302);
	assert.doesNotMatch(signedIn.headers.get('location'), /login/);
});
