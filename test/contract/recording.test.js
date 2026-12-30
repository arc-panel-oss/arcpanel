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
import {
	KINDS,
	leaks,
	moments,
	placeholders,
	readRecording,
	runValues,
	shapeOf,
	tarEntries,
	writeRecordings,
} from './lib/recording.js';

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
	const pem = (inner) => `-----BEGIN RSA PRIVATE KEY-----${inner}-----END RSA PRIVATE KEY-----`;
	for (const inner of [
		'\nMIIEpAIBAAKCAQEAx\n',
		'\\nMIIEpAIBAAKCAQEAx\\n',
		'\nProc-Type: 4,ENCRYPTED\n',
	]) {
		assert.deepEqual(leaks(pem(inner), values), ['a private key']);
	}
	// The example of a form
	assert.deepEqual(leaks(pem('&#10;...&#10;'), values), []);
});

test('an answer that is never stable is compared by its keys and types', () => {
	const of = (body) => answer({ app: 'php', origin: 'https://h:1' }, record(body, { shape: true }));
	const load = (value, rows) => JSON.stringify({ load: value, up: true, rows });
	assert.deepEqual(of(load(0.5, [{ n: 1 }])), of(load(1.25, [{ n: 2 }, { n: 3 }])));
	assert.notDeepEqual(of(load(0.5, [])), of(load('0.5', [])));
	assert.notEqual(shapeOf('{"a":1}'), shapeOf('{"b":1}'));
	assert.notEqual(shapeOf('[{"a":1}]'), shapeOf('[{"a":1},{"a":null}]'));
});

test('days, times and ids of the server are the same in every run', () => {
	const at = (text) => new Date(text).getTime();
	const of = (body, seeded, now, written) =>
		moments({ differs: KINDS, since: at(seeded), written })(body, at(now));
	const page = (day, clock, id, next, end) =>
		`bob.${day}_${clock.replaceAll(':', '-')}.tar ${day} ${clock} at ${clock} job ${id} next ${next} 05:10:00 until ${end} ${clock}`;
	const one = page('2026-12-30', '00:43:15', '17985661995947', '2026-12-30', '2026-12-31');
	const two = page('2027-02-28', '22:10:02', '18037661995947', '2027-03-01', '2027-03-01');
	const steady =
		'bob.{day}_{time of a file}.tar {day} {time} at {time} job {id 1} next {next} 05:10:00 until {day+1} {time}';
	assert.equal(of(one, '2026-12-30T00:40:00', '2026-12-30T01:00:00'), steady);
	assert.equal(of(two, '2027-02-28T22:00:00', '2027-02-28T23:00:00'), steady);
	// Written by the test, or no moment of the run
	const kept = '2027-01-01 00:50:00 2026-12-17 2036-01-01 12026-12-30 2026-13-45 23:59:59';
	const written = new Set(['2027-01-01', '2027-01-01 00:50:00']);
	assert.equal(of(kept, '2026-12-30T00:40:00', '2026-12-30T01:00:00', written), kept);
});

test('the same id has the same number in all answers of a suite', () => {
	const moment = moments({ differs: KINDS });
	assert.equal(moment('17985661995947 17985661995948', 0), '{id 1} {id 2}');
	assert.equal(moment('17985661995948', 0), '{id 2}');
});

test('months and times in words are those of the run', () => {
	const at = new Date('2026-12-30T21:00:00').getTime();
	const since = new Date('2026-12-30T20:00:00').getTime();
	const of = (text) => moments({ differs: ['month', 'time'], since })(text, at);
	assert.equal(of('2026-12 Dec 2026 2026-11 Nov 2026'), '{month} {month} 2026-11 Nov 2026');
	const [began, ends] = [at - 60_000, at - 60_000 + 30 * 86_400_000].map((moment) =>
		new Date(moment).toISOString().replace('.000Z', 'Z'),
	);
	assert.equal(of(`${began} ${ends}`), '{day}T{time}Z {day+30}T{time}Z');
	assert.equal(of('2026-10-17T08:00:00Z'), '2026-10-17T08:00:00Z');
	assert.equal(of('on Wed Dec 30 20:42:04 2026)'), 'on {time})');
	assert.equal(of('Dec 31, 02:00 and Jan 2, 02:00'), '{next}, 02:00 and Jan 2, 02:00');
	assert.equal(of('Fri Jan  2 09:42:04 2026'), 'Fri Jan  2 09:42:04 2026');
});

