/**
 * Board 69d66f90 Stage 1 — RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (uploaded as the focused evidence artifact).
 *
 *   · Leave Type: one page, no step buttons inside it (ef42c78b: the bar of four steps is above it), sections Basic Information → Who is eligible → Who approves it, one Save.
 *   · Leave Policy (4a310717): six boxes, then the folded application rules; no table, count, default or carry forward; one
 *     Save. An `openStep=applicationLimits` address unfolds Application Limits, and it fits a phone.
 *   · An old address that opened the application step on the Leave Type tab now lands on Leave Policy; one that opened the
 *     tables, carry forward or a table lands on Entitlement Table; one that opened the review, on Review & Activate.
 *   · Changing Minimum days per application and pressing the one Save stores it, and the page stays where it was.
 *   · Review & Activate (4a310717): a page of its own, reached from the header and from Next on the last step, in six
 *     languages; its link opens the place that fixes the check; "Make active" makes the leave type active and stays there.
 *   · The warnings Leave Policy showed above its tables (an ended or ending selection, a table nobody is selected for, a job
 *     grade without a table, a maximum balance of 0) are on that page, by name, in six languages and on a phone, and the
 *     leave type can still be made active with all of them.
 */
import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { eq } from 'drizzle-orm';
import { adminCtx, migrateTestDb, resetDb, seedBase, owner, closeAll } from './harness';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/leave-config-health';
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
  expect(await sectionsOf(page)).toEqual(['entitlement', 'application']);
  expect(
    await inOrder(page, [
      'step1-leave-cycle', 'earning-method-box', 'entitlement-rounding-box', 'policy-balance-source', 'policy-negative-balance', 'policy-unpaid-leave',
      'step1-application-timing', 'step1-duration-calculation', 'step1-application-fields', 'step1-allowed-durations', 'step1-supporting-document',
      'step1-application-limits', 'step1-duplicate-applications', 'step1-cancellation', 'tab-save-bar',
    ]),
  ).toBe('ok');
  for (const gone of ['policy-tables', 'step1-carry-forward', 'default-table-card', 'leave-policy-review']) {
    expect(await page.getByTestId(gone).count(), `${gone} is not on Leave Policy`).toBe(0);
  }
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
  expect(new URL(page.url()).pathname, 'the save stays on the page').toBe('/admin/leave-config/policy');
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

  // 4a310717 — Leave Policy on a phone: one column, no sideways scrolling, and the explanation opens beside its setting.
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const open = async (path: string) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { timeout: 30000, message: `${path} has arrived` }).toBe(0);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const at = () => { const url = new URL(page.url()); return url.pathname + url.search + url.hash; };
  await page.setViewportSize({ width: 390, height: 844 });
  await open(`/admin/leave-config/policy?leaveType=${id}`);
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  expect(await sideways(), 'phone: Leave Policy').toBeLessThanOrEqual(0);
  await page.screenshot({ path: join(evidence, '4a310717-leave-policy-phone.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1600 });

  // The mock-up's state: tables in force and one employee nobody's table reaches.
  const study = (await owner.db.insert(s.leaveType).values({
    tenantId: b.tenantId, code: 'FICT_STUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days', yearCycleOverride: 'c2c',
    accrualMethod: 'grant_on_hire_prorated', archivedAt: new Date('2026-01-01T00:00:00Z'),
  }).returning({ id: s.leaveType.id }))[0].id;
  const lineages: string[] = [];
  for (const [n, days] of [['Fictional Table A', 8], ['Fictional Table B', 12]] as const) {
    const lineageId = randomUUID();
    lineages.push(lineageId);
    await owner.db.insert(s.entitlementTemplate).values({
      id: lineageId, lineageId, tenantId: b.tenantId, leaveTypeId: study, name: n, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2026-01-01',
    });
  }
  const scheme = randomUUID();
  await owner.db.insert(s.entitlementEligibilityRule).values({
    id: scheme, lineageId: scheme, tenantId: b.tenantId, name: 'Fictional scheme', templateLineageId: lineages[0], criteria: { companyIds: [randomUUID()] }, validFrom: '2026-01-01',
  });
  const review = `/admin/leave-config/types?view=review&leaveType=${study}`;
  const CATALOGUES = { en, ms, ta, th, vi, zh };
  for (const locale of locales) {
    await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
    const words = CATALOGUES[locale].admin.leaveConfigTypes.review;
    await page.setViewportSize({ width: 1280, height: 1100 });
    await open(review);
    const groups = page.locator('[data-testid^="review-group-"]');
    expect(await groups.evaluateAll((els) => els.map((el) => el.getAttribute('data-testid'))), locale).toEqual(
      ['basic', 'policy', 'tables', 'payroll'].map((g) => `review-group-${g}`),
    );
    expect(await stepsOf(page, 'policy'), `${locale}: the page is no step of its own`).toEqual({ inside: 0, bar: [] });
    expect(await page.getByTestId('review-check-employeesUncovered').innerText(), locale).toContain(words.checkTitle.employeesUncovered);
    expect(await page.getByTestId('review-to-check').count(), locale).toBe(1);
    await page.screenshot({ path: join(evidence, `4a310717-review-${locale}.png`), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await sideways(), `${locale}: phone`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(evidence, `4a310717-review-phone-${locale}.png`), fullPage: true });
    await open(`/admin/leave-config/policy?leaveType=${study}`);
    await page.locator('[data-tab-save-panel="policy"]').waitFor();
    expect(await sideways(), `${locale}: phone, Leave Policy`).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 1100 });
    await page.screenshot({ path: join(evidence, `4a310717-leave-policy-${locale}.png`), fullPage: true });
  }
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);

  // A leave type with every warning Leave Policy showed above its tables. It has no rule of its own, so its tables' maximum
  // balance is the one in use.
  const field = (await owner.db.insert(s.leaveType).values({
    tenantId: b.tenantId, code: 'FICT_FIELD', name: 'Fictional Field Leave', paid: true, counting: 'calendar_days', yearCycleOverride: 'c2c',
    archivedAt: new Date('2026-01-01T00:00:00Z'),
  }).returning({ id: s.leaveType.id }))[0].id;
  const [grade] = await owner.db.insert(s.jobGrade).values(['Fictional Grade 1', 'Fictional Grade 2'].map((name, n) => ({ tenantId: b.tenantId, code: `FG${n}`, name, rank: 90 + n }))).returning({ id: s.jobGrade.id });
  const [zeroTable, unselected] = [randomUUID(), randomUUID()];
  const [ended, ending] = [addDaysIso(todayInKualaLumpur(), -6), addDaysIso(todayInKualaLumpur(), 30)];
  await owner.db.insert(s.entitlementTemplate).values([
    { id: zeroTable, lineageId: zeroTable, tenantId: b.tenantId, leaveTypeId: field, name: 'Fictional Field Table A', serviceBands: [{ fromYears: 0, toYears: null, days: 10, maxBalanceDays: 0 }], validFrom: '2026-01-01' },
    { id: unselected, lineageId: unselected, tenantId: b.tenantId, leaveTypeId: field, name: 'Fictional Field Table B', serviceBands: [{ fromYears: 0, toYears: null, days: 7 }], validFrom: '2026-01-01' },
  ]);
  for (const over of [{ name: 'Fictional Contract Staff', criteria: {}, validTo: ended }, { name: 'Fictional Executives', criteria: { gradeIds: [grade.id] }, validTo: ending }]) {
    const lineageId = randomUUID();
    await owner.db.insert(s.entitlementEligibilityRule).values({ id: lineageId, lineageId, tenantId: b.tenantId, templateLineageId: zeroTable, validFrom: '2026-01-01', ...over });
  }
  const WARNINGS = [
    ['table_without_rule', 'Fictional Field Table B'],
    ['rule_expired', `Fictional Contract Staff (${formatDmy(ended)})`],
    ['rule_expiring', `Fictional Executives (${formatDmy(ending)})`],
    ['grades_without_table', 'Fictional Grade 2'],
    ['max_balance_zero', 'Fictional Field Table A'],
  ] as const;
  const fieldReview = `/admin/leave-config/types?view=review&leaveType=${field}`;
  const warningsShown = async (locale: (typeof locales)[number]) => {
    const words = CATALOGUES[locale].admin.leaveConfigTypes.review;
    const tablesGroup = page.getByTestId('review-group-tables');
    for (const [code, names] of WARNINGS) {
      const text = await tablesGroup.getByTestId(`review-check-${code}`).innerText();
      expect(text, `${locale} ${code}`).toContain(words.healthTitle[code]);
      expect(text, `${locale} ${code}`).toContain(names);
    }
  };
  // The page scrolls inside its frame, so a picture of every warning and of "Make active" needs a window as tall as the page.
  for (const locale of locales) {
    await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
    await page.setViewportSize({ width: 1280, height: 1700 });
    await open(fieldReview);
    await warningsShown(locale);
    await page.screenshot({ path: join(evidence, `4a310717-review-warnings-${locale}.png`), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await sideways(), `${locale}: phone, with the warnings`).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 390, height: 2900 });
    await page.screenshot({ path: join(evidence, `4a310717-review-warnings-phone-${locale}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 1700 });
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);
  await open(fieldReview);
  await page.getByTestId('review-activate').click();
  await page.getByTestId('review-activation').waitFor({ state: 'detached' });
  expect((await owner.db.select({ v: s.leaveType.archivedAt }).from(s.leaveType).where(eq(s.leaveType.id, field)))[0].v, 'the warnings do not stop it').toBeNull();
  await warningsShown('en');
  await page.screenshot({ path: join(evidence, '4a310717-review-warnings-active.png'), fullPage: true });
  await page.getByTestId('review-check-rule_expired').getByRole('link').click();
  await expect.poll(at, { timeout: 60000 }).toBe(`/admin/leave-config/entitlement-tables?leaveType=${field}`);
  await page.setViewportSize({ width: 1280, height: 1100 });

  // Old addresses of what left Leave Policy.
  const tables = '/admin/leave-config/entitlement-tables';
  for (const [old, now] of [
    [`/admin/leave-config/policy?leaveType=${study}&openStep=tables`, `${tables}?leaveType=${study}`],
    [`/admin/leave-config/policy?leaveType=${study}&openStep=carry`, `${tables}?leaveType=${study}#table-carry-compare`],
    [`/admin/leave-config/policy?leaveType=${study}&openStep=review`, review],
    [`/admin/leave-config/policy?leaveType=${study}&editTemplate=${lineages[0]}`, `${tables}?leaveType=${study}&table=${lineages[0]}#table-${lineages[0]}`],
  ] as const) {
    await open(old);
    await expect.poll(at, { timeout: 30000, message: old }).toBe(now);
  }
  // A benefit scheme is the table's employee selection now: that panel opens by itself.
  await open(`/admin/leave-config/types?leaveType=${study}&editRule=${scheme}`);
  // The panel stands in the table's form, so the step opens that form and says so in its address (ef42c78b).
  await expect.poll(at, { timeout: 60000 }).toBe(`${tables}?leaveType=${study}&table=${lineages[0]}&editTemplate=${lineages[0]}#select-${lineages[0]}`);
  await page.getByRole('dialog').waitFor();
  await page.screenshot({ path: join(evidence, '4a310717-old-scheme-address.png') });

  // Review & Activate from the header, to the check's own place, and back; then Make active.
  await open(`/admin/leave-config/types?view=payroll&leaveType=${study}`);
  await page.locator(`main a[href="${review}"]`).last().click();
  await page.getByTestId('leave-policy-review').waitFor();
  await page.getByTestId('review-check-employeesUncovered').getByRole('link').click();
  await expect.poll(at, { timeout: 60000 }).toBe(`${tables}?leaveType=${study}&coverage=1&status=uncovered#employee-coverage`);
  await open(review);
  await page.getByTestId('review-activate').click();
  await expect.poll(async () => (await owner.db.select({ v: s.leaveType.archivedAt }).from(s.leaveType).where(eq(s.leaveType.id, study)))[0].v, { timeout: 30000 }).toBeNull();
  await page.getByTestId('review-activation').waitFor({ state: 'detached' });
  expect(at(), 'it stays on Review & Activate').toBe(review);
  await page.screenshot({ path: join(evidence, '4a310717-review-active.png'), fullPage: true });

  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '69d66f90-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
