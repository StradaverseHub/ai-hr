/** c507f512 revision 5 — a look at the real pages (probe, not for merge). Fictional people. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { requestLeave } from '../core/leave';
import { setToilPolicy } from '../core/toil';
import { LOCALE_COOKIE } from '../i18n/config';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { addDays, outsideApproverFixture, TODAY } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => { await Promise.allSettled([browser?.close(), preview?.close()]); await closeAll(); }, 30_000);

it('looks', async ({ signal }) => {
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-look');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb(); await resetDb();
  const f = await outsideApproverFixture();
  const b = f.b, year = TODAY.slice(0, 4);
  await setModule(b.tenantId, 'toil', 'active');
  const admin = await entitledCtx(b);
  await setToilPolicy(admin, { companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: true, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true } as never);
  const hr = await hireEmployee(admin, { person: { fullName: 'Hawa Fictional', primaryEmail: `look_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  const hrUser = await createAppUser(b.tenantId, hr.personId, 'hr_admin');
  const nurul = f.nurul;
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(inArray(s.appUser.id, [nurul.ctx.userId!, hrUser]));
  const type = async (code: string, name: string, over: Partial<typeof s.leaveType.$inferInsert> = {}, days = 0) => {
    const [row] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: false, ...over }).returning({ id: s.leaveType.id });
    if (days) await owner.db.insert(s.leaveLedger).values([nurul.employmentId, hr.employmentId].map((employmentId) => ({ tenantId: b.tenantId, employmentId, leaveTypeId: row!.id, entryType: 'accrual' as const, days: days.toFixed(2), effectiveOn: `${year}-01-01` })));
    return row!.id;
  };
  await type('F_MED', 'Medical Leave', { role: 'sick' }, 13);
  await type('F_HOS', 'Hospitalisation Leave', { role: 'hospitalization' }, 60);
  await type('F_UPL', 'Unpaid Leave', { paid: false, allowUnpaidLeave: true });
  await type('EMERGENCY', 'Emergency Leave', { role: 'emergency' });
  await type('F_TRV', 'Travel Leave', { allowNegativeBalance: true, maxNegativeBalance: '2.00' });
  await type('F_STU', 'Study Leave', { customMessages: { applyNotice: 'Attach your exam slip.' } as never });
  await type('F_HRL', 'Personal Hours', { durations: ['full_day', 'hourly'] as never }, 2);
  let [rl] = await owner.db.select({ id: s.leaveType.id }).from(s.leaveType).where(and(eq(s.leaveType.tenantId, b.tenantId), eq(s.leaveType.code, 'REPLACEMENT')));
  if (!rl) rl = { id: await type('REPLACEMENT', 'Replacement Leave', { role: 'replacement' }) };
  await owner.db.insert(s.toilAccrual).values([40, 12].map((ago) => ({ tenantId: b.tenantId, employmentId: nurul.employmentId, workedDate: addDays(TODAY, -ago), otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const, source: 'hr_manual_grant' as const, approvedOn: new Date(), expiresOn: addDays(TODAY, 90 - ago) })));
  await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: nurul.employmentId, leaveTypeId: rl.id, entryType: 'accrual', days: '2.00', effectiveOn: `${year}-01-01` });
  await owner.db.insert(s.replacementLeaveRequest).values({ tenantId: b.tenantId, employmentId: nurul.employmentId, unit: 'day', totalDays: '1.00', submittedOn: TODAY, status: 'pending' } as never);
  await requestLeave(nurul.ctx, { employmentId: nurul.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: TODAY, endDate: TODAY, reason: 'Family trip', today: TODAY });
  void adminCtx;

  const origin = 'http://127.0.0.1:3193';
  preview = new OwnedVisualPreview(origin, join(evidence, 'look.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const notes: Record<string, unknown> = {};
  const as = async (userId: string, width: number, height: number, theme: string, locale = 'en') => {
    const context = await browser!.newContext({ viewport: { width, height } });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: 'ui_theme', value: theme, url: origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(90_000); return page;
  };
  const go = async (page: Page, path: string) => { notes[path] = (await page.goto(origin + path, { waitUntil: 'load', timeout: 180_000 }))?.status(); await page.waitForTimeout(900); };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `look-${name}.png`) });
  const step = async (name: string, work: () => Promise<unknown>) => { try { await work(); } catch (e) { notes[name] = String(e).slice(0, 800); } };
  for (const [name, w, h, theme, locale] of [['1366-monolith', 1366, 900, 'monolith', 'en'], ['1366-classic', 1366, 900, 'classic', 'en'], ['375-monolith', 375, 812, 'monolith', 'en'], ['375-classic-ta', 375, 812, 'classic', 'ta']] as const) await step(name, async () => {
    const page = await as(nurul.ctx.userId!, w, h, theme, locale);
    await go(page, '/leave'); await shot(page, `${name}-0-page`);
    await page.locator('[data-tour="leave-request"], header button, main button').filter({ hasText: locale === 'en' ? /Apply for Leave|Request Leave/ : /./ }).first().click();
    await page.getByTestId('leave-type-field').waitFor(); await page.waitForTimeout(1500);
    await shot(page, `${name}-1-form`);
    const pick = async (id: string) => { await page.locator('[data-testid="leave-type-field"] [role="combobox"]').click(); await page.locator(`[role="option"][data-value="${id}"]`).click(); await page.waitForTimeout(1500); };
    await page.locator('[data-testid="leave-type-field"] [role="combobox"]').click(); await page.waitForTimeout(500);
    await shot(page, `${name}-2-list`);
    await page.keyboard.press('Escape');
    await pick(rl!.id); await page.getByTestId('leave-credits').scrollIntoViewIfNeeded(); await shot(page, `${name}-3-credits`);
    await page.locator('[data-testid="leave-type-field"] [role="combobox"]').click(); await page.locator('[role="option"]').last().click(); await page.waitForTimeout(1500); await shot(page, `${name}-4-none`);
    await page.context().close();
  });
  await step('edit', async () => { const page = await as(nurul.ctx.userId!, 1366, 900, 'monolith'); await go(page, '/leave?hStatus=pending'); await shot(page, 'edit-0'); await page.getByRole('button', { name: /^Edit/ }).first().click(); await page.getByTestId('leave-type-field').waitFor(); await page.locator('[data-testid="leave-type-field"] [role="combobox"]').click(); await page.waitForTimeout(600); await shot(page, 'edit-1-list'); await page.context().close(); });
  await step('hr', async () => { const page = await as(hrUser, 1366, 900, 'monolith'); await go(page, '/leave'); await shot(page, 'hr-0-page'); await page.getByRole('button', { name: /Apply for Leave|Request Leave/ }).first().click(); await page.getByTestId('leave-type-field').waitFor(); await page.waitForTimeout(1200); await shot(page, 'hr-1-form'); await page.keyboard.press('Escape'); await go(page, '/leave/credit'); await shot(page, 'hr-2-credit'); await page.context().close(); });
  await step('credit', async () => { const page = await as(nurul.ctx.userId!, 1366, 900, 'classic'); await go(page, '/leave/credit'); await shot(page, 'credit-1366-classic'); await page.context().close(); });
  writeFileSync(join(evidence, 'look-notes.json'), JSON.stringify(notes, null, 2));
  expect(Object.values(notes).filter((n) => typeof n === 'string')).toEqual([]);
}, 900_000);
