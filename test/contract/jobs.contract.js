// The Jobs pages (E53 T7) and the job routes of E52 B0 (T2): the list with its filters, one job
// with its log, cancel, retry and rebuild, the status of one job, which the task panels poll, and
// the tray of the shell, for the administrator, a reseller and a user. The jobs of the server are
// its own (backup job runs and Doctor runs started by cron), so the exchanges name finished ones
// that both runs see alike; the jobs of `ctrnote` are records this suite writes, with the same ids
// and times in both runs.
// Follows: web-app/app/Http/Controllers/Jobs/JobController.php
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, removeJobs, RUN, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time', 'id'], since: (Number(RUN) - 3600) * 1000 });

const JSON_ACCEPT = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

const JOBS = '/usr/local/arcpanel/data/jobs';
const OWNER = 'ctrnote';

/** `Y-m-d H:i:s` of the server, `seconds` after an hour before the run. */
function time(seconds) {
	const at = new Date((Number(RUN) - 3600 + seconds) * 1000);
	const pad = (number) => String(number).padStart(2, '0');
	return (
		`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ` +
		`${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`
	);
}

const id = (number) => `${Number(RUN) - 3600}${String(number).padStart(4, '0')}`;

/** Writes a job of `ctrnote`, as func/job.sh keeps it. */
function writeJob(number, fields, log = '', argv = []) {
	const record = {
		ID: id(number),
		TYPE: 'backup.user',
		USER: OWNER,
		OWNER: 'admin',
		ACTOR: 'cli',
		OBJECT: `user:${OWNER}`,
		ARGS: `v-backup-user ${OWNER}`,
		STATUS: 'succeeded',
		EXIT: '0',
		ERROR: '',
		UNIT: '',
		PID: '',
		QUEUED: time(number),
		START: time(number + 1),
		END: time(number + 126),
		HEARTBEAT: '',
		ATTEMPTS: '1',
		RETRY_OF: '',
		RESOURCE: '',
		UPDATED: time(number + 126),
		...fields,
	};
	const line = Object.entries(record)
		.map(([key, value]) => `${key}='${value}'`)
		.join(' ');
	const base = `${JOBS}/${record.ID}`;
	writeFileSync(`${base}.conf`, `${line}\n`, { mode: 0o640 });
	writeFileSync(`${base}.log`, log, { mode: 0o640 });
	if (argv.length > 0) {
		writeFileSync(`${base}.argv`, argv.map((word) => `${word}\0`).join(''), { mode: 0o600 });
	}
	return record.ID;
}

/** v-update-sys-jobs starts queued jobs each minute: a queued record waits for a quiet moment. */
async function awayFromCron() {
	while (new Date().getSeconds() > 50 || new Date().getSeconds() < 15) {
		await sleep(1000);
	}
}

const DONE = 1;
const FAILED = 2;
const PHP_TASK = 3;
const RETRIED = 4;
const QUEUED = 5;

function clean() {
	removeJobs(`USER='${OWNER}'`);
}

after(clean);

/** The job is a Doctor run: its log ends with the score of the server at that moment. */
const SCORE = [[/server: score \d+ \(\d+ failed, \d+ warnings\)/g, 'server: score {score}']];

/** The oldest finished job of the server, read once before the runs. */
let job;

before(() => {
	clean();
	writeJob(DONE, {}, 'Backup of <b>ctrnote</b>\n100 % & done\n');
	writeJob(
		FAILED,
		{
			OBJECT: 'user:ctrghost',
			ARGS: 'v-backup-user ctrghost',
			STATUS: 'failed',
			EXIT: '3',
			ERROR: 'user ctrghost does not exist',
		},
		'Error: user ctrghost does not exist\n',
		['/usr/local/arcpanel/bin/v-backup-user', 'ctrghost'],
	);
	writeJob(PHP_TASK, {
		TYPE: 'docker.rollback',
		OBJECT: `docker:${OWNER}:kuma`,
		ARGS: `v-run-docker-app-task ${OWNER} kuma rollback`,
		STATUS: 'cancelled',
		EXIT: '',
		ERROR: 'cancelled by cli',
		START: '',
	});
	writeJob(RETRIED, {
		TYPE: 'letsencrypt.domain',
		OBJECT: 'web:ctrnote.example',
		STATUS: 'failed',
		EXIT: '1',
		ACTOR: 'demoadmin',
		RETRY_OF: id(FAILED),
		END: time(4 + 3725),
	});
	const jobs = Object.values(cli('v-list-jobs', ['all', 'json'], true));
	job = jobs
		.filter((row) => row.USER === 'system' && row.END !== '')
		.map((row) => row.ID)
		.sort()[0];
	if (!job) {
		throw new Error('the test server needs a finished job of the server');
	}
});

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('tray', 'GET', '/jobs/tray', { headers: JSON_ACCEPT });
	await browser.send('status', 'GET', `/jobs/${job}/status`);
});

