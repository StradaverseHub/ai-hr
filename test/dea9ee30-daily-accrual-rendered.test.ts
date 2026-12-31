/**
 * Board dea9ee30, decision D5: WHAT PEOPLE SEE OF DAILY ACCRUAL THAT IS ADDED AT MONTH END, on the real pages in a real browser
 * (Turbopack preview, test database, fictional people), at 1440 and 375 pixels, in English and Tamil:
 *
 *   · HR on the leave type: when the days are added, and the line about Full Entitlement;
 *   · HR on an employee's Annual Leave: earned by rule beside credited, and the next credit on the last day of the month;
 *   · the employee on their own Annual Leave: what was earned since, and when it is added. The balance itself does not count it.
 *
 * The days were last added at the end of the month before the day of the test. The expected figures are worked out here, from 36.5
 * days a year. Pictures go to AIHR_FOCUSED_EVIDENCE_DIR; select this file together with test/security-center-sidebar.dom.test.tsx, or
 * the widths of Tamil are recorded but not judged (test/helpers/script-fonts.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { accrueEarnedLeave } from '../core/leave';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { spacedDate } from '../lib/leave-details';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb, seedEntitlement } from './harness';
import { addDays, outsideApproverFixture, TODAY } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'dea9ee30 daily accrual rendered cleanup failed');
}, 30_000);

const RAW = { en, ta } as const;
const SIZES = [[1440, 900], [375, 812]] as const;
/** The last day of the month before today's, and of today's. */
const GIVEN_ON = addDays(`${TODAY.slice(0, 7)}-01`, -1);
const MONTH_END = addDays(`${addDays(`${TODAY.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
/** 36.5 days a year, earned by the day: what this year holds by `day`. */
const earnedBy = (day: string) => {
  const from = Date.UTC(Number(TODAY.slice(0, 4)), 0, 1), days = (at: number) => Math.round((at - from) / 86_400_000);
  return Math.max(0, Math.round((36.5 * 100 * (days(Date.parse(`${day}T00:00:00Z`)) + 1)) / days(Date.UTC(Number(TODAY.slice(0, 4)) + 1, 0, 1))) / 100);
};
const EARNED = earnedBy(TODAY).toFixed(2), GIVEN = earnedBy(GIVEN_ON).toFixed(2), WAITING = (earnedBy(TODAY) - earnedBy(GIVEN_ON)).toFixed(2);

it('the leave type, an employee\'s details for HR, and the employee\'s own leave type', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-dea9ee30-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  const { tenantId, annualLeaveTypeId: annual, adminUserId } = f.b, { employmentId } = f.nurul;
  const hr = await hireEmployee(f.hr, { person: { fullName: 'Fictional Leave Administrator', primaryEmail: 'leave-administrator@fixture.invalid' },
    companyId: f.b.companyId, departmentId: f.b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  await owner.db.update(s.appUser).set({ personId: hr.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, adminUserId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, f.nurul.ctx.userId!));
  await owner.db.update(s.leaveType).set({ role: 'annual', accrualMethod: 'earned_daily', counting: 'working_days', yearCycleOverride: 'c2c', carryForwardMax: '50' }).where(eq(s.leaveType.id, annual));
  await seedEntitlement(f.hr, { leaveTypeId: annual, annualDays: 36.5, validFrom: '2020-01-01' });
  const since = new Date(`${addDays(GIVEN_ON, -10)}T09:00:00+08:00`);
  await owner.db.insert(s.leaveTypeSchedule).values({ leaveTypeId: annual, tenantId, enabled: true, runHour: 0, includeExisting: true, includeNewJoiners: true, existingSince: since, newJoinersSince: since, savedAt: since, checkedAt: new Date() });
  await owner.db.delete(s.leaveLedger).where(eq(s.leaveLedger.employmentId, employmentId));
  await accrueEarnedLeave(f.hr, { asOf: GIVEN_ON, employmentIds: [employmentId], leaveTypeIds: [annual] });
  const rows = () => owner.db.select().from(s.leaveLedger).where(eq(s.leaveLedger.employmentId, employmentId));
  const before = await rows();

  const origin = 'http://127.0.0.1:3185';
  preview = new OwnedVisualPreview(origin, join(evidence, 'dea9ee30-daily-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];

  try {
    for (const locale of ['en', 'ta'] as const) for (const [width, height] of SIZES) {
      const words = RAW[locale], where = `${width}-${locale}`;
      const context = await browser.newContext({ viewport: { width, height } });
      await context.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch { /* blank page */ } });
      const page = await context.newPage();
      page.setDefaultTimeout(90_000);
      page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
      const open = async (user: string, address: string, shown: Locator) => {
        await context.addCookies([{ name: 'dev_user', value: user, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
        expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
        await shown.waitFor();
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(800);
      };
      /** The sentence in the middle of the window, and what is wider than its room. */
      const picture = async (name: string, at: Locator, inside: Locator) => {
        await at.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(evidence, `dea9ee30-${name}-${where}.png`), animations: 'disabled' });
        const wide = await inside.evaluate((el) => ({
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: el.scrollWidth - el.clientWidth,
          words: [...el.querySelectorAll<HTMLElement>('p')].filter((x) => x.clientWidth > 1 && x.scrollWidth - x.clientWidth > 1).map((x) => x.innerText.slice(0, 60)),
        }));
        checks[`${name}-${where}`] = { wide, judged: canDraw(locale) };
        if (canDraw(locale)) expect.soft(wide, `${name}, ${where}: nothing slides sideways or runs out of its box`).toEqual({ page: 0, panel: 0, words: [] });
        expect.soft(await page.locator('body').innerText(), name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
      };

      // ── The leave type ─────────────────────────────────────────────────────────────────────────────────────────────
      const card = page.getByTestId('automatic-scheduler').filter({ visible: true }).first();
      await open(adminUserId, `/admin/leave-config/policy?leaveType=${annual}`, card);
      expect.soft(await card.innerText()).toContain(words.admin.leaveTypeSchedule.dailyMonthEnd);
      const full = card.getByTestId('automatic-scheduler-to-full');
      expect.soft(await full.innerText()).toBe(words.admin.leaveTypeSchedule.dailyToFull.replace(/<[^>]*>/g, ''));
      await picture('daily-card', full, card);
      // The section on its own, in a window that holds all of it.
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: size.width, height: 2_400 });
      await page.waitForTimeout(300);
      await card.screenshot({ path: join(evidence, `dea9ee30-daily-card-whole-${where}.png`), animations: 'disabled' });
      await page.setViewportSize(size);

      // ── An employee's Annual Leave, for HR ─────────────────────────────────────────────────────────────────────────
      const line = page.getByTestId('leave-details-earned-vs-credited');
      await open(adminUserId, `/admin/leave-config/leave-management?emp=${employmentId}&tab=entitlement&type=${annual}`, line);
      const said = await line.innerText();
      for (const figure of [EARNED, GIVEN, TODAY, MONTH_END]) expect.soft(said, `HR reads ${figure}`).toContain(figure);
      if (locale === 'en') expect.soft(said).toBe(`Earned by ${TODAY}: ${EARNED} · Credited so far: ${GIVEN} · next credit on ${MONTH_END}`);
      await picture('daily-hr-details', line, page.getByRole('dialog').locator('[data-drawer-body]'));

      // ── The employee's own Annual Leave ────────────────────────────────────────────────────────────────────────────
      const earned = page.getByTestId('leave-details-earned-since');
      await open(f.nurul.ctx.userId!, `/leave/details?type=${annual}`, earned);
      const own = await earned.innerText();
      for (const figure of [WAITING, spacedDate(MONTH_END)]) expect.soft(own, `the employee reads ${figure}`).toContain(figure);
      if (locale === 'en') expect.soft(own).toMatch(/^Earned since: \d+\.\d\d days?, added on \d\d \w{3} \d{4}$/);
      expect.soft(await page.getByTestId('leave-details-sum').locator('[data-term="available"]').innerText(), 'the balance does not count them yet').toContain(before.reduce((n, r) => n + Number(r.days), 0).toFixed(2));
      await picture('daily-own-details', earned, page.getByRole('dialog').locator('[data-drawer-body]'));
      await context.close();
    }
  } finally {
    writeFileSync(join(evidence, 'dea9ee30-daily-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  }
  expect(await rows(), 'nothing is added by looking').toEqual(before);
  expect(errors, 'no error in the browser').toEqual([]);
  await preview.stop();
}, 600_000);
