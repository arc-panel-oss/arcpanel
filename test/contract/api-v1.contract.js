// Follows: lib/api/index.php, lib/api/helpers.php (E51 spec §9, T36–T37)
//
// REST API v1 with access keys. The suite turns API v1 on for its run and makes its own keys
// (comment contract-v1), removed at the end: an unrestricted key of the administrator, a
// mail-accounts key of demouser, a phpMyAdmin sign-on key and a legacy administrator's
// hash key. The temporary files of the DNS cluster are made and removed here. The failed
// logins come last: they close v1 to the loopback address for a minute.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { after, before, test } from 'node:test';
import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const KEY_DIR = '/usr/local/arcpanel/data/keys';
const ROOT_USER = cli('v-list-sys-config', ['json'], true).config.ROOT_USER;
const keys = {};
let oldV1 = 'no';
let oldApi = 'no';
let legacyHash;
let createdKeyDir = false;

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
	const config = cli('v-list-sys-config', ['json'], true).config;
	oldV1 = config.API_V1 || 'no';
	oldApi = config.API || 'no';
	removeKeys();
	keys.root = addKey(ROOT_USER, '');
	keys.mail = addKey('demouser', 'mail-accounts');
	keys.sso = addKey(ROOT_USER, 'phpmyadmin-sso');
	// v-generate-api-key creates an empty file named after the hash, but also logs its
	// value to history. Make the same kind of key directly without exposing the value.
	const hash = randomBytes(16).toString('hex');
	createdKeyDir = !existsSync(KEY_DIR);
	mkdirSync(KEY_DIR, { recursive: true, mode: 0o750 });
	try {
		writeFileSync(`${KEY_DIR}/${hash}`, '', { flag: 'wx', mode: 0o600 });
		legacyHash = hash;
	} catch {
		throw new Error('Cannot create the legacy contract key');
	}
	setV1('yes');
	cli('v-change-sys-config-value', ['API', 'yes']);
});

after(() => {
	setV1(oldV1);
	cli('v-change-sys-config-value', ['API', oldApi]);
	if (legacyHash) {
		try {
			rmSync(`${KEY_DIR}/${legacyHash}`, { force: true });
		} catch {
			throw new Error('Cannot remove the legacy contract key');
		}
	}
	if (createdKeyDir) {
		rmdirSync(KEY_DIR);
	}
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
		await v1('old hash login with API v1 off', 400, {
			form: { hash: legacyHash, cmd: 'v-list-sys-languages' },
		});
	} finally {
		setV1('yes');
	}
});

test('legacy settings and successful hash login', async () => {
	cli('v-change-sys-config-value', ['API', 'no']);
	try {
		await v1('legacy API off', 400, {
			form: { hash: legacyHash, cmd: 'v-list-sys-languages', returncode: 'yes' },
		});
	} finally {
		cli('v-change-sys-config-value', ['API', 'yes']);
	}
	cli('v-change-sys-config-value', ['API_ALLOWED_IP', '192.0.2.7']);
	try {
		await v1('legacy IP not allowed', 401, {
			form: { hash: legacyHash, cmd: 'v-list-sys-languages' },
		});
	} finally {
		cli('v-change-sys-config-value', ['API_ALLOWED_IP', 'allow-all']);
	}
	const login = { hash: `ignored/path/${legacyHash}/` };
	const response = await v1('legacy hash JSON output', 200, {
		form: { ...login, cmd: 'v-list-sys-languages', arg1: 'json' },
	});
	assert.equal(response.headers.get('arcpanel-exit-code'), null);
	assert.equal(response.headers.get('content-type'), 'text/html; charset=UTF-8');
	assert.ok(response.body.endsWith('\n'));
	await v1('legacy hash text output', 200, { json: { ...login, cmd: 'v-list-sys-languages' } });
	await v1('legacy exit code only', 200, {
		form: { ...login, cmd: 'v-list-sys-languages', returncode: 'yes' },
	});
	await v1('legacy successful command without output', 200, {
		form: {
			...login,
			cmd: 'v-log-action',
			arg1: 'system',
			arg2: 'Info',
			arg3: 'API',
			arg4: 'contract v1 legacy',
		},
	});
	await v1('legacy failed command with output', 200, {
		form: { ...login, cmd: 'v-list-user', arg1: 'ctrv1nobody', arg2: 'json' },
	});
	await v1('legacy failed command exit code', 200, {
		form: { ...login, cmd: 'v-list-user', arg1: 'ctrv1nobody', returncode: 'yes' },
	});
	const missing = await v1('legacy command refused by sudo', 200, {
		form: { ...login, cmd: 'v-not-a-command' },
	});
	assert.equal(missing.body, 'OK');
	await v1('legacy missing command', 422, { form: login });
	await v1('legacy invalid command', 422, { form: { ...login, cmd: 'v-x;id' } });
	await v1('legacy arguments before command validation', 400, {
		form: { ...login, cmd: 'v-x;id', arg2: 'gap' },
	});
	await v1('legacy array command is fatal', 500, {
		json: { ...login, cmd: ['v-list-users'] },
	});
	await v1('legacy hash with a NUL in the basename is fatal', 500, {
		form: { hash: 'a\0b', cmd: 'v-list-users' },
	});
});

