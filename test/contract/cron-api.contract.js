// The Cron group of REST API v2 (E51 T9, the pilot of N1–N4): the lists, one job from creation
// to deletion with every refusal, the dry runs and the e-mail reports, for the administrator, a
// reseller and a user. Jobs are made for `ctrnote` (setup-accounts.sh, owned by the
// administrator), which has none before and after each test.
// Follows: web-app/app/Http/Controllers/Api/V2/CronController.php
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, poolKey, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const OWNER = 'ctrnote';
const BASE = `/api/v2/users/${OWNER}`;
/** The time a job was made, and the start of a cross-user listing. */
const MOMENT = [
	[/"created_at":"[^"]*"/g, '"created_at":"{time}"'],
	[/"as_of":"[^"]*"/g, '"as_of":"{time}"'],
];

/** The owner starts every test and ends without jobs and reports. */
function reset() {
	for (const job of Object.keys(cli('v-list-cron-jobs', [OWNER, 'json'], true))) {
		cli('v-delete-cron-job', [OWNER, job, 'no']);
	}
	cli('v-delete-cron-reports', [OWNER]);
}

function addJob(command, schedule = ['0', '3', '*', '*', '*']) {
	cli('v-add-cron-job', [OWNER, ...schedule, command]);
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
after(reset);

// Each test stays well under a minute, so the window of its key's limiter never turns over in
// one run and not in the other.
const JOB = { schedule: '*/5 1-5 1,15 * 0', command: 'echo ctr' };
const FIELDS = ['*/5', '1-5', '1,15', '*', '0'];

test('administrator: create and read a job', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	await json(client, 'the empty list', 'GET', `${BASE}/cron-jobs`, auth);
	await json(client, 'plan a create', 'POST', `${BASE}/cron-jobs?dry_run=1`, auth, JOB);
	await json(client, 'create', 'POST', `${BASE}/cron-jobs`, auth, JOB);
	await json(client, 'create it again', 'POST', `${BASE}/cron-jobs`, auth, JOB);
	await json(client, 'create with a quote and markup', 'POST', `${BASE}/cron-jobs`, auth, {
		schedule: '0 3 * * 7',
		command: `echo 'a' "b" <i>&amp;</i> %d`,
	});
	await json(client, 'the list', 'GET', `${BASE}/cron-jobs`, auth);
	await json(client, 'a page of the list', 'GET', `${BASE}/cron-jobs?limit=1&offset=1`, auth);
	await json(client, 'one job', 'GET', `${BASE}/cron-jobs/2`, auth);
	await json(client, 'a missing job', 'GET', `${BASE}/cron-jobs/99`, auth);
	await json(client, 'an id that is not a number', 'GET', `${BASE}/cron-jobs/abc`, auth);
});

test('administrator: change and suspend a job', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	addJob('echo ctr', FIELDS);
	await json(client, 'plan a change', 'PATCH', `${BASE}/cron-jobs/1?dry_run=1`, auth, {
		command: 'echo planned',
	});
	await json(client, 'change the schedule', 'PATCH', `${BASE}/cron-jobs/1`, auth, {
		schedule: '0 6 * * *',
	});
	await json(client, 'change the command', 'PATCH', `${BASE}/cron-jobs/1`, auth, {
		command: 'echo changed',
	});
	await json(client, 'change nothing', 'PATCH', `${BASE}/cron-jobs/1`, auth, {});
	await json(client, 'change a missing job', 'PATCH', `${BASE}/cron-jobs/99`, auth, {
		command: 'echo x',
	});
	await json(client, 'plan a suspension', 'POST', `${BASE}/cron-jobs/1/suspend?dry_run=1`, auth);
	await json(client, 'suspend', 'POST', `${BASE}/cron-jobs/1/suspend`, auth);
	await json(client, 'suspend it again', 'POST', `${BASE}/cron-jobs/1/suspend`, auth);
	await json(client, 'unsuspend', 'POST', `${BASE}/cron-jobs/1/unsuspend`, auth);
	await json(client, 'unsuspend it again', 'POST', `${BASE}/cron-jobs/1/unsuspend`, auth);
});

test('administrator: delete a job', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	addJob('echo ctr', FIELDS);
	addJob('echo kept');
	await json(client, 'plan a deletion', 'DELETE', `${BASE}/cron-jobs/1?dry_run=1`, auth);
	await json(client, 'delete', 'DELETE', `${BASE}/cron-jobs/1`, auth);
	await json(client, 'delete it again', 'DELETE', `${BASE}/cron-jobs/1`, auth);
	await json(client, 'the job after the highest is next', 'POST', `${BASE}/cron-jobs`, auth, JOB);
});

