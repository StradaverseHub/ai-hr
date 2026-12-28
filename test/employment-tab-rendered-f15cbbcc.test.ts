/**
 * Boards 14ea8ebd and f15cbbcc — the Employment tab and the company correction RENDERED in a real browser against the real
 * pages (Turbopack preview, test database), at 1440 and 390 wide. Pictures go to AIHR_FOCUSED_EVIDENCE_DIR (the focused
 * evidence artifact): the whole page, and the card alone so that its words can be read.
 *
 *   · HR who may record movements: a full assignment, a list left blank, two lists the company does not keep, an extended
 *     confirmation date, nobody resigning.
 *   · The same employee for HR who may only view, signed in as that person; the movement history link opens.
 *   · A resignation scheduled in one movement.
 *   · Employment History > First Hired > Edit: step 1 of the company correction, and Continue reaches step 2.
 *
 * Fictional fixtures only; every date is counted from the HR day.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
// Reached first, as every screen does: core/movement and core/hire-correction import each other.
import { createMovementEvent } from '../core/movement';
import { createBusinessUnit, createDepartment, createJobGrade, createPosition } from '../core/admin';
import { hireEmployee, setEmploymentInfo, setReportingLine } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { movementHistoryHref, movementPageHref } from '../lib/personnel-movement-navigation';
import en from '../messages/en.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { day } from './helpers/movement-historical-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { asViewOnlyHr } from './helpers/view-only-hr';

const VIEWPORTS = [{ width: 1440, height: 1000 }, { width: 390, height: 844 }];
const T = en.people.detail.employmentInfo;
const ACME = 'Fictional Acme Trading Sdn Bhd', HARBOUR = 'Fictional Harbour Logistics Sdn Bhd';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
/** What was on screen when an expectation failed. */
let onFailure: (() => Promise<unknown>) | undefined;
afterEach(async ({ task }) => { if (task.result?.state === 'fail') await onFailure?.().catch(() => undefined); });
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'f15cbbcc rendered cleanup failed');
}, 30000);

/** The preview is a development server: an answer may take some seconds. */
const soon = { timeout: 90000 };

