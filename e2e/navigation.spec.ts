import { expect, test, type Page, type Request } from '@playwright/test';
import ar from '../src/messages/ar.json';
import { accounts, login } from './helpers';

async function topControls(page: Page, settingsLabel: string) {
  const header = page.locator('[data-app-top]');
  const menu = header.getByRole('button', { name: ar.nav.menu, exact: true });
  const settings = header.getByLabel(settingsLabel, { exact: true });
  await expect(header).toHaveCount(1);
  await expect(menu).toBeVisible();
  await expect(settings).toBeVisible();
  const menuBox = (await menu.boundingBox())!;
  const settingsBox = (await settings.boundingBox())!;
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(menuBox.x).toBeGreaterThan(width / 2);
  expect(settingsBox.x + settingsBox.width).toBeLessThan(width / 2);
  expect(menuBox.y).toBeLessThan(8);
  expect(menuBox.y).toBeCloseTo(settingsBox.y, 0);
  expect(menuBox.width).toBeGreaterThanOrEqual(44);
  expect(settingsBox.width).toBeGreaterThanOrEqual(44);
  expect(await header.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  return { menu, settings };
}

for (const width of [320, 1280]) {
  test(`the RTL navigation controls stay at the top on a ${width}px viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['/register', '/forgot-password', '/reset-password', '/login']) {
      await page.goto(path);
      await topControls(page, ar.mushaf.settings);
    }
    const { settings: guestSettings } = await topControls(page, ar.mushaf.settings);
    await guestSettings.click();
    const readerSettings = page.getByRole('dialog', { name: ar.flow.filter });
    await expect(readerSettings).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(readerSettings).toBeHidden();
    await topControls(page, ar.mushaf.settings);

    await login(page, accounts.admin);
    for (const path of ['/people', '/sessions', '/profile', '/admin', '/admin/users', '/admin/taxonomy']) {
      await page.goto(path);
      await topControls(page, ar.nav.settings);
    }
    const { menu, settings } = await topControls(page, ar.nav.settings);
    await menu.click();
    const drawer = page.getByRole('dialog', { name: ar.brand.name });
    await expect(drawer.getByRole('link', { name: ar.nav.mushaf })).toBeVisible();
    await expect(drawer.getByRole('link', { name: ar.nav.admin })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await settings.click();
    await expect(page).toHaveURL(/\/profile$/);
  });
}

test('navigation and returning focus reuse fresh session counts', async ({ page }) => {
  await login(page, accounts.admin);
  const isCountRequest = (request: Request) =>
    request.method() === 'GET' && new URL(request.url()).pathname === '/rest/v1/partner_activity';

  const counts = page.waitForResponse(response => isCountRequest(response.request()));
  await page.goto('/people');
  expect((await counts).ok()).toBe(true);

  let repeated = 0;
  const countRepeat = (request: Request) => { if (isCountRequest(request)) repeated++; };
  page.on('request', countRepeat);
  try {
    const mail = page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/rpc/mail_page');
    await page.locator('.app-tabs').getByRole('link', { name: ar.nav.sessions }).click();
    await expect(page).toHaveURL(/\/sessions$/);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect((await mail).ok()).toBe(true);
    expect(repeated).toBe(0);
  } finally {
    page.off('request', countRepeat);
  }
});
