import { test, expect, type Browser } from '@playwright/test';
import ar from '../src/messages/ar.json';
import { accounts, login, toAscii } from './helpers';

// A recitation session between two real accounts: the teacher marks, sends,
// the student accepts, and the mark appears on the student's own Mushaf.
// Each run leaves one accepted session behind (use a disposable fixture).

async function studentCode(browser: Browser): Promise<string> {
  const ctx = await browser.newContext({ locale: 'ar-SA' });
  const page = await ctx.newPage();
  await login(page, accounts.student);
  await page.goto('/profile');
  const raw = (await page.locator('p.font-mono.text-4xl').textContent()) ?? '';
  await ctx.close();
  return toAscii(raw.trim());
}

test('a teacher marks a recitation, sends it, and the student accepts it', async ({ browser }) => {
  test.setTimeout(180_000);
  const code = await studentCode(browser);

  const teacherCtx = await browser.newContext({ locale: 'ar-SA' });
  const teacher = await teacherCtx.newPage();
  await login(teacher, accounts.teacher);

  await teacher.goto('/');
  await teacher.getByRole('button', {name:ar.mushaf.settings,exact:true}).click();
  await teacher.getByText(ar.mushaf.recordingTools, {exact:true}).click();
  await teacher.getByText(ar.flow.live, { exact: true }).click();
  if (!(await teacher.locator('input#code').count())) await teacher.getByText('إدخال رمز طالب', {exact:true}).click();
  await teacher.locator('input#code').fill(code);
  await teacher.getByRole('button', { name: 'ابدأ التسميع' }).click();
  await teacher.waitForURL(/\/mushaf\/session\/[0-9a-f-]{36}\/582$/);
  await expect(teacher.locator('.mline').first()).toBeVisible({ timeout: 60_000 });
  const top = teacher.locator('[data-app-top]');
  const menu = top.getByRole('button', { name: ar.nav.menu, exact: true });
  const settings = top.getByRole('button', { name: ar.flow.readerSettings, exact: true });
  await expect(menu).toBeVisible();
  await expect(settings).toBeVisible();
  expect((await menu.boundingBox())!.x).toBeGreaterThan((await settings.boundingBox())!.x);

  const word = teacher.locator('.qw:not(.blocked)').first();
  const location = (await word.getAttribute('data-loc')) ?? '';
  await teacher.locator('[data-tool="talqeen"]').click();
  await word.click({delay:520});
  await expect(teacher.locator(`.qw[data-loc="${location}"]`)).toHaveCSS('color', 'rgb(201, 35, 50)');

  await settings.click();
  const title = 'تسميع ' + Date.now();
  await teacher.getByLabel(ar.flow.sessionTitle).fill(title);
  await teacher.getByRole('button', { name: ar.flow.deliver, exact: true }).click();
  await teacher.waitForURL('**/sessions?sent=pending');
  await expect(teacher.getByText('تم إرسال الجلسة. بانتظار موافقة القارئ.')).toBeVisible();
  await teacherCtx.close();

  const studentCtx = await browser.newContext({ locale: 'ar-SA' });
  const student = await studentCtx.newPage();
  await login(student, accounts.student);
  await student.goto('/sessions');
  const row = student.locator('li').filter({hasText:title});
  const pending=row.getByRole('button', { name: 'قبول',exact:true }).first();
  await expect(pending).toBeVisible();
  await pending.click();
  await expect(row).toContainText(ar.sessions.states.accepted);

  // the accepted session's mark appears on the reciter's own Mushaf (the marked word is on page 582)
  await student.goto('/mushaf/582');
  await expect(student.locator(`.qw[data-loc="${location}"]`)).toHaveCSS('color', 'rgb(201, 35, 50)', {
    timeout: 60_000,
  });
  await studentCtx.close();
});
