// The normalized DOM of the E50 spec (D13 and §9.1): two HTML answers are equal when their
// trees are equal after the normalization rules, not when their bytes are. The same rules are
// implemented in arcpanel-rust (arcpanel-pages testing::dom); both run the shared cases of
// html-normalize-cases.json, copied from arcpanel-rust/contracts/.
import { parse, parseFragment } from 'parse5';

/** Elements whose text is kept exactly. */
const VERBATIM = new Set(['pre', 'textarea']);
/** Elements whose text is compared line by line, each line trimmed and empty lines dropped. */
const RAW_TEXT = new Set(['script', 'style']);

/**
 * The canonical form of `html`: one line per node, indented by depth. A document (it starts
 * with a doctype or `<html>`) is parsed as a document; anything else as a fragment in the
 * template context, so that rows, cells and options keep their place.
 * @param {string} html
 * @returns {string}
 */
export function normalize(html) {
	const head = html.trimStart().slice(0, 9).toLowerCase();
	const root =
		head.startsWith('<!doctype') || head.startsWith('<html') ? parse(html) : parseFragment(html);
	const out = [];
	for (const child of root.childNodes) {
		writeNode(out, child, 0, 'normal');
	}
	return out.join('');
}

/**
 * Throws when the normalized DOMs of `actual` and `expected` differ, naming the first line.
 * @param {string} name
 * @param {string} actual
 * @param {string} expected
 */
export function assertDomEqual(name, actual, expected) {
	const got = normalize(actual);
	const want = normalize(expected);
	if (got === want) {
		return;
	}
	const a = got.split('\n');
	const b = want.split('\n');
	let line = 0;
	while (line < a.length && line < b.length && a[line] === b[line]) {
		line++;
	}
	throw new Error(
		`${name}: the normalized DOM differs at line ${line + 1}\n  rust: ${a[line]}\n   php: ${b[line]}`,
	);
}

function writeNode(out, node, depth, mode) {
	const indent = '  '.repeat(depth);
	switch (node.nodeName) {
		case '#documentType':
			out.push(`${indent}<!DOCTYPE ${node.name}>\n`);
			return;
		case '#text': {
			let text;
			if (mode === 'verbatim') {
				text = node.value;
			} else if (mode === 'raw') {
				text = node.value
					.split('\n')
					.map((line) => line.trim())
					.filter((line) => line !== '')
					.join('\n');
			} else {
				text = collapse(node.value);
			}
			if (text !== '') {
				out.push(`${indent}${JSON.stringify(text)}\n`);
			}
			return;
		}
		case '#comment':
			return;
		default:
			if (node.tagName) {
				writeElement(out, node, depth, mode);
			}
	}
}

function writeElement(out, node, depth, mode) {
	const name = node.tagName;
	const attrs = node.attrs.map((attr) => {
		const key = attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name;
		return [key, key === 'class' ? collapse(attr.value) : attr.value];
	});
	attrs.sort((x, y) => compare(x[0], y[0]) || compare(x[1], y[1]));
	const rendered = attrs.map(([key, value]) => ` ${key}=${JSON.stringify(value)}`).join('');
	out.push(`${'  '.repeat(depth)}<${name}${rendered}>\n`);
	let inner = 'normal';
	if (mode === 'verbatim' || VERBATIM.has(name)) {
		inner = 'verbatim';
	} else if (RAW_TEXT.has(name)) {
		inner = 'raw';
	}
	// A <template>'s children live in its content fragment.
	const children = name === 'template' && node.content ? node.content.childNodes : node.childNodes;
	for (const child of children) {
		writeNode(out, child, depth + 1, inner);
	}
}

/** Byte order of the strings, as Rust's sort of &str. */
function compare(a, b) {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return Buffer.compare(x, y);
}

/** Every run of ASCII whitespace becomes one space, and the ends are trimmed. */
function collapse(text) {
	return text
		.split(/[\t\n\f\r ]+/)
		.filter((part) => part !== '')
		.join(' ');
}
