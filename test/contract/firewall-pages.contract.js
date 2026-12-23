// The firewall pages of the server (E53 T12): the rules, the address lists and the bans for each
// role, their validation errors and refusals, and the life of a rule, a list and a ban on
// documentation addresses. The suite removes what it added.
// Follows: web-app/app/Http/Controllers/Firewall/*.php
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { Browser, cli, suiteName } from './lib/client.js';

suiteName(import.meta.url);

const PAGE = '/server/firewall';
const BANS = `${PAGE}/bans`;
const LISTS = `${PAGE}/ipsets`;
const COMMENT = 'contract';
const LIST = 'contract-list';
const BANNED = '192.0.2.77';
/** The day and the time of what the suite adds. */
const TIMES = [
	[/\b20\d\d-\d\d-\d\d\b/g, '{day}'],
	[/\b\d\d:\d\d:\d\d\b/g, '{time}'],
];
const rules = () => Object.entries(cli('v-list-firewall', ['json'], true));
/** The position of the suite's own rule. */
const own = () => {
	const found = rules().find(([, rule]) => rule.COMMENT.startsWith(COMMENT));
	assert.ok(found, 'the rule of the suite exists');
	return found[0];
};

function clean() {
	for (const [id, rule] of rules().reverse()) {
		if (rule.COMMENT.startsWith(COMMENT)) {
			cli('v-delete-firewall-rule', [id]);
		}
	}
	if (LIST in cli('v-list-firewall-ipset', ['json'], true)) {
		cli('v-delete-firewall-ipset', [LIST]);
	}
	if (BANNED in cli('v-list-firewall-ban', ['json'], true)) {
		cli('v-delete-firewall-ban', [BANNED, 'SSH']);
	}
}

clean();
after(clean);

for (const user of ['demoadmin', 'demoreseller', 'demouser']) {
	test(`${user}: the pages`, async () => {
		const browser = await new Browser().signIn(user);
		for (const path of [
			PAGE,
			`${PAGE}/create`,
			`${PAGE}/1/edit`,
			`${PAGE}/9999/edit`,
			`${PAGE}/x/edit`,
			LISTS,
			`${LISTS}/create`,
			BANS,
			`${BANS}/create`,
		]) {
			await browser.send(`GET ${path}`, 'GET', path);
		}
	});

	test(`${user}: refused changes`, async () => {
		const browser = await new Browser().signIn(user);
		const page = user === 'demoadmin' ? PAGE : '/account';
		const send = (step, method, path, fields) =>
			browser.change(step, method, path, { page, form: fields });
		await send('delete an unknown rule', 'DELETE', `${PAGE}/9999`);
		await send('suspend an unknown rule', 'POST', `${PAGE}/9999/suspend`);
		await send('unsuspend an unknown rule', 'POST', `${PAGE}/9999/unsuspend`);
		await send('move an unknown rule', 'POST', `${PAGE}/9999/move/up`);
		await send('an unknown direction', 'POST', `${PAGE}/1/move/left`);
		await send('a bulk action without rules', 'POST', `${PAGE}/bulk`, { action: 'suspend' });
		await send('an unknown bulk action', 'POST', `${PAGE}/bulk`, { action: 'x', 'items[]': '1' });
		await send('an unknown rule in bulk', 'POST', `${PAGE}/bulk`, {
			action: 'suspend',
			'items[]': '9999',
		});
		await send('delete an unknown list', 'DELETE', `${LISTS}/nosuchlist`);
		await send('an unknown list in bulk', 'POST', `${LISTS}/bulk`, {
			action: 'delete',
			'items[]': 'nosuchlist',
		});
		await send('delete an unknown ban', 'DELETE', BANS, { item: 'SSH:192.0.2.99' });
		await send('delete a malformed ban', 'DELETE', BANS, { item: 'garbage' });
		await send('an unknown ban in bulk', 'POST', `${BANS}/bulk`, {
			action: 'delete',
			'items[]': 'SSH:192.0.2.99',
		});
	});
}

test('the forms with errors', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const add = (step, path, fields) =>
		browser.change(step, 'POST', path, { page: `${path}/create`, form: fields });
	const rule = {
		action: 'DROP',
		protocol: 'TCP',
		port: '65001',
		ip: '192.0.2.10',
		comment: COMMENT,
	};
	await add('an empty rule', PAGE, {});
	await add('a blank rule', PAGE, { action: '', protocol: '', port: '', ip: '', comment: '' });
	await add('an unknown action', PAGE, { ...rule, action: 'REJECT', protocol: 'SCTP' });
	await add('a comment with a tab', PAGE, { ...rule, comment: 'a\tb' });
	await add('long fields', PAGE, { ...rule, port: '1'.repeat(256), comment: 'c'.repeat(256) });
	await add('a port the command refuses', PAGE, { ...rule, port: '99999' });
	await add('an address the command refuses', PAGE, { ...rule, ip: 'nowhere' });
	await add('an empty list', LISTS, {});
	await add('a malformed list', LISTS, {
		name: 'a b',
		source: 'x',
		version: 'v5',
		autoupdate: 'x',
	});
	await add('a source the command refuses', LISTS, {
		name: LIST,
		source: '/root/nosuchfile.txt',
		version: 'v4',
		autoupdate: 'no',
	});
	await add('an empty ban', BANS, {});
	await add('a ban of an unknown chain', BANS, { ip: '192.0.2.9', chain: 'NOPE' });
	await add('a ban the command refuses', BANS, { ip: 'nowhere', chain: 'SSH' });
});

test('the life of a rule', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const send = (step, method, path, fields, page = PAGE) =>
		browser.change(step, method, path, {
			page,
			form: fields,
			volatile: TIMES,
			volatileAfter: TIMES,
		});
	const rule = {
		action: 'DROP',
		protocol: 'TCP',
		port: ' 65001 65002,,65003 ',
		ip: '192.0.2.10',
		comment: `${COMMENT} rule`,
	};
	await send('add', 'POST', PAGE, rule, `${PAGE}/create`);
	const edit = `${PAGE}/${own()}/edit`;
	await browser.send('the edit page', 'GET', edit, { volatile: TIMES });
	await send('change', 'POST', edit, { ...rule, port: '0', ip: '2001:db8::/32' }, edit);
	await send('a refused change', 'POST', edit, { ...rule, ip: 'nowhere' }, edit);
	await send('move up', 'POST', `${PAGE}/${own()}/move/up`);
	await send('move down', 'POST', `${PAGE}/${own()}/move/down`);
	await send('suspend', 'POST', `${PAGE}/${own()}/suspend`);
	await send('unsuspend', 'POST', `${PAGE}/${own()}/unsuspend`);
	await send('suspend in bulk', 'POST', `${PAGE}/bulk`, { action: 'suspend', 'items[]': own() });
	await send('delete', 'DELETE', `${PAGE}/${own()}`);
	await send('reload', 'POST', `${PAGE}/reload`);
});

test('the life of a ban', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const send = (step, method, path, fields, page = BANS) =>
		browser.change(step, method, path, {
			page,
			form: fields,
			volatile: TIMES,
			volatileAfter: TIMES,
		});
	const ban = { ip: BANNED, chain: 'SSH' };
	await send('ban', 'POST', BANS, ban, `${BANS}/create`);
	await send('unban', 'DELETE', BANS, { item: `SSH:${BANNED}` });
	await send('ban again', 'POST', BANS, ban, `${BANS}/create`);
	const items = { action: 'delete', 'items[]': `SSH:${BANNED}` };
	await send('unban in bulk', 'POST', `${BANS}/bulk`, items);
});
