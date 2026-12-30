// The backup pages of an account (E53 T20) for each role: overview, archives, history, exclusions,
// the wizard, one archive and every refusal. demouser has no incremental backups, so its snapshot
// routes answer 404 and the tab explains itself. The exclusions of demouser are changed and put
// back. No backup, restore or snapshot is queued, since the queue starts it at once: those are
// covered by the Rust integration tests.
// Follows: web-app/app/Http/Controllers/Backups/*.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

/** How long the backups of prepare-server.sh took. */
const SECONDS = [[/(?<=>)\d+ s(?=<\/)/g, '{seconds} s']];

suiteName(import.meta.url, {
	differs: ['day', 'time', 'id', 'server'],
	volatile: [...SECONDS, ...keptUsers('ctrnote')],
});

const owner = 'demouser';
const base = `/backups/${owner}`;
const EXCLUSIONS = `${base}/exclusions`;
const exclusions = () => cli('v-list-user-backup-exclusions', [owner, 'json'], true);
let archive;
let held;

before(() => {
	[archive] = Object.keys(cli('v-list-user-backups', [owner, 'json'], true));
	assert.ok(archive, 'demouser has an archive');
	held = exclusions();
	const entries = Object.values(held).flatMap((names) => Object.keys(names));
	assert.deepEqual(entries, [], 'demouser starts without exclusions');
});

after(() => {
	assert.deepEqual(exclusions(), held);
});

for (const user of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
	test(`${user}: the pages of each account`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the own backups', 'GET', '/backups');
		await browser.send('of an owner', 'GET', '/backups?owner=democustomer');
		await browser.send('of no owner', 'GET', '/backups?owner=ctr-ghost');
		for (const target of [owner, 'democustomer', 'demoreseller', 'ctr-ghost']) {
			for (const tab of ['', '/archives', '/snapshots', '/history', '/exclusions', '/restore']) {
				await browser.send(`${target}${tab}`, 'GET', `/backups/${target}${tab}`);
			}
		}
	});

	test(`${user}: what is refused`, async () => {
		const browser = await new Browser().signIn(user);
		const page = `/backups/${user}/archives`;
		const send = (step, method, path, form) => browser.change(step, method, path, { page, form });
		for (const target of [owner, 'democustomer']) {
			const at = `/backups/${target}`;
			const none = `${at}/archives/${target}.2000-01-01_00-00-00.tar`;
			await send(`${target}: a job that is none`, 'POST', at, { job: '1' });
			await send(`${target}: restore no archive`, 'POST', `${none}/restore`);
			await send(`${target}: delete no archive`, 'DELETE', none);
			await send(`${target}: fetch no archive`, 'POST', `${none}/download`);
			await send(
				`${target}: a foreign archive`,
				'DELETE',
				`${at}/archives/demoadmin.2000-01-01.tar`,
			);
			await send(`${target}: bulk without fields`, 'POST', `${at}/bulk`);
			await send(`${target}: bulk with a foreign name`, 'POST', `${at}/bulk`, {
				action: 'delete',
				'items[]': 'demoadmin.2000-01-01.tar',
			});
			await send(`${target}: take a snapshot`, 'POST', `${at}/snapshots`);
			await send(`${target}: restore a snapshot`, 'POST', `${at}/snapshots/4f2a91c0/restore`);
			await send(`${target}: delete a snapshot`, 'DELETE', `${at}/snapshots/4f2a91c0`);
			await browser.send(`${target}: no snapshot`, 'GET', `${at}/snapshots/4f2a91c0`);
			await browser.send(`${target}: no archive`, 'GET', none);
			await browser.send(`${target}: no download`, 'GET', `${none}/download`);
		}
	});
}

test('one archive: its page, the wizard and what cannot be restored', async () => {
	const browser = await new Browser().signIn(owner);
	const at = `${base}/archives/${archive}`;
	await browser.send('the archive', 'GET', at);
	await browser.send('the wizard', 'GET', `${base}/restore?archive=${archive}`);
	await browser.send('the wizard for a snapshot', 'GET', `${base}/restore?snapshot=4f2a91c0`);
	await browser.send('the wizard for no ID', 'GET', `${base}/restore?snapshot=../x`);
	await browser.send('the download', 'GET', `${at}/download`, { archive: true });
	await browser.send('a destination', 'GET', `${base}/archives?destination=local`);
	await browser.send('an unknown destination', 'GET', `${base}/archives?destination=nowhere`);
	const restore = (step, form) => browser.change(step, 'POST', `${at}/restore`, { page: at, form });
	await restore('objects it lacks', { 'items[web][]': 'ctr-missing.example' });
	await restore('an object with a blank', { 'items[web][]': 'a b' });
	await restore('items that are no list', { items: 'x' });
	await restore('the wizard without items', { wizard: '1', mode: 'some' });
	await browser.change('a local archive needs no fetch', 'POST', `${at}/download`, {
		page: at,
		archiveAfter: true,
	});
});

test('the exclusions are refused, saved and emptied', async () => {
	const browser = await new Browser().signIn(owner);
	const save = async (step, form) => {
		await browser.change(step, 'POST', EXCLUSIONS, { page: EXCLUSIONS, form });
		await browser.send(`${step}: the page`, 'GET', EXCLUSIONS);
	};
	await save('a folder outside', { userdir: 'tmp\n../etc', 'web[]': 'shop.demo.test' });
	await save('a wrong domain', { 'web[]': "bad'domain", web_all: '1' });
	await save('a wrong part', {
		'web[]': 'shop.demo.test',
		'web_sub[shop.demo.test]': '../etc',
		'toggles[]': 'x',
	});
	await save('a wrong database', { 'db[]': 'a b', 'mail[]': 'no such' });
	await save('some of each', {
		'web[]': 'shop.demo.test',
		'web_sub[shop.demo.test]': 'public_html/cache, tmp\nlogs',
		'mail[]': 'old.demo.test',
		db_all: '1',
		cron: '1',
		userdir: 'tmp\n.cache',
	});
	assert.deepEqual(Object.keys(exclusions().DB), ['*']);
	await save('nothing left out', { userdir: '' });
});
