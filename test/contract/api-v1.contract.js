// Follows: lib/api/index.php, lib/api/helpers.php (E51 spec §9, T36)
//
// REST API v1 with access keys. The suite turns API v1 on for its run and makes its own keys
// (comment contract-v1), removed at the end: an unrestricted key of the administrator, a
// mail-accounts key of demouser and a phpMyAdmin sign-on key. Commands are reads, a log line
// of the server's history, refusals and errors; nothing else changes. The failed logins come
// last: they close v1 to the loopback address for a minute.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const BIN = '/usr/local/arcpanel/bin';
const ROOT_USER = cli('v-list-sys-config', ['json'], true).config.ROOT_USER;
const keys = {};
let oldV1 = 'no';

function addKey(user, permissions) {
	const key = cli('v-add-access-key', [user, permissions, 'contract-v1', '', '', 'json'], true);
	return { id: key.ACCESS_KEY_ID, secret: key.SECRET_ACCESS_KEY };
}

function removeKeys() {
	for (const user of [ROOT_USER, 'demouser']) {
		for (const key of Object.values(cli('v-list-access-keys', [user, 'json'], true))) {
			if (key.COMMENT === 'contract-v1') {
				cli('v-delete-access-key', [key.ACCESS_KEY_ID]);
			}
		}
	}
}

function setV1(value) {
	cli('v-change-sys-config-value', ['API_V1', value]);
}

before(() => {
	oldV1 = cli('v-list-sys-config', ['json'], true).config.API_V1 || 'no';
	removeKeys();
	keys.root = addKey(ROOT_USER, '');
	keys.mail = addKey('demouser', 'mail-accounts');
	keys.sso = addKey(ROOT_USER, 'phpmyadmin-sso');
	setV1('yes');
});

after(() => {
	setV1(oldV1);
	removeKeys();
});

/** The key ids differ between the runs: each run makes its own. */
function volatile() {
	return Object.entries(keys).map(([name, key]) => [new RegExp(key.id, 'g'), `{key:${name}}`]);
}

function login(name) {
	return { access_key: keys[name].id, secret_key: keys[name].secret };
}

/** One v1 exchange with a URL-encoded form, a JSON body or a raw body. */
async function v1(
	step,
	status,
	{ form, json, body, headers = {}, method = 'POST', path = '/api/' },
) {
	const browser = new Browser();
	let sent = body;
	const all = { Accept: '*/*', ...headers };
	if (form) {
		sent = new URLSearchParams(form).toString();
		all['Content-Type'] = 'application/x-www-form-urlencoded';
	}
	if (json !== undefined) {
		sent = JSON.stringify(json);
		all['Content-Type'] ??= 'application/json';
	}
	const response = await browser.send(step, method, path, {
		headers: all,
		body: sent,
		volatile: volatile(),
	});
	assert.equal(response.status, status, `${step}: ${response.body}`);
	return response;
}

test('a command answers its output with the content type of what it printed', async () => {
	await v1('json output', 200, {
		form: { ...login('root'), cmd: 'v-list-sys-languages', arg1: 'json' },
	});
	await v1('text output', 200, { form: { ...login('root'), cmd: 'v-list-sys-languages' } });
	await v1('exit code only', 200, {
		form: { ...login('root'), cmd: 'v-list-sys-languages', returncode: 'yes' },
	});
	await v1('no output', 204, {
		form: {
			...login('root'),
			cmd: 'v-log-action',
			arg1: 'system',
			arg2: 'Info',
			arg3: 'API',
			arg4: 'contract v1',
		},
	});
	await v1('a failed command', 400, {
		form: { ...login('root'), cmd: 'v-list-user', arg1: 'ctrv1nobody', arg2: 'json' },
	});
	await v1('a failed command, exit code only', 200, {
		form: { ...login('root'), cmd: 'v-list-user', arg1: 'ctrv1nobody', returncode: 'yes' },
	});
	await v1('a command that does not exist', 401, {
		form: { ...login('root'), cmd: 'v-not-a-command' },
	});
});

