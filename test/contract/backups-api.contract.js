// Follows: web-app/app/Http/Controllers/Api/V2/{BackupController,BackupDestinationController,BackupJobController,BackupJobRunController}.php
//
// Reads the archives, runs, exclusions, destinations, jobs and job runs of arcpanel-test as they
// are. Every write is a dry run or a refusal, so no backup, restore, snapshot or run is queued
// and no destination or job changes. The package of demouser has no incremental backups: every
// snapshot route answers 404 after its validation. Queued backups and restores, downloads and
// the snapshot paths are covered by the Rust integration tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, poolKey, suiteName, volatileKeys } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'] });

const owner = 'demouser';
const archives = `/api/v2/users/${owner}/backups`;
const destinations = '/api/v2/system/backup-destinations';
const jobs = '/api/v2/system/backup-jobs';
const runs = '/api/v2/system/backup-job-runs';

function client(user, kind = 'read') {
	const browser = new Browser();
	const headers = {
		Accept: 'application/json',
		'Content-Type': 'application/json',
		Authorization: `Bearer ${poolKey(user, kind)}`,
	};
	return (step, method, path, status, body) =>
		browser
			.send(step, method, path, {
				headers,
				// The cross-user lists stamp the time of the request.
				volatile: [
					[/"as_of":"[^"\r\n]+"/g, '"as_of":"{time}"'],
					...volatileKeys('runtime_seconds'),
				],
				...(body !== undefined && { body: JSON.stringify(body) }),
			})
			.then((response) => {
				assert.equal(response.status, status, step);
				return response;
			});
}

/** The first item of a list answer. */
function first(response) {
	return JSON.parse(response.body).data[0];
}

test('archives, runs and exclusions are read inside the tree', async () => {
	for (const user of ['demoadmin', owner]) {
		const read = client(user);
		const lists = user === owner ? 403 : 200;
		await read(`${user}: every archive`, 'GET', '/api/v2/backups', lists);
		await read(`${user}: every run`, 'GET', '/api/v2/backup-runs', lists);
		await read(`${user}: archives`, 'GET', archives, 200);
		await read(`${user}: a page of archives`, 'GET', `${archives}?limit=1&offset=0`, 200);
		await read(`${user}: runs`, 'GET', `/api/v2/users/${owner}/backup-runs`, 200);
		await read(`${user}: exclusions`, 'GET', `/api/v2/users/${owner}/backup-exclusions`, 200);
	}
	const reseller = client('demoreseller');
	await reseller('reseller: every archive of its tree', 'GET', '/api/v2/backups', 200);
	await reseller('reseller: every run of its tree', 'GET', '/api/v2/backup-runs', 200);
	await reseller('reseller: its customer', 'GET', '/api/v2/users/democustomer/backups', 200);
	await reseller('reseller: outside its tree', 'GET', archives, 404);
	const read = client(owner);
	await read('outside the tree', 'GET', '/api/v2/users/demoadmin/backups', 404);
	await read('an unknown user', 'GET', '/api/v2/users/ctr-ghost/backups', 404);
	await read('a bad page', 'GET', `${archives}?limit=0`, 422);
});

test('one archive is described, and unknown or foreign names are 404', async () => {
	const read = client(owner);
	const archive = first(await read('the archives', 'GET', archives, 200));
	await read('one archive', 'GET', `${archives}/${archive.name}`, 200);
	await read('an unknown archive', 'GET', `${archives}/${owner}.2000-01-01_00-00-00.tar`, 404);
	await read('a foreign name', 'GET', `${archives}/demoadmin.2000-01-01_00-00-00.tar`, 404);
	await read('a name that is no archive', 'GET', `${archives}/notes.txt`, 404);
	await read(
		'an unknown download',
		'GET',
		`${archives}/${owner}.2000-01-01_00-00-00.tar/download`,
		404,
	);
});

