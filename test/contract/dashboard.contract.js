// Follows: web-app/app/Http/Controllers/DashboardController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['day', 'time'] });

// Host measurements and the live sign-in history can change between recordings.
const ADMIN = {
	volatile: [
		[/(aria-valuenow=")\d+("[^>]*>\s*<path class="g-tick")/g, '$1{sample}$2'],
		[/(stroke-dasharray: )\d+( 100)/g, '$1{sample}$2'],
		[/(class="ap-gauge-value">)[^<]*/g, '$1{sample}'],
		[/(<small> \/ )[^<]*/g, '$1{sample}'],
		[/(<span>)(?:Load [^<]+|Swap [^<]+|\d+% used|[^<]+ free)(<\/span>)/g, '$1{sample}$2'],
		[/(data-label="Time" class="mono muted">)[^<]+/g, '$1{sign-in time}'],
		[/(data-label="IP address" class="mono">)[^<]+/g, '$1{sign-in address}'],
		[
			/(data-label="Result">\s*<span class="ap-badge is-)(?:ok|danger)("[^>]*>\s*<span class="dot"[^>]*><\/span>\s*)(?:Success|Failed)/g,
			'$1{tone}$2{sign-in result}',
		],
	],
};

test('guest: Dashboard requires sign-in', async () => {
	const page = await new Browser().send('dashboard', 'GET', '/');
	assert.equal(page.status, 302);
	assert.match(page.headers.get('location'), /\/login$/);
});

test('administrator: server health, accounts and community preference', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = await browser.send('dashboard', 'GET', '/', ADMIN);
	assert.equal(page.status, 200);
	assert.match(page.body, /Server health and accounts across every owner/);
	assert.match(page.body, /Recent sign-ins/);
	assert.match(page.body, /data-label="Result">[\s\S]*?\bSuccess\b/);
	assert.match(page.body, /Join the ArcPanel community/);
	browser.cookies.set('arc_ui', encodeURIComponent(JSON.stringify({ community: 'hidden' })));
	const hidden = await browser.send('community hidden', 'GET', '/', ADMIN);
	assert.equal(hidden.status, 200);
	assert.doesNotMatch(hidden.body, /Join the ArcPanel community/);
});

for (const [user, sections] of [
	['demoreseller', /Your customers, your plan and your own sites/],
	['demouser', /Your sites, mail and databases on this server/],
]) {
	test(`${user}: dashboard for the acting role`, async () => {
		const browser = await new Browser().signIn(user);
		const page = await browser.send('dashboard', 'GET', '/');
		assert.equal(page.status, 200);
		assert.match(page.body, sections);
		assert.doesNotMatch(page.body, /Join the ArcPanel community/);
	});
}

test('administrator impersonating a user sees the effective account', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('act as customer', 'POST', '/impersonate/democustomer', { form: {} });
	const page = await browser.send('dashboard', 'GET', '/');
	assert.equal(page.status, 200);
	assert.match(page.body, /Welcome, democustomer/);
	assert.match(page.body, /Your provider/);
	assert.doesNotMatch(page.body, /Server health and accounts across every owner/);
});
