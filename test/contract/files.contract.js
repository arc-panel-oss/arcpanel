// The file manager and the JSON routes of its island (E52 B3, T22–T24): the page with its banner
// and redirects, listing, reading, searching, the changes with their conflicts and refusals, an
// upload in chunks, a download by ticket through nginx, downloads from URLs and the refusals of
// snapshot mode, for the administrator, a reseller and a user. The changes stay in the folder
// `tmp/ctr-pages` of `demouser`, made again before each test and removed at the end.
// Follows: web-app/app/Http/Controllers/Files/{FilePageController,FileController}.php,
// web-app/app/Http/Controllers/Files/{FileTransferController,FileFetchController}.php,
// web-app/app/Http/Controllers/Files/SnapshotFileController.php
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, keptUsers, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, {
	differs: ['id'],
	volatile: [...keptUsers('ctrnote'), ...keptUsers('demouser')],
});

const OWNER = 'demouser';
const HOME = `/home/${OWNER}`;
const DIR = 'tmp/ctr-pages';
const PAGE = `/files/${OWNER}`;
const API = `${PAGE}/api`;
const HERE = `${PAGE}?path=${DIR}`;
const volatile = [
	...volatileKeys('mtime', 'used', 'token'),
	[/\b\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\b/g, '{time}'],
	[/\b[0-9a-f]{32}\b/g, '{token}'],
	[/\b\d{14}\b/g, '{id}'],
];

/** `tmp/ctr-pages` with a text file, a sub-folder and a zip, and nothing else. */
function reset() {
	clear();
	cli('v-add-fs-directory', [OWNER, `${HOME}/${DIR}`]);
	cli('v-add-fs-directory', [OWNER, `${HOME}/${DIR}/site`]);
	cli('v-add-fs-file', [OWNER, `${HOME}/${DIR}/a.txt`]);
	cli('v-add-fs-file', [OWNER, `${HOME}/${DIR}/site/index.php`]);
	cli('v-add-fs-zip', [OWNER, `${HOME}/${DIR}/pack.zip`, `${HOME}/${DIR}/site`]);
}

/** Removes the folder and the downloads from URLs, whatever a test left. */
function clear() {
	for (const id of Object.keys(cli('v-list-fs-fetches', [OWNER, 'json'], true))) {
		cli('v-delete-fs-fetch', [OWNER, id]);
	}
	if (!existsSync(`${HOME}/${DIR}`)) {
		return;
	}
	// `find` runs as the user: it starts in `/`, since the suite's own folder is closed to it.
	execFileSync(
		'/usr/local/arcpanel/bin/v-change-fs-directory-permission',
		[OWNER, `${HOME}/${DIR}`, '0755', '0644', 'yes'],
		{ cwd: '/' },
	);
	cli('v-delete-fs-directory', [OWNER, `${HOME}/${DIR}`]);
}

/** A signed-in browser with a token, whose exchanges replace what differs by nature. */
async function island(user) {
	const browser = await new Browser().signIn(user);
	const open = (step, path) => browser.send(step, 'GET', path, { volatile });
	const call = (step, method, path, data) => browser.json(step, method, path, data, { volatile });
	await browser.send('', 'GET', HERE, { record: false });
	return { browser, open, call };
}

beforeEach(reset);
after(clear);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('entry', 'GET', '/files');
	await browser.send('page', 'GET', HERE);
	await browser.json('list', 'GET', `${API}/list`);
	await browser.json('mkdir without a token', 'POST', `${API}/mkdir`, { name: 'x' });
});

test('the page of a folder', async () => {
	const { open } = await island(OWNER);
	await open('entry', '/files');
	await open('entry with a folder', `/files?path=${DIR}`);
	await open('folder', HERE);
	await open('empty folder', `${PAGE}?path=${DIR}/site&edit=${DIR}/site/index.php`);
	await open('file', `${PAGE}?path=${DIR}/site/index.php`);
	await open('missing', `${PAGE}?path=${DIR}/missing`);
	await open('outside', `${PAGE}?path=../demoadmin`);
	await open('a list as path', `${PAGE}?path[]=${DIR}`);
	await open('snapshot', `${PAGE}?snapshot=4f8a7c21`);
	await open('empty snapshot', `${PAGE}?snapshot=`);
});

