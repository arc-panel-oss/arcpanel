// The object storage pages (E52 B3, T25). arcpanel-test has no Silo (OBJECT_STORAGE_SYSTEM is
// empty): the suite compares the page of the service with its install form, the refusals of the
// install, and the 404 of every other route. The install itself changes the server (E52 §7.4), so
// no accepted form is sent. The pages of an account and of an installed service are covered by the
// Rust integration tests and run for real with the close of the batch.
// Follows: web-app/app/Http/Controllers/ObjectStorage/ObjectStoragePageController.php,
// web-app/app/Http/Controllers/ObjectStorage/ObjectStorageServerController.php
import { test } from 'node:test';

import { Browser, keptUsers, suiteName } from './lib/client.js';

suiteName(import.meta.url, { differs: ['time'], volatile: keptUsers('ctrnote') });

const OWNER = 'demouser';
const SERVER = '/server/object-storage';
const PAGE = `/object-storage/${OWNER}`;
/** The last system task of the server, which other suites may have run between the two apps. */
const volatile = [
	[/\b\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\b/g, '{time}'],
	[/\b\d{14}\b/g, '{id}'],
];

test('guests are sent to the login page', async () => {
	const browser = new Browser();
	await browser.send('service', 'GET', SERVER);
	await browser.send('account', 'GET', PAGE);
	await browser.send('entry', 'GET', '/object-storage');
	await browser.send('install without a token', 'POST', `${SERVER}/install`, { form: {} });
});

test('the service page is for administrators', async () => {
	const admin = await new Browser().signIn('demoadmin');
	await admin.send('administrator', 'GET', SERVER, { volatile });
	for (const user of ['demoreseller', OWNER]) {
		const browser = await new Browser().signIn(user);
		await browser.send(user, 'GET', SERVER);
		await browser.send('', 'GET', '/_styleguide', { record: false });
		await browser.send(`${user}: install`, 'POST', `${SERVER}/install`, { form: {} });
	}
});

test('an install with a wrong data path is refused', async () => {
	const browser = await new Browser().signIn('demoadmin');
	for (const [step, path] of [
		['relative', 'srv/silo'],
		['parent', '/srv/../etc'],
		['too long', `/${'a'.repeat(255)}`],
		['characters', '/srv/a b'],
	]) {
		await browser.change(step, 'POST', `${SERVER}/install`, {
			page: SERVER,
			form: { data_path: path },
			volatile,
			volatileAfter: volatile,
		});
	}
	await browser.send('', 'GET', SERVER, { record: false });
	await browser.json('as JSON', 'POST', `${SERVER}/install`, { data_path: ['/srv'] });
	await browser.send('without a token', 'POST', `${SERVER}/install`, {
		form: { _token: 'x', data_path: '/srv/ctr-silo' },
	});
});

test('without Silo every other route answers 404', async () => {
	for (const user of ['demoadmin', OWNER]) {
		const browser = await new Browser().signIn(user);
		const send = async (step, method, path, form) => {
			await browser.send('', 'GET', '/_styleguide', { record: false });
			await browser.send(`${user}: ${step}`, method, path, form && { form });
		};
		await send('entry', 'GET', '/object-storage');
		await send('page', 'GET', PAGE);
		await send('add a bucket', 'POST', `${PAGE}/buckets`, { name: 'ctr-one', quota: '1' });
		await send('change a bucket', 'POST', `${PAGE}/buckets/ctr-one`, { quota: '1' });
		await send('delete a bucket', 'POST', `${PAGE}/buckets/ctr-one`, { _method: 'DELETE' });
		await send('add a key', 'POST', `${PAGE}/keys`, { name: 'ctr', access: 'rw' });
		await send('delete a key', 'POST', `${PAGE}/keys/ABC123`, { _method: 'DELETE' });
		await send('endpoint', 'POST', `${SERVER}/endpoint`, { hostname: 's3.ctr.invalid' });
		await send('remove', 'POST', SERVER, { _method: 'DELETE' });
	}
});

test('another language', async () => {
	const browser = await new Browser().signIn('demoadmin');
	const page = { page: SERVER, volatileAfter: volatile };
	await browser.change('language', 'POST', '/_language', { ...page, form: { language: 'de' } });
	await browser.send('German: service', 'GET', SERVER, { volatile });
	await browser.change('language back', 'POST', '/_language', {
		...page,
		form: { language: 'en' },
	});
});
