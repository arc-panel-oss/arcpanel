// The page part of the client (E52 spec §7.2) against a small stand-in panel: forms with their
// CSRF token, the page a browser lands on after a change, and values an answer shows once; and
// the key pool of the write suites (E51 spec §8.2).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { hotp, PERIOD } from './lib/totp.js';
import { gzipSync } from 'node:zlib';

const SHOWN_ONCE = 'whsec_0123456789abcdef';
const TOKEN = 'T'.repeat(40);

/** The requests the stand-in panel got: method, path, body and the Referer. */
let seen = [];
/** The answers of the stand-in panel by "METHOD path". */
let answers = {};
let server;
let client;

before(async () => {
	server = createServer((request, response) => {
		const chunks = [];
		request.on('data', (chunk) => chunks.push(chunk));
		request.on('end', () => {
			const body = Buffer.concat(chunks).toString();
			seen.push({
				method: request.method,
				path: request.url,
				body,
				from: request.headers.referer,
				token: request.headers['x-csrf-token'],
			});
			const answer = answers[`${request.method} ${request.url}`] ?? { status: 404, body: 'no' };
			response.writeHead(answer.status ?? 200, {
				'Content-Type': 'text/html; charset=UTF-8',
				...answer.headers,
			});
			response.end(answer.body ?? '');
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const out = mkdtempSync(join(tmpdir(), 'contract-client-'));
	process.env.CONTRACT_APP = 'php';
	process.env.CONTRACT_BASE = `http://127.0.0.1:${server.address().port}`;
	process.env.CONTRACT_RUN = '1';
	process.env.CONTRACT_LOGINS = out;
	process.env.CONTRACT_OUT = out;
	client = await import('./lib/client.js');
});

after(() => server.close());

beforeEach(() => {
	seen = [];
	client.records.length = 0;
	answers = {
		'GET /app/cron/create': { body: `<form><input name="_token" value="${TOKEN}"></form>` },
		'GET /app/cron': { body: '<p>list</p>' },
	};
});

const steps = () => client.records.map((record) => record.step);

test('a change opens its form, sends the token and lands on the next page', async () => {
	answers['POST /app/cron'] = { status: 302, headers: { Location: `${client.BASE}/app/cron` } };
	const { answer, page } = await new client.Browser().change('a job', 'POST', '/app/cron', {
		page: '/app/cron/create',
		form: { command: 'true' },
	});
	assert.equal(answer.status, 302);
	assert.equal(page.body, '<p>list</p>');
	assert.deepEqual(
		seen.map(({ method, path }) => `${method} ${path}`),
		['GET /app/cron/create', 'POST /app/cron', 'GET /app/cron'],
	);
	assert.equal(seen[1].body, `command=true&_token=${TOKEN}`);
	assert.equal(seen[1].from, `${client.BASE}/app/cron/create`);
	assert.deepEqual(steps(), ['a job', 'a job: the page after']);
});

test('DELETE and PUT go out as the forms of the panel send them', async () => {
	answers['POST /app/cron/demo/1'] = { status: 302, headers: { Location: '/app/cron' } };
	await new client.Browser().change('delete', 'DELETE', '/app/cron/demo/1', {
		page: '/app/cron/create',
	});
	assert.equal(seen[1].method, 'POST');
	assert.equal(seen[1].body, `_method=DELETE&_token=${TOKEN}`);
});

test('a list field is sent once per value', async () => {
	answers['POST /app/cron/bulk'] = { status: 302, headers: { Location: '/app/cron' } };
	await new client.Browser().change('bulk', 'POST', '/app/cron/bulk', {
		page: '/app/cron/create',
		form: { action: 'delete', 'items[]': ['demo/1', 'demo/2'] },
	});
	assert.equal(
		seen[1].body,
		`action=delete&items%5B%5D=demo%2F1&items%5B%5D=demo%2F2&_token=${TOKEN}`,
	);
});

test('an answer without a redirect has no page after it', async () => {
	answers['POST /app/cron'] = { status: 403, body: 'Forbidden' };
	const { page } = await new client.Browser().change('refused', 'POST', '/app/cron', {
		page: '/app/cron/create',
	});
	assert.equal(page, null);
	assert.deepEqual(steps(), ['refused']);
});

test('a redirect to another server is not followed', async () => {
	answers['POST /app/cron'] = { status: 302, headers: { Location: 'https://example.invalid/x' } };
	const { page } = await new client.Browser().change('away', 'POST', '/app/cron', {
		page: '/app/cron/create',
	});
	assert.equal(page, null);
	assert.equal(seen.length, 2);
});

test('an archive is recorded as the text in it', async () => {
	answers['POST /app/dump'] = { body: gzipSync('-- dump of the 1st\nCREATE TABLE a;\n') };
	const { answer } = await new client.Browser().change('dump', 'POST', '/app/dump', {
		page: '/app/cron/create',
		gunzip: true,
	});
	assert.equal(answer.body, '-- dump of the 1st\nCREATE TABLE a;\n');
	assert.equal(client.records[0].body, answer.body);
});

test('no record keeps a private key of a downloaded backup', async () => {
	const line = (word) => `-----${word} PRIVATE KEY-----`;
	const key = `${line('BEGIN')}\nTUlJRXZR+abc/=\n${line('END')}`;
	answers['GET /backup'] = { body: `ssl/a.key\0${key}\n\0web/index.html` };
	answers['GET /form'] = { body: `<textarea placeholder="${line('BEGIN')}"></textarea>` };
	const browser = new client.Browser();
	const answer = await browser.send('backup', 'GET', '/backup');
	await browser.send('form', 'GET', '/form');
	assert.ok(answer.body.includes(key));
	assert.equal(client.records[0].body, 'ssl/a.key\0{private key}\n\0web/index.html');
	assert.equal(client.records[1].body, answers['GET /form'].body);
});

test('a refusal instead of an archive is recorded as it is', async () => {
	answers['POST /app/dump'] = { status: 403, body: 'Forbidden' };
	await new client.Browser().change('dump', 'POST', '/app/dump', {
		page: '/app/cron/create',
		gunzip: true,
	});
	assert.equal(client.records[0].body, 'Forbidden');
});

test('an island sends JSON with the token of its page', async () => {
	answers['PUT /app/api'] = { status: 200, body: '{"ok":true}' };
	const browser = new client.Browser();
	await browser.send('page', 'GET', '/app/cron/create');
	const answer = await browser.json('save', 'PUT', '/app/api', { name: 'x' });
	assert.deepEqual(answer.data, { ok: true });
	assert.equal(seen.at(-1).body, '{"name":"x"}');
	assert.equal(seen.at(-1).token, TOKEN);
	assert.deepEqual(steps(), ['page', 'save']);
});

test('volatile keys are replaced in JSON and in the props of an island', () => {
	const replace = (text) =>
		client
			.volatileKeys('pid', 'cpu')
			.reduce((body, [pattern, replacement]) => body.replace(pattern, replacement), text);
	assert.equal(replace('{"pid":"42","cpu":0.5,"id":"7"}'), '{"pid":{pid},"cpu":{cpu},"id":"7"}');
	assert.equal(
		replace('{&quot;pid&quot;:&quot;&quot;,&quot;cpu&quot;:-1}'),
		'{&quot;pid&quot;:{pid},&quot;cpu&quot;:{cpu}}',
	);
});

test('a value shown once never reaches the record, the answer keeps it', async () => {
	answers['POST /app/hook'] = { body: `<code>${SHOWN_ONCE}</code> <b>${SHOWN_ONCE}</b>` };
	const browser = new client.Browser();
	const { answer } = await browser.change('hook', 'POST', '/app/hook', {
		page: '/app/cron/create',
		once: { secret: /<code>([^<]+)<\/code>/ },
	});
	assert.ok(answer.body.includes(SHOWN_ONCE));
	assert.equal(client.records[0].body, '<code>{once:secret}</code> <b>{once:secret}</b>');
	assert.deepEqual(client.records[0].once, ['secret']);
});

test('a value shown once that comes back later is recorded as a leak, not as itself', async () => {
	answers['POST /app/hook'] = { body: `<code>${SHOWN_ONCE}</code>` };
	answers['GET /app/cron'] = {
		body: `<p>${SHOWN_ONCE}</p>`,
		headers: { 'X-Old': SHOWN_ONCE, 'Set-Cookie': `old=${SHOWN_ONCE}; path=/` },
	};
	const browser = new client.Browser();
	await browser.change('hook', 'POST', '/app/hook', {
		page: '/app/cron/create',
		once: { secret: /<code>([^<]+)<\/code>/ },
	});
	await browser.send('later', 'GET', '/app/cron');
	assert.equal(client.records[1].body, '<p>{once:secret}</p>');
	assert.equal(client.records[1].headers['x-old'], '{once:secret}');
	assert.ok(!JSON.stringify(client.records).includes(SHOWN_ONCE));
});

test('a value shown once is also found as JSON and HTML write it', async () => {
	const key = 'a/b+c&d';
	answers['POST /app/key'] = {
		body: `<code>a/b+c&amp;d</code><script>{"key":"a\\/b+c&d"}</script>${key}`,
	};
	await new client.Browser().change('key', 'POST', '/app/key', {
		page: '/app/cron/create',
		once: { key: /<code>([^<]+)<\/code>/ },
	});
	assert.equal(
		client.records[0].body,
		'<code>{once:key}</code><script>{"key":"{once:key}"}</script>{once:key}',
	);
});

test('a missing value shown once is recorded as missing and fails nothing', async () => {
	answers['POST /app/hook'] = { status: 422, body: 'no' };
	await new client.Browser().change('hook', 'POST', '/app/hook', {
		page: '/app/cron/create',
		once: { secret: /<code>([^<]+)<\/code>/ },
	});
	assert.deepEqual(client.records[0].once, []);
});

test('the key pool hands out each key once per run, in order, and says when it is empty', () => {
	const logins = process.env.CONTRACT_LOGINS;
	mkdirSync(join(logins, 'pool'), { recursive: true });
	writeFileSync(join(logins, 'pool', 'bob.write.1.key'), 'AK1:S1\n');
	writeFileSync(join(logins, 'pool', 'bob.write.2.key'), 'AK2:S2\n');
	writeFileSync(join(logins, 'pool', 'bob.read.1.key'), 'AKR:SR\n');
	process.env.CONTRACT_POOL = mkdtempSync(join(tmpdir(), 'contract-pool-'));
	assert.equal(client.poolKey('bob'), 'AK1:S1');
	assert.equal(client.poolKey('bob', 'read'), 'AKR:SR');
	assert.equal(client.poolKey('bob', 'write'), 'AK2:S2');
	assert.throws(() => client.poolKey('bob'), /no write key 3 of bob: raise CONTRACT_POOL_SIZE/);
	// The next app's run starts again from the first key.
	process.env.CONTRACT_POOL = mkdtempSync(join(tmpdir(), 'contract-pool-'));
	assert.equal(client.poolKey('bob'), 'AK1:S1');
});

test('a TOTP code is that of RFC 6238', () => {
	// Appendix B: the secret 12345678901234567890 at 59 and 1111111109 seconds, last 6 digits
	const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
	assert.equal(hotp(secret, Math.floor(59 / PERIOD)), '287082');
	assert.equal(hotp(secret, Math.floor(1111111109 / PERIOD)), '081804');
});

test('the kept state of a suspended account is not compared', async () => {
	const { keptUsers } = await import('./lib/client.js');
	const user = (name, suspended) =>
		`{\\u0022name\\u0022:\\u0022${name}\\u0022,\\u0022role\\u0022:\\u0022user\\u0022,\\u0022suspended\\u0022:${suspended}}`;
	const page = (state) =>
		keptUsers('ann').reduce(
			(text, [pattern, to]) => text.replace(pattern, to),
			`[${user('ann', state)},${user('bob', true)}]`,
		);
	assert.equal(page(true), page(false));
	assert.ok(page(true).includes(user('bob', true)));
});
