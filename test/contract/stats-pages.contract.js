// Follows: web-app/app/Http/Controllers/SearchController.php,
// web-app/app/Http/Controllers/Stats/StatsController.php
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['month'] });

const get = async (browser, name, path, status = 200) => {
	const page = await browser.send(name, 'GET', path);
	assert.equal(page.status, status, `${name}: ${path}`);
	return page.body;
};

test('guest: both pages ask for the sign-in', async () => {
	const browser = new Browser();
	for (const path of ['/stats', '/search?q=demo']) {
		const page = await browser.send(path, 'GET', path);
		assert.equal(page.status, 302);
		assert.match(page.headers.get('location'), /\/login$/);
	}
});

test('administrator: the server totals and the months of one account', async () => {
	const browser = await new Browser().signIn('demoadmin');
	assert.match(await get(browser, 'server totals', '/stats'), /Totals of every account/);
	assert.match(await get(browser, 'one account', '/stats?owner=demouser'), /Usage of demouser/);
	assert.match(await get(browser, 'spaces', '/stats?owner=%20demouser%20'), /Usage of demouser/);
	assert.match(await get(browser, 'empty owner', '/stats?owner='), /Totals of every account/);
	assert.match(await get(browser, 'owner list', '/stats?owner[]=demouser'), /Totals of every/);
	await get(browser, 'unknown account', '/stats?owner=ctrghost', 404);
});

test('reseller: the totals of the tree and one customer', async () => {
	const browser = await new Browser().signIn('demoreseller');
	assert.match(await get(browser, 'tree totals', '/stats'), /your account and your customers/);
	assert.match(
		await get(browser, 'customer', '/stats?owner=democustomer'),
		/Usage of democustomer/,
	);
	assert.match(await get(browser, 'own', '/stats?owner=demoreseller'), /Usage of demoreseller/);
	await get(browser, 'another tenant', '/stats?owner=demouser', 404);
});

test('user: its own months', async () => {
	const browser = await new Browser().signIn('demouser');
	assert.match(await get(browser, 'own months', '/stats'), /Usage of demouser/);
	assert.match(await get(browser, 'own by name', '/stats?owner=demouser'), /Usage of demouser/);
	await get(browser, 'another account', '/stats?owner=democustomer', 404);
});

test('administrator acting as a customer sees the months of the customer', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('act as customer', 'POST', '/impersonate/democustomer', { form: {} });
	assert.match(await get(browser, 'months', '/stats'), /Usage of democustomer/);
	await get(browser, 'another account', '/stats?owner=demouser', 404);
	await get(browser, 'search', '/search?q=demo');
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: search`, async () => {
		const browser = await new Browser().signIn(user);
		for (const [name, query] of [
			['no query', ''],
			['empty query', '?q='],
			['a list in place of the text', '?q[]=demo'],
			['one character', '?q=d'],
			['one character with spaces', '?q=%20d%20'],
			['two characters of one letter each', '?q=%C3%A9%C3%A9'],
		]) {
			const page = await browser.send(name, 'GET', `/search${query}`);
			assert.equal(page.status, 200, name);
		}
		assert.match(await get(browser, 'objects', '/search?q=demo'), /<table class="ap-table"/);
		assert.match(await get(browser, 'pages', '/search?q=cron'), /Pages and actions/);
		await get(browser, 'two words', '/search?q=demo%20test');
		const none = await get(browser, 'nothing', '/search?q=%3Cb%3Ezzqq%3C/b%3E');
		assert.match(none, /Nothing matches &lt;b&gt;zzqq&lt;\/b&gt;\./);
	});
}

test('another language', async () => {
	const { demouser } = cli('v-list-user', ['demouser', 'json'], true);
	cli('v-change-user-language', ['demouser', 'de']);
	try {
		const browser = await new Browser().signIn('demouser');
		await get(browser, 'months', '/stats');
		await get(browser, 'results', '/search?q=demo');
		await get(browser, 'nothing', '/search?q=zzqq');
	} finally {
		cli('v-change-user-language', ['demouser', demouser.LANGUAGE || 'en']);
	}
});
