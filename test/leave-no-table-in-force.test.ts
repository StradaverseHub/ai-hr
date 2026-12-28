/**
 * What stands under "No entitlement table" and "No entitlement table applies" (leave.breakdown.statusNoEntitlementTableBody
 * and statusNoEligibilityMatchBody): both said "the figures below are 0.00".
 *
 *   1. The reader itself, on a real ledger: with no table in force for the employee, only Entitlement has to be 0.00. Days
 *      that were granted before the table was stopped, days brought forward, adjustments, leave taken, leave waiting for
 *      approval and days forfeited are all still counted, for both statuses, and Available Balance with them.
 *   2. The employee's own page (My Leave > Leave Details > View Details) in a real browser at 1440 and 390 wide: the sentence
 *      stands above those figures and claims no 0.00. Pictures go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 * Fictional fixtures only. The six languages are in test/leave-no-table-in-force.dom.test.tsx.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { CARRY_FORFEIT_REASON_EXPIRY } from '../core/leave';
import { createEntitlementTemplate, retireEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import { leaveEntitlementBreakdown } from '../core/read';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const TODAY = todayInKualaLumpur(), Y = Number(TODAY.slice(0, 4));
/** A date every record below is on or before. In the first weeks of January it is ahead of today. */
const AS_OF = TODAY > `${Y}-01-31` ? TODAY : `${Y}-01-31`;
const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const T = en.leave.breakdown;

let b: Base, who: { employmentId: string; userId: string };
/** Three leave types: a table that was stopped, two tables and no rule to choose between them, and never a table. */
let stopped: string, unmatched: string, never: string;
let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'leave without a table: cleanup failed');
}, 30_000);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  const admin = adminCtx(b), { tenantId } = b;
  const e = await hireEmployee(admin, { person: { fullName: 'Fictional Aina Sofea', primaryEmail: 'fic00201@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01' });
  const employmentId = e.employmentId;
  who = { employmentId, userId: await createAppUser(tenantId, e.personId, 'employee') };
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, who.userId));

  const type = async (code: string, name: string) =>
    (await owner.db.insert(s.leaveType).values({ tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true }).returning({ id: s.leaveType.id }))[0].id;
  const table = (leaveTypeId: string, name: string, days: number) =>
    createEntitlementTemplate(admin, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2020-01-01' });
  stopped = await type('FXSTOP', 'Fictional Study Leave');
  unmatched = await type('FXPICK', 'Fictional Medical Leave');
  never = await type('FXNONE', 'Fictional Volunteer Leave');
  const { lineageId } = await table(stopped, 'Fictional study table', 14);
  await retireEntitlementTemplate(admin, { lineageId, validTo: `${Y}-01-02` });
  await table(unmatched, 'Fictional permanent staff', 14);
  await table(unmatched, 'Fictional contract staff', 18);

  const entry = async (leaveTypeId: string, days: number, effectiveOn: string, over: Partial<typeof s.leaveLedger.$inferInsert> = {}) => {
    await owner.db.insert(s.leaveLedger).values({ tenantId, employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn, ...over });
  };
  const application = async (leaveTypeId: string, on: string, status: 'approved' | 'pending') =>
    (await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId, leaveTypeId, startDate: on, endDate: on, days: '1.00', status }).returning({ id: s.leaveRequest.id }))[0].id;
  for (const id of [stopped, unmatched]) {
    await entry(id, 3, `${Y - 1}-06-01`);
    await entry(id, 14, `${Y}-01-01`);
    await entry(id, 2, `${Y}-01-05`, { entryType: 'adjustment', reason: 'Fictional company event day' });
    await entry(id, -1, `${Y}-01-07`, { entryType: 'debit', sourceRequestId: await application(id, `${Y}-01-07`, 'approved') });
    await entry(id, -1.5, `${Y}-01-10`, { entryType: 'adjustment', reason: CARRY_FORFEIT_REASON_EXPIRY });
    await application(id, `${Y}-01-15`, 'pending');
  }
  await entry(never, 2, `${Y}-01-05`, { entryType: 'adjustment', reason: 'Fictional company event day' });
}, 300_000);

