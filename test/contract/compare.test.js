// The rules of the comparison the page suites add (E52 spec §7.2).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cookieShape, onceRule, prepare, sessionCookieRule } from './compare.js';

test('both apps show the same values once', () => {
	assert.equal(onceRule({ once: ['secret'] }, { once: ['secret'] }), '');
	assert.equal(onceRule({}, {}), '');
	assert.match(onceRule({ once: [] }, { once: ['secret'] }), /secret/);
});

test('the rule of the Rust session cookie is for Rust records only', () => {
	const record = { setCookie: ['arcpanel_session=x; path=/; secure; httponly; samesite=lax'] };
	assert.match(sessionCookieRule(record, 'rust'), /samesite=strict/);
	assert.equal(sessionCookieRule(record, 'php'), '');
});

test('the generated ids of cards are numbered on every page', () => {
	const page = (a, b) => ({
		request: { path: '/cron' },
		headers: { 'content-type': 'text/html; charset=UTF-8' },
		setCookie: [],
		volatile: [],
		body: `<section aria-labelledby="card-${a}"><h2 id="card-${a}"></h2></section><h2 id="card-${b}">`,
	});
	const file = { origin: 'https://localhost:1' };
	assert.equal(
		prepare(file, page('aaaaaaaa', 'bbbbbbbb')).body,
		prepare(file, page('cccccccc', 'dddddddd')).body,
	);
	assert.notEqual(
		prepare(file, page('aaaaaaaa', 'bbbbbbbb')).body,
		prepare(file, page('cccccccc', 'cccccccc')).body,
	);
});

test('a cookie lifetime read one second later is the same lifetime', () => {
	const shape = (age) => cookieShape(`s=x; max-age=${age}; path=/`);
	assert.equal(shape(7199), shape(7200));
	assert.equal(shape(0), 's={value}; max-age=0; path=/');
	assert.notEqual(shape(3600), shape(7200));
});

test('a volatile header is compared by presence', () => {
	const answer = (seconds, volatileHeaders) => ({
		request: { path: '/web/domains' },
		headers: { 'retry-after': seconds, 'x-ratelimit-limit': '6' },
		setCookie: [],
		volatile: [],
		volatileHeaders,
		body: '',
	});
	const headers = (record) => prepare({ origin: 'https://localhost:1' }, record).headers;
	const names = ['retry-after'];
	assert.deepEqual(headers(answer('13', names)), headers(answer('24', names)));
	assert.notDeepEqual(headers(answer('13')), headers(answer('24')));
	const { 'retry-after': _, ...without } = answer('13', names).headers;
	assert.notDeepEqual(
		headers({ ...answer('13', names), headers: without }),
		headers(answer('13', names)),
	);
});
