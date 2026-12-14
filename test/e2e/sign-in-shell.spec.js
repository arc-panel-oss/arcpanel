import { expect, test } from '@playwright/test';
import { login } from './helpers.js';

test('sign in, render the style guide, and sign out', async ({ page }) => {
	await login(page, 'arce2eadmin');
	for (const theme of ['nocturne', 'light']) {
		for (const density of ['comfortable', 'compact']) {
			for (const dir of ['ltr', 'rtl']) {
				const response = await page.goto(
					`/_styleguide?theme=${theme}&density=${density}&dir=${dir}`,
				);
				expect(response?.status()).toBe(200);
				await expect(page.getByRole('heading', { name: 'Style guide', exact: true })).toBeVisible();
				const html = page.locator('html');
				await expect(html).toHaveAttribute('data-theme', theme);
				await expect(html).toHaveAttribute('data-density', density);
				await expect(html).toHaveAttribute('dir', dir);
			}
		}
	}
	await page.locator('form[action$="/logout"]').evaluate((form) => form.requestSubmit());
	await expect(page).toHaveURL(/\/login$/);
	await expect(page.locator('#password')).toBeVisible();
});