test('backups, restores, deletes and exclusions are planned without running', async () => {
	const write = client(owner, 'write');
	const archive = first(await write('the archives', 'GET', archives, 200));
	await write('create a backup', 'POST', `${archives}?dry_run=1`, 200, {});
	await write('a job that is no ID', 'POST', `${archives}?dry_run=1`, 422, { job: 'nightly' });
	await write('a job that does not cover the user', 'POST', `${archives}?dry_run=1`, 422, {
		job: '17000000000000',
	});
	await write(
		'restore everything',
		'POST',
		`${archives}/${archive.name}/restore?dry_run=1`,
		200,
		{},
	);
	await write('restore one site', 'POST', `${archives}/${archive.name}/restore?dry_run=1`, 200, {
		web: [archive.content.web[0]],
		cron: false,
	});
	await write(
		'restore what the archive lacks',
		'POST',
		`${archives}/${archive.name}/restore?dry_run=1`,
		422,
		{
			web: ['ctr-missing.example'],
		},
	);
	await write('restore nothing', 'POST', `${archives}/${archive.name}/restore?dry_run=1`, 422, {
		web: [],
		cron: false,
	});
	await write(
		'a selection that is no list',
		'POST',
		`${archives}/${archive.name}/restore?dry_run=1`,
		422,
		{
			dns: false,
		},
	);
	await write(
		'restore an unknown archive',
		'POST',
		`${archives}/${owner}.2000-01-01_00-00-00.tar/restore?dry_run=1`,
		404,
		{},
	);
	await write('delete an archive', 'DELETE', `${archives}/${archive.name}?dry_run=1`, 200);
	await write(
		'delete an unknown archive',
		'DELETE',
		`${archives}/${owner}.2000-01-01_00-00-00.tar?dry_run=1`,
		404,
	);
	const exclusions = `/api/v2/users/${owner}/backup-exclusions`;
	await write('set exclusions', 'PUT', `${exclusions}?dry_run=1`, 200, {
		web: ['shop.demo.test:public_html/cache'],
		user: ['.cache'],
	});
	await write('an exclusion with a comma', 'PUT', `${exclusions}?dry_run=1`, 422, { user: [',a'] });
	await client(owner)('a read key cannot back up', 'POST', `${archives}?dry_run=1`, 403, {});
	await client('demoreseller', 'write')(
		'a reseller backs up its customer',
		'POST',
		'/api/v2/users/democustomer/backups?dry_run=1',
		200,
		{},
	);
	await client('demoreseller', 'write')(
		'a reseller outside its tree',
		'POST',
		`${archives}?dry_run=1`,
		404,
		{},
	);
});

test('without incremental backups every snapshot route answers 404', async () => {
	const snapshots = `/api/v2/users/${owner}/snapshots`;
	const write = client(owner, 'write');
	await write('snapshots', 'GET', snapshots, 404);
	await write('create a snapshot', 'POST', `${snapshots}?dry_run=1`, 404, {});
	await write('one snapshot', 'GET', `${snapshots}/4f2a91c0`, 404);
	await write('its files', 'GET', `${snapshots}/4f2a91c0/files?path=tmp`, 404);
	await write('delete it', 'DELETE', `${snapshots}/4f2a91c0?dry_run=1`, 404);
	await write('restore it', 'POST', `${snapshots}/4f2a91c0/restore?dry_run=1`, 404, {});
	await write('a path with a type', 'POST', `${snapshots}/4f2a91c0/restore?dry_run=1`, 422, {
		path: 'tmp',
		type: 'web',
	});
	await write('a type without its object', 'POST', `${snapshots}/4f2a91c0/restore?dry_run=1`, 422, {
		type: 'db',
	});
	await write('an unknown type', 'POST', `${snapshots}/4f2a91c0/restore?dry_run=1`, 422, {
		type: 'users',
		object: 'x',
	});
});

test('destinations are for administrators', async () => {
	const admin = client('demoadmin');
	const destination = first(await admin('destinations', 'GET', destinations, 200));
	await admin('one destination', 'GET', `${destinations}/${destination.name}`, 200);
	await admin('an unknown destination', 'GET', `${destinations}/ctr-nosuch`, 404);
	for (const user of ['demoreseller', owner]) {
		await client(user)(`${user}: destinations`, 'GET', destinations, 403);
		await client(user, 'write')(`${user}: add one`, 'POST', `${destinations}?dry_run=1`, 403, {
			name: 'ctr-box',
			driver: 'local',
			fields: { PATH: '/backup/ctr-box' },
		});
	}
});

