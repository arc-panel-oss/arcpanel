// The OpenAPI 3.1 document of REST API v2. arcpanel-rust writes it from its
// handlers (`cargo xtask openapi`); this repository ships it as it is at the
// commit of src/rust.json (docs/features/specs/2026-12-29-001-e55-php-removed-design.md
// D11). Writes docs/api/v2/openapi.json; with --check, writes nothing and exits
// non-zero when that file differs. RUST_SRC_DIR names the repository of
// arcpanel-rust, ../arcpanel-rust without it; its working tree is not read.
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outputFile = path.join(root, 'docs/api/v2/openapi.json');
const source = path.resolve(process.env.RUST_SRC_DIR || path.join(root, '../arcpanel-rust'));
const documentFile = 'contracts/openapi/v2.json';

function fail(message) {
	console.error(message);
	process.exit(1);
}

const { commit } = JSON.parse(await fs.readFile(path.join(root, 'src/rust.json'), 'utf8'));
if (!/^[0-9a-f]{40}$/.test(commit)) {
	fail('src/rust.json: commit is not a full commit hash');
}

let document;
try {
	document = execFileSync('git', ['-C', source, 'show', `${commit}:${documentFile}`], {
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024,
		stdio: ['ignore', 'pipe', 'pipe'],
	});
} catch (error) {
	const reason = String(error.stderr || error.message).trim();
	fail(
		`Cannot read ${documentFile} of arcpanel-rust at ${commit} in ${source}: ${reason}\n` +
			'Fetch that commit, or name a repository that has it in RUST_SRC_DIR.',
	);
}

if (process.argv.includes('--check')) {
	// A checkout on Windows may hold the file with CRLF line ends
	const current = await fs.readFile(outputFile, 'utf8').catch(() => '');
	if (current.replaceAll('\r\n', '\n') !== document) {
		fail(
			`docs/api/v2/openapi.json differs from arcpanel-rust at ${commit}: run \`npm run docs:api:v2\``,
		);
	}
} else {
	await fs.writeFile(outputFile, document);
}
