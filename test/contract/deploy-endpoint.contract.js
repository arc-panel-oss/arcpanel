// The Git Deploy endpoint (E52 B3, T27): webhooks of pull mode, uploads of push mode with an OIDC
// token, the status of an upload, the refusals and the limiter. The deploy port proxies its three
// paths to the panel port; the suite asks the panel port of both apps directly.
// The issuer of the tokens is a small HTTPS server of this suite. Its authority is in the
// certificate store of the server while the suite runs, which both apps read. Nothing leaves the
// server: pull mode deploys from a repository that does not exist.
// Follows: web-app/app/Http/Controllers/Deploy/DeployEndpointController.php,
// web-app/app/Services/Deploy/**, web-app/bootstrap/app.php (`_deploy`)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, RUN, cli, removeJobs, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['id'] });

const OWNER = 'ctrnote';
const PULL = 'ctrhook.test';
const PUSH = 'ctrpush.test';
const PORT = 18443;
const ISSUER = `https://localhost:${PORT}`;
const TRUSTED = '/usr/local/share/ca-certificates/ctr-issuer.crt';
const COMMIT = '3f2c9a1e4b5d6f708192a3b4c5d6e7f8091a2b3c';
const UNKNOWN = 'zzzzzzzzzzzz';

const work = mkdtempSync(join(tmpdir(), 'ctrdeploy-'));
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = (pair, kid, alg) => ({
	...pair.publicKey.export({ format: 'jwk' }),
	kid,
	alg,
	use: 'sig',
});
const allowed = cli('v-list-sys-config', ['json'], true).config.DEPLOY_OIDC_ISSUERS;

let server;
let pull;
let push;
let secret;
let archive;
let count = 0;

/** Makes an authority and a certificate for `localhost`, and trusts the authority. */
function certificates() {
	const file = (name) => join(work, name);
	const openssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore' });
	const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes'];
	openssl(
		...['req', '-x509', ...key, '-days', '2', '-subj', '/CN=ctr contract authority'],
		...['-keyout', file('ca.key'), '-out', file('ca.crt')],
	);
	openssl(
		...['req', ...key, '-subj', '/CN=localhost'],
		...['-keyout', file('issuer.key'), '-out', file('issuer.csr')],
	);
	writeFileSync(file('ext'), 'subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\n');
	openssl(
		...['x509', '-req', '-in', file('issuer.csr'), '-CA', file('ca.crt')],
		...['-CAkey', file('ca.key'), '-CAcreateserial', '-days', '2'],
		...['-extfile', file('ext'), '-out', file('issuer.crt')],
	);
	writeFileSync(TRUSTED, readFileSync(file('ca.crt')));
	execFileSync('update-ca-certificates', [], { stdio: 'ignore' });
	return { key: readFileSync(file('issuer.key')), cert: readFileSync(file('issuer.crt')) };
}

function remove() {
	for (const domain of [PULL, PUSH]) {
		if (domain in cli('v-list-web-domains', [OWNER, 'json'], true)) {
			cli('v-delete-web-domain', [OWNER, domain]);
		}
		removeJobs(`OBJECT='deploy:${domain}'`);
	}
}

function domain(name, mode, ...rest) {
	const ip = Object.keys(cli('v-list-user-ips', [OWNER, 'json'], true))[0];
	cli('v-add-web-domain', [OWNER, name, ip]);
	cli('v-add-web-domain-deploy', [OWNER, name, mode, ...rest]);
	const listed = cli('v-list-web-domain-deploy', [OWNER, name, 'json'], true)[name];
	return /[a-z0-9]{12}$/.exec(mode === 'pull' ? listed.WEBHOOK_URL : listed.UPLOAD_URL)[0];
}