test('administrator: rebuild, then the list with its filters', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const list = (step, query) => browser.send(step, 'GET', `/jobs?${query}`);
	const from = '/jobs?user=nobody';
	const rebuilt = await browser.send('', 'GET', from, { record: false });
	assert.equal(rebuilt.status, 200);
	const answer = await browser.send('rebuild', 'POST', '/jobs/rebuild', { form: {} });
	assert.equal(answer.status, 302);
	await list('after the rebuild', 'user=nobody');
	const all = await list('the jobs of an account', `user=${OWNER}`);
	assert.match(all.body, new RegExp(`data-job-id="${id(DONE)}"`));
	await list('one status', `user=${OWNER}&status=failed`);
	await list('one type', `user=${OWNER}&type=docker.rollback`);
	await list('a type prefix', `user=${OWNER}&type=backup.*`);
	await list('a period', `user=${OWNER}&period=day`);
	await list('every filter', `user=${OWNER}&period=week&status=succeeded&type=backup.user`);
	await list('a page past the end', `user=${OWNER}&page=3`);
	await list('a page that is no number', `user=${OWNER}&page=x`);
	await list('empty filters', `user=${OWNER}&status=&type=&period=`);
	for (const [step, query] of [
		['an unknown status', 'status=bogus'],
		['a bad type', 'type=A%20b'],
		['a bad user', 'user=a%2Fb'],
		['an unknown period', 'period=year'],
		['a long type', `type=${'a'.repeat(65)}`],
	]) {
		await list(step, query);
	}
});

test('administrator: the status of a job and the tray', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const get = (step, path) =>
		browser.send(step, 'GET', path, { headers: JSON_ACCEPT, volatile: SCORE });
	await get('the end of the log', `/jobs/${job}/status`);
	await get('from the start', `/jobs/${job}/status?offset=0`);
	await get('from an offset', `/jobs/${job}/status?offset=40`);
	await get('past the end', `/jobs/${job}/status?offset=99999999`);
	await get('an empty offset', `/jobs/${job}/status?offset=`);
	await get('a negative offset', `/jobs/${job}/status?offset=-1`);
	await get('an offset that is not a number', `/jobs/${job}/status?offset=x`);
	await get('a gone job', '/jobs/17000000000000/status');
	await get('a malformed id', '/jobs/123/status');
	await get('the tray', '/jobs/tray');
	await browser.send('the tray as a page', 'GET', '/jobs/tray');
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user}: the server's jobs are hidden`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('a job of the server', 'GET', `/jobs/${job}/status`, {
			headers: JSON_ACCEPT,
		});
		await browser.send('the tray', 'GET', '/jobs/tray', { headers: JSON_ACCEPT });
	});
}

test('guests: the pages and the actions', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', '/jobs');
	await browser.send('job', 'GET', `/jobs/${id(DONE)}`);
	await browser.send('cancel', 'POST', `/jobs/${id(DONE)}/cancel`, { form: {} });
});

test('administrator: one job', async () => {
	const browser = await new Browser().signIn('demoadmin');
	for (const [step, number] of [
		['a finished job', DONE],
		['a failed job', FAILED],
		['a cancelled job of an app', PHP_TASK],
		['a retried job of a domain', RETRIED],
	]) {
		const page = await browser.send(step, 'GET', `/jobs/${id(number)}`);
		assert.equal(page.status, 200);
	}
	await browser.send('a job of the server', 'GET', `/jobs/${job}`);
	await browser.send('a gone job', 'GET', '/jobs/17000000000000');
	await browser.send('a malformed id', 'GET', '/jobs/123');
});

test('administrator: cancel and retry', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = `/jobs/${id(DONE)}`;
	await browser.change('cancel a finished job', 'POST', `${page}/cancel`, { page });
	await browser.change('retry a finished job', 'POST', `${page}/retry`, { page });
	await browser.change('retry a type without retry', 'POST', `/jobs/${id(PHP_TASK)}/retry`, {
		page,
	});
	await browser.change('retry without its command', 'POST', `/jobs/${id(RETRIED)}/retry`, { page });
	await browser.change('cancel a gone job', 'POST', '/jobs/17000000000000/cancel', { page });
	await awayFromCron();
	const queued = writeJob(QUEUED, { STATUS: 'queued', EXIT: '', START: '', END: '' });
	await browser.send('a queued job', 'GET', `/jobs/${queued}`);
	await browser.change('cancel a queued job', 'POST', `/jobs/${queued}/cancel`, {
		page,
		volatileAfter: [[/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, '{time}']],
	});
	// The job runs again and fails at once: its account does not exist.
	await browser.send('', 'GET', `/jobs/${id(FAILED)}`, { record: false });
	const answer = await browser.send('retry a failed job', 'POST', `/jobs/${id(FAILED)}/retry`, {
		form: {},
		volatile: [[/\/jobs\/\d{14}/g, '/jobs/{id}']],
		volatileHeaders: ['location'],
	});
	assert.equal(answer.status, 302);
	assert.doesNotMatch(answer.headers.get('location'), new RegExp(id(FAILED)));
});

for (const user of ['demoreseller', 'demouser']) {
	test(`${user}: only the jobs in its scope`, async () => {
		const browser = await new Browser().signIn(user);
		const page = '/jobs?type=no.such-type';
		await browser.send('the list', 'GET', page);
		await browser.send('another tenant', 'GET', `/jobs?user=${OWNER}`);
		await browser.send('a job of another tenant', 'GET', `/jobs/${id(DONE)}`);
		await browser.change('cancel it', 'POST', `/jobs/${id(DONE)}/cancel`, { page });
		await browser.change('retry it', 'POST', `/jobs/${id(FAILED)}/retry`, { page });
		await browser.change('rebuild', 'POST', '/jobs/rebuild', { page });
	});
}
