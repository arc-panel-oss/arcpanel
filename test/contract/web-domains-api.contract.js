// The Web domains group of REST API v2 (E51 T17): the lists, a domain from creation to deletion,
// its aliases, certificate, templates and logs, and every field with its refusals. Domains are
// made under names that start with `ctrw`. No Let's Encrypt certificate is queued: the queue
// would ask the real service for it, so that request is compared as a plan.
// Follows: web-app/app/Http/Controllers/Api/V2/WebDomainController.php
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time', 'server'] });

/** The time a domain was made, the time of a list and the lines of a log. */
const MOMENT = [
	[/"(created_at|as_of)":"[^"]*"/g, '"$1":"{time}"'],
	[/"lines":\[(?:"(?:[^"\\]|\\.)*"(?:,"(?:[^"\\]|\\.)*")*)?\]/g, '"lines":[]'],
];
const OWNERS = ['demoadmin', 'demoreseller', 'demouser'];
const base = (user) => `/api/v2/users/${user}/web-domains`;

function reset() {
	for (const user of OWNERS) {
		for (const domain of Object.keys(cli('v-list-web-domains', [user, 'json'], true))) {
			if (domain.startsWith('ctrw')) cli('v-delete-web-domain', [user, domain]);
		}
		for (const domain of Object.keys(cli('v-list-dns-domains', [user, 'json'], true))) {
			if (domain.startsWith('ctrw')) cli('v-delete-dns-domain', [user, domain]);
		}
		for (const domain of Object.keys(cli('v-list-mail-domains', [user, 'json'], true))) {
			if (domain.startsWith('ctrw')) cli('v-delete-mail-domain', [user, domain]);
		}
	}
}

/** A self-signed certificate and its key, the same for both apps of a run. */
function certificate() {
	const dir = join(process.env.CONTRACT_OUT, 'web-domains-cert');
	const [crt, key] = ['crt', 'pem'].map((end) => join(dir, `site.${end}`));
	if (!existsSync(crt)) {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		const subject = ['-subj', '/O=Contract/CN=ctrwssl.test'];
		const names = ['-addext', 'subjectAltName=DNS:ctrwssl.test,DNS:www.ctrwssl.test'];
		const out = ['-keyout', key, '-out', crt];
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-days',
				'30',
				...subject,
				...names,
				...out,
			],
			{ stdio: 'ignore' },
		);
	}
	return { certificate: readFileSync(crt, 'utf8'), key: readFileSync(key, 'utf8') };
}

function headers(user, kind = 'write') {
	return {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
}

function json(client, step, method, path, auth, body) {
	return client.send(step, method, path, {
		headers: auth,
		...(body !== undefined && { body: JSON.stringify(body) }),
		volatile: MOMENT,
	});
}

before(reset);
after(reset);

// Each test stays under a minute where it can, so the window of its key's limiter never turns
// over in one run and not in the other; a test with slow commands makes few requests.

for (const user of OWNERS) {
	test(`${user}: the domains it reads`, async () => {
		const client = new Browser();
		const auth = headers(user, 'read');
		await json(client, 'every domain', 'GET', '/api/v2/web-domains', auth);
		await json(client, 'a page of them', 'GET', '/api/v2/web-domains?limit=1&offset=1', auth);
		await json(client, 'since a bad time', 'GET', '/api/v2/web-domains?updated_since=x', auth);
		for (const owner of [...OWNERS, 'nosuchuser']) {
			await json(client, `the domains of ${owner}`, 'GET', base(owner), auth);
		}
		await json(client, 'a limit of 0', 'GET', `${base(user)}?limit=0`, auth);
		const shop = `${base('demouser')}/shop.demo.test`;
		await json(client, 'a domain', 'GET', shop, auth);
		await json(client, 'no domain', 'GET', `${base('demouser')}/none.test`, auth);
		await json(client, 'a log', 'GET', `${shop}/logs?lines=5`, auth);
		await json(client, 'the access log', 'GET', `${shop}/logs?type=access`, auth);
		await json(client, 'a wrong log', 'GET', `${shop}/logs?type=x&lines=0`, auth);
		await json(client, 'a write', 'POST', `${shop}/suspend`, auth);
	});
}

test('user: a domain from creation to deletion', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const path = `${base('demouser')}/ctrwlife.test`;
	const body = {
		domain: ' WWW.CtrwLife.test ',
		aliases: ['M.ctrwlife.test', 'm.ctrwlife.test'],
		dns: true,
		mail: true,
		templates: { web: 'default', backend: 'no-php' },
		proxy_extensions: ['css', 'js'],
	};
	await json(client, 'plan it', 'POST', `${base('demouser')}?dry_run=1`, auth, body);
	const made = await json(client, 'create it', 'POST', base('demouser'), auth, body);
	assert.equal(made.status, 201);
	await json(client, 'create it again', 'POST', base('demouser'), auth, body);
	await json(client, 'suspend it', 'POST', `${path}/suspend`, auth);
	await json(client, 'suspend it again', 'POST', `${path}/suspend`, auth);
	await json(client, 'unsuspend it', 'POST', `${path}/unsuspend`, auth);
	await json(client, 'rebuild it', 'POST', `${path}/rebuild`, auth);
	await json(client, 'purge its cache', 'POST', `${path}/purge-cache`, auth);
	await json(client, 'plan its deletion', 'DELETE', `${path}?dry_run=1`, auth);
	await json(client, 'delete it', 'DELETE', path, auth);
	await json(client, 'delete it again', 'DELETE', path, auth);
});

