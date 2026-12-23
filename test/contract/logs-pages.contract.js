// The log pages of an account (E53 T8): the action log and the login history for each role, their
// refusals, and the deletion of both. The logs of the accounts grow with every run, so the pages
// of a full log are compared without their rows; the rows are compared on the short logs after a
// deletion.
// Follows: web-app/app/Http/Controllers/Logs/LogController.php
import { test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const VOLATILE = [
	[/\b20\d\d-\d\d-\d\d\b/g, '{day}'],
	[/\b\d\d:\d\d:\d\d\b/g, '{time}'],
];
/** Without the rows of the table and their number. */
const SHORT = [
	...VOLATILE,
	[/<tr data-row[\s\S]*<\/tr>/g, '{rows}'],
	[/\d+ log records?/g, '{number of records}'],
];

const page = (browser, step, path, volatile = SHORT) =>
	browser.send(step, 'GET', path, { volatile });

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the logs`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			'/logs',
			'/logs?owner=demouser',
			`/logs/${user}`,
			`/logs/${user}/auth`,
			'/logs/democustomer',
			'/logs/democustomer/auth',
			'/logs/demouser',
			'/logs/nosuchuser',
			'/logs/nosuchuser/auth',
		]) {
			await page(browser, `GET ${path}`, path);
		}
	});
}

test('the rows of a short log', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const remove = (step, path) =>
		browser.change(step, 'DELETE', path, { page: path, volatileAfter: VOLATILE });
	await remove('delete the log', '/logs/demouser');
	for (const [level, category, message] of [
		['Info', 'Web', 'Contract line one'],
		['Warning', 'System', '<b>Contract</b> line "two"'],
		['Error', 'Mail', 'Contract line three'],
	]) {
		cli('v-log-action', ['demouser', level, category, message]);
	}
	await page(browser, 'the short log', '/logs/demouser', VOLATILE);
	await remove('delete the log again', '/logs/demouser');
	await remove('delete the logins', '/logs/demouser/auth');
	await page(browser, 'no logins', '/logs/demouser/auth', VOLATILE);
	const ghost = '/logs/nosuchuser';
	await browser.change('delete an unknown log', 'DELETE', ghost, { page: '/logs/demouser' });
});

test('a customer log is not deleted by its reseller', async () => {
	const browser = await new Browser().signIn('demoreseller');
	for (const path of ['/logs/democustomer', '/logs/democustomer/auth', '/logs/demouser']) {
		await browser.change(`delete ${path}`, 'DELETE', path, { page: '/logs/demoreseller' });
	}
});