test('a destination is validated and planned without running', async () => {
	const write = client('demoadmin', 'write');
	const destination = first(await write('destinations', 'GET', destinations, 200));
	await write('add a local destination', 'POST', `${destinations}?dry_run=1`, 200, {
		name: 'ctr-box',
		driver: 'local',
		fields: { PATH: '/backup/ctr-box', DESCRIPTION: 'Contract', ENCRYPT: 'yes' },
	});
	await write('add an SFTP destination', 'POST', `${destinations}?dry_run=1`, 200, {
		name: 'ctr-sftp',
		driver: 'sftp',
		fields: { HOST: 'box.example.net', PORT: '23', USERNAME: 'u123', PATH: 'arc' },
		secrets: { PASSWORD: 'Ctr-pass-1' },
	});
	await write('a name in use', 'POST', `${destinations}?dry_run=1`, 409, {
		name: destination.name,
		driver: 'local',
		fields: { PATH: '/backup/ctr-x' },
	});
	await write('bad fields and no credentials', 'POST', `${destinations}?dry_run=1`, 422, {
		name: 'Box!',
		driver: 'sftp',
		fields: { HOST: 'bad host', PORT: '99999' },
	});
	await write('a system folder', 'POST', `${destinations}?dry_run=1`, 422, {
		name: 'ctr-loc',
		driver: 'local',
		fields: { PATH: '/etc/backup' },
	});
	await write('a password with a line break', 'POST', `${destinations}?dry_run=1`, 422, {
		name: 'ctr-ftp',
		driver: 'ftp',
		fields: { HOST: 'ftp.example.net', USERNAME: 'u1' },
		secrets: { PASSWORD: 'pass\nword' },
	});
	await write('a key that is no key', 'POST', `${destinations}?dry_run=1`, 422, {
		name: 'ctr-key',
		driver: 'sftp',
		fields: { HOST: 'box.example.net', USERNAME: 'u1' },
		secrets: { PRIVATE_KEY: 'nothing\nhere' },
	});
	await write('an unknown driver', 'POST', `${destinations}?dry_run=1`, 422, {
		name: 'ctr-gopher',
		driver: 'gopher',
	});
	await client('demoadmin')('a read key cannot add', 'POST', `${destinations}?dry_run=1`, 403, {
		name: 'ctr-box',
		driver: 'local',
		fields: { PATH: '/backup/ctr-box' },
	});
});

// A test of its own: the limiter window of one key must not turn over between the two runs.
test('a destination is changed, deleted and tested without running', async () => {
	const write = client('demoadmin', 'write');
	const destination = first(await write('destinations', 'GET', destinations, 200));
	const one = `${destinations}/${destination.name}`;
	await write('change a destination', 'PATCH', `${one}?dry_run=1`, 200, {
		fields: { DESCRIPTION: 'Contract run' },
	});
	await write('change nothing', 'PATCH', `${one}?dry_run=1`, 200, { fields: {} });
	await write('empty a required field', 'PATCH', `${one}?dry_run=1`, 422, { fields: { PATH: '' } });
	await write(
		'change an unknown destination',
		'PATCH',
		`${destinations}/ctr-nosuch?dry_run=1`,
		404,
		{},
	);
	await write('delete a destination', 'DELETE', `${one}?dry_run=1`, 200);
	await write('test a destination', 'POST', `${one}/check?dry_run=1`, 200, {});
	await write('a host key that is no fingerprint', 'POST', `${one}/check?dry_run=1`, 422, {
		accept: 'yes please',
	});
	await write(
		'test an unknown destination',
		'POST',
		`${destinations}/ctr-nosuch/check?dry_run=1`,
		404,
		{},
	);
});

