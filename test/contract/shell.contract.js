// The shell endpoints and pages of the signed-in panel (E50 S2, S3) for each role: the command
// palette, the notification tray, the interface language, the server graphs and the style
// guide, and the guest answers of the same routes.
// Follows: web-app/app/Http/Controllers/Shell/*.php, StyleguideController.php
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time'] });

const JSON_ACCEPT = {
	headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
};
/**
 * The samples of a graph and its window are measured at the moment of the request: a new sample
 * can land between the two runs. The legend and the shape of the answer are still compared.
 */
const GRAPH = {
	volatile: [
		[/("data":)\[[\s\S]*\]/, '$1{samples}'],
		[/-?\d+(\.\d+)?(e[-+]?\d+)?(?=[,\]}])/g, '{n}'],
	],
};

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('palette', 'GET', '/_palette?q=demo');
	await browser.send('palette as JSON', 'GET', '/_palette?q=demo', JSON_ACCEPT);
	await browser.send('notifications as JSON', 'GET', '/_notifications', JSON_ACCEPT);
	await browser.send('graphs', 'GET', '/_rrd');
	await browser.send('style guide', 'GET', '/_styleguide');
	await browser.send('language', 'POST', '/_language', { form: { language: 'en' } });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: shell endpoints`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('palette without a query', 'GET', '/_palette', JSON_ACCEPT);
		await browser.send('palette for demo', 'GET', '/_palette?q=demo', JSON_ACCEPT);
		await browser.send('palette for a domain', 'GET', '/_palette?q=shop.demo', JSON_ACCEPT);
		await browser.send('palette for nothing', 'GET', '/_palette?q=zzzz-no-match', JSON_ACCEPT);
		await browser.send('notifications', 'GET', '/_notifications', JSON_ACCEPT);
		await browser.send(
			'acknowledge an unknown notification',
			'POST',
			'/_notifications/999999/acknowledge',
			{
				form: {},
				...JSON_ACCEPT,
			},
		);
		await browser.send('delete an unknown notification', 'DELETE', '/_notifications/999999', {
			form: {},
			...JSON_ACCEPT,
		});
		await browser.send('graphs of an unknown service', 'GET', '/_rrd?service=nope', {
			...JSON_ACCEPT,
			...GRAPH,
		});
		await browser.send('graphs of the load', 'GET', '/_rrd?service=la&period=daily', {
			...JSON_ACCEPT,
			...GRAPH,
		});
		await browser.send('graphs with an invalid period', 'GET', '/_rrd?period=century', {
			...JSON_ACCEPT,
			...GRAPH,
		});
		await browser.send('language: the same language', 'POST', '/_language', {
			form: { language: 'en' },
		});
		await browser.send('language: unknown', 'POST', '/_language', { form: { language: 'xx' } });
		await browser.send('language: as JSON', 'POST', '/_language', {
			form: { language: 'en' },
			...JSON_ACCEPT,
		});
		await browser.send('style guide', 'GET', '/_styleguide');
		await browser.send('a post without the CSRF token', 'POST', '/_language', {
			form: { _token: 'wrong', language: 'en' },
		});
		await browser.send('a page that does not exist', 'GET', '/no-such-page');
		await browser.send('a method the route does not take', 'PUT', '/_palette', { form: {} });
	});
}