test('the page for the other roles', async () => {
	for (const user of ['demoadmin', 'demoreseller']) {
		const { open, call } = await island(user);
		await open(`${user}: page`, HERE);
		await open(`${user}: nobody`, '/files/nobody');
		await call(`${user}: list`, 'GET', `${API}/list?path=${DIR}`);
		await call(`${user}: mkdir`, 'POST', `${API}/mkdir`, { path: DIR, name: user });
	}
	const { open, call } = await island(OWNER);
	await open('another tenant', '/files/demoadmin');
	await call('another tenant: list', 'GET', '/files/demoadmin/api/list');
	await call('another tenant: mkdir', 'POST', '/files/demoadmin/api/mkdir', { name: 'x' });
});

test('folders and files are read', async () => {
	const { call } = await island(OWNER);
	await call('list', 'GET', `${API}/list?path=${DIR}`);
	await call(
		'sorted page',
		'GET',
		`${API}/list?path=${DIR}&sort=size&order=desc&hidden=no&offset=1&limit=1`,
	);
	for (const query of [
		'sort=color',
		'order=up',
		'hidden=maybe',
		'limit=5001',
		'limit=0',
		'offset=-1',
		'path[]=x',
	]) {
		await call(`refused: ${query}`, 'GET', `${API}/list?${query}`);
	}
	await call('info', 'GET', `${API}/info?path=${DIR}/a.txt`);
	await call('info of nothing', 'GET', `${API}/info?path=${DIR}/missing`);
	await call('info outside', 'GET', `${API}/info?path=../demoadmin`);
	await call('read', 'GET', `${API}/read?path=${DIR}/a.txt`);
	await call('read a folder', 'GET', `${API}/read?path=${DIR}/site`);
	await call('size', 'GET', `${API}/size?path=${DIR}/site`);
	await call('search', 'GET', `${API}/search?path=${DIR}&q=index`);
	for (const q of ['', 'a/b', 'x'.repeat(101)]) {
		await call(`search refused: ${q.length}`, 'GET', `${API}/search?q=${q}`);
	}
});

test('a text is saved against the hash it was read with', async () => {
	const { call } = await island(OWNER);
	const path = `${DIR}/a.txt`;
	const { data } = await call('read', 'GET', `${API}/read?path=${path}`);
	const content = '  one\r\n\ttwo  \n\n';
	await call('save', 'PUT', `${API}/save`, { path, content, hash: data.hash });
	await call('read it back', 'GET', `${API}/read?path=${path}`);
	await call('stale hash', 'PUT', `${API}/save`, { path, content: 'x', hash: data.hash });
	await call('new file', 'PUT', `${API}/save`, { path: `${DIR}/new.txt`, content: null });
	await call('new file over one', 'PUT', `${API}/save`, { path, content: 'x', hash: null });
	await call('no content', 'PUT', `${API}/save`, { path });
	await call('no path', 'PUT', `${API}/save`, { path: '', content: 'x' });
	await call('bad hash', 'PUT', `${API}/save`, { path, content: 'x', hash: 'nothex' });
	await call('read-only folder', 'PUT', `${API}/save`, { path: 'x.txt', content: 'x' });
});

test('entries are made, renamed, copied, moved and deleted', async () => {
	const { call } = await island(OWNER);
	await call('mkdir', 'POST', `${API}/mkdir`, { path: DIR, name: 'new' });
	await call('mkdir again', 'POST', `${API}/mkdir`, { path: DIR, name: 'new' });
	await call('mkdir with a slash', 'POST', `${API}/mkdir`, { path: DIR, name: 'a/b' });
	await call('mkdir in a read-only folder', 'POST', `${API}/mkdir`, { name: 'ctr' });
	await call('touch', 'POST', `${API}/touch`, { path: `${DIR}/new`, name: 'a.txt' });
	const file = `${DIR}/a.txt`;
	await call('rename', 'POST', `${API}/rename`, { path: `${DIR}/new`, name: 'dst' });
	await call('rename over one', 'POST', `${API}/rename`, { path: file, name: 'site' });
	const body = { paths: [file], dest: `${DIR}/dst` };
	await call('copy: conflict', 'POST', `${API}/copy`, body);
	for (const onConflict of ['skip', 'rename', 'overwrite', 'fail']) {
		await call(`copy: ${onConflict}`, 'POST', `${API}/copy`, { ...body, onConflict });
	}
	await call('copy here', 'POST', `${API}/copy`, { paths: [file], dest: DIR });
	await call('move', 'POST', `${API}/move`, { paths: [`${DIR}/site`], dest: `${DIR}/dst` });
	await call('move into itself', 'POST', `${API}/move`, {
		paths: [`${DIR}/dst`],
		dest: `${DIR}/dst/site`,
	});
	await call('move without a folder', 'POST', `${API}/move`, { paths: [file] });
	await call('list after', 'GET', `${API}/list?path=${DIR}/dst`);
	await call('chmod', 'POST', `${API}/chmod`, {
		paths: [`${DIR}/dst`],
		mode: '0750',
		filesMode: '0640',
		recursive: true,
	});
	await call('chmod refused', 'POST', `${API}/chmod`, { paths: [file], mode: '9' });
	await call('delete', 'POST', `${API}/delete`, { paths: [file, `${DIR}/dst`] });
	await call('delete nothing', 'POST', `${API}/delete`, { paths: [] });
	await call('delete twice the same', 'POST', `${API}/delete`, { paths: ['a', 'a'] });
	await call('delete the home', 'POST', `${API}/delete`, { paths: ['.'] });
	await call('delete a missing file', 'POST', `${API}/delete`, { paths: [file] });
});

