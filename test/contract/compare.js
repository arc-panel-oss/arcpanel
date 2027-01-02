// Compares the records of the PHP run and the Rust run (E49 spec §7): per exchange the status,
// the headers clients read, the Set-Cookie attributes and the body, after normalizing the
// origin, CSRF tokens, request ids and the values each test lists as volatile. JSON and plain
// text are compared byte for byte, HTML as a normalized DOM (E50 spec D13).
//
// With CONTRACT_RECORDED, the folder of the recordings, one run (CONTRACT_REPLAY, its folder in
// CONTRACT_OUT) is compared with the recorded answers of the last PHP panel (E55 spec §8).
//
// Usage: CONTRACT_OUT=<folder> node --test test/contract/compare.js
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { csrfToken } from './lib/csrf.js';
import { normalize } from './lib/dom.js';
import {
	moments,
	placeholders,
	readRecording,
	runValues,
	serverValues,
	shapeOf,
	writtenValues,
} from './lib/recording.js';

const OUT = process.env.CONTRACT_OUT;
const RECORDED = process.env.CONTRACT_RECORDED;

/** Headers compared by value. */
const COMPARED = new Set([
	'allow',
	'expires',
	'pragma',
	'arcpanel-version',
	'cache-control',
	'content-disposition',
	'content-location',
	'content-type',
	'link',
	'location',
	'retry-after',
	'x-ratelimit-limit',
	'x-ratelimit-remaining',
	'x-ratelimit-reset',
]);
/** The rule of the Rust session cookie (E49 spec §4.2): Secure, HttpOnly, SameSite=Strict. */
export function sessionCookieRule(record, app) {
	if (app !== 'rust') {
		return '';
	}
	for (const line of record.setCookie.filter((l) => l.startsWith(`${SESSION_COOKIE}=`))) {
		const attributes = line
			.toLowerCase()
			.split(';')
			.map((part) => part.trim());
		for (const required of ['secure', 'httponly', 'samesite=strict']) {
			if (!attributes.includes(required)) {
				return `${SESSION_COOKIE} lacks ${required}`;
			}
		}
	}
	return '';
}

/** Both apps showed the same values once (E52 spec §5.2); the record holds their names only. */
export function onceRule(rust, php) {
	const [got, want] = [rust, php].map((record) => (record.once ?? []).join(', '));
	return got === want ? '' : `shown once: ${got || 'nothing'}, expected ${want || 'nothing'}`;
}

/** Headers compared by presence: their values differ by nature. */
const PRESENT = new Set(['x-request-id']);

const ORIGIN = '{origin}';

/**
 * The session cookies, a difference of the E49 spec (§4.2, D3): PHP keeps the Laravel session
 * (`arcpanel_session`, SameSite=Lax) and the legacy session that carries the sign-in
 * (`ARCPANELSID`, SameSite=Strict); Rust keeps one store with one cookie, `arcpanel_session`,
 * always SameSite=Strict. The legacy cookie is left out and the SameSite attribute of
 * `arcpanel_session` is checked on its own (`sessionCookieRule`).
 */
const LEGACY_SESSION_COOKIE = 'ARCPANELSID';
const SESSION_COOKIE = 'arcpanel_session';
/**
 * The two routes of the webmail clients (E50 spec §8.5): PHP's web group gives them a session
 * cookie they never use, Rust starts no session for them. The PHP cookies are left out, so any
 * cookie of the Rust answer is a difference.
 */
const WEBMAIL_ROUTE = /^\/(reset|sso)\/mail\/?(\?|$)/;

