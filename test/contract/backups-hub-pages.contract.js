// Server › Backups (E53 T21): the pages of the hub for each role, a local destination with a job
// from the wizard to its deletion, the recovery kit behind the password, an SFTP destination of
// this server whose host key is confirmed and whose sign-in fails, and the settings, put back at
// the end. No job is started: a run takes minutes and leaves archives; the Rust integration tests
// cover Run now.
// Follows: web-app/app/Http/Controllers/Server/Backups/*.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, password, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'] });

const HUB = '/server/backups';
const DESTINATIONS = `${HUB}/destinations`;
const JOBS = `${HUB}/jobs`;
const SETTINGS = `${HUB}/settings`;
const LOCAL = 'ctr-hub-local';
const REMOTE = 'ctr-hub-sftp';
const FOLDER = '/backup/ctr-hub';
const KEYS = [
	'BACKUP_MODE',
	'BACKUP_GZIP',
	'BACKUP_TEMP',
	'BACKUP_PARALLEL',
	'BACKUP_LA_LIMIT',
	'BACKUP_REPORT',
	'POLICY_BACKUP_SUSPENDED_USERS',
];
// The moment of a check and how long it took.
const volatile = [
	[/20\d\d-\d\d-\d\d \d\d:\d\d(:\d\d)?/g, '{time}'],
	[/test file in \d+ ms/g, 'test file in {n} ms'],
];
const config = () => cli('v-list-sys-config', ['json'], true).config;
const destinations = () => cli('v-list-backup-destinations', ['json'], true);
const jobs = () => cli('v-list-backup-jobs', ['json'], true);
const own = () => Object.values(jobs()).filter((job) => job.NAME.startsWith('Ctr '));
let held;

function clean() {
	for (const job of own()) {
		cli('v-delete-backup-job', [job.ID]);
	}
	for (const name of [LOCAL, REMOTE].filter((name) => name in destinations())) {
		cli('v-delete-backup-destination', [name]);
	}
}

before(() => {
	clean();
	held = config();
});

after(() => {
	clean();
	for (const key of KEYS) {
		if (held[key] !== undefined && config()[key] !== held[key]) {
			cli('v-change-sys-config-value', [key, held[key]]);
		}
	}
	for (const key of KEYS) {
		assert.equal(config()[key], held[key], key);
	}
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		const [job] = Object.keys(jobs());
		assert.ok(job, 'the server has a backup job');
		for (const path of [
			'',
			'/destinations',
			'/destinations/new',
			'/destinations/local',
			'/destinations/nosuch',
			'/destinations/Bad_Name',
			'/jobs',
			'/jobs/new',
			`/jobs/${job}`,
			'/jobs/179200000000',
			'/jobs/12',
			'/activity',
			'/activity?status=success',
			'/activity?status=bogus',
			`/activity?job=${job}`,
			'/activity?user=demouser',
			'/activity?user=nobody',
			`/activity/${job}/17920000000000`,
			'/settings',
		]) {
			const step = `the page ${path.replace(job, 'JOB') || '/'}`;
			await browser.send(step, 'GET', `${HUB}${path}`);
		}
		const [run] = cli('v-list-backup-job-runs', [job, 'json'], true);
		if (run) {
			await browser.send('a run', 'GET', `${HUB}/activity/${job}/${run.RUN}`);
		}
		for (const query of [
			'preset=daily&hour=5&minute=10',
			'preset=hourly&minute=7',
			'preset=weekly&weekday=7&hour=1',
			'preset=monthly&day=28',
			'preset=cron&cron=0+0+31+2+*',
			'preset=cron&cron=%24(id)',
			'preset=never',
			'',
		]) {
			await browser.json(`preview ${query}`, 'GET', `${JOBS}/preview?${query}`, undefined, {
				volatile,
			});
		}
	});
}

for (const user of ['demoreseller', 'demouser']) {
	test(`${user}: every change is refused`, async () => {
		const browser = await new Browser().signIn(user);
		const send = (step, method, path, form) =>
			browser.change(step, method, `${HUB}${path}`, { page: '/', form });
		await send('add a destination', 'POST', '/destinations', { name: 'x', driver: 'local' });
		await send('change it', 'PUT', '/destinations/local');
		await send('delete it', 'DELETE', '/destinations/local');
		await send('test it', 'POST', '/destinations/local/check');
		await send('its kit', 'POST', '/destinations/local/kit');
		await send('add a job', 'POST', '/jobs');
		await send('change a job', 'PUT', '/jobs/179200000000');
		await send('pause a job', 'POST', '/jobs/179200000000/enabled', { enabled: '0' });
		await send('run a job', 'POST', '/jobs/179200000000/run');
		await send('delete a job', 'DELETE', '/jobs/179200000000');
		await send('the settings', 'POST', '/settings', { mode: 'gzip' });
	});
}

