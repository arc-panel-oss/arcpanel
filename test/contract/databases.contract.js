// The database pages (E52 B2, T15): the list with its owner filter, the add and edit forms, single
// and bulk actions, the dump that nginx sends and the sign-on to phpMyAdmin, for the
// administrator, a reseller and a user, with the refusals: no token (419), another tenant (404), a
// suspended owner (403), validation errors and a command that fails. The databases are made for
// `ctrnote` (setup-accounts.sh). No record keeps a password or a sign-on token.
// Follows: web-app/app/Http/Controllers/Databases/{DatabaseController,DatabaseActionController}.php
import { randomBytes } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';

import { Browser, cli, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { volatile: keptUsers('ctrnote') });

const OWNER = 'ctrnote';
const LIST = '/db';
const CREATE = '/db/create';
const BASE = `/db/${OWNER}/${OWNER}_box`;
const EDIT = `${BASE}/edit`;
const SECRET = `Ct9${randomBytes(12).toString('hex')}X`;
const redact = [[new RegExp(SECRET, 'g'), '{password}']];
const token = {
	once: { token: /name="arcpanel_token" value="([^"]+)"/ },
	volatile: [[/name="exp" value="\d+"/g, 'name="exp" value="{time}"']],
};

/** The owner starts every test with the database `box`, and ends without any. */
function clean() {
	cli('v-unsuspend-user', [OWNER]);
	for (const name of Object.keys(cli('v-list-databases', [OWNER, 'json'], true))) {
		cli('v-delete-database', [OWNER, name]);
	}
}

function reset() {
	clean();
	cli('v-add-database', [OWNER, 'box', 'box', SECRET, 'mysql', 'localhost', 'utf8mb4']);
}

/** A change whose answer never shows the password of the run. */
async function change(browser, step, method, path, options) {
	const { answer, page } = await browser.change(step, method, path, { redact, ...options });
	if (`${answer.body}${page?.body ?? ''}`.includes(SECRET)) {
		throw new Error(`${step}: the password is shown again`);
	}
	return answer;
}

const database = (changes = {}) => ({
	database: 'new',
	dbuser: 'new',
	password: SECRET,
	type: 'mysql',
	host: 'localhost',
	charset: 'utf8mb4',
	...changes,
});

beforeEach(reset);
after(clean);

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('list', 'GET', LIST);
	await browser.send('add page', 'GET', CREATE);
	await browser.send('edit page', 'GET', EDIT);
	await browser.send('store', 'POST', LIST, { form: { database: 'new' } });
	await browser.send('sign-on', 'POST', `${BASE}/phpmyadmin`, { form: {} });
});

test('user: a database from creation to deletion', async () => {
	const browser = await new Browser().signIn(OWNER);
	const added = `/db/${OWNER}/${OWNER}_new`;
	await browser.send('list', 'GET', LIST);
	await browser.send('list, a page out of range', 'GET', `${LIST}?page=9`);
	await browser.send('add page', 'GET', CREATE);
	await change(browser, 'create', 'POST', LIST, { page: CREATE, form: database() });
	await change(browser, 'create it again, which fails', 'POST', LIST, {
		page: CREATE,
		form: database({ charset: 'latin1' }),
	});
	await change(browser, 'suspend', 'POST', `${added}/suspend`, { page: LIST });
	await change(browser, 'suspend it again, which fails', 'POST', `${added}/suspend`, {
		page: LIST,
	});
	await browser.send('edit page of a suspended database', 'GET', `${added}/edit`);
	await change(browser, 'unsuspend from the edit page', 'POST', `${added}/unsuspend`, {
		page: `${added}/edit`,
	});
	await change(browser, 'delete', 'DELETE', added, { page: LIST });
	await change(browser, 'delete it again', 'DELETE', added, { page: LIST });
	await change(browser, 'delete the last one', 'DELETE', BASE, { page: LIST });
	await browser.send('add page after a change', 'GET', CREATE);
});

