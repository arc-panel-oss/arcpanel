// The Updates page (E53 T17) for each role: the page, the pre-flight, the policy, the
// notifications and every refusal. No package is updated and nothing is rolled back: a task
// starts only on the server of the Playwright suite with E2E_UPDATE_RELEASE.
// Follows: web-app/app/Http/Controllers/Server/UpdateController.php
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time', 'id'] });

const PAGE = '/server/updates';
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** The minute of the last download of the manifest. */
const volatile = [[/Checked \w+ \d+, \d\d:\d\d/g, 'Checked {time}']];
// The free space of the disk, which other programs change between two requests
const disk = [[/\d+ MiB free/g, '{space} MiB free']];
let policy;

before(() => {
	policy = cli('v-list-sys-update-policy', ['json'], true);
	cli('v-change-sys-update-policy', ['notify', 'all', '02-04', '2']);
});

after(() => {
	const { POLICY, WINDOW_DAYS, WINDOW_HOURS, DELAY_DAYS } = policy;
	cli('v-change-sys-update-policy', [POLICY, WINDOW_DAYS, WINDOW_HOURS, String(DELAY_DAYS)]);
});

const form = (changes = {}) => ({
	policy: 'notify',
	'window_days[]': DAYS,
	window_from: '2',
	window_to: '4',
	delay_days: '2',
	...changes,
});

test('demoadmin', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('the page', 'GET', PAGE, { volatile });
	for (const version of ['3.0.0', '99.0.0~beta.1', 'x', '1.2']) {
		await browser.json(
			`pre-flight of ${version}`,
			'GET',
			`${PAGE}/releases/${version}/preflight`,
			undefined,
			{ redact: disk },
		);
	}
	const post = (step, action, fields) =>
		browser.change(step, 'POST', `${PAGE}/${action}`, {
			page: PAGE,
			form: fields,
			volatileAfter: volatile,
		});
	await post('check now', 'check');
	await post('the same policy', 'policy', form());
	await post(
		'another window',
		'policy',
		form({ 'window_days[]': ['sun', 'sat'], window_from: '23', window_to: '2' }),
	);
	await post('the policy off', 'policy', form({ policy: 'off', delay_days: '0' }));
	await post('patch releases', 'policy', form({ policy: 'patch', delay_days: '30' }));
	await post('no fields', 'policy', {});
	await post('the same hour', 'policy', form({ window_from: '3', window_to: '3' }));
	await post(
		'wrong values',
		'policy',
		form({
			policy: 'all',
			'window_days[]': ['mon', 'mon', 'funday'],
			window_from: '24',
			window_to: '25',
			delay_days: 'x',
		}),
	);
	await post('back to notify', 'policy', form());
	await post('resume', 'resume');
	for (const fields of [
		{},
		{ version: '1.2' },
		{ version: '99.0.0' },
		{ version: '99.0.0', confirm_attention: 'x' },
	]) {
		await post(`release ${JSON.stringify(fields)}`, 'release', fields);
	}
	await post('a wrong package', 'update', { package: 'bash' });
	await post('a rollback of no run', 'history/999999/rollback');
	await post('a rollback without a number', 'history/x/rollback');
});

for (const user of ['demoreseller', 'demouser']) {
	test(user, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the page', 'GET', PAGE);
		await browser.json('a pre-flight', 'GET', `${PAGE}/releases/3.0.0/preflight`);
		for (const action of [
			'check',
			'release',
			'update',
			'policy',
			'resume',
			'history/1/rollback',
			'notifications',
		]) {
			await browser.change(action, 'POST', `${PAGE}/${action}`, { page: '/account' });
		}
	});
}
