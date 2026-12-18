// The Files group of REST API v2 (E51 T25): listing, reading, searching, the changes with their
// conflicts and refusals, an upload in chunks, a download through nginx and the refusals of
// downloads from URLs, for the administrator, a reseller and a user. The changes stay in the
// folder `tmp/ctr-files` of `demouser` (the home folder itself is read-only), made again before each test and removed at the end.
// Follows: web-app/app/Http/Controllers/Api/V2/FileController.php,
// web-app/app/Http/Controllers/Api/V2/FileTransferController.php,
// web-app/app/Http/Controllers/Api/V2/FileFetchController.php
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const OWNER = 'demouser';
const HOME = `/home/${OWNER}`;
const DIR = 'tmp/ctr-files';
const BASE = `/api/v2/users/${OWNER}/files`;
/** Times of entries, the upload token and the size of the home folder differ between runs. */
const MOMENT = [
	[/"modified_at":"[^"]*"/g, '"modified_at":"{time}"'],
	[/"token":"[0-9a-f]+"/g, '"token":"{token}"'],
	[/\/uploads\/[0-9a-f]{16,}/g, '/uploads/{token}'],
	// The staging folder of a planned save or upload and the ticket of a planned download.
	[/uploads\\\/[0-9a-f]{32}\\\/file/g, 'uploads\\/{token}\\/file'],
	[
		/"v-add-fs-download","args":\["([^"]+)","[0-9a-f]{32}"/g,
		'"v-add-fs-download","args":["$1","{ticket}"',
	],
];

/** `tmp/ctr-files` with a text file, a sub-folder and a zip, and nothing else. */
function reset() {
	clear();
	cli('v-add-fs-directory', [OWNER, `${HOME}/${DIR}`]);
	cli('v-add-fs-directory', [OWNER, `${HOME}/${DIR}/site`]);
	cli('v-add-fs-file', [OWNER, `${HOME}/${DIR}/a.txt`]);
	cli('v-add-fs-file', [OWNER, `${HOME}/${DIR}/site/index.php`]);
	cli('v-add-fs-zip', [OWNER, `${HOME}/${DIR}/pack.zip`, `${HOME}/${DIR}/site`]);
}

/**
 * Removes `tmp/ctr-files`, after giving back the modes a test took away. The recursive change
 * runs `find` as the user, so it starts in `/`: the suite's own folder `/root` is closed to it.
 */
function clear() {
	if (!existsSync(`${HOME}/${DIR}`)) {
		return;
	}
	execFileSync(
		'/usr/local/arcpanel/bin/v-change-fs-directory-permission',
		[OWNER, `${HOME}/${DIR}`, '0755', '0644', 'yes'],
		{ cwd: '/' },
	);
	cli('v-delete-fs-directory', [OWNER, `${HOME}/${DIR}`]);
}