test('archives are packed and unpacked', async () => {
	const { call } = await island(OWNER);
	const paths = [`${DIR}/a.txt`, `${DIR}/site`];
	await call('compress', 'POST', `${API}/compress`, { paths, name: 'all.zip' });
	await call('compress again', 'POST', `${API}/compress`, { paths, name: 'all.zip' });
	await call('compress to tar', 'POST', `${API}/compress`, { paths, name: 'all.tar' });
	await call('compress two folders', 'POST', `${API}/compress`, {
		paths: [`${DIR}/a.txt`, `${DIR}/site/index.php`],
		name: 'two.zip',
	});
	await call('extract', 'POST', `${API}/extract`, {
		path: `${DIR}/all.zip`,
		dest: `${DIR}/out`,
	});
	await call('extract here', 'POST', `${API}/extract`, { path: `${DIR}/pack.zip` });
	await call('list after', 'GET', `${API}/list?path=${DIR}/out`);
});

test('an upload in chunks', async () => {
	const { browser, call } = await island(OWNER);
	const file = { path: DIR, name: 'up.txt', size: 5, lastModified: 1 };
	const chunk = (step, token, index, body, headers = {}) =>
		browser.send(step, 'PUT', `${API}/upload/${token}/${index}`, {
			headers: {
				Accept: 'application/json',
				'Content-Type': 'application/octet-stream',
				'X-CSRF-TOKEN': browser.token,
				...headers,
			},
			body,
			volatile,
			volatileHeaders: ['x-ratelimit-remaining'],
		});
	const { data } = await call('start', 'POST', `${API}/upload`, file);
	const one = `${API}/upload/${data.token}`;
	await chunk('short chunk', data.token, 0, 'hell');
	await call('finish early', 'POST', `${one}/finish`, {});
	await chunk('chunk', data.token, 0, 'hello');
	await chunk('chunk outside', data.token, 1, 'x');
	await call('go on', 'POST', `${API}/upload`, file);
	await call('finish', 'POST', `${one}/finish`, {});
	await call('read it back', 'GET', `${API}/read?path=${DIR}/up.txt`);
	await call('finish again', 'POST', `${one}/finish`, {});
	for (const [onConflict, step] of [
		[null, 'conflict'],
		['skip', 'skip'],
		['rename', 'rename'],
		['overwrite', 'overwrite'],
	]) {
		const next = await call(`${step}: start`, 'POST', `${API}/upload`, file);
		await chunk(`${step}: chunk`, next.data.token, 0, 'again');
		const path = `${API}/upload/${next.data.token}`;
		await call(`${step}: finish`, 'POST', `${path}/finish`, { onConflict });
		await call(`${step}: cancel`, 'DELETE', path, {});
	}
	const nested = await call('in a folder: start', 'POST', `${API}/upload`, {
		...file,
		relativePath: 'deep/er/up.txt',
	});
	await chunk('in a folder: chunk', nested.data.token, 0, 'hello');
	await call('in a folder: finish', 'POST', `${API}/upload/${nested.data.token}/finish`, {});
	await call('too large', 'POST', `${API}/upload`, { ...file, size: 10 ** 15 });
	await call('no size', 'POST', `${API}/upload`, { name: 'a' });
	await call('bad name', 'POST', `${API}/upload`, { ...file, name: '../a' });
	await call('folders that leave', 'POST', `${API}/upload`, {
		...file,
		relativePath: '../../../x/up.txt',
	});
	await chunk('without a token', data.token, 0, 'hello', { 'X-CSRF-TOKEN': '' });
});

