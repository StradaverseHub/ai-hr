/**
 * Board 69d66f90 Stage 1 — RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (uploaded as the focused evidence artifact).
 *
 *   · Leave Type: one page, no step buttons inside it (ef42c78b: the bar of four steps is above it), sections Basic Information → Who is eligible → Who approves it, one Save.
 *   · Leave Policy: one page, no step buttons, Leave Cycle … Application Fields … Review & Activate, one Save; an
 *     `openStep=applicationLimits` address unfolds Application Limits.
 *   · An old address that opened the application step on the Leave Type tab now lands on Leave Policy.
 *   · Changing Minimum days per application and pressing the one Save stores it.
 */
import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { eq } from 'drizzle-orm';
import { adminCtx, migrateTestDb, resetDb, seedBase, owner, closeAll } from './harness';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '69d66f90 rendered cleanup failed');
}, 30000);

const sectionsOf = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('[data-step-section]')].map((el) => el.getAttribute('data-step-section')));
/** The step marks inside the page's own panel, and the step the bar above it is on. */
const stepsOf = async (page: Page, panel: string) => ({
  inside: await page.locator(`[data-tab-save-panel="${panel}"] [aria-current="step"]`).count(),
  bar: await page.locator('[data-testid="step-progress"] li:has([aria-current="step"])').evaluateAll((els) => els.map((el) => el.getAttribute('data-step'))),
});
const inOrder = (page: Page, ids: string[]) =>
  page.evaluate((list) => {
    const els = list.map((id) => document.querySelector(`[data-testid="${id}"]`));
    if (els.some((el) => !el)) return `missing: ${list.filter((_, i) => !els[i]).join(', ')}`;
    for (let i = 1; i < els.length; i++) {
      if (!(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING)) return `${list[i - 1]} is not before ${list[i]}`;
    }
    return 'ok';
  }, ids);

it('draws Leave Type and Leave Policy as one page each, and the one Save stores a moved setting', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-69d66f90-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const subject = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Leave Reviewer', primaryEmail: 'leave-reviewer@fixture.invalid' },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const id = b.annualLeaveTypeId;
  await owner.db.update(s.leaveType).set({ minDaysPerApplication: null }).where(eq(s.leaveType.id, id));

  const origin = 'http://127.0.0.1:3191';
  preview = new OwnedVisualPreview(origin, join(evidence, '69d66f90-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  await context.addCookies([
    { name: 'dev_user', value: b.adminUserId, url: origin },
    { name: LOCALE_COOKIE, value: 'en', url: origin },
  ]);
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const checks: Record<string, unknown> = {};

  // Leave Type tab.
  const typeUrl = `${origin}/admin/leave-config/types?openType=${id}&openStep=identity#type-${id}`;
  expect((await page.goto(typeUrl, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
  await page.locator('[data-tab-save-panel="identity"]').waitFor();
  await page.waitForLoadState('load');
  expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(await stepsOf(page, 'identity'), 'no step buttons inside Leave Type').toEqual({ inside: 0, bar: ['leaveTypes'] });
  expect(await sectionsOf(page)).toEqual(['identity', 'eligibility', 'approvers']);
  expect(await inOrder(page, ['step1-basic-info', 'step1-visual'])).toBe('ok');
  // e0a606e2 — "Keep this type's name from the AI" is no longer on the screen.
  expect(await page.locator('[data-testid="ai-sensitive-line"], input[name="aiSensitive"]').count(), 'no AI box').toBe(0);
  expect(await page.locator('[data-testid="step1-leave-cycle"]').count(), 'the Leave Cycle is on Leave Policy').toBe(0);
  expect(await page.getByTestId('tab-save-bar').count()).toBe(1);
  await page.screenshot({ path: join(evidence, '69d66f90-leave-type.png'), fullPage: true });
  checks.leaveType = await sectionsOf(page);

  // Leave Policy tab, opened at Application Limits.
  const policyUrl = `${origin}/admin/leave-config/policy?openType=${id}&openStep=applicationLimits#type-${id}`;
  expect((await page.goto(policyUrl, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  await page.waitForLoadState('load');
  expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(await stepsOf(page, 'policy'), 'no step buttons inside Leave Policy').toEqual({ inside: 0, bar: ['leavePolicy'] });
  expect(await sectionsOf(page)).toEqual(['entitlement', 'application', 'review']);
  expect(
    await inOrder(page, [
      'step1-leave-cycle', 'policy-earning', 'step1-carry-forward', 'policy-tables', 'policy-balance',
      'step1-application-limits', 'step1-duration-calculation', 'step1-application-timing', 'step1-application-fields', 'leave-policy-review',
    ]),
  ).toBe('ok');
  expect(await page.getByTestId('tab-save-bar').count()).toBe(1);
  await page.waitForFunction(() => (document.querySelector('[data-testid="step1-application-limits"]') as HTMLDetailsElement | null)?.open === true);
  await page.screenshot({ path: join(evidence, '69d66f90-leave-policy.png'), fullPage: true });
  const scroller = page.getByTestId('leave-type-scroll-body');
  if (await scroller.count()) {
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.screenshot({ path: join(evidence, '69d66f90-leave-policy-bottom.png'), fullPage: true });
  }
  checks.leavePolicy = await sectionsOf(page);

  // The one Save stores a moved setting (Minimum days per application, Application Limits).
  const minDays = page.locator('[data-testid="step1-application-limits"] input[name="minDaysPerApplication"]');
  await minDays.fill('1');
  const bar = page.getByTestId('tab-save-bar');
  await bar.getByRole('button', { name: en.admin.leave.save, exact: true }).click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  const [stored] = await owner.db.select({ v: s.leaveType.minDaysPerApplication }).from(s.leaveType).where(eq(s.leaveType.id, id));
  expect(Number(stored.v)).toBe(1);
  await page.screenshot({ path: join(evidence, '69d66f90-leave-policy-saved.png'), fullPage: true });

  // An old address for the application step on the Leave Type tab lands on Leave Policy.
  await page.goto(`${origin}/admin/leave-config/types?openType=${id}&openStep=application#type-${id}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  const landed = new URL(page.url());
  expect(landed.pathname).toBe('/admin/leave-config/policy');
  expect(landed.searchParams.get('openStep')).toBe('application');
  checks.redirect = landed.pathname + landed.search;

  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '69d66f90-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 600_000);
