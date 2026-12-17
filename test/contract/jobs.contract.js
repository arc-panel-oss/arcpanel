// The job routes of E52 B0 (T2): the status of one job, which the task panels poll, and the
// tray of the shell, for the administrator, a reseller and a user. The test server's jobs are
// the server's own (backup job runs and Doctor runs started by cron), so the exchanges name
// finished jobs that both runs see alike.
// Follows: web-app/app/Http/Controllers/Jobs/JobController.php (status, tray)
import { before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const JSON_ACCEPT = { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };

/** The oldest finished job of the server, read once before the runs. */
let job;

before(() => {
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

test('administrator: the status of a job and the tray', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const get = (step, path) => browser.send(step, 'GET', path, { headers: JSON_ACCEPT });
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