test('user: validation errors and the old input', async () => {
	const browser = await new Browser().signIn(OWNER);
	const cases = {
		'no fields': {},
		'a weak password': database({ password: 'weak' }),
		'names with other characters': database({ database: 'a-b', dbuser: 'a b' }),
		'long names': database({ database: 'a'.repeat(65), dbuser: 'a'.repeat(33) }),
		'an address out of format': database({ email: 'nope' }),
		'a type the server lacks': database({ type: 'pgsql' }),
		'a host the server lacks': database({ host: 'db.ctr.test' }),
		'an unknown charset': database({ charset: 'klingon' }),
		'fields out of format': database({ type: 'My SQL', host: 'a b', owner: '-x' }),
	};
	for (const [name, form] of Object.entries(cases)) {
		await change(browser, `create: ${name}`, 'POST', LIST, { page: CREATE, form });
	}
	await browser.send('create as JSON', 'POST', LIST, {
		form: { database: '' },
		headers: { Accept: 'application/json' },
	});
});

test('user: the edit form', async () => {
	const browser = await new Browser().signIn(OWNER);
	const save = (step, form) => change(browser, `edit: ${step}`, 'POST', EDIT, { page: EDIT, form });
	await browser.send('edit page', 'GET', EDIT);
	await save('unchanged', { dbuser: 'box', password: '' });
	await save('another user and a password', { dbuser: 'other', password: SECRET });
	await save('a weak password', { dbuser: 'other', password: 'weak' });
	await save('no user', { dbuser: '' });
	await save('a user out of format', { dbuser: 'a b' });
	await save('a user the command refuses', { dbuser: 'a'.repeat(32), password: SECRET });
});

test('user: bulk actions', async () => {
	cli('v-add-database', [OWNER, 'two', 'two', SECRET, 'mysql', 'localhost', 'utf8mb4']);
	const browser = await new Browser().signIn(OWNER);
	const bulk = (step, action, items, path = `${LIST}/bulk`) =>
		change(browser, `bulk: ${step}`, 'POST', path, {
			page: LIST,
			form: { action, ...(items && { 'items[]': items }) },
		});
	const [one, two] = [`${OWNER}/${OWNER}_box`, `${OWNER}/${OWNER}_two`];
	await bulk('suspend two', 'suspend', [one, two, one]);
	await bulk('unsuspend with one that fails', 'unsuspend', [one, `${OWNER}/${OWNER}_none`]);
	await bulk('no items', 'delete');
	await bulk('an unknown action', 'drop', [one]);
	await bulk('a malformed item', 'delete', [one, 'a b']);
	await bulk('another tenant', 'suspend', [one, 'demouser/demouser_x']);
	await bulk('rebuild is for administrators', 'rebuild', [one]);
	await bulk('delete both', 'delete', [one, two], `${LIST}/bulk?owner=${OWNER}`);
});

test('user: refusals', async () => {
	const browser = await new Browser().signIn(OWNER);
	await change(browser, 'create without a token', 'POST', LIST, {
		page: CREATE,
		form: database({ _token: '' }),
	});
	await browser.send('list of another tenant', 'GET', `${LIST}?owner=demouser`);
	await browser.send('add page for another tenant', 'GET', `${CREATE}?owner=demouser`);
	await change(browser, 'create for another tenant', 'POST', LIST, {
		page: CREATE,
		form: database({ owner: 'demouser' }),
	});
	for (const [name, base] of Object.entries({
		'another tenant': '/db/demouser/demouser_x',
		'an unknown database': `/db/${OWNER}/${OWNER}_none`,
	})) {
		await browser.send(`${name}: edit page`, 'GET', `${base}/edit`);
		for (const action of ['edit', 'suspend', 'unsuspend', 'download', 'phpmyadmin']) {
			await change(browser, `${name}: ${action}`, 'POST', `${base}/${action}`, {
				page: LIST,
				form: { dbuser: 'x' },
			});
		}
		await change(browser, `${name}: delete`, 'DELETE', base, { page: LIST });
	}
	await browser.send('a method the route does not take', 'GET', `${BASE}/suspend`);
	await browser.send('a name out of format', 'GET', `/db/${OWNER}/a.b/edit`);
});

