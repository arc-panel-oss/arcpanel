// A job that runs while the panel service restarts (E53 T17, spec §5.4): the update page polls
// its job in the browser and must read it to its end after arcpanel-web was restarted, with the
// session it had before. The job is a test type of its own that only sleeps; it is removed
// afterwards. On PHP the panel service is not restarted, so both records hold the same steps.
// Follows: web-app/app/Http/Controllers/JobController.php
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { APP, Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['id'] });

const PANEL = '/usr/local/arcpanel';
const TYPES = `${PANEL}/func/job.d/contract.sh`;
const COMMAND = `${PANEL}/bin/v-contract-job-test`;
const JOBS = `${PANEL}/data/jobs`;
const volatile = [
	[/\b\d{12,14}\b/g, '{id}'],
	[/20\d\d-\d\d-\d\d[T ]\d\d:\d\d:\d\d/g, '{time}'],
	[/"elapsed":\d+/g, '"elapsed":"{n}"'],
];

function cleanUp() {
	for (const file of existsSync(JOBS) ? readdirSync(JOBS) : []) {
		if (
			file.endsWith('.conf') &&
			readFileSync(`${JOBS}/${file}`, 'utf8').includes("TYPE='contract.")
		) {
			const id = file.slice(0, -5);
			for (const name of readdirSync(JOBS).filter((name) => name.startsWith(`${id}.`))) {
				rmSync(`${JOBS}/${name}`, { force: true });
			}
		}
	}
	rmSync(TYPES, { force: true });
	rmSync(COMMAND, { force: true });
}

before(() => {
	cleanUp();
	mkdirSync(`${PANEL}/func/job.d`, { recursive: true });
	writeFileSync(TYPES, 'job_type_add contract.sleep v-contract-job-test immediate object no 60\n');
	writeFileSync(COMMAND, '#!/bin/bash\n# info: test command\necho first\nsleep 12\necho last\n', {
		mode: 0o755,
	});
});

after(cleanUp);

function start() {
	const script = `source /etc/arcpanel/arcpanel.conf
		source $ARCPANEL/func/main.sh
		source $ARCPANEL/func/tenancy.sh
		source $ARCPANEL/func/job.sh
		source_conf $ARCPANEL/conf/arcpanel.conf
		job_start contract.sleep system contract demoadmin -- v-contract-job-test || exit 1
		echo "$JOB_ID"`;
	return execFileSync('bash', ['-c', script], { encoding: 'utf8' }).trim();
}

const serviceId = () =>
	execFileSync('systemctl', ['show', '-p', 'MainPID', '--value', 'arcpanel-web.service'], {
		encoding: 'utf8',
	}).trim();

test('the signed-in browser reads the job to its end across a restart', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const id = start();
	const status = (step) =>
		browser.json(step, 'GET', `/jobs/${id}/status`, undefined, { volatile, redact: volatile });
	const running = await status('while it runs');
	assert.equal(running.status, 200);
	assert.match(JSON.stringify(running.data), /running/);
	if (APP === 'rust') {
		const earlier = serviceId();
		execFileSync('systemctl', ['restart', 'arcpanel-web.service']);
		assert.notEqual(serviceId(), earlier, 'the service is a new process');
	}
	const later = await status('after the restart');
	assert.match(JSON.stringify(later.data), /running/, 'the job still runs');
	await sleep(15000);
	const done = await status('at its end');
	assert.match(JSON.stringify(done.data), /succeeded/);
	assert.match(JSON.stringify(done.data), /last/, 'with the rest of its log');
});
