import { test, expect } from '@playwright/test';
import { accounts, login } from './helpers';

// talqeen (red) — the first error type in the toolbar
const RED = 'rgb(239, 68, 68)';

test('the Mushaf page renders its lines with the Quran text', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/2');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });
  // page 2 of the Madani mushaf holds the first five verses of al-Baqarah
  expect(await page.locator('.mline').count()).toBeGreaterThanOrEqual(5);
  await expect(page.locator('.qw[data-loc="2:1:1"]')).toBeVisible();
});

test('a tapped word opens the letter popup and a long-press marks the whole word', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/mushaf/2');
  await expect(page.locator('.mline').first()).toBeVisible({ timeout: 60_000 });

  const word = page.locator('.qw:not(.blocked)').first();
  const location = await word.getAttribute('data-loc');
  expect(location).toMatch(/^\d+:\d+:\d+$/);

  // Single tap opens the letter popup modal
  await word.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(location!)).toBeVisible();
  await dialog.getByRole('button', { name: 'إغلاق' }).click();
  await expect(dialog).toBeHidden();

  // Long-press (~450ms) marks the whole word directly
  await word.dispatchEvent('pointerdown');
  await page.waitForTimeout(450);
  await word.dispatchEvent('pointerup');
  await expect(page.locator(`.qw[data-loc="${location}"]`)).toHaveCSS('color', RED);

  // Save marks to personal Mushaf notebook
  await page.getByRole('button', { name: /حفظ العلامات/ }).click();
  await expect(page.getByText('تم حفظ العلامات في حسابك.')).toBeVisible();

  await page.reload();
  await expect(page.locator(`.qw[data-loc="${location}"]`)).toHaveCSS('color', RED, { timeout: 60_000 });

  // Long-pressing the same word again removes the whole-word mark
  const reloadedWord = page.locator(`.qw[data-loc="${location}"]`);
  await reloadedWord.dispatchEvent('pointerdown');
  await page.waitForTimeout(450);
  await reloadedWord.dispatchEvent('pointerup');
  await expect(reloadedWord).not.toHaveCSS('color', RED);
  await page.getByRole('button', { name: /حفظ العلامات/ }).click();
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