test('administrator: an international domain of a user', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	const domain = 'ctrwmünchen.test';
	const path = `${base('demouser')}/${encodeURIComponent(domain)}`;
	const made = await json(client, 'create it', 'POST', base('demouser'), auth, { domain });
	assert.equal(made.status, 201);
	await json(client, 'read it', 'GET', path, auth);
	await json(client, 'rebuild it', 'POST', `${path}/rebuild`, auth);
	await json(client, 'delete it', 'DELETE', path, auth);
});

test('user: aliases', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const path = `${base('demouser')}/ctrwalias.test`;
	const made = await json(client, 'create', 'POST', base('demouser'), auth, {
		domain: 'ctrwalias.test',
		aliases: [],
		dns: true,
	});
	assert.equal(made.status, 201);
	const add = (step, alias, query = '') =>
		json(client, step, 'POST', `${path}/aliases${query}`, auth, { alias });
	await add('plan an alias', 'Blog.ctrwalias.test', '?dry_run=1');
	await add('add an alias', 'Blog.ctrwalias.test');
	await add('add it again', 'blog.ctrwalias.test');
	await add('the domain as an alias', 'ctrwalias.test');
	await add('a wildcard', '*.ctrwalias.test');
	await add('an alias of another domain', 'www.shop.demo.test');
	await add('no host name', 'nodots');
	await add('a list', ['a.test']);
	await json(client, 'delete an alias', 'DELETE', `${path}/aliases/BLOG.ctrwalias.test`, auth);
	await json(client, 'delete it again', 'DELETE', `${path}/aliases/blog.ctrwalias.test`, auth);
	await json(
		client,
		'plan the wildcard',
		'DELETE',
		`${path}/aliases/*.ctrwalias.test?dry_run=1`,
		auth,
	);
	await json(client, 'delete the domain', 'DELETE', path, auth);
});

test('user: the certificate', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const path = `${base('demouser')}/ctrwssl.test`;
	const pem = certificate();
	const made = await json(client, 'create', 'POST', base('demouser'), auth, {
		domain: 'ctrwssl.test',
	});
	assert.equal(made.status, 201);
	const put = (step, body, query = '') =>
		json(client, step, 'PUT', `${path}/ssl${query}`, auth, body);
	await put('force without a certificate', { force: true });
	await put('a certificate without its key', { certificate: pem.certificate });
	await put('wrong fields', { certificate: ['x'], key: 5, force: 'maybe', hsts: null });
	await put('plan a certificate', { ...pem, force: true }, '?dry_run=1');
	const set = await put('install a certificate', { ...pem, force: true });
	assert.equal(set.status, 200);
	await put('HSTS alone', { hsts: true });
	await put('plan another with the same key', { certificate: pem.certificate }, '?dry_run=1');
	await put('no certificate at all', { certificate: 'x', key: 'y' });
	await json(client, "plan Let's Encrypt", 'POST', `${path}/letsencrypt?dry_run=1`, auth, {});
	await json(
		client,
		"plan Let's Encrypt with a key",
		'POST',
		`${path}/letsencrypt?dry_run=1`,
		auth,
		{
			key_algorithm: 'ecdsa-384',
		},
	);
	await json(client, 'a wrong key', 'POST', `${path}/letsencrypt`, auth, { key_algorithm: 'dsa' });
	await json(client, 'plan SSL off', 'DELETE', `${path}/ssl?dry_run=1`, auth);
	await json(client, 'SSL off', 'DELETE', `${path}/ssl`, auth);
	await json(client, 'SSL off again', 'DELETE', `${path}/ssl`, auth);
	await json(client, 'delete', 'DELETE', path, auth);
});

