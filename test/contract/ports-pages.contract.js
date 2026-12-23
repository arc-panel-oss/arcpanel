// The port pages (E53 T15) for each role: the own ports, the pool of a reseller, Server › Ports,
// every refusal, and the life of an allocation, a reserved port and a request. The suite works
// on ports 35000-35009 and 35500 and checks at its end that the registry is as it found it.
// Follows: web-app/app/Http/Controllers/Ports/*.php
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const SERVER = '/server/ports';
const BLOCK = '35000-35009';
const RESERVED = '35500';
const ACCOUNTS = ['demoreseller', 'democustomer', 'demouser'];
const entries = (user) =>
	cli('v-list-user-ports', [user, 'json'], true).ENTRIES.map(
		(entry) => `${user} ${entry.PORT} ${entry.APP} ${entry.PUBLIC_OK} ${entry.PUBLIC}`,
	);
const notes = () => Object.keys(cli('v-list-user-notifications', ['demoreseller', 'json'], true));
let held;
let noted;

function clean() {
	for (const entry of cli('v-list-user-ports', ['demouser', 'json'], true).ENTRIES) {
		if (Number(entry.START) >= 35000 && Number(entry.END) <= 35009) {
			cli('v-delete-user-port', ['demouser', entry.PORT, 'force']);
		}
	}
	const { RESERVED: reserved } = cli('v-list-sys-ports', ['json'], true);
	if (reserved.some((entry) => entry.PORT === RESERVED)) {
		cli('v-delete-sys-port-reserved', [RESERVED]);
	}
}

before(() => {
	clean();
	held = ACCOUNTS.flatMap(entries);
	noted = notes();
});

after(() => {
	clean();
	for (const id of notes().filter((id) => !noted.includes(id))) {
		cli('v-delete-user-notification', ['demoreseller', id]);
	}
	assert.deepEqual(ACCOUNTS.flatMap(entries), held);
});

const sender = (browser, page) => (step, method, path, fields) =>
	browser.change(step, method, path, { page, form: fields });

for (const user of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
	test(`${user}: the pages and what is refused`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the own ports', 'GET', '/ports');
		await browser.send('the server', 'GET', SERVER);
		const admin = user === 'demoadmin';
		const send = sender(browser, admin ? SERVER : '/ports');
		for (const target of ['demouser', 'democustomer', 'demoreseller', 'ctr-ghost']) {
			const path = `/ports/${target}`;
			const step = (name) => `${target}: ${name}`;
			await send(step('reserve no protocol'), 'POST', `${path}/reserve`, {
				proto: 'icmp',
				port: '65536',
				comment: "a'b",
			});
			await send(step('release no port'), 'POST', `${path}/30030/release`);
			await send(step('release a wrong range'), 'POST', `${path}/30031-30030/release`);
			await send(step('public without a value'), 'POST', `${path}/30030/public`);
			await send(step('public without a port'), 'POST', `${path}/30030/public`, { public: 'yes' });
			await send(step('may be public, no value'), 'POST', `${path}/30030/public-ok`);
			await send(step('may not be public'), 'POST', `${path}/30030/public-ok`, { public_ok: 'no' });
			await send(step('take back'), 'POST', `${path}/30030/reclaim`);
			await send(step('delete no port'), 'DELETE', `${path}/30030`);
			await send(step('a path that is no range'), 'DELETE', `${path}/x`);
			await send(step('give nothing'), 'POST', `${path}/give`);
			await send(step('give no range'), 'POST', `${path}/give`, { mode: 'range', range: 'x' });
			await send(step('give too many'), 'POST', `${path}/give`, { mode: 'count', count: '9999' });
		}
		await send('request nothing', 'POST', '/ports/request');
		await send('request with markup', 'POST', '/ports/request', { count: '0', reason: '<b>' });
		for (const action of ['allocate', 'range', 'reserved', 'register', 'adopt', 'close-rule']) {
			await send(`server: ${action} without fields`, 'POST', `${SERVER}/${action}`);
		}
		await send('server: delete no reservation', 'DELETE', `${SERVER}/reserved/${RESERVED}`);
	});
}

