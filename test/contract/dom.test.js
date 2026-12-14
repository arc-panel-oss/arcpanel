// The parse5 normalizer against the shared cases of the Rust normalizer (E50 spec §9.1).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { normalize } from './lib/dom.js';

const { cases } = JSON.parse(
	readFileSync(new URL('./html-normalize-cases.json', import.meta.url), 'utf8'),
);

test('the shared cases hold', () => {
	assert.ok(cases.length >= 20, `too few cases: ${cases.length}`);
	for (const { name, a, b, equal } of cases) {
		const x = normalize(a);
		const y = normalize(b);
		assert.equal(x === y, equal, `${name}\n--- a ---\n${x}--- b ---\n${y}`);
	}
});

test('a fragment keeps table rows', () => {
	assert.equal(normalize('<tr><td>a</td></tr>'), '<tr>\n  <td>\n    "a"\n');
});

test('a document keeps its doctype', () => {
	assert.ok(
		normalize('<!DOCTYPE html><html><body>x</body></html>').startsWith('<!DOCTYPE html>\n'),
	);
});
