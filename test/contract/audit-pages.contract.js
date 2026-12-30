// The audit log page (E53 T8): the list, its filters and pages, the export and the check of the
// chain for each role. Every request adds an event, so the suite compares a fixed past range,
// whose files nobody writes any more; the pages without a range are compared without their rows.
// Follows: web-app/app/Http/Controllers/Audit/AuditController.php
import { test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day'], utc: true });

const DAY = 86_400_000;
/** The hashes of the chain cover the day of an event. */
const HASHES = [/\b[0-9a-f]{64}\b/g, '{hash}'];
const day = (back) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);

/** The newest day before yesterday that has events: 40 days at most. */
function pastDay() {
	for (let back = 2; back < 40; back++) {
		const found = cli('v-list-sys-audit', [day(back), day(back), '', 'json', '1', '0'], true);
		if (found.TOTAL > 0) {
			return day(back);
		}
	}
	return day(2);
}

const PAST = pastDay();
const DAYS = `from=${PAST}&to=${PAST}`;
/** Without the rows and numbers of a range that is still written. */
const SHORT = [
	[/<tr data-row[\s\S]*<\/tr>/g, '{rows}'],
	[/<nav class="ap-pager"[\s\S]*?<\/nav>/g, '{pages}'],
	[/<span>\d+–\d+ of \d+<\/span>/g, '{numbers}'],
	[/\d+ events from/g, '{number} events from'],
];

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the list, the export and the chain`, async () => {
		const browser = await new Browser().signIn(user);
		const get = (path, volatile = []) =>
			browser.send(`GET ${path.replaceAll(PAST, '{past}')}`, 'GET', path, {
				volatile: [HASHES, ...volatile],
			});
		await get('/audit', SHORT);
		await get('/audit?actor=&result=&page=2', SHORT);
		for (const query of [
			'',
			'&page=2',
			'&page=999',
			'&page=x',
			'&result=ok&channel=web',
			'&result=denied',
			'&actor=demoadmin&user=demoadmin&action=auth.',
			'&action=nothing.like.this',
		]) {
			await get(`/audit?${DAYS}${query}`);
		}
		await get(`/audit/verify?${DAYS}`);
		await get(`/audit/export?${DAYS}&format=csv`);
		// The size of the whole log grows with every request.
		await get(`/audit/export?${DAYS}&format=json&result=ok`, [[/"SIZE": \d+/g, '"SIZE": {size}']]);
		for (const query of [
			'result=maybe',
			'user=bad%20name',
			'from=2026-10-23&to=2026-10-01',
			'channel=x',
			'action=Bad',
			'actor=a%20b',
			'from=yesterday',
		]) {
			await get(`/audit?${query}`);
		}
		await get('/audit/export');
		await get('/audit/export?format=xml');
		await get('/audit/verify?result=maybe');
	});
}

test('the page after a refused filter', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('', 'GET', `/audit?${DAYS}`, { record: false });
	await browser.send('a refused filter', 'GET', '/audit?result=maybe&actor=demouser');
	await browser.send('the page after it', 'GET', `/audit?${DAYS}`);
});