test('temporary files for both logins preserve the DNS cluster contract', async () => {
	const prefix = mkdtempSync('/tmp/arc-contract-v1-');
	const file = `${prefix}-file`;
	const special = `${prefix}-name;file`;
	const escaped = `${prefix}-name\\;file`;
	const link = `${prefix}-link`;
	const fullLink = `${prefix}-full`;
	const protectedFile = `${prefix}-protected`;
	const outside = mkdtempSync('/var/tmp/arc-contract-v1-');
	const outsideTarget = `${outside}/file`;
	const outsideLink = `${prefix}-outside`;
	const oldLogin = { hash: legacyHash };
	const keyLogin = login('root');
	const make = (login, arg1, arg2) => ({ ...login, cmd: 'v-make-tmp-file', arg1, arg2 });
	try {
		await v1('key creates temporary file', 204, {
			form: make(keyLogin, ' line one\nline two ', `/ignored/${file.split('/').pop()}`),
		});
		assert.equal(readFileSync(file, 'utf8'), 'line one\nline two\n');
		await v1('legacy truncates temporary file', 200, { form: make(oldLogin, 'x', file) });
		assert.equal(readFileSync(file, 'utf8'), 'x\n');
		const code = await v1('legacy temporary file exit code is undefined', 200, {
			form: { ...make(oldLogin, 'code', file), returncode: 'yes' },
		});
		assert.equal(code.body, '');
		await v1('key temporary file exit code', 200, {
			form: { ...make(keyLogin, 'key code', file), returncode: 'yes' },
		});
		await v1('legacy writes a NUL byte in the file content', 200, {
			form: make(oldLogin, 'a\0b', file),
		});
		assert.equal(readFileSync(file, 'utf8'), 'a\0b\n');
		await v1('key refuses a NUL byte in the file content', 500, {
			form: make(keyLogin, 'a\0b', file),
		});
		await v1('key takes the basename literally', 204, { form: make(keyLogin, 'key', special) });
		await v1('legacy escapes before taking basename', 200, {
			form: make(oldLogin, 'legacy', special),
		});
		assert.equal(readFileSync(special, 'utf8'), 'key\n');
		assert.equal(readFileSync(escaped, 'utf8'), 'legacy\n');
		symlinkSync(file, link);
		await v1('key follows a symlink', 204, { form: make(keyLogin, 'link', link) });
		assert.equal(readFileSync(file, 'utf8'), 'link\n');
		await v1('legacy follows a symlink', 200, { form: make(oldLogin, 'old link', link) });
		assert.equal(readFileSync(file, 'utf8'), 'old link\n');
		chmodSync(outside, 0o777);
		symlinkSync(outsideTarget, outsideLink);
		await v1('key follows a link to a writable target outside tmp', 204, {
			form: make(keyLogin, 'key outside', outsideLink),
		});
		assert.equal(readFileSync(outsideTarget, 'utf8'), 'key outside\n');
		await v1('legacy truncates that target through the link', 200, {
			form: make(oldLogin, 'legacy outside', outsideLink),
		});
		assert.equal(readFileSync(outsideTarget, 'utf8'), 'legacy outside\n');
		// fopen succeeds on /dev/full, while fwrite fails. PHP ignores its result.
		symlinkSync('/dev/full', fullLink);
		await v1('key file write fails after open', 204, { form: make(keyLogin, 'x', fullLink) });
		await v1('legacy file write fails after open', 200, {
			form: make(oldLogin, 'x', fullLink),
		});
		writeFileSync(protectedFile, 'unchanged\n', { mode: 0o600, flag: 'wx' });
		for (const [name, login] of [
			['key', keyLogin],
			['legacy', oldLogin],
		]) {
			await v1(`${name} missing filename`, 500, {
				form: { ...login, cmd: 'v-make-tmp-file', arg1: 'x' },
			});
			await v1(`${name} NUL in filename`, 500, {
				form: make(login, 'x', 'a\0b'),
			});
			await v1(`${name} directory as filename`, 500, { form: make(login, 'x', prefix) });
			await v1(`${name} root-owned file`, 500, {
				form: make(login, 'x', protectedFile),
			});
		}
		assert.equal(readFileSync(protectedFile, 'utf8'), 'unchanged\n');
	} finally {
		for (const path of [
			outsideLink,
			link,
			fullLink,
			escaped,
			special,
			protectedFile,
			file,
			prefix,
			outside,
		]) {
			rmSync(path, { recursive: true, force: true });
		}
	}
});

test('failed logins are counted per address and limited', async () => {
	await v1('legacy wrong user before command validation', 401, {
		form: { user: 'demouser', password: 'x', cmd: 'v-x;id' },
	});
	await v1('legacy empty password', 401, { form: { user: ROOT_USER, password: '' } });
	await v1('legacy numeric password', 401, { json: { user: ROOT_USER, password: 1 } });
	await v1('legacy wrong password', 401, {
		form: { user: ROOT_USER, password: randomBytes(24).toString('hex') },
	});
	await v1('legacy wrong hash', 401, {
		form: { hash: randomBytes(16).toString('hex'), cmd: 'v-list-users', returncode: 'yes' },
	});
	const wrong = { access_key: keys.root.id, secret_key: 'x'.repeat(40), cmd: 'v-list-users' };
	for (let i = 1; i <= 4; i++) {
		await v1(`wrong secret ${i}`, 401, { form: wrong });
	}
	await v1('an empty secret', 401, { form: { ...wrong, secret_key: ' ' } });
	await v1('the eleventh failure', 429, { form: wrong });
	await v1('a good key while limited', 429, {
		form: { ...login('root'), cmd: 'v-list-sys-languages' },
	});
	await v1('a good legacy key while limited', 429, {
		form: { hash: legacyHash, cmd: 'v-list-sys-languages' },
	});
});