test('the forms of the server with errors', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const send = sender(browser, SERVER);
	const allocate = { user: 'demouser', mode: 'range', range: BLOCK };
	const post = (step, action, fields) => send(step, 'POST', `${SERVER}/${action}`, fields);
	await post('an unknown account', 'allocate', { ...allocate, user: 'ctr-ghost' });
	await post('a wrong range', 'allocate', { ...allocate, range: '35000;id', comment: '<b>' });
	await post('a wrong count', 'allocate', { ...allocate, mode: 'count', count: '10001' });
	await post('an unknown mode', 'allocate', { ...allocate, mode: 'x' });
	await post('ports of another account', 'allocate', { ...allocate, range: '30000-30001' });
	await post('a range that ends first', 'range', { start: '40000', end: '30000' });
	await post('a range out of bounds', 'range', { start: '1000', end: '70000' });
	await post('a range past allocated ports', 'range', { start: '31000', end: '39999' });
	await post('a wrong reservation', 'reserved', { range: 'x', comment: '<b>' });
	await send('delete a system reservation', 'DELETE', `${SERVER}/reserved/22`);
	await post('register to no account', 'register', {
		user: 'ctr-ghost',
		port: '35001',
		proto: 'tcp',
	});
	await post('link a rule to no port', 'adopt', { port: '35001', rule: '9999' });
	await post('delete no rule', 'close-rule', { rule: '9999' });
});

test('the life of an allocation', async () => {
	const admin = await new Browser().signIn('demoadmin');
	const user = await new Browser().signIn('demouser');
	const server = sender(admin, SERVER);
	const own = sender(user, '/ports');
	const mine = '/ports/demouser';
	await server('allocate', 'POST', `${SERVER}/allocate`, {
		user: 'demouser',
		mode: 'range',
		range: BLOCK,
		comment: 'contract',
	});
	await own('reserve a port', 'POST', `${mine}/reserve`, {
		proto: 'tcp',
		port: '35000',
		comment: 'web app',
	});
	await own('reserve the next one', 'POST', `${mine}/reserve`, { proto: 'udp' });
	await own('open a port that must stay private', 'POST', `${mine}/35000/public`, {
		public: 'yes',
	});
	await server('allow public use', 'POST', `${mine}/35000/public-ok`, { public_ok: 'yes' });
	await own('open it', 'POST', `${mine}/35000/public`, { public: 'yes' });
	await user.send('the own ports', 'GET', '/ports');
	await admin.send('the server', 'GET', SERVER);
	await own('link a rule as a user', 'POST', `${mine}/35000/public`, { public: 'yes', rule: '1' });
	await own('open a free range', 'POST', `${mine}/35002-35009/public`, { public: 'yes' });
	await own('close it', 'POST', `${mine}/35000/public`, { public: 'no' });
	await server('forbid public use', 'POST', `${mine}/35000/public-ok`, { public_ok: 'no' });
	await own('release it', 'POST', `${mine}/35000/release`);
	await server('delete a port in use', 'DELETE', `${mine}/35001`);
	await server('delete it anyway', 'DELETE', `${mine}/35001`, { force: '1' });
});

test('the settings of the server and a request', async () => {
	const admin = await new Browser().signIn('demoadmin');
	const server = sender(admin, SERVER);
	await server('reserve a port', 'POST', `${SERVER}/reserved`, {
		range: RESERVED,
		comment: 'monitoring',
	});
	await server('delete the reservation', 'DELETE', `${SERVER}/reserved/${RESERVED}`);
	await server('the same range', 'POST', `${SERVER}/range`, { start: '30000', end: '39999' });
	await server('repair', 'POST', `${SERVER}/repair`);
	const customer = await new Browser().signIn('democustomer');
	await sender(customer, '/ports')('ask for ports', 'POST', '/ports/request', {
		count: '3',
		reason: 'For a staging app',
	});
});
