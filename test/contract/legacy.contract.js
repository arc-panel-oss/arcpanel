// Redirects of ArcPanel 1.x bookmarks to the panel routes (E50 S3, T17), as a guest and for
// each role, with object pages of the demo accounts.
// Follows: web-app/app/Http/Controllers/LegacyRedirectController.php, app/View/LegacyUrls.php
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const FIXED = [
	'/app',
	'/app/',
	'/app/?owner=demouser',
	'/app/web/domains/?owner=demouser',
	'/app//example.net/x',
	'/app/%2Fexample.net/x/',
	'/app/web?z=one+two&a[]=1&a[]=2',
	'/list/web/',
	'/list/web',
	'/list/web/index.php',
	'/add/web/',
	'/list/user/',
	'/add/user/',
	'/list/package/',
	'/edit/package/?package=default',
	'/edit/firewall/?rule=2',
	'/edit/firewall/?rule=x',
	'/edit/ip/?ip=10.0.0.10',
	'/list/server/?cpu&mem',
	'/edit/server/nginx/',
	'/edit/server/whitelabel/',
	'/list/rrd/?period=weekly',
	'/fm/',
	'/logout/',
	'/list/nothing/',
	'/edit/user/',
	'/list/stats/?user=demouser',
];

const OBJECT = [
	'/edit/web/?domain=shop.demo.test',
	'/edit/web/?domain=shop.demo.test&user=demouser',
	'/edit/web/?domain=admin.demo.test&user=demoadmin',
	'/list/web-log?domain=shop.demo.test&type=error',
	'/download/web-log/?domain=shop.demo.test&type=access',
	'/edit/dns/?domain=shop.demo.test&record_id=4',
	'/edit/mail/?domain=shop.demo.test&account=info',
	'/list/backup/incremental/?snapshot=0123abcd&browse=yes',
	'/generate/ssl/?domain=shop.demo.test',
	'/edit/db/?database=demouser_app',
	'/edit/cron/?job=1',
];

test('as a guest', async () => {
	const browser = new Browser();
	for (const path of [...FIXED, ...OBJECT]) {
		await browser.send(`GET ${path}`, 'GET', path);
	}
	await browser.send('HEAD /list/web/', 'HEAD', '/list/web/');
	await browser.send('POST /list/web/', 'POST', '/list/web/', { form: {} });
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`as ${user}`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [...FIXED.filter((p) => p !== '/logout/'), ...OBJECT]) {
			await browser.send(`GET ${path}`, 'GET', path);
		}
	});
}