test('a suite may count its days in UTC', () => {
	const now = Date.parse('2026-12-30T23:30:00Z');
	const of = (more) => moments({ differs: ['day'], ...more })('2026-12-30', now);
	assert.equal(of({ utc: true }), '{day}');
	const [local] = [new Date(now).getDate()];
	assert.equal(of({}), local === 30 ? '{day}' : '{day-1}');
});

test('only the kinds of values that a suite names are replaced', () => {
	const text = '2026-12-30 00:43:15 17985661995947 192.0.2.7';
	const now = new Date('2026-12-30T01:00:00').getTime();
	const of = (...differs) => moments({ differs, server: { 'server ip': '192.0.2.7' } })(text, now);
	assert.equal(of(), text);
	assert.equal(of('day'), text.replace('2026-12-30', '{day}'));
	assert.equal(of('server'), text.replace('192.0.2.7', '{server ip}'));
	assert.equal(of(...KINDS), '{day} {time} {id 1} {server ip}');
	assert.throws(() => of('everything'), /no kind of value everything/);
});

test('an archive is recorded by the names of its entries', () => {
	const entry = (name, content, type = '0') => {
		const bytes = Buffer.alloc(512 * (1 + Math.ceil(content.length / 512)));
		bytes.write(name, 0);
		bytes.write(content.length.toString(8).padStart(11, '0'), 124);
		bytes.write(type, 156);
		bytes.write('ustar', 257);
		bytes.write(content, 512);
		return bytes;
	};
	const long = `${'long/'.repeat(30)}name`;
	const entries = [entry('web/b.tar', 'x'.repeat(600)), entry('././@LongLink', long, 'L')];
	const tar = Buffer.concat([...entries, entry('long/', ''), entry('a', '1'), Buffer.alloc(1024)]);
	assert.deepEqual(tarEntries(tar), ['a', long, 'web/b.tar']);
	assert.throws(() => tarEntries(Buffer.from('x'.repeat(600))), /tar archive/);

	const of = (time) => {
		const bytes = { body: `tar of ${time}`, entries: ['a', 'b'], headers: {} };
		const file = { app: 'php', origin: 'https://h:1', records: [record('', bytes)] };
		return recording(file, [], {}).answers[0];
	};
	assert.equal(of('noon').body, 'a\nb\n');
	assert.deepEqual(of('noon'), of('midnight'));
	// Two apps answer with the same bytes
	const app = { app: 'php', origin: 'https://h:1' };
	assert.equal(answer(app, record('tar', { entries: ['a'], headers: {} })).body, 'tar');
});

test('pages keep their common elements once and read back whole', () => {
	const dir = mkdtempSync(join(tmpdir(), 'recorded-'));
	const nav = ['<nav>', ...Array.from({ length: 20 }, (_, n) => `  <a href="/${n}">`), '</nav>'];
	const page = (text) =>
		['<main>', ...nav.map((l) => `  ${l}`), `  ${text}`, '', '      odd', '</main>'].join('\n');
	const suite = (...texts) => ({
		source: {},
		answers: texts.map((text) => ({ step: text, type: 'html', body: page(text) })),
	});
	writeRecordings(
		dir,
		new Map([
			['one', suite('a', 'b')],
			['two', suite('c')],
		]),
	);
	assert.deepEqual(readRecording(dir, 'one').answers, suite('a', 'b').answers);
	const count = (text) =>
		readdirSync(dir).reduce(
			(sum, name) => sum + readFileSync(join(dir, name), 'utf8').split(text).length - 1,
			0,
		);
	assert.equal(count('/19'), 1);
	// An element that only one page has stays in the page
	const table = ['<table>', ...Array.from({ length: 20 }, (_, n) => `  <tr id="${n}">`)].join('\n');
	const alone = { source: {}, answers: [{ step: 't', type: 'html', body: table }] };
	writeRecordings(dir, new Map([['three', alone]]));
	assert.ok(readFileSync(join(dir, 'three.json'), 'utf8').includes('<table>'));
	assert.equal(count('/19'), 1);
	// A suite written again drops the parts only it had
	const other = { source: {}, answers: [{ step: 'd', type: 'html', body: 'd' }] };
	writeRecordings(
		dir,
		new Map([
			['one', other],
			['two', other],
		]),
	);
	assert.equal(count('/19'), 0);
	assert.deepEqual(readRecording(dir, 'two').answers, other.answers);
});

test('no recording of the repository holds a secret by its form', () => {
	const dir = new URL('./recorded/', import.meta.url);
	const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')) : [];
	for (const name of files) {
		assert.deepEqual(leaks(readFileSync(new URL(name, dir), 'utf8'), []), [], name);
	}
});