test('forms that are refused', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const add = (step, form) =>
		browser.change(step, 'POST', DESTINATIONS, { page: `${DESTINATIONS}/new`, form });
	await add('an empty destination', {});
	await add('a destination with wrong fields', {
		name: 'Box!',
		driver: 'sftp',
		'fields[HOST]': 'bad host',
		'fields[PORT]': '99999',
	});
	await add('a system folder', { name: 'loc', driver: 'local', 'fields[PATH]': '/etc/backup' });
	await add('an unknown driver', { name: 'loc', driver: 'tape' });
	await add('a bucket without its key', {
		name: 'bucket',
		driver: 's3',
		'fields[PROVIDER]': 'AWS',
		'fields[BUCKET]': 'arc-backups',
		'fields[ACCESS_KEY_ID]': 'EXAMPLE',
	});
	await add('text for the key file', {
		name: 'drive',
		driver: 'gdrive',
		'fields[AUTH]': 'service-account',
		service_account_file: 'x',
	});
	await add('a name in use', { name: 'local', driver: 'local', 'fields[PATH]': FOLDER });
	const job = (step, form) => browser.change(step, 'POST', JOBS, { page: `${JOBS}/new`, form });
	await job('an empty job', {});
	await job('a job with wrong fields', {
		name: "Bad 'name'",
		engine: 'mirror',
		preset: 'cron',
		cron: '$(reboot)',
		scope: 'users',
	});
	await job('snapshots that keep nothing', {
		name: 'Ctr snapshots',
		engine: 'snapshot',
		preset: 'daily',
		hour: '3',
		minute: '0',
		scope: 'all',
		'exclude[]': 'demouser',
		'targets[0][destination]': 'local',
		'targets[1][destination]': 'local',
	});
	await job('a schedule that never runs', {
		name: 'Ctr never',
		engine: 'archive',
		preset: 'cron',
		cron: '0 0 31 2 *',
		scope: 'all',
		'targets[0][destination]': 'local',
	});
	await job('a target that does not exist', {
		name: 'Ctr target',
		engine: 'archive',
		preset: 'daily',
		scope: 'all',
		'targets[0][destination]': 'nosuch',
	});
	assert.deepEqual(own(), []);
	const gone = (step, method, path, form) =>
		browser.change(step, method, path, { page: HUB, form });
	await gone('no destination to delete', 'DELETE', `${DESTINATIONS}/nosuch`);
	await gone('no destination to test', 'POST', `${DESTINATIONS}/nosuch/check`);
	await gone('no destination to change', 'PUT', `${DESTINATIONS}/nosuch`, {
		'fields[PATH]': FOLDER,
	});
	await gone('no kit without encryption', 'POST', `${DESTINATIONS}/local/kit`);
	await gone('no fingerprint', 'POST', `${DESTINATIONS}/local/check`, { accept: '; id' });
	await gone('no job to run', 'POST', `${JOBS}/179200000000/run`);
	await gone('no job to pause', 'POST', `${JOBS}/179200000000/enabled`);
	await gone('no job to delete', 'DELETE', `${JOBS}/179200000000`);
	await gone('a destination in use', 'DELETE', `${DESTINATIONS}/local`);
});

