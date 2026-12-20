import { test, expect } from '@playwright/test';
import { accounts, login } from './helpers';

test('guests are sent to the login page from protected pages', async ({ page }) => {
  const session = '/mushaf/session/00000000-0000-4000-8000-000000000001';
  for (const path of ['/people', '/sessions', '/watch/123456/582', session+'/582', session+'/review']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
});

test('a wrong password shows the Arabic error and stays on login', async ({ page }) => {
  await page.goto('/login');
  await page.fill('#email', accounts.student.email);
  await page.fill('#password', 'definitely-wrong-password');
  await page.getByRole('button', { name: 'دخول' }).click();
  // Next.js also renders an empty role="alert" route announcer, so target the message itself
  await expect(page.locator('p[role="alert"]')).toHaveText('البريد الإلكتروني أو كلمة المرور غير صحيحة.');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('#email')).toHaveValue(accounts.student.email);
  await expect(page.locator('#password')).toHaveValue('definitely-wrong-password');
});

test('registration preserves the fields after a confirmation mismatch', async ({page}) => {
  await page.goto('/register');
  const values = {email:'reader@example.invalid', password:'example-1234', confirmPassword:'example-4321'};
  for (const [id,value] of Object.entries(values)) await page.fill('#'+id,value);
  await page.locator('button[type=submit]').click();
  await expect(page.locator('p[role=alert]')).toBeVisible();
  for (const [id,value] of Object.entries(values)) await expect(page.locator('#'+id)).toHaveValue(value);
});

test('a learner signs in, opens the reader, and signs out', async ({ page }) => {
  await login(page, accounts.student);
  await page.getByRole('button', { name: 'القائمة', exact: true }).click();

  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await page.waitForURL('**/login');
  await page.goto('/sessions');
  await expect(page).toHaveURL(/\/login$/);
});

test('signed-in users are redirected away from the login page', async ({ page }) => {
  await login(page, accounts.student);
  await page.goto('/login');
  await page.waitForURL(/\/mushaf\/\d+$/);
});

test('the page direction is right-to-left in Arabic', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
});
