// Writes lib/locale/arcpanel.pot, the messages that Crowdin translates
// (docs/features/specs/2026-12-29-001-e55-php-removed-design.md §3.4). The
// panel's strings come from arcpanel-rust at the commit of src/rust.json
// (RUST_SRC_DIR names that repository, ../arcpanel-rust without it; its working
// tree is not read), the island strings from panel/ and the descriptions from
// two list commands. Run through lib/locale/arc-scan-i18n.sh.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const at = process.argv.indexOf('--root');
const root =
	at > 0 ? path.resolve(process.argv[at + 1]) : fileURLToPath(new URL('../', import.meta.url));
const source = path.resolve(process.env.RUST_SRC_DIR || path.join(root, '../arcpanel-rust'));
const potFile = path.join(root, 'lib/locale/arcpanel.pot');

// Rust comments, raw strings, characters and strings
const RUST_TOKEN =
	/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\bb?r(#*)"([\s\S]*?)"\1|'(?:\\[^']+|[^\\'])'|"((?:[^"\\]|\\[\s\S])*)"/g;
// What stands before the literal of a translator call: tr.get(, lang.choice(,
// page.t(, t(lang, and tr(
const CALL =
	/(\b(tr|lang|lang_strings|ar)(\(\))?\s*\.\s*(get|with|choice)\(\s*|\.t\(\s*|\bt\(\s*(&?[\w.]+(\(\))?\s*,\s*)?|\btr\(\s*(&?[\w.]+\s*,\s*)?)$/;
// Lists of messages that a page translates one by one; a list of pairs holds
// (key, message)
const LIST =
	/const (?:[A-Z_]*(?:STRINGS|LABELS)|SCRIPT_KEYS|NAMED_STEPS)\s*:\s*\[([^;\]]*);[^\]]*\]\s*=\s*\[([\s\S]*?)\n?\];/g;

const unquote = (text) =>
	text.replace(/\\\n\s*/g, '').replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c);

function literals(text) {
	const found = [];
	for (const match of text.matchAll(RUST_TOKEN)) {
		if (match[2] !== undefined) found.push({ value: match[2], index: match.index });
		else if (match[3] !== undefined) {
			found.push({ value: unquote(match[3]), index: match.index });
		}
	}
	return found;
}

// The Rust sources and templates of the pinned commit, without tests
function rustFiles() {
	const { commit } = JSON.parse(readFileSync(path.join(root, 'src/rust.json'), 'utf8'));
	const git = (args, input) =>
		execFileSync('git', ['-C', source, ...args], { input, maxBuffer: 256 * 1024 * 1024 });
	const names = git(['ls-tree', '-r', '--name-only', commit, 'crates'])
		.toString()
		.split('\n')
		.filter(
			(name) =>
				/\.(rs|html)$/.test(name) &&
				!/\/(tests|examples|benches|testing)(\/|\.rs$)|testkit/.test(name),
		);
	const out = git(['cat-file', '--batch'], names.map((name) => `${commit}:${name}\n`).join(''));
	let offset = 0;
	return names.map((name) => {
		const end = out.indexOf(10, offset);
		const size = Number(out.subarray(offset, end).toString().split(' ')[2]);
		let text = out.subarray(end + 1, end + 1 + size).toString();
		offset = end + 1 + size + 1;
		text = text.replaceAll('\r', '');
		const tests = text.search(/#\[cfg\(test\)\]\nmod tests \{/);
		return { name, text: tests < 0 ? text : text.slice(0, tests) };
	});
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
// A message with every placeholder alike: %s, %d, %1$s of the catalogue and
// {}, {name} of format!
const shape = (text) => text.replace(/%(\d+\$)?[sd]/g, '\u0001');
const formatShape = (text) =>
	text.replace(/\{\{|\}\}|\{[^{}]*\}/g, (part) =>
		part === '{{' ? '{' : part === '}}' ? '}' : '\u0001',
	);

// Messages the sources use (id -> reference), and every literal they write
const used = new Map();
const written = new Map();
const formats = new Map();
const use = (id, reference) => {
	if (id !== '' && !used.has(id)) used.set(id, reference);
};

for (const { name, text } of rustFiles()) {
	const reference = (index) => `arcpanel-rust/${name}:${lineOf(text, index)}`;
	let found = [];
	if (name.endsWith('.rs')) {
		found = literals(text);
		for (const list of text.matchAll(LIST)) {
			const items = literals(list[2]);
			const pairs = list[1].includes('(');
			items.forEach((item, i) => {
				if (!pairs || i % 2 === 1) use(item.value, reference(list.index));
			});
		}
	} else {
		for (const code of text.matchAll(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g)) {
			for (const match of code[0].matchAll(/"((?:[^"\\]|\\[\s\S])*)"/g)) {
				found.push({ value: unquote(match[1]), index: code.index + match.index });
			}
		}
	}
	for (const { value, index } of found) {
		const before = text.slice(Math.max(0, index - 80), index);
		if (CALL.test(before)) use(value, reference(index));
		if (!written.has(value)) written.set(value, reference(index));
		if (value.includes('{') && !formats.has(formatShape(value))) {
			formats.set(formatShape(value), reference(index));
		}
	}
}

// The islands of panel/ translate with t('…') the strings their page passes
const scripts = path.join(root, 'panel/resources/js');
for (const entry of readdirSync(scripts, { recursive: true, withFileTypes: true })) {
	if (!entry.isFile()) continue;
	const file = path.join(entry.parentPath, entry.name);
	const text = readFileSync(file, 'utf8').replaceAll('\r', '');
	const relative = path.relative(root, file).replaceAll('\\', '/');
	for (const match of text.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) {
		const value = unquote(match[1] ?? match[2]);
		const reference = `${relative}:${lineOf(text, match.index)}`;
		if (/\bt\(\s*$/.test(text.slice(Math.max(0, match.index - 40), match.index))) {
			use(value, reference);
		}
		if (!written.has(value)) written.set(value, reference);
	}
}

// Descriptions that the pages of the updates and the services translate
for (const [command, key] of [
	['bin/v-list-sys-arcpanel-updates', 'DESCR'],
	['bin/v-list-sys-services', 'SYSTEM'],
]) {
	const file = path.join(root, command);
	if (!existsSync(file)) continue;
	readFileSync(file, 'utf8')
		.split('\n')
		.forEach((line, i) => {
			const match = line.match(new RegExp(`data=".+ ${key}='([^']+)'`));
			if (match) use(match[1], `${command}:${i + 1}`);
		});
}

const quote = (id) => {
	const escaped = id.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\t/g, '\\t');
	if (!escaped.includes('\n')) return `msgid "${escaped}"`;
	const lines = escaped.split('\n');
	return ['msgid ""']
		.concat(lines.map((line, i) => `"${line}${i < lines.length - 1 ? '\\n' : ''}"`))
		.filter((line) => line !== '""')
		.join('\n');
};

const raw = readFileSync(potFile, 'utf8');
const [header, ...blocks] = raw.replaceAll('\r', '').trimEnd().split('\n\n');
const entries = [];
const done = new Set();
for (const block of blocks) {
	const lines = block.split('\n');
	const start = lines.findIndex((line) => line.startsWith('msgid '));
	if (start < 0) continue;
	let id = '';
	for (let i = start; i < lines.length && !lines[i].startsWith('msgstr'); i++) {
		const match = lines[i].match(/"(.*)"$/);
		if (match && !lines[i].startsWith('msgid_plural')) id += unquote(match[1]);
	}
	const reference =
		used.get(id) ?? written.get(id) ?? (shape(id) === id ? undefined : formats.get(shape(id)));
	if (reference === undefined || done.has(id)) continue;
	done.add(id);
	const rest = lines.filter((line) => !line.startsWith('#:'));
	const comments = rest.filter((line) => line.startsWith('#'));
	const message = rest.filter((line) => !line.startsWith('#'));
	entries.push([`#: ${reference}`, ...comments, ...message].join('\n'));
}
const added = [...used]
	.filter(([id]) => !done.has(id))
	.sort(([a, x], [b, y]) => (x === y ? (a < b ? -1 : 1) : x < y ? -1 : 1));
for (const [id, reference] of added) {
	entries.push(`#: ${reference}\n${quote(id)}\nmsgstr ""`);
}

let text = `${[header, ...entries].join('\n\n')}\n`;
// A new date alone is no change
if (text !== raw.replaceAll('\r', '')) {
	const date = new Date().toISOString().slice(0, 16).replace('T', ' ');
	text = text.replace(/("POT-Creation-Date: )[^\\]*/, `$1${date}+0000`);
	writeFileSync(potFile, raw.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text);
}
console.log(`${entries.length} messages, ${added.length} new`);
