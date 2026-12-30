/**
 * Board 559b2b0e — short notice is Emergency Leave, in a real browser on the real page (preview server, test database,
 * fictional people), at laptop and phone width:
 *  - an employee opens Apply for Leave for today: the form says what it will be submitted as, why, and with whose balance and
 *    approvers, asks nothing, and what is saved after pressing Submit is Emergency Leave;
 *  - HR does the same with a date that has passed (D1, D2);
 *  - without an active Emergency Leave the form says that it cannot be submitted, and pressing Submit saves nothing (D3).
 * That nothing moves while the dates change is measured in test/leave-short-notice-559b2b0e.browser.test.tsx. The server
 * reads the real clock, so today is used, and the day before it inside this leave year. Screenshots go to
 * AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { updateLeaveType } from '../core/admin';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { closeAll, latestEventPayload, migrateTestDb, owner, resetDb } from './harness';
import { addDays, outsideApproverFixture, TODAY, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '559b2b0e rendered cleanup failed');
}, 30_000);

it('what the form says is what is saved: for an employee, for HR, and when it cannot be sent', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-559b2b0e-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await f.levels(['direct_manager']);
  const hana = await f.hire('Hana Rahman', 'hr_admin');
  const annual = f.b.annualLeaveTypeId, year = TODAY.slice(0, 4);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(inArray(s.appUser.id, [f.nurul.ctx.userId!, hana.ctx.userId!]));
  await owner.db.insert(s.leaveLedger).values([f.nurul, hana].map((who) => ({ tenantId: f.b.tenantId, employmentId: who.employmentId, leaveTypeId: annual, entryType: 'accrual' as const, days: '20.00', effectiveOn: `${year}-01-01` })));
  await owner.db.update(s.leaveType).set({ counting: 'calendar_days' }).where(eq(s.leaveType.id, annual));
  const [emergency] = await owner.db.insert(s.leaveType).values({ tenantId: f.b.tenantId, code: 'EMERGENCY', name: 'Emergency Leave', paid: true, counting: 'calendar_days', balanceSourceTypeId: annual }).returning({ id: s.leaveType.id });
  await updateLeaveType(f.hr, { id: annual, name: 'Annual Leave', minAdvanceDays: 5, minAdvanceDayType: 'calendar_days', offerEmergencyLeave: true });
  const filed = (who: Person) => owner.db.select({ id: s.leaveRequest.id, type: s.leaveRequest.leaveTypeId, start: s.leaveRequest.startDate, status: s.leaveRequest.status })
    .from(s.leaveRequest).where(eq(s.leaveRequest.employmentId, who.employmentId));

  const origin = 'http://127.0.0.1:3205';
  preview = new OwnedVisualPreview(origin, join(evidence, '559b2b0e-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `559b2b0e-${name}.png`) });
  /** Apply for Leave on My Leave, for Annual Leave on that date, once everything on the form is answered. */
  const opened = async (who: Person, width: number, start: string) => {
    const context = await browser!.newContext({ viewport: { width, height: 900 } });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    expect((await page.goto(`${origin}/leave?start=${start}&applyType=${annual}`, { waitUntil: 'load', timeout: 180_000 }))?.status()).toBe(200);
    const dialog = page.getByRole('dialog');
    await expect.poll(async () => { if (!await dialog.count()) await page.locator('[data-tour="leave-request"]').click(); return dialog.count(); }, { timeout: 60_000 }).toBe(1);
    await dialog.locator('[data-testid="submitted-as"][aria-busy="false"]:not([data-state="unknown"])').waitFor();
    await dialog.locator('[data-testid="submitted-as-figures"][aria-busy="false"]').waitFor();
    await dialog.locator('[data-testid="approval-flow"] [aria-live][aria-busy="false"]').waitFor();
    expect(await dialog.locator('input[name="startDate"]').inputValue()).toBe(start);
    expect(await dialog.locator('input[name="leaveTypeId"], select[name="leaveTypeId"]').inputValue()).toBe(annual);
    return { page, dialog };
  };
  const NEEDS = 'Annual Leave needs 5 days of notice. You have given 0.';

  // 1. An employee, for today: at both widths, and sent from the phone.
  for (const width of [1280, 390]) {
    const { page, dialog } = await opened(f.nurul, width, TODAY);
    const area = dialog.getByTestId('submitted-as');
    expect(await area.getAttribute('data-state')).toBe('converted');
    for (const words of ['Will be submitted as', 'Emergency Leave', 'The minimum advance notice requirement is not met. Your application will be submitted as Emergency Leave.', NEEDS]) expect(await area.innerText()).toContain(words);
    expect(await dialog.getByTestId('submitted-as-figures').innerText()).toMatch(/1\.00 Days[\s\S]*\d+\.00 Days[\s\S]*Emergency Leave takes its days from Annual Leave/);
    expect(await dialog.getByRole('heading', { name: 'Approval flow for Emergency Leave' }).count()).toBe(1);
    expect(await dialog.locator('input[type="checkbox"]').count(), 'nothing is asked').toBe(0);
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|submittedAs\./);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), 'nothing runs over the side').toBe(true);
    await shot(page, `employee-${width}`);
    const send = dialog.getByRole('button', { name: 'Submit as Emergency Leave' });
    await send.scrollIntoViewIfNeeded();
    await shot(page, `employee-${width}-button`);
    if (width === 390) {
      await dialog.locator('[name="reason"]').fill('Fictional family matter');
      await send.click();
      await dialog.waitFor({ state: 'detached' });
      await expect.poll(async () => (await filed(f.nurul)).map(({ type, start, status }) => ({ type, start, status }))).toEqual([{ type: emergency!.id, start: TODAY, status: 'pending' }]);
      expect(await latestEventPayload(f.b.tenantId, (await filed(f.nurul))[0]!.id, 'leave-request.submitted')).toMatchObject({ convertedBy: 'rule', convertedFromLeaveTypeId: annual, daysInAdvance: 0, minAdvanceDays: 5 });
      // The day waits for approval beside the balance it is taken from.
      await expect.poll(() => page.locator('main').innerText(), { timeout: 60_000 }).toMatch(/Pending\s+approval\s+1\.00/);
      await shot(page, 'employee-390-sent');
    }
    await page.context().close();
  }

  // 2. HR, for a day that has passed.
  const passed = addDays(TODAY, -1).startsWith(year) ? addDays(TODAY, -1) : TODAY;
  const hr = await opened(hana, 1280, passed);
  expect(await hr.dialog.getByTestId('submitted-as').innerText()).toContain(NEEDS);
  await hr.dialog.locator('[name="reason"]').fill('Fictional family matter');
  await hr.dialog.getByRole('button', { name: 'Submit as Emergency Leave' }).click();
  await hr.dialog.waitFor({ state: 'detached' });
  await expect.poll(async () => (await filed(hana)).map(({ type, start }) => ({ type, start }))).toEqual([{ type: emergency!.id, start: passed }]);
  await hr.page.context().close();

  // 3. No active Emergency Leave: said before it is sent, and refused when it is.
  await owner.db.update(s.leaveType).set({ archivedAt: new Date() }).where(eq(s.leaveType.id, emergency!.id));
  const before = await filed(hana);
  const none = await opened(hana, 390, TODAY);
  const area = none.dialog.getByTestId('submitted-as');
  expect(await area.getAttribute('data-state')).toBe('unavailable');
  expect(await area.innerText()).toContain('Cannot be submitted');
  expect((await none.dialog.getByTestId('approval-flow').innerText()).split('\n').filter(Boolean), 'not that it can still be submitted').toEqual(['Approval Flow', 'Cannot be submitted']);
  await none.dialog.locator('[name="reason"]').fill('Fictional family matter');
  await none.dialog.getByRole('button', { name: 'Submit request' }).click();
  const refusal = none.dialog.getByRole('alert');
  await refusal.waitFor();
  expect(await refusal.innerText()).toContain(`“${en.admin.leave.offerEmergencyLabel}”`);
  await refusal.scrollIntoViewIfNeeded();
  await shot(none.page, 'hr-390-refused');
  expect(await filed(hana), 'nothing was saved').toEqual(before);
  await none.page.context().close();
  await preview.stop();
}, 900_000);