test('the dump and the sign-on', async () => {
	const browser = await new Browser().signIn(OWNER);
	const { answer } = await browser.change('download', 'POST', `${BASE}/download`, {
		page: LIST,
		gunzip: true,
		// The dump names the second it was made in.
		volatile: [[/^-- Dump completed on .*$/m, '-- Dump completed']],
		volatileHeaders: ['content-disposition', 'content-length', 'etag', 'last-modified'],
	});
	const name = answer.headers.get('content-disposition') ?? '';
	if (!/^attachment; filename="ctrnote_ctrnote_box_mysql_[\w.-]+\.sql\.gz"$/.test(name)) {
		throw new Error(`the dump has another name: ${name}`);
	}
	await browser.change('sign-on', 'POST', `${BASE}/phpmyadmin`, { page: LIST, ...token });
	cli('v-suspend-database', [OWNER, `${OWNER}_box`]);
	await browser.change('sign-on of a suspended database', 'POST', `${BASE}/phpmyadmin`, {
		page: LIST,
	});
});

test('administrator: the databases of another user', async () => {
	const admin = await new Browser().signIn('demoadmin');
	const filtered = `${LIST}?owner=${OWNER}`;
	await admin.send('administrator: list of an owner', 'GET', filtered);
	await admin.send('administrator: list of nobody', 'GET', `${LIST}?owner=ctrnobody`);
	await admin.send('administrator: add page', 'GET', CREATE);
	await admin.send('administrator: add page for an owner', 'GET', `${CREATE}?owner=${OWNER}`);
	await change(admin, 'administrator: create', 'POST', LIST, {
		page: `${CREATE}?owner=${OWNER}`,
		form: database({ owner: OWNER }),
	});
	await admin.send('administrator: edit page', 'GET', EDIT);
	await change(admin, 'administrator: rebuild', 'POST', `${LIST}/bulk?owner=${OWNER}`, {
		page: filtered,
		form: { action: 'rebuild', 'items[]': [`${OWNER}/${OWNER}_box`] },
	});
	cli('v-suspend-user', [OWNER]);
	await admin.send('administrator: act as it', 'POST', `/impersonate/${OWNER}`, { form: {} });
	await admin.send('acting as a suspended user: list', 'GET', LIST);
	await admin.send('acting as a suspended user: edit page', 'GET', EDIT);
	await admin.change('acting as a suspended user: sign-on', 'POST', `${BASE}/phpmyadmin`, {
		page: LIST,
	});
});

test('user: a suspended account reads only', async () => {
	const browser = await new Browser().signIn(OWNER);
	cli('v-suspend-user', [OWNER]);
	await browser.send('suspended: list', 'GET', LIST);
	await browser.send('suspended: add page', 'GET', CREATE);
	await browser.send('suspended: edit page', 'GET', EDIT);
	for (const [step, method, path, form] of [
		['create', 'POST', LIST, database()],
		['edit', 'POST', EDIT, { dbuser: 'x' }],
		['suspend', 'POST', `${BASE}/suspend`, {}],
		['download', 'POST', `${BASE}/download`, {}],
		['sign-on', 'POST', `${BASE}/phpmyadmin`, {}],
		['delete', 'DELETE', BASE, {}],
		['bulk', 'POST', `${LIST}/bulk`, { action: 'delete', 'items[]': [`${OWNER}/x`] }],
	]) {
		await change(browser, `suspended: ${step}`, method, path, { page: LIST, form });
	}
});

test('reseller: its customers only', async () => {
	const reseller = await new Browser().signIn('demoreseller');
	await reseller.send('reseller: list', 'GET', LIST);
	await reseller.send('reseller: add page', 'GET', CREATE);
	await reseller.send('reseller: edit page', 'GET', EDIT);
	await reseller.change('reseller: download', 'POST', `${BASE}/download`, { page: LIST });
});

test('another language', async () => {
	const browser = await new Browser().signIn(OWNER);
	await browser.change('language', 'POST', '/_language', { page: LIST, form: { language: 'de' } });
	await browser.send('German: list', 'GET', LIST);
	await browser.send('German: add page', 'GET', CREATE);
	await browser.send('German: edit page', 'GET', EDIT);
	await change(browser, 'German: no fields', 'POST', LIST, { page: CREATE, form: {} });
	await change(browser, 'German: create', 'POST', LIST, { page: CREATE, form: database() });
	await change(browser, 'German: a refused user', 'POST', EDIT, {
		page: EDIT,
		form: { dbuser: 'a'.repeat(32) },
	});
	await change(browser, 'German: suspend', 'POST', `${BASE}/suspend`, { page: LIST });
	await change(browser, 'German: delete', 'DELETE', BASE, { page: LIST });
	await browser.change('language back', 'POST', '/_language', {
		page: LIST,
		form: { language: 'en' },
	});
});