test('the user argument must be the user of the key', async () => {
	await v1('own mail domains', 200, {
		form: { ...login('mail'), cmd: 'v-list-mail-domains', arg1: 'demouser', arg2: 'json' },
	});
	await v1('mail domains of another user', 401, {
		form: { ...login('mail'), cmd: 'v-list-mail-domains', arg1: 'demoreseller', arg2: 'json' },
	});
	await v1('no user argument', 401, { form: { ...login('mail'), cmd: 'v-list-mail-domains' } });
	await v1('a failed write with the user argument', 400, {
		form: {
			...login('mail'),
			cmd: 'v-add-mail-account',
			arg1: 'demouser',
			arg2: 'ctrv1-missing.example',
			arg3: 'box',
			arg4: 'Secret-pass-1',
		},
	});
	await v1('a command outside the key', 401, { form: { ...login('mail'), cmd: 'v-list-users' } });
});

test('the key comes as a hash, in JSON, with any method, on any path under /api/', async () => {
	const hash = `${keys.root.id}:${keys.root.secret}`;
	await v1('hash in a form', 200, { form: { hash, cmd: 'v-list-sys-languages', arg1: 'json' } });
	await v1('json body', 200, { json: { hash, cmd: 'v-list-sys-languages', arg1: 'json' } });
	await v1('json body with other values', 200, {
		method: 'PUT',
		path: '/api/v2x',
		headers: { 'Content-Type': 'text/plain' },
		json: {
			...login('root'),
			cmd: 'v-list-user',
			arg1: 'demouser',
			arg2: 'json',
			returncode: 'yes',
		},
	});
	await v1('json numbers as arguments', 400, {
		path: '/api/index.php',
		json: { ...login('root'), cmd: 'v-list-user', arg1: 7, arg2: true },
	});
	const multipart = new FormData();
	for (const [name, value] of Object.entries({
		...login('root'),
		cmd: 'v-list-sys-languages',
		arg1: 'json',
	})) {
		multipart.append(name, value);
	}
	const browser = new Browser();
	const response = await browser.send('multipart form', 'POST', '/api/x/', {
		body: multipart,
		volatile: volatile(),
	});
	assert.equal(response.status, 200, response.body);
});

test('data that names no login, bad arguments and bad commands', async () => {
	await v1('empty form', 405, { form: {} });
	await v1('a form without a login', 405, { form: { cmd: 'v-list-users' } });
	await v1('json null', 405, { json: null });
	await v1('a json list', 405, { json: [1, 2] });
	await v1('a gap in the arguments', 400, {
		form: { ...login('root'), cmd: 'v-list-user', arg1: 'demouser', arg3: 'json' },
	});
	await v1('a list as an argument', 400, {
		body: `access_key=${keys.root.id}&secret_key=${keys.root.secret}&cmd=v-list-user&arg1[]=x`,
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
	});
	await v1('no command', 422, { form: { ...login('root') } });
	await v1('command 0', 422, { form: { ...login('root'), cmd: '0' } });
	await v1('an invalid command', 422, { form: { ...login('root'), cmd: 'v-list-users;id' } });
	await v1('a NUL byte in an argument', 500, {
		form: { ...login('root'), cmd: 'v-list-user', arg1: 'demo\0user' },
	});
});

test('with API v1 off only the sign-on key passes from the loopback address', async () => {
	setV1('no');
	try {
		await v1('a full key', 400, { form: { ...login('root'), cmd: 'v-list-sys-languages' } });
		await v1('the sign-on key outside its set', 401, {
			form: { ...login('sso'), cmd: 'v-list-users' },
		});
	} finally {
		setV1('yes');
	}
});

test('failed logins are counted per address and limited', async () => {
	const wrong = { access_key: keys.root.id, secret_key: 'x'.repeat(40), cmd: 'v-list-users' };
	for (let i = 1; i <= 9; i++) {
		await v1(`wrong secret ${i}`, 401, { form: wrong });
	}
	await v1('an empty secret', 401, { form: { ...wrong, secret_key: ' ' } });
	await v1('the eleventh failure', 429, { form: wrong });
	await v1('a good key while limited', 429, {
		form: { ...login('root'), cmd: 'v-list-sys-languages' },
	});
});