export function prepare(file, record) {
	// The origin as written, and as JSON writes it with escaped slashes (PHP's json_encode).
	// JSON in a string of JavaScript in an attribute (Laravel's Js::from) escapes them again.
	const origins = ['/', '\\/', '\\\\\\/'].map((slash) => file.origin.replaceAll('/', slash));
	const replacements = origins.map((origin) => [origin, ORIGIN]);
	const token = csrfToken(record.body);
	if (token) {
		replacements.push([token, '{csrf}']);
	}
	const requestId = record.headers['x-request-id'];
	if (requestId) {
		replacements.push([requestId, '{request-id}']);
	}
	const clean = (value) =>
		replacements.reduce((text, [from, to]) => text.split(from).join(to), value);
	const steady = (value) =>
		record.volatile.reduce(
			(text, [source, flags, replacement]) => text.replace(new RegExp(source, flags), replacement),
			clean(value),
		);
	let body = steady(record.body);
	if (kind(record.headers['content-type'] ?? '') === 'html') {
		// Each render gives cards a fresh id. Keep the link from aria-labelledby to its heading.
		const ids = new Map();
		body = body.replace(/\bcard-[A-Za-z0-9]{8}\b/g, (id) => {
			if (!ids.has(id)) ids.set(id, ids.size + 1);
			return `card-{id-${ids.get(id)}}`;
		});
	}
	const headers = {};
	for (const [name, value] of Object.entries(record.headers)) {
		if (record.volatileHeaders?.includes(name)) {
			headers[name] = '{present}';
			continue;
		}
		if (COMPARED.has(name) || name.startsWith('x-pagination') || name.startsWith('x-total')) {
			// A redirect names the id of the job or object the step made
			headers[name] = name === 'location' ? steady(value) : clean(value);
		} else if (PRESENT.has(name)) {
			headers[name] = '{present}';
		}
	}
	return {
		status: record.status,
		headers,
		cookies: record.setCookie
			.filter((line) => !line.startsWith(`${LEGACY_SESSION_COOKIE}=`))
			.filter((line) => !(file.app === 'php' && WEBMAIL_ROUTE.test(record.request.path)))
			.map((line) => cookieShape(line, line.startsWith(`${SESSION_COOKIE}=`)))
			.sort(),
		type: kind(record.headers['content-type'] ?? ''),
		body,
	};
}

/** A Set-Cookie line without its value, the moment of its expiry and the seconds of its lifetime. */
export function cookieShape(line, withoutSameSite = false) {
	const [pair, ...attributes] = line.split(';').map((part) => part.trim());
	const name = pair.slice(0, pair.indexOf('='));
	const value = pair.slice(pair.indexOf('=') + 1);
	const shaped = attributes
		.filter((attribute) => attribute !== '')
		.filter((attribute) => !(withoutSameSite && /^samesite=/i.test(attribute)))
		.map((attribute) => {
			const [key, ...rest] = attribute.split('=');
			const lower = key.toLowerCase();
			if (lower === 'expires') {
				return 'expires';
			}
			// PHP derives max-age from the expiry and the clock, so a second may tick between
			// them (7199 for 7200): lifetimes are compared to the minute.
			if (lower === 'max-age' && /^\d+$/.test(rest.join('='))) {
				return `max-age=${Math.round(Number(rest.join('=')) / 60) * 60}`;
			}
			return [lower, ...rest].join('=');
		})
		.sort();
	return [`${name}=${value === '' || value === 'deleted' ? value : '{value}'}`, ...shaped].join(
		'; ',
	);
}

function kind(contentType) {
	if (contentType.startsWith('text/html')) {
		return 'html';
	}
	return contentType.includes('json') ? 'json' : 'bytes';
}

function load(app) {
	const dir = join(OUT, app);
	if (!existsSync(dir)) {
		return new Map();
	}
	const suites = new Map();
	for (const name of readdirSync(dir).filter((file) => file.endsWith('.json'))) {
		suites.set(name.replace(/\.json$/, ''), JSON.parse(readFileSync(join(dir, name), 'utf8')));
	}
	return suites;
}

/**
 * What is compared of one exchange: `prepare` with the HTML as its normalized DOM and, for an
 * answer marked `shape`, the keys and types of its JSON. `steady` writes the values of the run in
 * a recording as placeholders.
 */
export function answer(file, record, steady = (text) => text) {
	const { status, headers, cookies, type, body } = prepare(file, record);
	let compared = type === 'html' ? normalize(body) : body;
	if (record.shape && type === 'json') {
		compared = shapeOf(body);
	}
	return {
		status,
		headers: Object.fromEntries(Object.entries(headers).map(([n, v]) => [n, steady(v)])),
		cookies: cookies.map(steady),
		once: record.once ?? [],
		type,
		...(record.shape && { shape: true }),
		body: steady(compared),
	};
}