test('a download by ticket', async () => {
	const { browser, call } = await island(OWNER);
	const save = { path: `${DIR}/a.txt`, content: 'hello\n', hash: null };
	const { data: read } = await call('read', 'GET', `${API}/read?path=${save.path}`);
	await call('save', 'PUT', `${API}/save`, { ...save, hash: read.hash });
	const { data } = await call('ticket', 'POST', `${API}/download`, { paths: [save.path] });
	const { pathname } = new URL(data.url);
	const options = { volatile, volatileHeaders: ['last-modified', 'etag'] };
	await browser.send('file', 'GET', pathname, options);
	await browser.send('file inline', 'GET', `${pathname}?inline=1`, options);
	await browser.send('ticket of nobody', 'GET', `${PAGE}/download/${'0'.repeat(32)}`, options);
	await browser.send('ticket out of format', 'GET', `${PAGE}/download/x`, options);
	const admin = await island('demoadmin');
	await admin.open('ticket of someone else', pathname);
	await call('two folders', 'POST', `${API}/download`, {
		paths: [`${DIR}/a.txt`, `${DIR}/site/index.php`],
	});
	await call('missing', 'POST', `${API}/download`, { paths: [`${DIR}/missing`] });
	await call('nothing', 'POST', `${API}/download`, {});
});

test('downloads from URLs', async () => {
	const { browser, call } = await island(OWNER);
	const path = `${API}/fetches`;
	const form = { mode: 'simple', path: DIR, url: 'http://127.0.0.1:1/a.bin' };
	await call('none', 'GET', path);
	for (const [step, data] of [
		['no mode', { url: form.url }],
		['unknown mode', { ...form, mode: 'ftp' }],
		['no URL', { mode: 'simple' }],
		['file URL', { ...form, url: 'file:///etc/passwd' }],
		['bad name', { ...form, name: 'a/b' }],
		['private as a user', { ...form, allowPrivate: true }],
		['curl: post', { mode: 'curl', command: 'curl -d x=1 https://a.example/' }],
		['curl: shell', { mode: 'curl', command: 'curl https://a.example/ | sh' }],
		['curl: host', { mode: 'curl', command: "curl https://a.example/ -H 'Host: x'" }],
		['curl: ftp', { mode: 'curl', command: 'curl ftp://a.example/' }],
		['custom: header', { ...form, mode: 'custom', headers: [{ name: 'a b', value: 'x' }] }],
		['custom: auth', { ...form, mode: 'custom', auth: { type: 'digest' } }],
		['outside', { ...form, path: '../demoadmin' }],
	]) {
		await call(`refused: ${step}`, 'POST', path, data);
	}
	// The address of the server itself is private: the download ends as `failed`, `blocked`.
	const { data } = await browser.json('', 'POST', path, form, { record: false });
	for (let i = 0; i < 40; i++) {
		const { data: list } = await browser.json('', 'GET', path, undefined, { record: false });
		if (list.active === 0) {
			break;
		}
		await sleep(250);
	}
	await call('a blocked one', 'GET', path);
	await call('remove it', 'DELETE', `${path}/${data.id}`, {});
	await call('remove it again', 'DELETE', `${path}/${data.id}`, {});
	await call('out of format', 'DELETE', `${path}/active`, {});
});

test('snapshots without incremental backups', async () => {
	const { call } = await island(OWNER);
	const one = `${API}/snapshots/4f8a7c21`;
	await call('list', 'GET', `${one}/list`);
	await call('restore', 'POST', `${one}/restore`, { path: `${DIR}/a.txt` });
});

test('a suspended owner', async () => {
	cli('v-suspend-user', [OWNER]);
	try {
		const { open, call } = await island('demoreseller');
		await open('page', HERE);
		await call('list', 'GET', `${API}/list?path=${DIR}`);
		await call('mkdir', 'POST', `${API}/mkdir`, { path: DIR, name: 'x' });
		const admin = await island('demoadmin');
		await admin.open('administrator: page', HERE);
		await admin.call('administrator: mkdir', 'POST', `${API}/mkdir`, { path: DIR, name: 'x' });
	} finally {
		cli('v-unsuspend-user', [OWNER]);
	}
});

test('another language', async () => {
	const { browser, open, call } = await island(OWNER);
	const page = { page: HERE, volatileAfter: volatile };
	await browser.change('language', 'POST', '/_language', { ...page, form: { language: 'de' } });
	await open('German: page', HERE);
	await call('German: refused', 'POST', `${API}/mkdir`, { path: DIR, name: 'a/b' });
	await call('German: read-only', 'POST', `${API}/mkdir`, { name: 'ctr' });
	await call('German: curl', 'POST', `${API}/fetches`, {
		mode: 'curl',
		command: 'curl -d x=1 https://a.example/',
	});
	await browser.change('language back', 'POST', '/_language', {
		...page,
		form: { language: 'en' },
	});
});