before(async () => {
	remove();
	const tls = certificates();
	const answers = {
		'/.well-known/openid-configuration': { issuer: ISSUER, jwks_uri: `${ISSUER}/keys` },
		'/keys': { keys: [jwk(rsa, 'rsa-1', 'RS256'), jwk(ec, 'ec-1', 'ES256')] },
	};
	server = createServer(tls, (request, response) => {
		const answer = answers[request.url];
		response.writeHead(answer ? 200 : 404, { 'Content-Type': 'application/json' });
		response.end(JSON.stringify(answer ?? {}));
	});
	await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
	cli('v-change-sys-config-value', ['DEPLOY_OIDC_ISSUERS', `${allowed},${ISSUER}`]);
	pull = domain(PULL, 'pull', 'https://localhost:9/none.git', 'main', 'none', 'token');
	push = domain(PUSH, 'push');
	cli('v-add-web-domain-deploy-publisher', [OWNER, PUSH, ISSUER, 'acme/shop', 'refs/heads/main']);
	secret = cli('v-get-web-domain-deploy-endpoint', [pull, 'hook'], true).SECRET;
	writeFileSync(join(work, 'index.html'), 'contract\n');
	execFileSync('tar', ['-czf', join(work, 'site.tar.gz'), '-C', work, 'index.html']);
	archive = readFileSync(join(work, 'site.tar.gz'));
});

after(() => {
	server?.closeAllConnections();
	server?.close();
	cli('v-change-sys-config-value', ['DEPLOY_OIDC_ISSUERS', allowed]);
	remove();
	rmSync(TRUSTED, { force: true });
	execFileSync('update-ca-certificates', ['--fresh'], { stdio: 'ignore' });
	rmSync(work, { recursive: true, force: true });
});

const b64 = (value) => Buffer.from(value).toString('base64url');

/** A token of the issuer; `with` changes its claims, its header, its key or its bytes. */
function token({ claims = {}, header = {}, pair = rsa, ...rest } = {}) {
	const now = Math.floor(Date.now() / 1000);
	const algorithm = pair === ec ? { alg: 'ES256', kid: 'ec-1' } : { alg: 'RS256', kid: 'rsa-1' };
	const head = JSON.stringify({ typ: 'JWT', ...algorithm, ...header });
	const body = JSON.stringify({
		iss: ISSUER,
		aud: `${uploadUrl()}`,
		sub: 'repo:acme/shop:ref:refs/heads/main',
		repository: 'acme/shop',
		ref: 'refs/heads/main',
		exp: now + 600,
		iat: now,
		jti: `ctr-${RUN}-${process.pid}-${count++}`,
		...claims,
	});
	const input = `${b64(head)}.${b64(body)}`;
	const key = { key: pair.privateKey, dsaEncoding: 'ieee-p1363' };
	const signature = sign('sha256', Buffer.from(input), key).toString('base64url');
	return rest.tamper ? rest.tamper(input, signature) : `${input}.${signature}`;
}

let audience;
function uploadUrl() {
	audience ??= cli('v-get-web-domain-deploy-endpoint', [push, 'upload'], true).AUDIENCE;
	return audience;
}

/** The ids of the domains and the tasks, the times and the count of the limiter's window. */
const volatile = [
	[/\b\d{14}\b/g, '{task}'],
	[/((?:upload|status|hooks)(?:\\?\/))[a-z0-9]{12}/g, '$1{deploy}'],
	[/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/g, '{time}'],
];
/** `location` holds the ids; a test compares it with the body. */
const volatileHeaders = ['retry-after', 'x-ratelimit-reset', 'location'];

/** A client at the address `ip` that sends to the endpoint. */
function client(ip) {
	const browser = new Browser();
	return (step, method, path, { headers, ...options } = {}) =>
		browser.send(step, method, path, {
			headers: { 'X-Forwarded-For': ip, ...headers },
			volatile,
			volatileHeaders,
			...options,
		});
}

const hmac = (body, key = secret) => createHmac('sha256', key).update(body).digest('hex');
const pushed = (ref, commit = COMMIT) => JSON.stringify({ ref, after: commit });

/** Waits until no deploy of `name` runs or waits. */
async function settled(name) {
	for (let i = 0; i < 120; i++) {
		const { tasks } = cli('v-list-web-domain-deploys', [OWNER, name, 'json'], true);
		if (!tasks.some((task) => ['running', 'queued'].includes(task.STATUS))) {
			return;
		}
		await sleep(500);
	}
	throw new Error('the deploy did not end');
}

