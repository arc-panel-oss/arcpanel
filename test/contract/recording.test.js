// The recordings of the last PHP panel (E55 spec §8): placeholders, shapes and the secret check.
import assert from 'node:assert/strict';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { answer, recording } from './compare.js';
import { leaks, placeholders, runValues, shapeOf } from './lib/recording.js';

const RUN = '1800000000';

/** The folder of the passwords and keys of a run, with other values for each `seed`. */
function logins(seed) {
	const dir = mkdtempSync(join(tmpdir(), 'contract-'));
	mkdirSync(join(dir, 'pool'));
	writeFileSync(join(dir, 'bob.pass'), `word-of-${seed}\n`);
	writeFileSync(join(dir, 'pool', 'bob.write.1.key'), `KEYID${seed}:SECRET/${seed}+x\n`);
	writeFileSync(join(dir, 'bob.step'), '60000000\n');
	return dir;
}

function record(body, more = {}) {
	return {
		step: 'one',
		request: { method: 'GET', path: '/keys' },
		status: 200,
		headers: { 'content-type': 'application/json' },
		setCookie: [],
		volatile: [],
		body,
		...more,
	};
}

test('two runs with other keys give the same recording', () => {
	const of = (seed) => {
		const values = runValues(logins(seed), RUN);
		const body = JSON.stringify({ id: `KEYID${seed}`, by: `ctr${RUN}` });
		return recording({ app: 'php', origin: 'https://h:1', records: [record(body)] }, values, {});
	};
	assert.deepEqual(of('AAAAAA'), of('BBBBBB'));
	assert.equal(of('AAAAAA').answers[0].body, '{"id":"{key pool/bob.write.1}","by":"ctr{run}"}');
});

test('a secret is replaced in every form an answer writes it', () => {
	const values = runValues(logins('AAAAAA'), RUN);
	const secret = 'SECRET/AAAAAA+x';
	const text = `${secret} ${encodeURIComponent(secret)} word-of-AAAAAA`;
	const steady = placeholders(text, values);
	assert.equal(
		steady,
		'{secret of key pool/bob.write.1} {secret of key pool/bob.write.1} {pass bob}',
	);
	assert.deepEqual(leaks(steady, values), []);
});

test('a secret that is left is found and named without its value', () => {
	const values = runValues(logins('AAAAAA'), RUN);
	const found = leaks('x word-of-AAAAAA $6$abcdefgh$0123456789abcdef01', values);
	assert.deepEqual(found, ['pass bob', 'a password hash']);
	assert.deepEqual(leaks('-----BEGIN RSA PRIVATE KEY-----', values), ['a private key']);
});

test('an answer that is never stable is compared by its keys and types', () => {
	const of = (body) => answer({ app: 'php', origin: 'https://h:1' }, record(body, { shape: true }));
	const load = (value, rows) => JSON.stringify({ load: value, up: true, rows });
	assert.deepEqual(of(load(0.5, [{ n: 1 }])), of(load(1.25, [{ n: 2 }, { n: 3 }])));
	assert.notDeepEqual(of(load(0.5, [])), of(load('0.5', [])));
	assert.notEqual(shapeOf('{"a":1}'), shapeOf('{"b":1}'));
	assert.notEqual(shapeOf('[{"a":1}]'), shapeOf('[{"a":1},{"a":null}]'));
});

test('no recording of the repository holds a secret by its form', () => {
	const dir = new URL('./recorded/', import.meta.url);
	const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
	for (const name of files) {
		assert.deepEqual(leaks(readFileSync(new URL(name, dir), 'utf8'), []), [], name);
	}
});
