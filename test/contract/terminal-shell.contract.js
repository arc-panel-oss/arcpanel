// The web terminal with a real shell (E53 T18, spec §5.5): the page and a ticket for each role,
// each ticket used on the terminal server behind /_shell/ of the app's own port, where a changed,
// an expired and a used one are refused, and the shell of an administrator who acts as a user
// runs as that user. run.sh starts the terminal server for this suite (setup-terminal.sh).
// Follows: web-app/app/Http/Controllers/TerminalController.php, src/deb/web-terminal/server.js
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { hostname } from 'node:os';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { BASE, Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const { WebSocket } = createRequire('/root/contract-terminal/')('ws');
const { config } = cli('v-list-sys-config', ['json'], true);
// The terminal server takes the origin of the panel only; the test listener sends it itself.
const origin = `https://${hostname()}:${config.BACKEND_PORT}`;
const redact = [[/"ticket":"[\w-]+\.[\w-]{43}"/g, '"ticket":"{ticket}"']];

async function ticketOf(browser, step) {
	const answer = await browser.json(step, 'POST', '/terminal/ticket', {}, { redact });
	assert.equal(answer.status, 200, step);
	return answer.data.ticket;
}

/** Opens a shell with `ticket`: the user it runs as, or the status the server refused it with. */
function shell(ticket) {
	return new Promise((resolve, reject) => {
		const socket = new WebSocket(
			`${BASE.replace('https:', 'wss:')}/_shell/`,
			`arcpanel.ticket.${ticket}`,
			{
				origin,
				rejectUnauthorized: false,
			},
		);
		let output = '';
		const late = setTimeout(() => {
			socket.terminate();
			reject(new Error('the shell gave no answer'));
		}, 15000);
		socket.on('open', () => socket.send('echo "<$(id -un)>"; exit\n'));
		socket.on('message', (data) => {
			output += data;
		});
		socket.on('unexpected-response', (_request, response) => {
			clearTimeout(late);
			socket.terminate();
			resolve(response.statusCode);
		});
		socket.on('error', () => {});
		socket.on('close', () => {
			clearTimeout(late);
			resolve(/<([a-z]+)>/.exec(output)?.[1] ?? 'no user');
		});
	});
}

for (const user of ['demoadmin', 'demoreseller', 'democustomer', 'demouser']) {
	test(`${user}: the page and its shell`, async () => {
		const browser = await new Browser().signIn(user);
		await browser.send('the page', 'GET', '/terminal');
		const ticket = await ticketOf(browser, 'a ticket');
		assert.equal(await shell(ticket), user);
		assert.equal(await shell(ticket), 401, 'a used ticket');
	});
}

test('a changed and an expired ticket are refused', async () => {
	const browser = await new Browser().signIn('demouser');
	await browser.send('a page with a token', 'GET', '/account', { record: false });
	const [payload, signature] = (await ticketOf(browser, 'one to change')).split('.');
	const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
	const root = Buffer.from(JSON.stringify({ ...claims, u: 'demoadmin' })).toString('base64url');
	assert.equal(await shell(`${root}.${signature}`), 401, 'the user changed');
	const flipped = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
	assert.equal(await shell(`${payload}.${flipped}`), 401, 'the signature changed');
	const late = await ticketOf(browser, 'one to expire');
	await sleep(32000);
	assert.equal(await shell(late), 401, 'an expired ticket');
});

test('an administrator who acts as a user gets the shell of that user', async () => {
	const browser = await new Browser().signIn('demoadmin');
	await browser.send('act as it', 'POST', '/impersonate/demouser', { form: {} });
	await browser.send('the page', 'GET', '/terminal');
	assert.equal(await shell(await ticketOf(browser, 'a ticket')), 'demouser');
});

test('a reseller who acts as a customer gets none', async () => {
	const browser = await new Browser().signIn('demoreseller');
	await browser.send('act as it', 'POST', '/impersonate/democustomer', { form: {} });
	await browser.send('the page', 'GET', '/terminal');
	const answer = await browser.json('a ticket', 'POST', '/terminal/ticket', {}, { redact });
	assert.equal(answer.status, 403);
});