test('administrator: validation of a job', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	addJob('echo kept');
	for (const [step, body] of [
		['nothing', {}],
		['a macro', { schedule: '@daily', command: 'echo x' }],
		['four fields', { schedule: '* * * *', command: 'echo x' }],
		['two spaces', { schedule: '*  * * * *', command: 'echo x' }],
		['a minute out of range', { schedule: '61 * * * *', command: 'echo x' }],
		['a step of zero', { schedule: '*/0 * * * *', command: 'echo x' }],
		['a line break', { schedule: '* * * * *', command: 'echo a\necho b' }],
		['numbers', { schedule: 5, command: 7 }],
		['a long command', { schedule: '* * * * *', command: 'x'.repeat(4097) }],
	]) {
		await json(client, `create: ${step}`, 'POST', `${BASE}/cron-jobs`, auth, body);
	}
	await json(client, 'change: a macro', 'PATCH', `${BASE}/cron-jobs/1`, auth, {
		schedule: '@hourly',
	});
	await json(client, 'change: a null byte', 'PATCH', `${BASE}/cron-jobs/1`, auth, {
		command: 'echo \u0000',
	});
	await json(client, 'an unknown user', 'GET', '/api/v2/users/nosuchuser/cron-jobs', auth);
	await json(client, 'a page out of range', 'GET', `${BASE}/cron-jobs?limit=0`, auth);
});

test('administrator: the e-mail reports', async () => {
	const client = new Browser();
	const auth = headers('demoadmin');
	await json(client, 'off', 'GET', `${BASE}/cron-reports`, auth);
	await json(client, 'plan on', 'PUT', `${BASE}/cron-reports?dry_run=1`, auth, { enabled: true });
	await json(client, 'on', 'PUT', `${BASE}/cron-reports`, auth, { enabled: true });
	await json(client, 'on again', 'PUT', `${BASE}/cron-reports`, auth, { enabled: 'yes' });
	await json(client, 'read on', 'GET', `${BASE}/cron-reports`, auth);
	await json(client, 'off by a number', 'PUT', `${BASE}/cron-reports`, auth, { enabled: 0 });
	await json(client, 'nothing', 'PUT', `${BASE}/cron-reports`, auth, {});
	await json(client, 'not a boolean', 'PUT', `${BASE}/cron-reports`, auth, { enabled: 'maybe' });
});

test('administrator: the cross-user list', async () => {
	const client = new Browser();
	const auth = headers('demoadmin', 'read');
	addJob('echo ten');
	addJob('echo two', ['*/2', '*', '*', '*', '*']);
	await json(client, 'one user', 'GET', `/api/v2/cron-jobs?user=${OWNER}`, auth);
	await json(client, 'one user, a page', 'GET', `/api/v2/cron-jobs?user=${OWNER}&limit=1`, auth);
	await json(
		client,
		'changed since',
		'GET',
		`/api/v2/cron-jobs?user=${OWNER}&updated_since=2000-01-01T00:00:00Z`,
		auth,
	);
	await json(
		client,
		'not changed since',
		'GET',
		`/api/v2/cron-jobs?user=${OWNER}&updated_since=2099-01-01T00:00:00Z`,
		auth,
	);
	await json(client, 'an invalid time', 'GET', '/api/v2/cron-jobs?updated_since=yesterday', auth);
	await json(client, 'an unknown user', 'GET', '/api/v2/cron-jobs?user=nosuchuser', auth);
});

test('reseller and user: their own tree', async () => {
	const client = new Browser();
	addJob('echo outside');
	const reseller = headers('demoreseller');
	await json(client, 'reseller: its tree', 'GET', '/api/v2/cron-jobs', reseller);
	await json(
		client,
		'reseller: a user outside',
		'GET',
		`/api/v2/cron-jobs?user=${OWNER}`,
		reseller,
	);
	await json(
		client,
		'reseller: the jobs of a customer',
		'GET',
		'/api/v2/users/democustomer/cron-jobs',
		reseller,
	);
	await json(client, 'reseller: a job outside', 'GET', `${BASE}/cron-jobs/1`, reseller);
	await json(client, 'reseller: suspend outside', 'POST', `${BASE}/cron-jobs/1/suspend`, reseller);
	await json(client, 'reseller: reports outside', 'PUT', `${BASE}/cron-reports`, reseller, {
		enabled: true,
	});
	const user = headers('demouser', 'area');
	await json(client, 'user: the cross-user list', 'GET', '/api/v2/cron-jobs', user);
	await json(client, 'user: its jobs', 'GET', '/api/v2/users/demouser/cron-jobs', user);
	await json(client, 'user: its reports', 'GET', '/api/v2/users/demouser/cron-reports', user);
	await json(client, 'user: another user', 'GET', `${BASE}/cron-jobs`, user);
	await json(client, 'user: create for another user', 'POST', `${BASE}/cron-jobs`, user, {
		schedule: '* * * * *',
		command: 'echo x',
	});
	const read = headers('demoadmin', 'read');
	await json(client, 'a read key creates', 'POST', `${BASE}/cron-jobs`, read, {
		schedule: '* * * * *',
		command: 'echo x',
	});
	await json(
		client,
		'a read key plans a deletion',
		'DELETE',
		`${BASE}/cron-jobs/1?dry_run=1`,
		read,
	);
});
