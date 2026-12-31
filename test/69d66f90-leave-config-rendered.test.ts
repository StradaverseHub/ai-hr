/**
 * Board 69d66f90 Stage 1 — RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (uploaded as the focused evidence artifact).
 *
 *   · Leave Type: one page, no step buttons inside it (ef42c78b: the bar of four steps is above it), sections Basic Information → Approval (ea12f4c1 removed Who is eligible), one Save.
 *   · Leave Policy (4a310717): five boxes and one Save; no table, count, default, carry forward or application rule.
 *   · Application Rules (565e61c4): a tab of its own with one Save. 54667f1a: Application Limits, Minimum Advance Notice and
 *     Leave Duration Calculation are open, four rules are folded, and the four removed sections are on neither tab. An
 *     `openStep=applicationLimits` address shows Application Limits. Both tabs fit a phone, in six languages.
 *   · Changing Minimum days per application marks the row of the durations it allows, and pressing the one Save stores both;
 *     the page stays where it was. A change that is not saved is asked about before Leave Policy opens.
 *   · The step bar: five steps at the same place and of the same height on every tab, at 1280, 768 and 390 pixels, in six
 *     languages.
 *   · An old address that opened the application step on the Leave Type tab or on Leave Policy lands on Application Rules; one
 *     that opened the tables, carry forward or a table lands on Entitlement Table; one that opened Review & Activate, which is
 *     gone, on Basic Information.
 *   · The switch at the top refuses a leave type whose rule cannot work, with the reason, and switches on one that gives
 *     nobody any days.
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
/** The step marks among the cards of the page's own panel, and the step the bar above them is on (it stands in the panel since 10581fd1). */
const stepsOf = async (page: Page, panel: string) => ({
  inside: await page.locator(`[data-tab-save-panel="${panel}"] [data-testid="leave-type-scroll-body"] [aria-current="step"]`).count(),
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

it('draws Leave Type, Leave Policy and Application Rules as one page each, and the one Save stores a moved setting', async ({ signal }) => {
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
  /** Drawn by the server, a control does nothing until React has taken it over: a press or a typed word would be lost. */
  const working = () => page.waitForFunction(() => {
    const controls = [...document.querySelectorAll('main :is(button, input:not([type="hidden"]), select, textarea, a[href])')];
    return controls.length > 0 && controls.every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber')));
  });

  // Leave Type tab.
  const typeUrl = `${origin}/admin/leave-config/types?openType=${id}&openStep=identity#type-${id}`;
  expect((await page.goto(typeUrl, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
  await page.locator('[data-tab-save-panel="identity"]').waitFor();
  await page.waitForLoadState('load');
  expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(await stepsOf(page, 'identity'), 'no step buttons inside Leave Type').toEqual({ inside: 0, bar: ['leaveTypes'] });
  expect(await page.locator('[data-tab-save-panel="identity"] [data-testid="leave-type-scroll-body"]').count(), 'the cards were looked at').toBe(1);
  expect(await sectionsOf(page)).toEqual(['identity', 'approvers']);
  expect(await inOrder(page, ['step1-basic-info', 'step1-visual'])).toBe('ok');
  // e0a606e2 — "Keep this type's name from the AI" is no longer on the screen.
  expect(await page.locator('[data-testid="ai-sensitive-line"], input[name="aiSensitive"]').count(), 'no AI box').toBe(0);
  expect(await page.locator('[data-testid="step1-leave-cycle"]').count(), 'the Leave Cycle is on Leave Policy').toBe(0);
  expect(await page.getByTestId('tab-save-bar').count()).toBe(1);
  await page.screenshot({ path: join(evidence, '69d66f90-leave-type.png'), fullPage: true });
  checks.leaveType = await sectionsOf(page);

  // Leave Policy tab.
  const RULES = [
    'step1-application-limits', 'step1-minimum-notice', 'step1-duration-calculation', 'step1-backdated-leave', 'step1-application-fields',
    'step1-cancellation',
  ];
  const POLICY = ['step1-leave-cycle', 'earning-method-box', 'entitlement-rounding-box', 'policy-negative-balance', 'policy-unpaid-leave'];
  // 54667f1a — the four sections that left, and no field of theirs either.
  const REMOVED = ['policy-balance-source', 'step1-allowed-durations', 'step1-duplicate-applications'];
  const REMOVED_FIELDS = 'input[name="durations"], input[name="duration"], [name="balanceSource"], [name="duplicatePolicy"], [name="overrideRules"]';
  const noneOfTheRemoved = async (where: string) => {
    for (const gone of REMOVED) expect(await page.getByTestId(gone).count(), `${gone} is not on ${where}`).toBe(0);
    expect(await page.locator(REMOVED_FIELDS).count(), where).toBe(0);
  };
  expect((await page.goto(`${origin}/admin/leave-config/policy?openType=${id}#type-${id}`, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  await page.waitForLoadState('load');
  expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(await stepsOf(page, 'policy'), 'no step buttons inside Leave Policy').toEqual({ inside: 0, bar: ['leavePolicy'] });
  expect(await sectionsOf(page)).toEqual(['entitlement']);
  expect(await inOrder(page, ['tab-save-bar', ...POLICY])).toBe('ok');
  for (const gone of ['policy-tables', 'step1-carry-forward', 'default-table-card', ...RULES]) {
    expect(await page.getByTestId(gone).count(), `${gone} is not on Leave Policy`).toBe(0);
  }
  await noneOfTheRemoved('Leave Policy');
  expect(await page.getByTestId('tab-save-bar').count()).toBe(1);
  await page.screenshot({ path: join(evidence, '69d66f90-leave-policy.png'), fullPage: true });
  checks.leavePolicy = await sectionsOf(page);

  // Application Rules tab (565e61c4), opened at Application Limits.
  const rulesUrl = `${origin}/admin/leave-config/types?view=application&leaveType=${id}`;
  expect((await page.goto(`${rulesUrl}&openStep=applicationLimits`, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
  await page.locator('[data-tab-save-panel="application"]').waitFor();
  await page.waitForLoadState('load');
  expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  expect(await stepsOf(page, 'application'), 'no step buttons inside Application Rules').toEqual({ inside: 0, bar: ['leaveApplicationRules'] });
  expect(await sectionsOf(page)).toEqual(['application']);
  expect(await inOrder(page, ['tab-save-bar', ...RULES])).toBe('ok');
  for (const gone of POLICY) expect(await page.getByTestId(gone).count(), `${gone} is not on Application Rules`).toBe(0);
  await noneOfTheRemoved('Application Rules');
  expect(await page.getByTestId('tab-save-bar').count()).toBe(1);
  await page.waitForFunction(() => {
    const at = document.querySelector('[data-testid="step1-application-limits"]')?.getBoundingClientRect();
    return at != null && at.height > 0 && at.top >= 0 && at.top < window.innerHeight;
  });
  // Open as drawn, and folded below them.
  expect(await page.locator('[data-tab-save-panel="application"] details').evaluateAll((els) => els.map((el) => (el as HTMLDetailsElement).open))).toEqual([false, false, false]);
  await page.screenshot({ path: join(evidence, '565e61c4-application-rules-limits.png'), fullPage: true });
  checks.applicationRules = await sectionsOf(page);

  // The one Save stores a moved setting (Minimum days per application, Application Limits).
  const minDays = page.locator('[data-testid="step1-application-limits"] input[name="minDaysPerApplication"]');
  await working();
  const marked = () => page.locator('[data-minimum-row][aria-current="true"]').evaluateAll((els) => els.map((el) => el.getAttribute('data-minimum-row')));
  await minDays.fill('0.5');
  expect(await marked()).toEqual(['half']);
  await minDays.fill('1');
  expect(await marked()).toEqual(['full']);
  const bar = page.getByTestId('tab-save-bar');
  await bar.getByRole('button', { name: en.admin.leave.save, exact: true }).click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  expect(new URL(page.url()).search, 'the save stays on the page').toContain('view=application');
  const minimum = async () => Number((await owner.db.select({ v: s.leaveType.minDaysPerApplication }).from(s.leaveType).where(eq(s.leaveType.id, id)))[0].v);
  expect(await minimum()).toBe(1);
  expect((await owner.db.select({ v: s.leaveType.durations }).from(s.leaveType).where(eq(s.leaveType.id, id)))[0].v, 'full days only').toBeNull();
  await page.screenshot({ path: join(evidence, '565e61c4-application-rules-saved.png'), fullPage: true });

  // A change that is not saved: another step opens without a question (10581fd1), and the change is still there on the way back. The way
  // to the list asks: Stay keeps the change, Leave drops it.
  const answer = (name: string) => page.getByRole('button', { name, exact: true });
  const stepTo = (key: string) => page.getByTestId('step-progress').locator(`li[data-step="${key}"] a`).click();
  await minDays.fill('2');
  await stepTo('leavePolicy');
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  expect([new URL(page.url()).searchParams.get('view'), await page.getByRole('alertdialog').count(), await minDays.isVisible()]).toEqual(['policy', 0, false]);
  await stepTo('leaveApplicationRules');
  expect([await minDays.isVisible(), await minDays.inputValue()], 'kept from step to step').toEqual([true, '2.00']);
  await page.getByTestId('leave-type-back').click();
  await answer(en.admin.leave.workspaceLeaveUnsavedStay).click();
  expect(new URL(page.url()).search).toContain('view=application');
  expect(await minDays.inputValue(), 'Stay keeps the change').toBe('2.00');
  await page.getByTestId('leave-type-back').click();
  await answer(en.admin.leave.workspaceLeaveUnsavedLeave).click();
  await page.waitForURL((url) => url.pathname === '/admin/leave-config/types' && url.search === '');
  expect(await minimum(), 'and nothing was saved').toBe(1);

  // Old addresses for the application step, on the Leave Type tab and on Leave Policy, land on Application Rules.
  for (const old of [`types?openType=${id}&openStep=application#type-${id}`, `policy?openType=${id}&openStep=applicationLimits#type-${id}`]) {
    await page.goto(`${origin}/admin/leave-config/${old}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.locator('[data-tab-save-panel="application"]').waitFor();
    const landed = new URL(page.url());
    expect([landed.pathname, landed.searchParams.get('view'), landed.searchParams.get('leaveType')], old).toEqual(['/admin/leave-config/types', 'application', id]);
    checks[`redirect ${old.split('?')[0]}`] = landed.pathname + landed.search;
  }

  // 4a310717 — Leave Policy on a phone: one column, no sideways scrolling, and the explanation opens beside its setting.
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const open = async (path: string) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { timeout: 30000, message: `${path} has arrived` }).toBe(0);
    await working();
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const at = () => { const url = new URL(page.url()); return url.pathname + url.search + url.hash; };
  await page.setViewportSize({ width: 390, height: 844 });
  await open(`/admin/leave-config/types?view=policy&leaveType=${id}`);
  await page.locator('[data-tab-save-panel="policy"]').waitFor();
  expect(await sideways(), 'phone: Leave Policy').toBeLessThanOrEqual(0);
  await page.screenshot({ path: join(evidence, '4a310717-leave-policy-phone.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1600 });

  // Another leave type: two tables nobody is selected for, so it gives nobody any days, and a rule that cannot work.
  const study = (await owner.db.insert(s.leaveType).values({
    tenantId: b.tenantId, code: 'FICT_STUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days', yearCycleOverride: 'c2c',
    accrualMethod: 'grant_on_hire_prorated', archivedAt: new Date('2026-01-01T00:00:00Z'), minDaysPerApplication: '3.00', maxConsecutiveDays: '2.00', maxConsecutiveUnit: 'calendar_days',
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

  // The step bar, and both tabs, in six languages. Every step of the bar stands at the same place on every tab.
  const TABS_OF_STUDY = [
    ['type', `/admin/leave-config/types?leaveType=${study}`], ['policy', `/admin/leave-config/types?view=policy&leaveType=${study}`],
    ['application', `/admin/leave-config/types?view=application&leaveType=${study}`], ['tables', `/admin/leave-config/types?view=tables&leaveType=${study}`],
  ] as const;
  const barBoxes = () => page.evaluate(() => {
    const nav = document.querySelector('[data-testid="step-progress"]')!;
    return [nav, ...nav.querySelectorAll('li')].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(' '); });
  });
  for (const locale of locales) {
    await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
    for (const [width, height] of [[1280, 1100], [768, 1100], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      let first: string[] | null = null;
      for (const [name, path] of TABS_OF_STUDY) {
        await open(path);
        await page.getByTestId('step-progress').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const boxes = await barBoxes();
        expect(boxes, `${locale} ${width}`).toHaveLength(5);
        first ??= boxes;
        expect(boxes, `${locale} ${width}: the step bar on ${name}`).toEqual(first);
        expect(await sideways(), `${locale} ${width}: ${name}`).toBeLessThanOrEqual(0);
        if (name === 'policy' || name === 'application') await page.screenshot({ path: join(evidence, `565e61c4-${name}-${width}-${locale}.png`), fullPage: true });
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 1100 });
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);

  // The switch (on the list alone since 10581fd1): the rule that cannot work is said, on the tab it is set on as "Not completed";
  // put right, the leave type is switched on, although it gives nobody any days.
  const inactive = async () => (await owner.db.select({ v: s.leaveType.archivedAt }).from(s.leaveType).where(eq(s.leaveType.id, study)))[0].v != null;
  const step = (key: string) => page.getByTestId('step-progress').locator(`li[data-step="${key}"]`);
  // Seen from the last step: only a step before the one that is open says "Not completed", a later one is "Upcoming".
  await open(TABS_OF_STUDY[3][1]);
  expect(await step('leaveApplicationRules').innerText()).toContain(en.components.stepProgress.stateNotCompleted);
  expect(await step('leavePolicy').innerText()).toContain(en.components.stepProgress.stateCompleted);
  // dea9ee30: Basic Information has the switch of its scheduler; the one that sets the status is on the list alone.
  for (const [name, path] of TABS_OF_STUDY) {
    await open(path);
    expect(await page.locator('main [data-switch="status"], main [data-testid^="leave-type-status-"]').count(), `no status switch on ${name}`).toBe(0);
  }
  const list = '/admin/leave-config/types';
  const control = page.getByTestId(`leave-type-status-${study}`);
  const press = () => page.locator(`#leave-type-${study} label[data-switch="status"]`).click();
  await open(list);
  await control.waitFor({ state: 'attached' });
  // A press counts only once the browser part of the page has started: the search box is part of it.
  await expect.poll(async () => {
    await page.getByTestId('leave-type-search').fill('no such leave');
    return page.getByTestId('leave-type-list-empty').count();
  }, { timeout: 60000 }).toBe(1);
  await page.getByTestId('leave-type-search').fill('');
  await press();
  const notice = page.getByRole('alertdialog');
  await notice.waitFor();
  expect(await notice.innerText()).toContain(en.admin.leaveConfigTypes.review.checkText.minDaysAboveMaxConsecutive);
  await page.screenshot({ path: join(evidence, '565e61c4-switch-refused.png') });
  await notice.getByRole('button', { name: en.admin.leaveTypeList.close, exact: true }).click();
  await notice.waitFor({ state: 'detached' });
  expect([await control.isChecked(), await inactive()]).toEqual([false, true]);
  await owner.db.update(s.leaveType).set({ maxConsecutiveDays: '3.00' }).where(eq(s.leaveType.id, study));
  await open(TABS_OF_STUDY[3][1]);
  expect(await step('leaveApplicationRules').innerText()).toContain(en.components.stepProgress.stateCompleted);
  await open(list);
  await expect.poll(async () => {
    if (await inactive()) await press();
    return control.isChecked();
  }, { timeout: 60000 }).toBe(true);
  await expect.poll(inactive, { timeout: 30000 }).toBe(false);
  await page.screenshot({ path: join(evidence, '565e61c4-switched-on.png'), fullPage: true });

  // Old addresses of what left Leave Policy, and (10581fd1) of the two steps that had a page of their own.
  const tables = `/admin/leave-config/types?view=tables&leaveType=${study}`;
  for (const [old, now] of [
    [`/admin/leave-config/policy?leaveType=${study}&openStep=tables`, tables],
    [`/admin/leave-config/policy?leaveType=${study}`, `/admin/leave-config/types?view=policy&leaveType=${study}`],
    [`/admin/leave-config/entitlement-tables?leaveType=${study}#employee-coverage`, `${tables}#employee-coverage`],
    [`/admin/leave-config/policy?leaveType=${study}&openStep=carry`, `${tables}#table-carry-compare`],
    [`/admin/leave-config/policy?leaveType=${study}&openStep=review`, `/admin/leave-config/types?leaveType=${study}`],
    [`/admin/leave-config/types?view=review&leaveType=${study}`, `/admin/leave-config/types?leaveType=${study}`],
    [`/admin/leave-config/policy?leaveType=${study}&editTemplate=${lineages[0]}`, `${tables}&table=${lineages[0]}#table-${lineages[0]}`],
  ] as const) {
    await open(old);
    await expect.poll(at, { timeout: 30000, message: old }).toBe(now);
  }
  // A benefit scheme is the table's employee selection now: that panel opens by itself.
  await open(`/admin/leave-config/types?leaveType=${study}&editRule=${scheme}`);
  // The panel stands in the table's form, so the step opens that form and says so in its address (ef42c78b).
  await expect.poll(at, { timeout: 60000 }).toBe(`${tables}&table=${lineages[0]}&editTemplate=${lineages[0]}#select-${lineages[0]}`);
  await page.getByRole('dialog').waitFor();
  await page.screenshot({ path: join(evidence, '4a310717-old-scheme-address.png') });

  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '69d66f90-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