function headers(user, kind = 'write') {
	return {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
}

function json(client, step, method, path, auth, body) {
	return client.send(step, method, path, {
		headers: auth,
		...(body !== undefined && { body: JSON.stringify(body) }),
		volatile: MOMENT,
	});
}

beforeEach(reset);
after(clear);

test('a folder is listed and read inside the owner tree only', async () => {
	const client = new Browser();
	for (const user of ['demoadmin', 'demoreseller', OWNER]) {
		const auth = headers(user, 'read');
		await json(client, `${user}: the folder`, 'GET', `${BASE}?path=${DIR}`, auth);
		await json(client, `${user}: an entry`, 'GET', `${BASE}/info?path=${DIR}/a.txt`, auth);
	}
	const auth = headers(OWNER, 'read');
	await json(
		client,
		'a page sorted by size',
		'GET',
		`${BASE}?path=${DIR}&limit=1&offset=1&sort=size&order=desc`,
		auth,
	);
	await json(client, 'without hidden entries', 'GET', `${BASE}?path=${DIR}&hidden=false`, auth);
	for (const query of [
		'limit=1001',
		'limit=0',
		'offset=-1',
		'sort=color',
		'order=up',
		'hidden=maybe',
	]) {
		await json(client, `refused: ${query}`, 'GET', `${BASE}?${query}`, auth);
	}
	for (const path of ['../demoadmin', '/etc/passwd', `${DIR}/missing.txt`, '..']) {
		await json(
			client,
			`outside or missing: ${path}`,
			'GET',
			`${BASE}/info?path=${encodeURIComponent(path)}`,
			auth,
		);
	}
	await json(client, 'a missing folder', 'GET', `${BASE}?path=${DIR}/missing`, auth);
});

test('a text file, a folder size and a search are read', async () => {
	const client = new Browser();
	const auth = headers(OWNER, 'read');
	await json(client, 'an empty text file', 'GET', `${BASE}/content?path=${DIR}/a.txt`, auth);
	await json(client, 'a folder is not a text', 'GET', `${BASE}/content?path=${DIR}/site`, auth);
	await json(client, 'a path is required', 'GET', `${BASE}/content`, auth);
	await json(client, 'the size of a folder', 'GET', `${BASE}/size?path=${DIR}/site`, auth);
	await json(client, 'a search by name', 'GET', `${BASE}/search?path=${DIR}&q=index`, auth);
	for (const q of ['', 'a/b', 'x'.repeat(101)]) {
		await json(client, `a search refused: ${q.length}`, 'GET', `${BASE}/search?q=${q}`, auth);
	}
});

test('a text file is saved against the hash it was read with', async () => {
	const client = new Browser();
	const auth = headers(OWNER);
	const path = `${DIR}/notes.txt`;
	await json(client, 'plan a new file', 'PUT', `${BASE}/content?dry_run=1`, auth, {
		path,
		content: 'one\n',
		hash: null,
	});
	await json(client, 'save a new file', 'PUT', `${BASE}/content`, auth, {
		path,
		content: 'one\r\ntwo\n',
		hash: null,
	});
	await json(client, 'read it back', 'GET', `${BASE}/content?path=${path}`, auth);
	await json(client, 'a new file over an existing one', 'PUT', `${BASE}/content`, auth, {
		path,
		content: 'x',
		hash: null,
	});
	await json(client, 'a stale hash', 'PUT', `${BASE}/content`, auth, {
		path,
		content: 'x',
		hash: 'a'.repeat(64),
	});
	await json(client, 'a bad hash', 'PUT', `${BASE}/content`, auth, {
		path,
		content: 'x',
		hash: 'xyz',
	});
	await json(client, 'NUL bytes', 'PUT', `${BASE}/content`, auth, {
		path,
		content: 'a\u0000b',
		hash: null,
	});
	const read = headers(OWNER, 'read');
	await json(client, 'a read key cannot save', 'PUT', `${BASE}/content`, read, {
		path,
		content: 'x',
		hash: null,
	});
});

test('folders and files are made, renamed, copied and moved without overwriting', async () => {
	const client = new Browser();
	const auth = headers(OWNER);
	await json(client, 'plan a folder', 'POST', `${BASE}/directories?dry_run=1`, auth, {
		path: DIR,
		name: 'new',
	});
	await json(client, 'make a folder', 'POST', `${BASE}/directories`, auth, {
		path: DIR,
		name: 'new',
	});
	await json(client, 'a folder that exists', 'POST', `${BASE}/directories`, auth, {
		path: DIR,
		name: 'site',
	});
	for (const name of ['a/b', '..', '']) {
		await json(client, `a bad name: ${name}`, 'POST', `${BASE}/directories`, auth, {
			path: DIR,
			name,
		});
	}
	await json(client, 'make a file', 'POST', `${BASE}/touch`, auth, {
		path: `${DIR}/new`,
		name: 'b.txt',
	});
	await json(client, 'rename a file', 'POST', `${BASE}/rename`, auth, {
		path: `${DIR}/new/b.txt`,
		name: 'c.txt',
	});
	await json(client, 'rename onto a name that exists', 'POST', `${BASE}/rename`, auth, {
		path: `${DIR}/a.txt`,
		name: 'site',
	});
	const copy = { paths: [`${DIR}/a.txt`, `${DIR}/site`], destination: `${DIR}/new` };
	await json(client, 'copy', 'POST', `${BASE}/copy`, auth, copy);
	await json(client, 'copy again: conflicts', 'POST', `${BASE}/copy`, auth, copy);
	await json(client, 'copy again: skip', 'POST', `${BASE}/copy`, auth, {
		...copy,
		on_conflict: 'skip',
	});
	await json(client, 'plan a copy over', 'POST', `${BASE}/copy?dry_run=1`, auth, {
		...copy,
		on_conflict: 'overwrite',
	});
	await json(client, 'copy again: rename', 'POST', `${BASE}/copy`, auth, {
		...copy,
		on_conflict: 'rename',
	});
	await json(client, 'move', 'POST', `${BASE}/move`, auth, {
		paths: [`${DIR}/new/c.txt`],
		destination: DIR,
	});
	await json(client, 'move into itself', 'POST', `${BASE}/move`, auth, {
		paths: [`${DIR}/new`],
		destination: `${DIR}/new/site`,
	});
	await json(client, 'move without a destination', 'POST', `${BASE}/move`, auth, {
		paths: [`${DIR}/a.txt`],
	});
	await json(client, 'the folder after the changes', 'GET', `${BASE}?path=${DIR}/new`, auth);
});

test('modes, deletes, zips and extraction', async () => {
	const client = new Browser();
	const auth = headers(OWNER);
	await json(client, 'change modes', 'POST', `${BASE}/chmod`, auth, {
		paths: [`${DIR}/a.txt`, `${DIR}/site`],
		mode: '0640',
		files_mode: '0600',
		recursive: true,
	});
	await json(client, 'a bad mode', 'POST', `${BASE}/chmod`, auth, {
		paths: [`${DIR}/a.txt`],
		mode: '0644; rm',
	});
	await json(client, 'the modes after', 'GET', `${BASE}?path=${DIR}/site`, auth);
	await json(client, 'zip entries of one folder', 'POST', `${BASE}/compress`, auth, {
		paths: [`${DIR}/a.txt`, `${DIR}/site`],
		name: 'new.zip',
	});
	await json(client, 'zip onto an archive that exists', 'POST', `${BASE}/compress`, auth, {
		paths: [`${DIR}/a.txt`],
		name: 'pack.zip',
	});
	await json(client, 'zip entries of two folders', 'POST', `${BASE}/compress`, auth, {
		paths: [`${DIR}/a.txt`, `${DIR}/site/index.php`],
		name: 'x.zip',
	});
	await json(client, 'zip without .zip', 'POST', `${BASE}/compress`, auth, {
		paths: [`${DIR}/a.txt`],
		name: 'x.tar',
	});
	await json(client, 'plan an extraction', 'POST', `${BASE}/extract?dry_run=1`, auth, {
		path: `${DIR}/pack.zip`,
		destination: `${DIR}/out`,
	});
	await json(client, 'extract', 'POST', `${BASE}/extract`, auth, {
		path: `${DIR}/pack.zip`,
		destination: `${DIR}/out`,
	});
	await json(client, 'extract into a folder that exists', 'POST', `${BASE}/extract`, auth, {
		path: `${DIR}/pack.zip`,
		destination: `${DIR}/site`,
	});
	await json(client, 'extract into the home folder', 'POST', `${BASE}/extract`, auth, {
		path: `${DIR}/pack.zip`,
		destination: '.',
	});
	await json(client, 'extract a single-file archive', 'POST', `${BASE}/extract`, auth, {
		path: `${DIR}/a.gz`,
		destination: `${DIR}/gz`,
	});
	await json(client, 'the extracted folder', 'GET', `${BASE}?path=${DIR}/out/site`, auth);
	await json(client, 'delete stops at a missing path', 'POST', `${BASE}/delete`, auth, {
		paths: [`${DIR}/new.zip`, `${DIR}/missing`, `${DIR}/a.txt`],
	});
	await json(client, 'delete', 'POST', `${BASE}/delete`, auth, {
		paths: [`${DIR}/out`, `${DIR}/a.txt`],
	});
	await json(client, 'delete outside the home folder', 'POST', `${BASE}/delete`, auth, {
		paths: ['../demoadmin'],
	});
	await json(client, 'the folder after the deletes', 'GET', `${BASE}?path=${DIR}`, auth);
	const reseller = headers('demoreseller');
	await json(client, 'a reseller plans a delete', 'POST', `${BASE}/delete?dry_run=1`, reseller, {
		paths: [`${DIR}/site`],
	});
});

test('a file is uploaded in chunks and downloaded through nginx', async () => {
	const client = new Browser();
	const auth = headers(OWNER);
	const start = { path: DIR, name: 'up.txt', size: 11, modified_at: 1759658400 };
	await json(client, 'plan an upload', 'POST', `${BASE}/uploads?dry_run=1`, auth, start);
	const session = await json(client, 'start an upload', 'POST', `${BASE}/uploads`, auth, start);
	const token = JSON.parse(session.body).data.token;
	const raw = { ...auth, 'Content-Type': 'application/octet-stream' };
	await client.send('a short chunk', 'PUT', `${BASE}/uploads/${token}/0`, {
		headers: raw,
		body: 'hello',
		volatile: MOMENT,
	});
	await client.send('a chunk out of range', 'PUT', `${BASE}/uploads/${token}/3`, {
		headers: raw,
		body: 'hello world',
		volatile: MOMENT,
	});
	await client.send('a chunk in a dry run', 'PUT', `${BASE}/uploads/${token}/0?dry_run=1`, {
		headers: raw,
		body: 'hello world',
		volatile: MOMENT,
	});
	await json(client, 'finish too early', 'POST', `${BASE}/uploads/${token}/finish`, auth, {});
	await client.send('the chunk', 'PUT', `${BASE}/uploads/${token}/0`, {
		headers: raw,
		body: 'hello world',
		volatile: MOMENT,
	});
	await json(client, 'resume the upload', 'POST', `${BASE}/uploads`, auth, start);
	await json(client, 'finish', 'POST', `${BASE}/uploads/${token}/finish`, auth, {});
	await json(client, 'the session has ended', 'DELETE', `${BASE}/uploads/${token}`, auth);
	await json(
		client,
		'an unknown session',
		'PUT',
		`${BASE}/uploads/0123456789abcdef0123456789abcdef/0`,
		auth,
	);
	await json(
		client,
		'a relative path that does not end in the name',
		'POST',
		`${BASE}/uploads`,
		auth,
		{ ...start, relative_path: 'a/b.txt' },
	);
	await json(client, 'a file above the upload limit', 'POST', `${BASE}/uploads`, auth, {
		...start,
		size: 5 * 1024 ** 4,
	});
	const read = headers(OWNER, 'read');
	await client.send('download the file', 'POST', `${BASE}/download`, {
		headers: read,
		body: JSON.stringify({ paths: [`${DIR}/up.txt`], inline: true }),
	});
	await json(client, 'plan a download', 'POST', `${BASE}/download?dry_run=1`, read, {
		paths: [`${DIR}/up.txt`],
	});
	await json(client, 'download entries of two folders', 'POST', `${BASE}/download`, read, {
		paths: [`${DIR}/up.txt`, `${DIR}/site/index.php`],
	});
	await json(client, 'download outside the home folder', 'POST', `${BASE}/download`, read, {
		paths: ['../demoadmin'],
	});
});

test('downloads from URLs are validated, planned and refused as in PHP', async () => {
	const client = new Browser();
	const auth = headers(OWNER);
	const url = 'https://example.com/file.zip';
	await json(client, 'plan a download from a URL', 'POST', `${BASE}/fetches?dry_run=1`, auth, {
		url,
		path: DIR,
		auth: { type: 'bearer', token: 'ctr-token' },
	});
	await json(client, 'a URL is required', 'POST', `${BASE}/fetches?dry_run=1`, auth, {});
	await json(client, 'a scheme that is not http', 'POST', `${BASE}/fetches?dry_run=1`, auth, {
		url: 'ftp://example.com/x',
	});
	await json(client, 'a header that cannot be set', 'POST', `${BASE}/fetches?dry_run=1`, auth, {
		url,
		headers: [{ name: 'Host', value: 'x' }],
	});
	await json(
		client,
		'private addresses need an administrator',
		'POST',
		`${BASE}/fetches?dry_run=1`,
		auth,
		{ url: 'http://10.0.0.1/x', allow_private: true },
	);
	await json(
		client,
		'an administrator may allow them',
		'POST',
		`${BASE}/fetches?dry_run=1`,
		headers('demoadmin'),
		{ url: 'http://10.0.0.1/x', allow_private: true },
	);
	await json(client, 'an unknown download', 'GET', `${BASE}/fetches/1760000000999`, auth);
	await json(client, 'an id that is not one', 'GET', `${BASE}/fetches/abc`, auth);
	await json(
		client,
		'cancel an unknown download',
		'DELETE',
		`${BASE}/fetches/1760000000999?dry_run=1`,
		auth,
	);
});