test('webhooks of GitHub', async () => {
	const send = client('198.51.100.1');
	const hook = `/_deploy/hooks/${pull}`;
	const github = (step, event, body, headers = {}) =>
		send(step, 'POST', hook, {
			body,
			headers: {
				'Content-Type': 'application/json',
				'X-GitHub-Event': event,
				'X-Hub-Signature-256': `sha256=${hmac(body)}`,
				...headers,
			},
		});
	const main = pushed('refs/heads/main');
	await github('ping', 'ping', '{"zen":"x"}');
	await github('another event', 'issues', main);
	await github('another branch', 'push', pushed('refs/heads/dev'));
	await github('a tag', 'push', pushed('refs/tags/main'));
	await github('a deleted branch', 'push', pushed('refs/heads/main', '0'.repeat(40)));
	await github('no JSON', 'push', 'x');
	await github('a list', 'push', '[1]');
	await github('no ref', 'push', '{}');
	await github('a wrong signature', 'push', main, {
		'X-Hub-Signature-256': `sha256=${hmac(main, 'other')}`,
	});
	await github('a signature without its prefix', 'push', main, {
		'X-Hub-Signature-256': hmac(main),
	});
	await github('an empty signature', 'push', main, { 'X-Hub-Signature-256': '' });
	await send('no headers', 'POST', hook, { body: main });
	const answer = await github('a push', 'push', main, {
		'X-Hub-Signature-256': `sha256=${hmac(main).toUpperCase()}`,
	});
	assert.equal(answer.status, 202);
	await settled(PULL);
	const form = `payload=${encodeURIComponent(main)}`;
	await github('a push as a form', 'push', form, {
		'Content-Type': 'application/x-www-form-urlencoded',
	});
	await settled(PULL);
});

test('webhooks of GitLab and Gitea', async () => {
	const send = client('198.51.100.2');
	const hook = `/_deploy/hooks/${pull}`;
	const main = pushed('refs/heads/main');
	const other = pushed('refs/heads/dev');
	const gitlab = (step, event, value, body) =>
		send(step, 'POST', hook, {
			body,
			headers: { 'X-Gitlab-Event': event, 'X-Gitlab-Token': value },
		});
	await gitlab('GitLab: another branch', 'Push Hook', secret, other);
	await gitlab('GitLab: a tag', 'Tag Push Hook', secret, main);
	await gitlab('GitLab: a wrong token', 'Push Hook', 'other', main);
	await gitlab('GitLab: a push', 'Push Hook', secret, main);
	await settled(PULL);
	const gitea = (step, headers, body) => send(step, 'POST', hook, { body, headers });
	const event = { 'X-Gitea-Event': 'push', 'X-GitHub-Event': 'push' };
	await gitea('Gitea: another branch', { ...event, 'X-Gitea-Signature': hmac(other) }, other);
	await gitea('Gitea: only the signature of GitHub', event, main);
	await gitea('Gitea: a push', { ...event, 'X-Gitea-Signature': hmac(main) }, main);
	await settled(PULL);
});

test('refused tokens', async () => {
	const now = Math.floor(Date.now() / 1000);
	const cases = {
		'another issuer': { claims: { iss: 'https://evil.example.com' } },
		'no issuer': { claims: { iss: null } },
		'an unknown key': { pair: foreign, header: { kid: 'rsa-9' } },
		'a forged key': { pair: foreign },
		'the kid of another key': { header: { kid: 'ec-1' } },
		'no algorithm': { header: { alg: 'none' }, tamper: (input) => `${input}.` },
		'a shared secret': { header: { alg: 'HS256' } },
		'a critical header': { header: { crit: ['exp'] } },
		'a cut signature': { tamper: (input, signature) => `${input}.${signature.slice(0, -4)}` },
		'two parts': { tamper: (input) => input },
		padding: { tamper: (input, signature) => `${input}.${signature}==` },
		'another audience': { claims: { aud: 'https://localhost/upload/x' } },
		'no audience': { claims: { aud: [] } },
		expired: { claims: { exp: now - 10 } },
		'exp as text': { claims: { exp: String(now + 600) } },
		'not yet valid': { claims: { nbf: now + 300 } },
		'issued later': { claims: { iat: now + 300 } },
		'another repository': { claims: { repository: 'acme/blog' } },
		'another ref': { claims: { ref: 'refs/heads/dev' } },
		'a project path': { claims: { repository: undefined, project_path: 'acme/blog' } },
		'no jti': { claims: { jti: undefined } },
		'an empty jti': { claims: { jti: '' } },
	};
	const send = client('198.51.100.3');
	const upload = `/_deploy/upload/${push}`;
	for (const [step, change] of Object.entries(cases)) {
		const headers = { Authorization: `Bearer ${token(change)}` };
		const answer = await send(step, 'POST', upload, { body: 'x', headers });
		assert.equal(answer.status, 401, step);
	}
	await send('without a token', 'POST', upload, { body: 'x' });
	await send('basic', 'POST', upload, { body: 'x', headers: { Authorization: 'Basic eA==' } });
});