it('with no table in force every figure but Entitlement can be above zero', async () => {
  const read = async (leaveTypeId: string) => {
    const d = (await leaveEntitlementBreakdown(adminCtx(b), who.employmentId, leaveTypeId, AS_OF))!;
    return {
      status: d.entitlementStatus, entitlement: d.entitlement.displayEntitlementDays, earnedToDate: d.currentYearEntitlement, broughtForward: d.broughtForward,
      adjustments: d.adjustments, total: d.totalEntitlement, taken: d.takenThisCycle, pending: d.pendingApproval, forfeited: d.forfeitedThisCycle, available: d.totalAvailable,
    };
  };
  const recorded = { entitlement: 0, earnedToDate: 14, broughtForward: 3, adjustments: 2, total: 19, taken: 1, pending: 1, forfeited: 1.5, available: 15.5 };
  expect(await read(stopped)).toEqual({ status: 'no_entitlement_table', ...recorded });
  expect(await read(unmatched)).toEqual({ status: 'no_eligibility_match', ...recorded });
  // A type that never had a table: one adjustment is enough.
  expect(await read(never)).toEqual({ status: 'no_entitlement_table', entitlement: 0, earnedToDate: 0, broughtForward: 0, adjustments: 2, total: 2, taken: 0, pending: 0, forfeited: 0, available: 2 });
});

it('the sentence above those figures is true, on the employee’s own page at 1440 and 390 wide', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-leave-no-table-evidence');
  mkdirSync(evidence, { recursive: true });
  const origin = 'http://127.0.0.1:3180';
  preview = new OwnedVisualPreview(origin, join(evidence, 'leave-no-table-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const shown: Record<string, unknown> = {}, pictures: string[] = [];
  for (const viewport of SIZES) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => localStorage.setItem('theme', 'light'));
    await context.addCookies([{ name: 'dev_user', value: who.userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    for (const [name, id, title, body, figures] of [
      ['stopped-table', stopped, T.statusNoEntitlementTableTitle, T.statusNoEntitlementTableBody, ['14.00', '3.00', '2.00', '15.50']],
      ['no-match', unmatched, T.statusNoEligibilityMatchTitle, T.statusNoEligibilityMatchBody.replace('{typeName}', 'Fictional Medical Leave'), ['14.00', '3.00', '2.00', '15.50']],
      ['never-a-table', never, T.statusNoEntitlementTableTitle, T.statusNoEntitlementTableBody, ['2.00']],
    ] as const) {
      const label = `${viewport.width}: ${name}`;
      expect((await preview.goto(page, `/leave/details?asOf=${AS_OF}&type=${id}`, { waitUntil: 'domcontentloaded' }))?.status(), label).toBe(200);
      const panel = page.getByRole('dialog');
      await panel.getByTestId('leave-details-working').waitFor();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(800);
      const words = (await panel.innerText()).replace(/\s+/g, ' ');
      const notice = (await panel.getByRole('status').filter({ hasText: title }).innerText()).replace(/\s+/g, ' ');
      const working = (await panel.getByTestId('leave-details-working').innerText()).replace(/\s+/g, ' ');
      shown[label] = { notice, working };
      const file = `leave-no-table-${viewport.width}-${name}.png`;
      await page.screenshot({ path: join(evidence, file) });
      pictures.push(file);
      writeFileSync(join(evidence, 'leave-no-table.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, pictures, shown }, null, 1));
      expect.soft(notice, label).toContain(body);
      expect.soft(notice, `${label}: no figure is claimed`).not.toMatch(/0[.,]00/);
      expect.soft(words.indexOf(body), `${label}: above the figures`).toBeLessThan(words.indexOf(working.slice(0, 30)));
      for (const figure of figures) expect.soft(working, `${label}: ${figure}`).toContain(figure);
    }
    await context.close();
  }
  expect(pictures).toHaveLength(6);
  await preview.stop();
}, 600_000);