test('a destination and a job from the wizard to the deletion', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const at = `${DESTINATIONS}/${LOCAL}`;
	const options = { volatile, volatileAfter: volatile };
	await browser.change('add it', 'POST', DESTINATIONS, {
		page: `${DESTINATIONS}/new`,
		form: {
			name: LOCAL,
			driver: 'local',
			'fields[PATH]': FOLDER,
			'fields[DESCRIPTION]': 'Contract test',
			'fields[ENCRYPT]': 'yes',
		},
		...options,
	});
	assert.equal(destinations()[LOCAL].ENCRYPT, 'yes');
	await browser.send('the list', 'GET', DESTINATIONS, { volatile });
	await browser.send('the hub without its kit', 'GET', HUB, { volatile });
	await browser.change('change it', 'PUT', at, {
		page: at,
		form: {
			'fields[PATH]': FOLDER,
			'fields[DESCRIPTION]': "Contract's test",
			'fields[ENCRYPT]': 'yes',
		},
		...options,
	});
	await browser.change('test it', 'POST', `${at}/check`, { page: at, ...options });
	await browser.change('the kit asks for the password', 'POST', `${at}/kit`, { page: at });
	await browser.send('the password form', 'GET', '/sudo', { record: false });
	const confirm = { form: { password: password('demoadmin') }, record: false };
	await browser.send('confirm', 'POST', '/sudo', confirm);
	await browser.send('the page of the kit', 'GET', at, { record: false });
	// No record keeps the kit: it holds the key of the destination.
	const kit = await browser.send('the kit', 'POST', `${at}/kit`, {
		form: {},
		redact: [[/[\s\S]+/, '{kit}']],
	});
	assert.equal(kit.status, 200);
	assert.ok(kit.body.includes(LOCAL));
	await browser.send('the page after the kit', 'GET', at, { volatile });

	const JOB = {
		name: 'Ctr weekly',
		engine: 'archive',
		preset: 'weekly',
		weekday: '7',
		hour: '1',
		minute: '5',
		scope: 'users',
		'users[]': 'demouser',
		'targets[0][destination]': LOCAL,
		'targets[0][keep_last]': '2',
	};
	await browser.change('add a job', 'POST', JOBS, {
		page: `${JOBS}/new`,
		form: JOB,
		volatile,
		volatileAfter: [...volatile, [/\d{12}/g, '{job}']],
	});
	const [added] = own();
	assert.equal(added.STATE, 'paused');
	const job = `${JOBS}/${added.ID}`;
	const ids = [...volatile, [new RegExp(added.ID, 'g'), '{job}']];
	const change = (step, method, path, form) =>
		browser.change(step, method, path, { page: job, form, volatile: ids, volatileAfter: ids });
	await browser.send('the job', 'GET', job, { volatile: ids });
	await change('change the job', 'PUT', job, {
		...JOB,
		engine: 'snapshot',
		preset: 'cron',
		cron: '30  2 * * 1-5',
		scope: 'all',
		'exclude[]': ['demouser', 'democustomer'],
		'targets[0][daily]': '7',
	});
	const [changed] = own();
	assert.equal(changed.SCHEDULE, 'cron:30 2 * * 1-5');
	assert.equal(changed.TARGETS, `${LOCAL}:2:7:-1:-1:-1`);
	await browser.send('the job as changed', 'GET', job, { volatile: ids });
	await change('resume it', 'POST', `${job}/enabled`, { enabled: '1' });
	assert.equal(own()[0].STATE, 'enabled');
	await change('pause it', 'POST', `${job}/enabled`, { enabled: '0' });
	await change('its destination is in use', 'DELETE', at);
	await change('delete the job', 'DELETE', job);
	await browser.change('delete the destination', 'DELETE', at, { page: at, ...options });
	assert.ok(!(LOCAL in destinations()));
});

test('an SFTP destination shows the host key to confirm', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const at = `${DESTINATIONS}/${REMOTE}`;
	const options = { volatile, volatileAfter: volatile };
	await browser.change('add it', 'POST', DESTINATIONS, {
		page: `${DESTINATIONS}/new`,
		form: {
			name: REMOTE,
			driver: 'sftp',
			'fields[HOST]': '127.0.0.1',
			'fields[USERNAME]': 'demouser',
			'fields[PATH]': 'ctr-hub',
			'secrets[PASSWORD]': 'not-the-password',
		},
		...options,
	});
	const page = await browser.send('its page', 'GET', at, { volatile });
	assert.ok(!page.body.includes('not-the-password'));
	await browser.change('delete it', 'DELETE', at, { page: at, ...options });
	assert.ok(!(REMOTE in destinations()));
});

test('the settings are saved and refused', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const save = async (step, form) => {
		await browser.change(step, 'POST', SETTINGS, { page: SETTINGS, form });
		await browser.send(`${step}: the page`, 'GET', SETTINGS);
	};
	await save('nothing given', {});
	await save('wrong values', {
		mode: 'gzip',
		level: '9',
		temp: '/etc',
		parallel: '99',
		la_limit: '0',
		report: 'loud',
	});
	const values = { temp: '/backup/', parallel: '2', la_limit: '9', report: 'off' };
	await save('zstd', { mode: 'zstd', level: '6', suspended: '1', ...values });
	assert.equal(config().BACKUP_GZIP, '6');
	await save('gzip', { mode: 'gzip', level: '9', ...values });
	await save('nothing new', { mode: 'gzip', level: '9', ...values });
	assert.equal(config().BACKUP_PARALLEL, '2');
});
