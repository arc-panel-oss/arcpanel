// The IP address pages of the server (E53 T11): the list and the forms for each role, the
// validation errors and refusals, the change of a name and back, and the refresh. A new NAT
// address rewrites the domains of every account, so it is left to the integration tests. Adding
// and removing an address change the network of the server, so only their refusals are compared
// (spec §6.4).
// Follows: web-app/app/Http/Controllers/Ips/IpController.php
import { test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['server'] });

const PAGE = '/server/ips';
// The refresh at the end sets the counters of the addresses again: both runs start behind one.
cli('v-update-sys-ip', []);
const [[IP, before]] = Object.entries(cli('v-list-sys-ips', ['json'], true));
const EDIT = `${PAGE}/${IP}/edit`;

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			PAGE,
			`${PAGE}/create`,
			EDIT,
			`${PAGE}/192.0.2.99/edit`,
			`${PAGE}/2001:db8::99/edit`,
			`${PAGE}/not-an-address/edit`,
		]) {
			await browser.send(`GET ${path}`, 'GET', path);
		}
	});

	test(`${user}: refused changes`, async () => {
		const browser = await new Browser().signIn(user);
		const page = user === 'demoadmin' ? PAGE : '/account';
		const send = (step, method, path, fields) =>
			browser.change(step, method, path, { page, form: fields });
		await send('delete an unknown address', 'DELETE', `${PAGE}/192.0.2.99`);
		await send('delete an unknown IPv6 address', 'DELETE', `${PAGE}/2001:db8::99`);
		await send('change an unknown address', 'POST', `${PAGE}/192.0.2.99/edit`, { shared: '1' });
		await send('a bulk action without items', 'POST', `${PAGE}/bulk`, { action: 'delete' });
		await send('an unknown bulk action', 'POST', `${PAGE}/bulk`, { action: 'stop', 'items[]': IP });
		await send('a malformed bulk item', 'POST', `${PAGE}/bulk`, {
			action: 'delete',
			'items[]': 'x y',
		});
		await send('an unknown bulk item', 'POST', `${PAGE}/bulk`, {
			action: 'delete',
			'items[]': '192.0.2.99',
		});
	});
}

test('the form of a new address', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = `${PAGE}/create`;
	const store = (step, fields) => browser.change(step, 'POST', PAGE, { page, form: fields });
	const good = { ip: '192.0.2.50', netmask: '255.255.255.0', interface: 'lo', owner: 'demouser' };
	await store('empty', {});
	await store('blank', { ip: '', netmask: '', interface: '', owner: '' });
	await store('malformed', {
		...good,
		ip: 'x',
		netmask: 'y z',
		name: 'a b',
		nat: 'n',
		shared: 'maybe',
	});
	await store('unknown interface and owner', { ...good, interface: 'wlan9', owner: 'nosuchuser' });
	await store('long', {
		...good,
		ip: '1'.repeat(46),
		netmask: '1'.repeat(46),
		name: 'a'.repeat(256),
	});
});

test('the change of a name and back', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const update = (step, fields) => browser.change(step, 'POST', EDIT, { page: EDIT, form: fields });
	const now = {
		...(before.STATUS === 'shared' && { shared: '1' }),
		owner: before.OWNER,
		name: before.NAME,
		nat: before.NAT,
	};
	await update('nothing changed', now);
	await update('malformed', { ...now, owner: 'nosuchuser', name: 'a b', nat: 'n' });
	await update('a name', { ...now, name: 'ip.contract.test' });
	await update('back', now);
	await browser.change('refresh', 'POST', `${PAGE}/refresh`, { page: PAGE });
});
