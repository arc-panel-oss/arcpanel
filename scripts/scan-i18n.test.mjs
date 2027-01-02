// The scanner of lib/locale/arcpanel.pot (docs/features/specs/2026-12-29-001-e55-php-removed-design.md §3.4).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';

const script = fileURLToPath(new URL('./scan-i18n.js', import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), 'arc-i18n-'));
const root = path.join(dir, 'arcpanel');
const rust = path.join(dir, 'arcpanel-rust');
let pot = '';

function put(base, name, text) {
	mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
	writeFileSync(path.join(base, name), text);
}

const git = (...args) => execFileSync('git', ['-C', rust, ...args], { encoding: 'utf8' }).trim();

const previous = [
	'msgid ""',
	'msgstr ""',
	'"POT-Creation-Date: 2026-01-01 00:00+0000\\n"',
	'',
	'#: ../../web-app/app/A.php:1',
	'msgid "Delete user %s"',
	'msgstr ""',
	'',
	'#: ../../web-app/app/B.php:1',
	'msgid "Kept by a plain literal"',
	'msgstr ""',
	'',
	'#: ../../web-app/app/C.php:1',
	'msgid "Gone for good"',
	'msgstr ""',
	'',
].join('\n');

beforeAll(() => {
	put(
		rust,
		'crates/pages/src/page.rs',
		`// tr.get("In a comment")
fn page(lang: &Lang) {
    lang.get("Called \\"here\\"");
    lang.choice(":count file|:count files", 2);
    let title = format!("Delete user {}", name);
    let other = "Kept by a plain literal";
}
const LABELS: [(&str, &str); 1] = [
    ("field_key", "Field label"),
];
pub(super) const STRINGS: [&str; 1] = [
    "Island string",
];
#[cfg(test)]
mod tests {
    fn t() { lang.get("Only in a test"); }
}
`,
	);
	put(rust, 'crates/pages/templates/a.html', '<p>{{ tr.get("In a template") }}</p> "Plain HTML"');
	git('init', '-q');
	git('add', '.');
	git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x');
	put(root, 'src/rust.json', JSON.stringify({ commit: git('rev-parse', 'HEAD') }));
	put(root, 'lib/locale/arcpanel.pot', previous);
	put(root, 'panel/resources/js/a.vue', "<script setup>t('From an island');</script>");
	put(root, 'bin/v-list-sys-arcpanel-updates', 'data="$data NAME=x DESCR=\'Panel files\'"\n');
	put(root, 'bin/v-list-sys-services', 'data="$data NAME=x SYSTEM=\'web server\'"\n');
	execFileSync(process.execPath, [script, '--root', root], {
		env: { ...process.env, RUST_SRC_DIR: rust },
	});
	pot = readFileSync(path.join(root, 'lib/locale/arcpanel.pot'), 'utf8');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('takes translator calls, label lists, islands and command descriptions', () => {
	for (const id of [
		'Called \\"here\\"',
		':count file|:count files',
		'In a template',
		'Field label',
		'Island string',
		'From an island',
		'Panel files',
		'web server',
	]) {
		expect(pot).toContain(`msgid "${id}"`);
	}
});

test('keeps a previous message that is still written, and drops the others', () => {
	expect(pot).toContain('msgid "Delete user %s"');
	expect(pot).toContain('msgid "Kept by a plain literal"');
	expect(pot).not.toContain('Gone for good');
	expect(pot).not.toContain('web-app');
});

test('ignores comments, test modules, keys and plain HTML', () => {
	for (const id of ['In a comment', 'Only in a test', 'field_key', 'Plain HTML']) {
		expect(pot).not.toContain(`msgid "${id}"`);
	}
});
