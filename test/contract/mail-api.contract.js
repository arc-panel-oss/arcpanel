// Follows: web-app/app/Http/Controllers/Api/V2/{MailDomainController,MailAccountController}.php
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server'] });

const owner = 'demouser';
const domain = 'ctrmail.test';
const domains = `/api/v2/users/${owner}/mail-domains`;
const path = `${domains}/${domain}`;
const accounts = `${path}/accounts`;
const account = `${accounts}/testbox`;
const time = [[/"(created_at|not_before|not_after)":"[^"\r\n]+"/g, '"$1":"{time}"']];

function reset() {
	if (Object.hasOwn(cli('v-list-mail-domains', [owner, 'json'], true), domain)) {
		cli('v-delete-mail-domain', [owner, domain]);
	}
}

before(reset);
after(reset);

function client(user = owner, kind = 'write') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return (step, method, url, body, redact) =>
		browser.send(step, method, url, {
			headers,
			volatile: time,
			...(body !== undefined && { body: JSON.stringify(body) }),
			...(redact && { redact }),
		});
}

function certificate() {
	const dir = mkdtempSync(join(tmpdir(), 'ctrmail-'));
	const crt = join(dir, 'mail.crt');
	const pem = join(dir, 'mail.pem');
	try {
		execFileSync(
			'openssl',
			[
				'req',
				'-new',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-noenc',
				'-days',
				'7',
				'-subj',
				`/CN=${domain}`,
				'-addext',
				`subjectAltName=DNS:${domain},DNS:mail.${domain}`,
				'-keyout',
				pem,
				'-out',
				crt,
			],
			{ stdio: 'ignore' },
		);
		return { certificate: readFileSync(crt, 'utf8'), key: readFileSync(pem, 'utf8') };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test('create and update a mail domain inside the owner tree', async () => {
	for (const user of ['demoadmin', 'demoreseller', owner]) {
		const read = client(user, 'read');
		await read(`${user}: customer domains`, 'GET', `${domains}?limit=1`);
		await read(`${user}: administrator domains`, 'GET', '/api/v2/users/demoadmin/mail-domains');
		await read(`${user}: missing domain`, 'GET', path);
		await read(`${user}: read key cannot create a domain`, 'POST', domains, { domain });
	}
	const send = client();
	const body = { domain: domain.toUpperCase(), dkim: false };
	await send('invalid domain', 'POST', domains, { domain: 'bad/domain' });
	await send('create preview', 'POST', `${domains}?dry_run=1`, body);
	assert.equal((await send('create mail domain', 'POST', domains, body)).status, 201);
	await send('duplicate domain', 'POST', domains, body);
	await send('get domain', 'GET', path);
	await send('get DNS records', 'GET', `${path}/dns-records`);
	await send('user cannot rebuild', 'POST', `${path}/rebuild`);
	await client('demoadmin')('administrator rebuilds', 'POST', `${path}/rebuild`);
});

test('only the administrator can change a domain rate limit', async () => {
	const body = { rate_limit: 100 };
	const refused = await client()('user cannot change domain rate', 'PATCH', path, body);
	assert.equal(refused.status, 403);
	const changed = await client('demoadmin')(
		'administrator changes domain rate',
		'PATCH',
		path,
		body,
	);
	assert.equal(changed.status, 200);
	assert.equal(JSON.parse(changed.body).data.rate_limit, 100);
});

test('manage the TLS and SMTP settings of the mail domain', async () => {
	const send = client();
	await send('certificate required', 'PUT', `${path}/ssl`, {});
	const pem = certificate();
	const redactPem = [
		[
			/-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA )?PRIVATE KEY-----/g,
			'{test-key}',
		],
	];
	await send('certificate preview', 'PUT', `${path}/ssl?dry_run=1`, pem, redactPem);
	await send('upload certificate', 'PUT', `${path}/ssl`, pem, redactPem);
	await send('delete certificate', 'DELETE', `${path}/ssl`);
	await send('plan certificate issuance', 'POST', `${path}/letsencrypt?dry_run=1`, {});
	const relay = client();
	const password = `Ct9!${randomBytes(18).toString('hex')}`;
	const redact = [[new RegExp(password, 'g'), '{test-password}']];
	const payload = { host: 'relay.invalid', port: 587, username: 'contract', password };
	await relay('relay preview', 'PUT', `${path}/smtp-relay?dry_run=1`, payload, redact);
	await relay('set relay', 'PUT', `${path}/smtp-relay`, payload, redact);
	await relay('cannot change relay without its password', 'PUT', `${path}/smtp-relay`, {
		host: 'new.invalid',
	});
	await relay('delete relay', 'DELETE', `${path}/smtp-relay`);
});

test('manage a mail account and its password', async () => {
	const send = client();
	const password = `Ct9!${randomBytes(18).toString('hex')}`;
	const redact = [[new RegExp(password, 'g'), '{test-password}']];
	const box = { account: 'testbox', password, quota_mb: 50, aliases: ['testalias'] };
	await send('invalid account', 'POST', accounts, { account: 'bad/account' });
	await send('account creation preview', 'POST', `${accounts}?dry_run=1`, box, redact);
	assert.equal((await send('create account', 'POST', accounts, box, redact)).status, 201);
	const read = client(owner, 'read');
	await read('list accounts', 'GET', `${accounts}?limit=1`);
	await read('get account', 'GET', account);
	await read('cannot suspend with a read key', 'POST', `${account}/suspend`);
	const edit = client();
	const refused = await edit('user cannot change account rate', 'PATCH', account, {
		rate_limit: 25,
	});
	assert.equal(refused.status, 403);
	const changed = await edit('replace account aliases', 'PATCH', account, { aliases: ['another'] });
	assert.equal(changed.status, 200);
	assert.deepEqual(JSON.parse(changed.body).data.aliases, ['another']);
	const administrator = client('demoadmin');
	const body = { rate_limit: 25 };
	const preview = await administrator(
		'account rate preview',
		'PATCH',
		`${account}?dry_run=1`,
		body,
	);
	assert.equal(preview.status, 200);
	assert.ok(
		JSON.parse(preview.body).data.steps.some(
			({ command, args }) => command === 'v-change-mail-account-rate-limit' && args.at(-1) === '25',
		),
	);
	const rate = await administrator('administrator changes account rate', 'PATCH', account, body);
	assert.equal(rate.status, 200);
	await edit('password preview', 'PUT', `${account}/password?dry_run=1`, { password }, redact);
	await edit('set password', 'PUT', `${account}/password`, { password }, redact);
	await edit('suspend account', 'POST', `${account}/suspend`);
	await edit('unsuspend account', 'POST', `${account}/unsuspend`);
	await edit('delete account', 'DELETE', account);
	await client(owner, 'read')('missing account', 'GET', account);
});

test('suspend, resume and delete the mail domain', async () => {
	const send = client();
	await send('suspend domain', 'POST', `${path}/suspend`);
	await send('unsuspend domain', 'POST', `${path}/unsuspend`);
	await send('delete preview', 'DELETE', `${path}?dry_run=1`);
	await send('delete domain', 'DELETE', path);
	await send('deleted domain', 'GET', path);
});
