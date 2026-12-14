import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Browser, suiteName } from './lib/client.js';

suiteName(import.meta.url);

test('each style guide variant renders in debug mode', async () => {
	const browser = await new Browser().signIn('demoadmin');
	for (const theme of ['nocturne', 'light', 'auto']) {
		for (const density of ['comfortable', 'compact']) {
			for (const dir of ['ltr', 'rtl']) {
				const step = `${theme} ${density} ${dir}`;
				const query = new URLSearchParams({ theme, density, dir });
				const response = await browser.send(step, 'GET', `/_styleguide?${query}`);
				assert.equal(response.status, 200, step);
			}
		}
	}
});
