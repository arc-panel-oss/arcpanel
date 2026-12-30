// The system packages and the graphs of the server (E53 T14) for each role, with their refusals.
// Installing and removing a package takes minutes of APT work: the Playwright suite does it.
// Follows: web-app/app/Http/Controllers/Server/{SystemPackageController,RrdPageController}.php
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time', 'id'] });

const PAGE = '/server/packages';

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(user, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the catalog', 'GET', PAGE);
		for (const query of [
			'',
			'?period=weekly',
			'?period=triennially',
			'?period=x',
			'?period[]=weekly',
		]) {
			await browser.send(`the graphs ${query}`, 'GET', `/server/rrd${query}`);
		}
		const page = user === 'demoadmin' ? PAGE : '/account';
		for (const path of ['nosuch/add', 'nosuch/delete', 'python/purge', 'Python/add', 'x/add']) {
			await browser.change(path, 'POST', `${PAGE}/${path}`, { page });
		}
	});
}