test('an upload and its status', async () => {
	const send = client('198.51.100.4');
	const upload = `/_deploy/upload/${push}`;
	const bearer = (value) => ({ Authorization: `Bearer ${value}` });
	const first = token({ claims: { aud: ['https://other.example', uploadUrl()] } });
	const empty = { body: '', headers: bearer(token()) };
	await send('an empty archive', 'POST', upload, empty);
	const headers = { ...bearer(first), 'Content-Type': 'application/gzip' };
	const answer = await send('an archive', 'POST', upload, { body: archive, headers });
	assert.equal(answer.status, 202, 'both apps trust the issuer of the suite');
	const { task, status_url: url } = JSON.parse(answer.body);
	assert.equal(answer.headers.get('location'), url);
	assert.equal(url, uploadUrl().replace('/upload/', '/status/') + `/${task}`);
	await send('the same token', 'POST', upload, { body: archive, headers });
	await settled(PUSH);
	const status = `/_deploy/status/${push}/${task}`;
	const read = (step, value, path = status) => send(step, 'GET', path, { headers: bearer(value) });
	const finished = await read('status', first);
	assert.equal(JSON.parse(finished.body).status, 'succeeded');
	await read('status: another token of the workflow', token());
	await read('status: another subject', token({ claims: { sub: 'repo:acme/shop:x' } }));
	await read('status: another task', first, `/_deploy/status/${push}/20200101000000`);
	await read('status: a refused token', token({ pair: foreign }));
	await send('status: without a token', 'GET', status);
	const elliptic = { ...bearer(token({ pair: ec })), 'Content-Type': 'application/gzip' };
	await send('ES256, no archive', 'POST', upload, { body: 'x', headers: elliptic });
	await settled(PUSH);
});

test('ids, methods and forms', async () => {
	const send = client('198.51.100.5');
	const headers = { Authorization: `Bearer ${token()}` };
	const task = '20200101000000';
	await send('hook: unknown', 'POST', `/_deploy/hooks/${UNKNOWN}`, { body: '{}' });
	await send('hook: a push id', 'POST', `/_deploy/hooks/${push}`, { body: '{}' });
	await send('upload: unknown', 'POST', `/_deploy/upload/${UNKNOWN}`, { body: 'x', headers });
	await send('upload: a pull id', 'POST', `/_deploy/upload/${pull}`, { body: 'x', headers });
	await send('status: unknown', 'GET', `/_deploy/status/${UNKNOWN}/${task}`, { headers });
	const json = { Accept: 'application/json' };
	for (const [step, method, path] of [
		['hook with GET', 'GET', `/_deploy/hooks/${UNKNOWN}`],
		['upload with PUT', 'PUT', `/_deploy/upload/${UNKNOWN}`],
		['status with POST', 'POST', `/_deploy/status/${UNKNOWN}/${task}`],
		['options', 'OPTIONS', `/_deploy/hooks/${UNKNOWN}`],
		['an id in capitals', 'POST', '/_deploy/hooks/ZZZZZZZZZZZZ'],
		['a short id', 'POST', '/_deploy/upload/zzz'],
		['a short task', 'GET', `/_deploy/status/${UNKNOWN}/1`],
		['the folder', 'GET', '/_deploy'],
	]) {
		await send(step, method, path);
		await send(`${step} as JSON`, method, path, { headers: json });
	}
	cli('v-suspend-web-domain', [OWNER, PULL]);
	await send('hook: a suspended domain', 'POST', `/_deploy/hooks/${pull}`, { body: '{}' });
	cli('v-unsuspend-web-domain', [OWNER, PULL]);
});

test('30 requests a minute for each address', async () => {
	const send = client('198.51.100.6');
	const hook = `/_deploy/hooks/${UNKNOWN}`;
	for (let i = 0; i < 30; i++) {
		await send('', 'POST', hook, { record: false });
	}
	const limited = await send('limited', 'POST', hook);
	assert.equal(limited.status, 429);
	await send('limited as JSON', 'POST', hook, { headers: { Accept: 'application/json' } });
	await client('198.51.100.7')('another address', 'POST', hook);
});