/** An archive holds times, random salts and compressed files: its recording names the entries. */
function recordable(record) {
	return record.entries
		? { ...record, body: `${record.entries.join('\n')}\n`, volatile: [] }
		: record;
}

/**
 * The recording of one suite: the answers of `file`, where they come from, and the kinds of values
 * that the suite says to differ between servers and moments.
 * @param {object} file
 * @param {Array} values of `runValues`
 * @param {object} source
 * @param {object} [run] `server` of `serverValues` and `written` of `writtenValues`
 */
export function recording(file, values, source, run = {}) {
	const moment = moments({ differs: [], since: file.seeded ?? 0, ...file.moments, ...run });
	const { differs = [] } = file.moments ?? {};
	return {
		source,
		differs,
		answers: file.records.map((record) => {
			const steady = (text) => moment(placeholders(text, values), record.at ?? 0);
			return {
				step: steady(record.step),
				request: `${record.request.method} ${steady(record.request.path)}`,
				...answer(file, recordable(record), steady),
			};
		}),
	};
}

function assertSame(got, want) {
	assert.equal(got.status, want.status, 'status');
	assert.deepEqual(got.headers, want.headers, 'headers');
	assert.deepEqual(got.cookies, want.cookies, 'Set-Cookie');
	assert.equal(onceRule(got, want), '', 'values shown once');
	assert.equal(got.type, want.type, 'kind of body');
	assert.equal(got.body, want.body, want.type === 'html' ? 'normalized DOM' : 'body');
}

/**
 * Compares the answers `got` of the run `file` of a suite with `answers`: those of the PHP run, or
 * a recording.
 * @param {object} t the test of the suite
 * @param {object} file
 * @param {object[]} got each with its `step`
 * @param {object[]} answers
 */
async function compareSuite(t, file, got, answers) {
	assert.deepEqual(
		got.map((a) => a.step),
		answers.map((a) => a.step),
		'both runs made the same exchanges',
	);
	for (const [index, want] of answers.entries()) {
		await t.test(want.step, () => {
			assert.equal(sessionCookieRule(file.records[index], file.app), '', 'the Rust session cookie');
			assertSame(got[index], want);
		});
	}
}

if (OUT && RECORDED) {
	// Replay: one run against the recorded answers of the last PHP panel.
	const values = runValues(process.env.CONTRACT_LOGINS, process.env.CONTRACT_RUN);
	const runs = load(process.env.CONTRACT_REPLAY);
	test('the run recorded something', () => assert.ok(runs.size > 0, `no records in ${OUT}`));
	for (const [suite, file] of runs) {
		test(suite, async (t) => {
			const path = join(RECORDED, `${suite}.json`);
			assert.ok(existsSync(path), `no recording of ${suite}: run.sh --record ${suite}`);
			const written = writtenValues(join(import.meta.dirname, `${suite}.contract.js`));
			const got = recording(
				file,
				values,
				{},
				{ server: serverValues(process.env.CONTRACT_LOGINS), written },
			);
			const want = readRecording(RECORDED, suite);
			assert.deepEqual(got.differs, want.differs, 'the suite names the same kinds of values');
			await compareSuite(t, file, got.answers, want.answers);
		});
	}
} else if (OUT) {
	const php = load('php');
	const rust = load('rust');
	test('both runs recorded the same suites', () => {
		assert.ok(php.size > 0, `no PHP records in ${OUT}/php`);
		assert.deepEqual([...rust.keys()].sort(), [...php.keys()].sort());
	});
	for (const [suite, phpFile] of php) {
		const rustFile = rust.get(suite);
		if (!rustFile) {
			continue;
		}
		test(suite, async (t) => {
			const [want, got] = [phpFile, rustFile].map((file) =>
				file.records.map((record) => ({ step: record.step, ...answer(file, record) })),
			);
			await compareSuite(t, rustFile, got, want);
		});
	}
}
