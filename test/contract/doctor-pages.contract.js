// The Doctor (E53 T22) for each role: Server › Doctor, the domains of each account, the checks of
// one domain, the refusals, and one run of a domain and of the server followed to its end. No fix
// runs: the server decides which checks have one, and the Rust integration tests cover it.
// Follows: web-app/app/Http/Controllers/Doctor/DoctorController.php
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'id', 'server'] });

const owner = 'demouser';
const summary = (scope) => cli('v-list-sys-doctor', [scope, 'json'], true);
const [first] = summary(owner);
assert.ok(first, 'demouser has a domain');
const at = `/doctor/${owner}/${first.domain}`;
const volatile = [
	[/(?<=\\u0022)\d{14}(?=\\u0022)/g, '{job}'],
	[/\b\d{14}\b/g, '{job}'],
	[/20\d\d-\d\d-\d\d \d\d:\d\d:\d\d/g, '{time}'],
];

/** What a run of the page finds on the server: its frame is compared, its findings above. */
const FOUND = [
	[/data-doctor-score="\d+"/g, 'data-doctor-score="{score}"'],
	[/(?<=<span class="dot"><\/span>)Score \d+/g, 'Score {score}'],
	[/\d+ failed, \d+ warnings?, \d+ passed(?:, \d+ skipped)?/g, '{counts}'],
	[/<section class="ap-card ap-card-flush" data-doctor-group[\s\S]*<\/section>/g, '{checks}'],
];

// Fresh results, so that both runs start from the checks of the same moment. The updates, memory and
// file systems of the server are those of prepare-server.sh.
before(() => {
	process.env.DOCTOR_FIXTURES = '/root/demo-doctor';
	for (const scope of ['system', owner]) {
		cli('v-run-sys-doctor', [scope, '', 'cron', 'now']);
	}
});

/** Waits until the job the browser was sent to has ended. */
async function finished(answer) {
	const [, id] = /job=(\d{14})/.exec(answer.headers.get('location') ?? '') ?? [];
	assert.ok(id, 'the change started a job');
	for (let tries = 0; tries < 120; tries++) {
		const job = cli('v-list-job', [id, '0', 'json'], true);
		if (!['queued', 'running'].includes(job.STATUS)) {
			return job;
		}
		await sleep(1000);
	}
	throw new Error(`job ${id} did not end`);
}

for (const user of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			'/server/doctor',
			'/doctor',
			'/doctor/demoadmin',
			'/doctor/demoreseller',
			'/doctor/democustomer',
			`/doctor/${owner}`,
			'/doctor/ctr-ghost',
			at,
			`/doctor/${owner}/missing.example`,
			`/doctor/${owner}/nodot`,
			`/doctor/democustomer/${first.domain}`,
			`${at}?job=1`,
			`${at}?job=17900000000100`,
		]) {
			await browser.send(`the page ${path}`, 'GET', path, { volatile });
		}
	});

	test(`${user}: what is refused`, async () => {
		const browser = await new Browser().signIn(user);
		const send = (step, path) =>
			browser.change(step, 'POST', path, { page: '/account', volatileAfter: volatile });
		if (user !== 'demoadmin') {
			await send('run the server checks', '/server/doctor/run');
			await send('fix a server check', '/server/doctor/checks/server.fail2ban/fix');
		}
		await send('a server check that is none', '/server/doctor/checks/web.dns-a/fix');
		await send('run for no account', '/doctor/ctr-ghost/run');
		await send('run for a missing domain', `/doctor/${owner}/missing.example/run`);
		await send('fix a missing domain', `/doctor/${owner}/missing.example/checks/web.dns-a/fix`);
		await send('fix a server check of a domain', `${at}/checks/server.fail2ban/fix`);
		await send('fix a check that is none', `${at}/checks/web.ctr-missing/fix`);
	});
}

test('a run of one domain, followed on its page', async () => {
	const browser = await new Browser().signIn(owner);
	const { answer } = await browser.change('run', 'POST', `${at}/run`, {
		page: at,
		volatile,
		volatileAfter: [...volatile, [/apTask\(.*?\)"/g, 'apTask()"']],
	});
	const job = await finished(answer);
	assert.equal(job.TYPE, 'doctor.run');
	await browser.send('the page of the finished job', 'GET', `${at}?job=${job.ID}`, { volatile });
	await browser.send('no job of another page', 'GET', `/doctor/${owner}?job=1`, { volatile });
});

test('a run of the server checks', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = '/server/doctor';
	const { answer } = await browser.change('run', 'POST', `${page}/run`, {
		page,
		volatile,
		volatileAfter: [...volatile, ...FOUND, [/apTask\(.*?\)"/g, 'apTask()"']],
	});
	await finished(answer);
	await browser.send('the page after the run', 'GET', page, { volatile: [...volatile, ...FOUND] });
});
