import { test, expect } from '@playwright/test';
import ar from '../src/messages/ar.json';
import { accounts, login } from './helpers';

// talqeen (red)
const RED = 'rgb(201, 35, 50)';

test('the Mushaf page renders its lines with the Quran text', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/2');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });
  // page 2 of the Madani mushaf holds the first five verses of al-Baqarah
  expect(await page.locator('.mline').count()).toBeGreaterThanOrEqual(5);
  await expect(page.locator('.qw[data-loc="2:1:1"]')).toBeVisible();
});

test('long press marks a word and tap opens individual letters', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/2');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });

  const word = page.locator('.qw:not(.blocked)').first();
  const location = await word.getAttribute('data-loc');
  expect(location).toMatch(/^\d+:\d+:\d+$/);

  await expect(page.locator('.reader-dock')).toHaveCount(0);
  await page.locator('.mark-tools [data-tool="talqeen"]').click();
  const saved=page.waitForResponse(r=>r.request().method()==='POST' && r.ok());
  await word.click({delay:520});
  await saved;
  await expect(word).toHaveCSS('color', RED);
  await word.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: ar.mushaf.close }).click();
  await expect(dialog).toBeHidden();

  // Save marks to personal Mushaf notebook
  await expect(page.getByText(ar.mushaf.saveFailed)).toHaveCount(0);

  await page.reload();
  await expect(page.locator(`.qw[data-loc="${location}"]`)).toHaveCSS('color', RED, { timeout: 60_000 });

  await page.locator('.mark-tools [data-tool="talqeen"]').click();
  const reloadedWord = page.locator(`.qw[data-loc="${location}"]`);
  await reloadedWord.click({delay:520});
  await expect(reloadedWord).not.toHaveCSS('color', RED);
});

test('the Bismillah words of al-Fatihah cannot be marked', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/1');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });
  const blocked = page.locator('.qw.blocked').first();
  await expect(blocked).toHaveAttribute('data-loc', /^1:1:/);
  await blocked.click();
  await expect(page.getByText('البسملة لا تُعلَّم.')).toBeVisible();
});

test('navigating to the next page loads a different page', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/3');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'التالية ‹' }).click();
  await page.waitForURL('**/mushaf/4');
});

test('guest can jump to an Arabic page number, resume and cannot record', async ({ page }) => {
  await page.goto('/');
  await page.waitForURL('**/mushaf/582');
  await page.getByLabel(ar.flow.jump, { exact:true }).click();
  await page.getByText(ar.flow.page, { exact: true }).first().click();
  await page.getByPlaceholder(ar.flow.page).fill('٥٨٤');
  await page.waitForURL('**/mushaf/584');
  await expect.poll(() => page.evaluate(() => document.cookie)).toContain('ghars-page-guest=584');
  await page.goto('/');
  await page.waitForURL('**/mushaf/584');
  await page.getByLabel(ar.mushaf.settings).click();
  await page.getByText(ar.mushaf.guestSend, { exact: true }).click();
  await expect(page.getByText(ar.nav.guestBlockedTitle)).toBeVisible();
});
