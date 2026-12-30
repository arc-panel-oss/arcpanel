// The services page of the server and the configuration editors (E53 T10): the list and the
// reports for each role, the refusals, the actions on `cron`, and one file saved with and without
// an error. The restart of the server, a stop, and the panel's own service are compared on their
// refusals only (spec §6.4).
// Follows: web-app/app/Http/Controllers/Server/{ServiceController,ServiceConfigController}.php
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server', 'time'] });

const PAGE = '/server/services';
const VSFTPD = `${PAGE}/vsftpd/config`;
/** Uptime, processor, memory and load differ between two requests. */
const LIVE = [
	[/(data-col="(?:uptime|cpu|memory)"[^>]*data-sort-value=")[^"]*("[^>]*>)[^<]*/g, '$1{n}$2{n}'],
	[/\d+ (?:minutes?|hours?|days?)\b/g, '{uptime}'],
	[/\d+\.\d+ \/ \d+\.\d+ \/ \d+\.\d+/g, '{load}'],
];
/** The text of a report. */
const REPORT = [[/(<pre [^>]*>)[\s\S]*?(<\/pre>)/g, '$1{report}$2']];

const original = readFileSync('/etc/vsftpd.conf', 'utf8');
/** As the editor holds it: the command writes the last line end again. */
const text = original.replace(/\n$/, '');

after(() => {
	assert.equal(readFileSync('/etc/vsftpd.conf', 'utf8'), original, 'vsftpd.conf is unchanged');
});

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the list', 'GET', PAGE, { volatile: LIVE });
		for (const kind of ['cpu', 'mem', 'disk', 'net', 'web', 'dns', 'mail', 'db', 'swap', 'x1']) {
			const path = `${PAGE}/status/${kind}`;
			await browser.send(`the report ${kind}`, 'GET', path, { volatile: REPORT });
		}
		for (const service of [
			'nginx',
			'apache2',
			'mariadb',
			'bind9',
			'dovecot',
			'exim4',
			'spamd',
			'vsftpd',
			'fail2ban',
			'ssh',
			'cron',
			'arcpanelweb',
			'php',
			'php-fpm',
			'nftables',
			'iptables',
			'web-terminal',
			'postgresql',
			'httpd',
			'memcached',
			'NGINX',
		]) {
			await browser.send(`the editor ${service}`, 'GET', `${PAGE}/${service}/config`);
		}
	});

	test(`${user}: refused changes`, async () => {
		const browser = await new Browser().signIn(user);
		const post = (step, path, fields) =>
			browser.change(step, 'POST', path, {
				page: user === 'demoadmin' ? PAGE : '/account',
				form: fields,
				volatileAfter: LIVE,
			});
		await post('an unknown service', `${PAGE}/nosuch/restart`);
		await post('an unknown action', `${PAGE}/cron/reload`);
		await post('stop the panel', `${PAGE}/arcpanel/stop`);
		await post('a bulk action without items', `${PAGE}/bulk`, { action: 'restart' });
		await post('an unknown bulk action', `${PAGE}/bulk`, { action: 'reload', 'items[]': 'cron' });
		await post('an unknown bulk item', `${PAGE}/bulk`, { action: 'restart', 'items[]': 'nosuch' });
		await post('a bulk stop of the panel', `${PAGE}/bulk`, {
			action: 'stop',
			'items[]': 'arcpanel',
		});
		await post('restart without the name', `${PAGE}/restart-server`);
		await post('restart with another name', `${PAGE}/restart-server`, { hostname: 'other' });
	});
}

test('actions on cron', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const post = (step, path, fields) =>
		browser.change(step, 'POST', path, { page: PAGE, form: fields, volatileAfter: LIVE });
	await post('restart cron', `${PAGE}/cron/restart`);
	await post('start cron', `${PAGE}/cron/start`);
	await post('restart cron in bulk', `${PAGE}/bulk`, { action: 'restart', 'items[]': 'cron' });
});

test('saving a file', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('the editor', 'GET', VSFTPD);
	const save = (step, data, path = VSFTPD) => browser.json(step, 'POST', path, data);
	const file = { index: 0, content: text, restart: false };
	await save('the same text', file);
	await save('the same text with a restart', { ...file, restart: true });
	await save('Windows line ends', { ...file, content: text.replaceAll('\n', '\r\n') });
	await save('no fields', {});
	await save('wrong fields', { index: 'x', content: ['a'], restart: 'maybe' });
	await save('a high index', { ...file, index: 21 });
	await save('a file the editor lacks', { ...file, index: 1 });
	await save('the system crontab', file, `${PAGE}/cron/config`);
	await save('an unknown editor', file, `${PAGE}/memcached/config`);
	await save('too long', { ...file, content: 'x'.repeat(1_048_577) });
});

test('saving a file as others', async () => {
	for (const user of ['demoreseller', 'demouser']) {
		const browser = await new Browser().signIn(user);
		await browser.send('a page', 'GET', '/account');
		const data = { index: 0, content: 'x', restart: false };
		await browser.json(`save as ${user}`, 'POST', VSFTPD, data);
	}
});