test('user: the settings of a domain', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const path = `${base('demouser')}/ctrwset.test`;
	const made = await json(client, 'create', 'POST', base('demouser'), auth, {
		domain: 'ctrwset.test',
	});
	assert.equal(made.status, 201);
	const patch = (step, body, query = '') =>
		json(client, step, 'PATCH', `${path}${query}`, auth, body);
	const [ip] = Object.keys(cli('v-list-user-ips', ['demouser', 'json'], true));
	await patch('nothing', {});
	await patch('the same IP', { ip });
	await patch('another IP', { ip: '203.0.113.9' });
	await patch('the folder of another domain', {
		custom_document_root: { domain: 'shop.demo.test', folder: '' },
	});
	await patch('no such folder', {
		custom_document_root: { domain: 'shop.demo.test', folder: 'nosuchfolder' },
	});
	await patch('a domain of another user', { custom_document_root: { domain: 'admin.demo.test' } });
	await patch('its own folder', { custom_document_root: null });
	await patch('no proxy', { proxy: false });
	await patch('the proxy again', { proxy: true, proxy_extensions: { 0: 'css', 1: 'js' } });
	await patch('no PHP', { templates: { backend: 'no-php' } });
	await patch('no such templates', {
		templates: { web: 'nosuch', backend: 'nosuch', proxy: 'nosuch' },
	});
	await patch('the FastCGI cache', { fastcgi_cache: { enabled: true } });
	await patch('a port of no template', { backend_port: 'auto' });
	await json(client, 'delete', 'DELETE', path, auth);
});

test('validation of a domain', async () => {
	const client = new Browser();
	const auth = headers('demouser');
	const bodies = {
		nothing: {},
		'a number': { domain: 5 },
		'no dots': { domain: 'localhost' },
		'a long name': { domain: `${'a'.repeat(250)}.test` },
		'a bad address': { domain: 'ctrwbad.test', ip: 'x' },
		'an address of nobody': { domain: 'ctrwbad.test', ip: '203.0.113.9' },
		'wrong aliases': { domain: 'ctrwbad.test', aliases: ['a b', 7, 'x'.repeat(254)] },
		'aliases as text': { domain: 'ctrwbad.test', aliases: 'a.test' },
		'wrong switches': { domain: 'ctrwbad.test', dns: 'maybe', mail: 2, proxy: 'x' },
		'wrong templates': {
			domain: 'ctrwbad.test',
			templates: { web: 'a/b', backend: 1, proxy: null },
		},
		'unknown templates': { domain: 'ctrwbad.test', templates: { web: 'nosuch' } },
		'wrong extensions': { domain: 'ctrwbad.test', proxy_extensions: ['a b', 5] },
		'wrong cache': { domain: 'ctrwbad.test', fastcgi_cache: { duration: '5 minutes' } },
		'an empty cache': { domain: 'ctrwbad.test', fastcgi_cache: {} },
		'wrong ports': { domain: 'ctrwbad.test', backend_port: 123456 },
		'a port of no template': { domain: 'ctrwbad.test', backend_port: 30000 },
	};
	for (const [step, body] of Object.entries(bodies)) {
		await json(client, step, 'POST', base('demouser'), auth, body);
	}
	await client.send('broken JSON', 'POST', base('demouser'), { headers: auth, body: '{' });
	await json(client, 'the domain of another user', 'POST', base('demouser'), auth, {
		domain: 'admin.demo.test',
	});
});

test('what the others may do', async () => {
	const client = new Browser();
	const reseller = headers('demoreseller');
	const user = headers('demouser');
	const body = { domain: 'ctrwother.test', templates: { web: 'default' } };
	for (const owner of OWNERS) {
		await json(
			client,
			`reseller: plan for ${owner}`,
			'POST',
			`${base(owner)}?dry_run=1`,
			reseller,
			body,
		);
		await json(client, `user: plan for ${owner}`, 'POST', `${base(owner)}?dry_run=1`, user, body);
	}
	const shop = `${base('demouser')}/shop.demo.test`;
	await json(client, 'reseller: rebuild', 'POST', `${shop}/rebuild?dry_run=1`, reseller);
	await json(client, 'user: rebuild', 'POST', `${shop}/rebuild?dry_run=1`, user);
	await json(client, 'reseller: suspend', 'POST', `${shop}/suspend?dry_run=1`, reseller);
	await json(
		client,
		'reseller: the domain of the administrator',
		'DELETE',
		`${base('demoadmin')}/admin.demo.test?dry_run=1`,
		reseller,
	);
});