it('the Employment tab for both kinds of HR, a scheduled resignation, and the company correction reaches step 2', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-f15cbbcc-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Fictional data ────────────────────────────────────────────────────────────────────────────────────────────────
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const ctx = await entitledCtx(b);
  await owner.db.update(s.company).set({ country: 'MY', legalName: ACME }).where(eq(s.company.id, b.companyId));
  const [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: HARBOUR, country: 'MY' }).returning({ id: s.company.id });
  for (const name of ['Harbour Sales', 'Harbour Warehouse']) await createDepartment(ctx, { companyId: harbour, name });
  await createPosition(ctx, { companyId: harbour, title: 'Harbour Clerk' });
  const { id: departmentId } = await createDepartment(ctx, { companyId: b.companyId, name: 'Sales & Distribution (Peninsular)' });
  const { id: positionId } = await createPosition(ctx, { companyId: b.companyId, title: 'Senior Sales Executive' });
  const { id: businessUnitId } = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'CONS', name: 'Fictional Consumer Group' });
  const { id: gradeId } = await createJobGrade(ctx, { code: 'E2', name: 'Executive 2' });
  // A list for six of the eight; none for Line and Base. Nobody chose a Section.
  const lists = { division: 'Commercial', branch: 'Shah Alam Branch', region: 'Central Region', category: 'Executive', section: 'Key Accounts', team: 'Team Harimau' };
  await owner.db.insert(s.profileOption).values(Object.entries(lists).map(([category, label]) => ({ tenantId: b.tenantId, category, value: label, label })) as never);

  const hire = (fullName: string, employeeCode: string, hiredOn: string, more: Record<string, unknown> = {}) => hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fixture.invalid` },
    companyId: b.companyId, departmentId, positionId, employmentType: 'full_time', hiredOn, employeeCode, ...more,
  } as never);
  const manager = await hire('Fictional Manager Amir', 'FIC00001', day(-900));
  await owner.db.update(s.appUser).set({ personId: manager.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const viewer = await hire('Fictional Viewer Mei', 'FIC00002', day(-900));
  const reportsTo = (subordinateEmploymentId: string, validFrom: string) =>
    setReportingLine(ctx, { subordinateEmploymentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom } as never);

  const { employmentId: nadia } = await hire('Fictional Nadia Rahman', 'FIC00142', day(-80), {
    businessUnitId, gradeId,
    employmentInformation: { orgDivision: lists.division, orgBranch: lists.branch, orgRegion: lists.region, employmentCategory: lists.category, orgTeam: lists.team },
  });
  await reportsTo(nadia, day(-80));
  const notice = { probationValue: 3, probationUnit: 'month', noticeBeforeConfirmationValue: 1, noticeBeforeConfirmationUnit: 'month', noticeAfterConfirmationValue: 2, noticeAfterConfirmationUnit: 'month' };
  await setEmploymentInfo(ctx, { employmentId: nadia, ...notice, confirmationDate: day(10) } as never);
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'probationExtension', effectiveDate: day(-5), endDate: day(60), remarks: 'Fictional extension' });

  const { employmentId: rizal } = await hire('Fictional Rizal Osman', 'FIC00143', day(-400), { businessUnitId, gradeId });
  await reportsTo(rizal, day(-400));
  await setEmploymentInfo(ctx, { employmentId: rizal, ...notice, confirmationDate: day(-300) } as never);
  await createMovementEvent(ctx, { employmentId: rizal, kind: 'termination', effectiveDate: day(20), endDate: day(20), terminationReasonCode: 'resignation', resignationDate: day(-2) } as never);

  // Hired into the wrong company a few days ago, with no activity yet.
  const { employmentId: hana } = await hire('Fictional Hana Lim', 'FIC00144', day(-5));
  await reportsTo(hana, day(-5));

  // ── The browser ───────────────────────────────────────────────────────────────────────────────────────────────────
  const origin = 'http://127.0.0.1:3178';
  preview = new OwnedVisualPreview(origin, join(evidence, 'f15cbbcc-preview.log'), signal, evidence);
  const server = preview;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: VIEWPORTS[0] });
  // The approved pictures are light; the app opens dark until a person chooses.
  await context.addInitScript(() => localStorage.setItem('theme', 'light'));
  const signInAs = (userId: string) => context.addCookies([{ name: 'dev_user', value: userId, url: origin }]);
  await signInAs(b.adminUserId);
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);
  await server.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  onFailure = async () => {
    await page.screenshot({ path: join(evidence, 'f15cbbcc-failure.png') });
    writeFileSync(join(evidence, 'f15cbbcc-failure.html'), await page.content());
  };
  const pictures: string[] = [];
  /** A streamed part first lies in a hidden box at the end of the page: read before it is moved, the page still says Loading. */
  const arrived = async (where: string) => {
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { ...soon, message: `${where} has arrived` }).toBe(0);
    expect(await page.locator('main').innerText(), where).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  /** Opens a page and waits for the part of it that is read next: the frame answers before that part is there. */
  const open = async (href: string, part: string) => {
    expect((await server.goto(page, href, { waitUntil: 'load', timeout: 180000 }))?.status(), href).toBe(200);
    await page.locator(part).first().waitFor();
    await arrived(href);
  };
  /** The app scrolls inside <main>: the whole page is pictured in a window tall enough to hold it, then the card alone. */
  const picture = async (name: string, card: string) => {
    // Correct hire details asks for its Business Group after it is drawn: not pictured before the answer is in its row.
    await page.getByText(en.derivedOrganisation.loading).first().waitFor({ state: 'hidden' });
    const size = page.viewportSize()!;
    const more = await page.locator('main').evaluate((el) => el.scrollHeight - el.clientHeight);
    await page.setViewportSize({ width: size.width, height: size.height + more });
    await page.waitForTimeout(400);
    for (const [part, take] of [['page', (path: string) => page.screenshot({ path })], ['card', (path: string) => page.locator(card).screenshot({ path })]] as const) {
      const file = `f15cbbcc-${name}-${size.width}-${part}.png`;
      await take(join(evidence, file));
      pictures.push(file);
    }
    await page.setViewportSize(size);
    // A page that is too wide shows in <main>, never on the document.
    expect(await page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth))), `${name} ${size.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
  };
  const CARD = '#section-employment-info', SECTION = '[data-organisation-group]', HISTORY = '#section-assignment-history';
  const tab = (employmentId: string) => `/admin/personnel/${employmentId}?tab=job`;
  /** The words of one part of the card, by its heading. */
  const section = (name: string) => page.locator(CARD).evaluate((card, heading) =>
    ([...card.querySelectorAll('h3')].find((h) => h.textContent?.trim() === heading)?.closest('section')?.textContent ?? '').replace(/\s+/g, ' ').trim(), name);
  /** Every field of Organisation Assignment that can be seen: its caption and what it says. */
  const assignment = () => page.locator(SECTION).evaluateAll((groups) => groups.map((group) => [
    group.querySelector('h4')!.textContent, [...group.querySelectorAll('dl > div')].filter((cell) => cell.getClientRects().length > 0).map((cell) => [...cell.querySelectorAll('dt, dd')].map((node) => node.textContent!.trim())),
  ]));
  const links = () => page.locator(CARD).locator('a[href]').evaluateAll((all) => all.map((link) => link.getAttribute('href')!));

  // ── 1. HR who may record movements ────────────────────────────────────────────────────────────────────────────────
  const FULL = [
    ['Organisation', [['Company', ACME], ['Business Group', 'Fictional Consumer Group'], ['Division', lists.division], ['Department', 'Sales & Distribution (Peninsular)'], ['Branch', lists.branch], ['Region', lists.region]]],
    ['Job Assignment', [['Position', 'Senior Sales Executive'], ['Job Grade', 'Executive 2'], ['Employment Type', 'Full-time'], ['Category', lists.category]]],
    // The company keeps a list of Sections and nobody chose one. It keeps none for Line and Base: neither is on the page.
    ['Other Assignment Details', [['Section', 'Not set'], ['Team', lists.team]]],
  ];
  const EXTENDED = `Extended to ${formatDmy(day(60))}. View in Movement`;
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await open(tab(nadia), SECTION);
    expect(await assignment(), `${viewport.width}`).toEqual(FULL);
    expect(await section(T.assignmentGroup)).toContain(`Current assignment from ${formatDmy(day(-80))}`);
    expect(await section(T.assignmentGroup)).toMatch(/Changed through Movement\. Record a movement · Correct hire details$/);
    expect(await section(T.probationNoticeGroup)).toContain(EXTENDED);
    expect(await section(T.resignationGroup)).toBe('ResignationNo resignation recorded. Record in Movement');
    expect(await page.locator(CARD).locator('[name="probationValue"]').isEnabled()).toBe(true);
    await picture('tab-hr', CARD);
  }

  // ── 2. The same employee, HR who may only view ────────────────────────────────────────────────────────────────────
  const session = { s: null as unknown };
  let viewedAs = '';
  await asViewOnlyHr({ b, ctx, session, employmentId: nadia, viewerPersonId: viewer.personId }, async () => {
    viewedAs = (session.s as { userId: string }).userId;
    expect(viewedAs).not.toBe(b.adminUserId);
    await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, viewedAs));
    await signInAs(viewedAs);
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      await open(tab(nadia), SECTION);
      expect(await assignment(), `view only ${viewport.width}`).toEqual(FULL);
      expect(await section(T.assignmentGroup)).toMatch(/Changed through Movement\. View movement history$/);
      expect(await section(T.probationNoticeGroup)).toContain(EXTENDED);
      expect(await section(T.resignationGroup)).toBe('ResignationNo resignation recorded. View movement history');
      expect((await links()).filter((href) => /\/movement\/(new|correct-hire)/.test(href)), 'no link to a page that refuses this person').toEqual([]);
      expect(await page.locator(CARD).locator('[name="probationValue"]').isDisabled(), 'the fields are off').toBe(true);
      await picture('tab-view-only', CARD);
      // Follow the link: Employment History opens for this person, with the hire in it and nothing to record.
      const history = page.locator(HISTORY);
      expect(await history.isVisible()).toBe(false);
      await page.locator('[data-organisation-assignment]').getByRole('link', { name: T.movementHistoryLink, exact: true }).click();
      await expect.poll(() => history.isVisible(), { ...soon, message: 'the movement history opens' }).toBe(true);
      expect(new URL(page.url()).searchParams.get('tab')).toBe('careerMovement');
      await arrived('the movement history');
      expect(await history.innerText()).toContain('First Hired');
      expect(await history.locator('a[href*="/movement/new"]').count()).toBe(0);
      await picture('history-view-only', HISTORY);
    }
  });
  await signInAs(b.adminUserId);

  // ── 3. A resignation scheduled in one movement ────────────────────────────────────────────────────────────────────
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await open(tab(rizal), SECTION);
    expect(await section(T.resignationGroup)).toBe(`ResignationTender Resignation Date${formatDmy(day(-2))}Resignation Date${formatDmy(day(20))}Last Working Date${formatDmy(day(20))}`
      + `Scheduled in Movement, takes effect ${formatDmy(day(20))}. View in Movement`);
    expect((await links()).filter((href) => href.includes('/movement/view/')), 'one movement, one link').toHaveLength(1);
    await picture('tab-resignation', CARD);
  }

  // ── 4. Employment History > First Hired > Edit: Continue reaches step 2 ───────────────────────────────────────────
  const correction = page.locator('#section-company-correction');
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await open(movementHistoryHref(hana), HISTORY);
    await page.locator(`${HISTORY} a[href="${movementPageHref(hana, 'correct-hire')}"]`).click();
    await correction.waitFor();
    await arrived('Correct hire details');
    const company = correction.locator('select[name="companyChange"]');
    expect(await company.locator('option').allTextContents()).toEqual(expect.arrayContaining([ACME, HARBOUR]));
    expect(await correction.locator('select[name="departmentId"]').count(), 'step 1 asks for the company only').toBe(0);
    await company.selectOption({ label: HARBOUR });
    await picture('company-correction-step-1', '#section-company-correction');
    await correction.getByRole('button', { name: T.companyChangeContinue, exact: true }).click();
    // The fault on main: the page came back with step 1 again.
    await expect.poll(() => correction.locator('select[name="departmentId"]').count(), { ...soon, message: 'Continue reaches step 2' }).toBe(1);
    expect(new URL(page.url()).searchParams.get('companyChange'), 'the address names the chosen company').toBe(harbour);
    await arrived('step 2');
    expect(await correction.locator('select[name="companyChange"]').count(), 'step 1 is gone').toBe(0);
    expect((await correction.innerText()).replace(/\s+/g, ' ')).toContain(`${T.companyCorrectionMovingTo} ${HARBOUR}`);
    expect((await correction.locator('select[name="departmentId"] option').allTextContents()).slice(1).sort(), 'the departments of the new company').toEqual(['Harbour Sales', 'Harbour Warehouse']);
    expect(await correction.getByRole('button', { name: 'Move company and save', exact: true }).isEnabled()).toBe(true);
    // No empty room under a list: the next row, or the next field on a phone, follows it directly.
    const room = await correction.locator('form select').evaluateAll((lists) => lists.map((list) => {
      let cell: Element = list;
      while (!cell.parentElement!.matches('.grid.gap-4')) cell = cell.parentElement!;
      return [list.getAttribute('name'), Math.round(cell.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom)];
    }));
    expect(room, `${viewport.width}: room under each list`).toEqual([['departmentId', 0], ['businessUnitId', 0], ['positionId', 0], ['locationId', 0]]);
    await picture('company-correction-step-2', '#section-company-correction');
  }
  // Two addresses, nothing written.
  expect(await owner.db.select({ companyId: s.employment.companyId }).from(s.employment).where(eq(s.employment.id, hana))).toEqual([{ companyId: b.companyId }]);

  await page.close();
  await context.close();
  await server.stop();
  expect(pictures).toHaveLength(24);
  writeFileSync(join(evidence, 'f15cbbcc-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, pictures }, null, 2));
}, 900_000);
