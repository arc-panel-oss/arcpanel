// The Tasks group of REST API v2 (E51 T8): one task by its id, the lists of the job index with
// filters and pages, and the refusals of cancel and retry, for the administrator, a reseller and
// a user. The test server's jobs are the server's own (backup job runs and Doctor runs started by
// cron), so the exchanges name finished jobs that both runs see alike and filters that a new run
// of cron does not change. No exchange starts or stops a job: cancel and retry are compared on
// the answers that run no command (a finished job, a type that cannot be retried, another
// tenant). Follows: web-app/app/Http/Controllers/Api/V2/TaskController.php
import { before, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'] });

const ACCEPT = { Accept: 'application/json' };

/** The oldest failed and the oldest succeeded job of the server, read once before the runs. */
let failed;
let succeeded;

before(() => {
	const jobs = Object.values(cli('v-list-jobs', ['all', 'json'], true));
	const oldest = (status) =>
		jobs
			.filter((job) => job.USER === 'system' && job.STATUS === status && job.END !== '')
			.map((job) => job.ID)
			.sort()[0];
	failed = oldest('failed');
	succeeded = oldest('succeeded');
	if (!failed || !succeeded) {
		throw new Error('the test server needs a failed and a succeeded job of the server');
	}
});

function headers(user, kind = 'read') {
	return { ...ACCEPT, Authorization: `Bearer ${poolKey(user, kind)}` };
}

test('administrator: one task by every form of its id', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	await client.send('a failed job', 'GET', `/api/v2/tasks/job:${failed}`, { headers: auth });
	await client.send('its last two lines', 'GET', `/api/v2/tasks/job:${failed}?lines=2`, {
		headers: auth,
	});
	await client.send('a succeeded job', 'GET', `/api/v2/tasks/job:${succeeded}`, { headers: auth });
	await client.send('another source', 'GET', `/api/v2/tasks/sys:${failed}`, { headers: auth });
	await client.send('a gone job', 'GET', '/api/v2/tasks/job:17000000000000', { headers: auth });
	await client.send('a malformed id', 'GET', '/api/v2/tasks/job:123', { headers: auth });
	await client.send('an unknown source', 'GET', `/api/v2/tasks/nonsense:${failed}`, {
		headers: auth,
	});
	await client.send('lines out of range', 'GET', `/api/v2/tasks/job:${failed}?lines=0`, {
		headers: auth,
	});
	await client.send('lines not a number', 'GET', `/api/v2/tasks/job:${failed}?lines=x`, {
		headers: auth,
	});
});

test('administrator: the lists with filters and pages', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	await client.send('failed backup runs', 'GET', '/api/v2/tasks?type=backup.job&status=failed', {
		headers: auth,
	});
	await client.send(
		'failed backup runs, second page',
		'GET',
		'/api/v2/tasks?type=backup.*&status=failed&limit=1&offset=1',
		{ headers: auth },
	);
	await client.send(
		'failed runs since a day',
		'GET',
		'/api/v2/tasks?status=failed&type=backup.job&since=2026-11-30T00:00:00Z',
		{ headers: auth },
	);
	await client.send('jobs of a user', 'GET', '/api/v2/tasks?user=demouser', { headers: auth });
	await client.send(
		'invalid filters',
		'GET',
		'/api/v2/tasks?status=lost&type=A&user=a%20b&since=next%20friday&limit=0',
		{ headers: auth },
	);
	await client.send('the tasks of a user', 'GET', '/api/v2/users/demouser/tasks', {
		headers: auth,
	});
	await client.send('an unknown user', 'GET', '/api/v2/users/nosuchuser/tasks', { headers: auth });
	await client.send('a page of a user', 'GET', '/api/v2/users/demouser/tasks?limit=0', {
		headers: auth,
	});
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user}: the jobs of the server are hidden`, async () => {
		const client = new Browser();
		const auth = headers(user);
		await client.send('a job of the server', 'GET', `/api/v2/tasks/job:${failed}`, {
			headers: auth,
		});
		await client.send('the system tasks', 'GET', '/api/v2/system/tasks', { headers: auth });
		await client.send('the tasks it sees', 'GET', '/api/v2/tasks', { headers: auth });
		await client.send('its own tasks', 'GET', `/api/v2/users/${user}/tasks`, { headers: auth });
		await client.send('another tenant', 'GET', '/api/v2/users/demoadmin/tasks', {
			headers: auth,
		});
	});
}

test('demoreseller: the tasks of its customer', async () => {
	const client = new Browser();
	await client.send('a customer', 'GET', '/api/v2/users/democustomer/tasks', {
		headers: headers('demoreseller'),
	});
});

test('cancel and retry refused before any command', async () => {
	const client = new Browser();
	const admin = headers('demoadmin', 'write');
	await client.send('cancel a finished job', 'POST', `/api/v2/tasks/job:${failed}/cancel`, {
		headers: admin,
	});
	await client.send('retry a succeeded job', 'POST', `/api/v2/tasks/job:${succeeded}/retry`, {
		headers: admin,
	});
	await client.send('cancel a gone job', 'POST', '/api/v2/tasks/job:17000000000000/cancel', {
		headers: admin,
	});
	const reseller = headers('demoreseller', 'write');
	await client.send(
		'a reseller cancels a server job',
		'POST',
		`/api/v2/tasks/job:${failed}/cancel`,
		{
			headers: reseller,
		},
	);
	await client.send(
		'a reseller retries a server job',
		'POST',
		`/api/v2/tasks/job:${failed}/retry`,
		{
			headers: reseller,
		},
	);
	await client.send('a read key cancels', 'POST', `/api/v2/tasks/job:${failed}/cancel`, {
		headers: headers('demoadmin', 'read'),
	});
});