test('jobs and their runs are read by administrators', async () => {
	const admin = client('demoadmin');
	const job = first(await admin('jobs', 'GET', jobs, 200));
	await admin('one job', 'GET', `${jobs}/${job.id}`, 200);
	await admin('an unknown job', 'GET', `${jobs}/179200000000`, 404);
	const run = first(await admin('runs', 'GET', runs, 200));
	await admin('the runs of a job', 'GET', `${runs}?job=${job.id}&status=partial`, 200);
	await admin('a page of runs', 'GET', `${runs}?limit=2`, 200);
	await admin('one run', 'GET', `${runs}/${run.id}`, 200);
	await admin('an unknown run', 'GET', `${runs}/17920000000000`, 404);
	await admin('an unknown state', 'GET', `${runs}?status=nope`, 422);
	await admin('a job that is no ID', 'GET', `${runs}?job=../x`, 422);
	for (const user of ['demoreseller', owner]) {
		await client(user)(`${user}: jobs`, 'GET', jobs, 403);
		await client(user)(`${user}: runs`, 'GET', runs, 403);
	}
});

test('a job is validated and planned without running', async () => {
	const write = client('demoadmin', 'write');
	const job = first(await write('jobs', 'GET', jobs, 200));
	const body = {
		name: 'Contract nights',
		engine: 'archive',
		schedule: 'daily:02:30',
		targets: [{ destination: 'local' }],
	};
	await write('add a job', 'POST', `${jobs}?dry_run=1`, 200, body);
	await write('add a paused snapshot job', 'POST', `${jobs}?dry_run=1`, 200, {
		...body,
		engine: 'snapshot',
		schedule: 'cron:30   2 * * 1-5',
		scope: 'users',
		users: [owner, owner],
		targets: [{ destination: 'local', keep_last: 24, daily: 7 }],
		enabled: false,
	});
	await write('no targets', 'POST', `${jobs}?dry_run=1`, 422, { ...body, targets: [] });
	for (const schedule of [
		'daily:25:00',
		'weekly:8:01:00',
		'monthly:31:01:00',
		'cron:rm -rf',
		'yearly',
	]) {
		await write(`the schedule ${schedule}`, 'POST', `${jobs}?dry_run=1`, 422, {
			...body,
			schedule,
		});
	}
	await write('a snapshot job that keeps nothing', 'POST', `${jobs}?dry_run=1`, 422, {
		...body,
		engine: 'snapshot',
	});
	await write('a users scope without users', 'POST', `${jobs}?dry_run=1`, 422, {
		...body,
		scope: 'users',
	});
	await write('the same destination twice', 'POST', `${jobs}?dry_run=1`, 422, {
		...body,
		targets: [{ destination: 'local' }, { destination: 'local' }],
	});
	await client(owner, 'write')('a user cannot add a job', 'POST', `${jobs}?dry_run=1`, 403, body);
});

// A test of its own: the limiter window of one key must not turn over between the two runs.
test('a job is changed, deleted and run without running', async () => {
	const write = client('demoadmin', 'write');
	const job = first(await write('jobs', 'GET', jobs, 200));
	const one = `${jobs}/${job.id}`;
	await write('rename a job', 'PATCH', `${one}?dry_run=1`, 200, { name: 'Contract renamed' });
	await write('pause a job', 'PATCH', `${one}?dry_run=1`, 200, { enabled: false });
	await write('change nothing', 'PATCH', `${one}?dry_run=1`, 200, {
		name: job.name,
		enabled: job.enabled,
	});
	await write('a bad name for an unknown job', 'PATCH', `${jobs}/179200000000?dry_run=1`, 404, {
		name: 'a"b',
	});
	await write('a bad name', 'PATCH', `${one}?dry_run=1`, 422, { name: 'a"b' });
	await write('delete a job', 'DELETE', `${one}?dry_run=1`, 200);
	await write('run a job now', 'POST', `${one}/run?dry_run=1`, 200, {});
	await write('run an unknown job', 'POST', `${jobs}/179200000000/run?dry_run=1`, 404, {});
	await client('demoadmin')('a read key cannot run a job', 'POST', `${one}/run?dry_run=1`, 403, {});
});
