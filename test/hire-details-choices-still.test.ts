/**
 * Employment History > First Hired > Edit ("Correct hire details") holds still while HR makes choices, in a real browser
 * against the real page (Turbopack preview, test database), at 1440 and 390 wide.
 *
 * Every control of the form is given another value, one after the other, and every value of Employment Type is chosen.
 * Each time every frame notes where each row, caption and field of the page stands, and how long the page is; nothing may
 * have stood in two places. For an employee with several later records (some take the correction, one stops it) and for one
 * hired on a contract with no later record at all.
 *   · the later records that change are named in a place that is there from the start, every one of them can be read, and
 *     they are the same ones the Review window names;
 *   · the end date is entered in the Contract End Date or Internship End Date row, which is always there.
 * Then another company is chosen while a mapping is in use: the Business Group shown is that company's, not the recorded one's.
 *
 * At the end one row is pushed down on purpose and the same recording must show it. Fictional fixtures only; every date is
 * counted from the HR day. That the answer of Group structure moves nothing either: test/hire-details-still.test.ts.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type ElementHandle, type Page, type Request } from 'playwright';
import { createBusinessUnit, createCostCenter, createDepartment, createJobGrade, createPosition } from '../core/admin';
import { setCompensation } from '../core/comp';
import { companyOrganisationRunReport, decideCompanyOrganisationRun, prepareCompanyOrganisationRun, processCompanyOrganisationRun } from '../core/company-organisation';
import { createLocation } from '../core/location';
import { createMovementEvent } from '../core/movement';
import { hireEmployee } from '../core/org';
import { setLabelGlobal } from '../core/system-labels';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { movementPageHref } from '../lib/personnel-movement-navigation';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { moved, stillSeen, watchStill } from './helpers/holds-still';
import { day } from './helpers/movement-historical-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const FORM = '#section-hire-correction form';
/** The whole page: every row of the form with its three cells, the captions and boxes outside the rows, Cancel (Review beside
 *  it goes on and off), and the headings, fields and buttons of the cards above and below. */
const PARTS = `main :is(h1, h2, h3, label, summary, textarea, a), main button:not(${FORM} button), ${FORM} div.grid, ${FORM} div.grid > *, ${FORM} [id^="hire-information-"], ${FORM} label > input, ${FORM} [data-later-records]`;
const G = en.derivedOrganisation, H = en.people.detail.movement.hireCorrection;
const CONTRACT = 'Contract End Date', INTERNSHIP = 'Internship End Date';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
let onFailure: (() => Promise<unknown>) | undefined;
afterEach(async ({ task }) => { if (task.result?.state === 'fail') await onFailure?.().catch(() => undefined); });
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'hire details choices cleanup failed');
}, 30_000);

/** `other`: there is another value to choose. */
type Control = { name: string; kind: string; other: boolean; at: ElementHandle<HTMLElement> };

it('no choice on Correct hire details moves another field, at 1440 and 390 wide', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-hire-choices-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Fictional data ────────────────────────────────────────────────────────────────────────────────────────────────
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = await entitledCtx(b), companyId = b.companyId;
  await owner.db.update(s.company).set({ country: 'MY', legalName: 'Fictional Acme Trading Sdn Bhd' }).where(eq(s.company.id, companyId));
  const [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Logistics Sdn Bhd', country: 'MY' }).returning({ id: s.company.id });
  // Six departments open with a search box; the other lists are plain.
  for (const name of ['Human Resources', 'Customer Service', 'Procurement', 'Warehouse']) await createDepartment(ctx, { companyId, name });
  const { id: senior } = await createPosition(ctx, { companyId, title: 'Senior Executive' });
  const { id: lead } = await createPosition(ctx, { companyId, title: 'Lead Executive' });
  await createCostCenter(ctx, { companyId, code: 'CC2', name: 'Regional Office' });
  await createLocation(ctx, { companyId, code: 'KL', name: 'Kuala Lumpur Office', country: 'MY' });
  await createLocation(ctx, { companyId, code: 'PG', name: 'Penang Office', country: 'MY' });
  await createJobGrade(ctx, { code: 'G1', name: 'Grade One' });
  const { id: gradeTwo } = await createJobGrade(ctx, { code: 'G2', name: 'Grade Two' });
  const { id: consumer } = await createBusinessUnit(ctx, { companyId, code: 'CONS', name: 'Fictional Consumer Group' });
  const { id: marine } = await createBusinessUnit(ctx, { companyId, code: 'MARI', name: 'Fictional Marine Group' });
  for (const labelId of [consumer, marine]) await setLabelGlobal(ctx, { kind: 'business_unit', labelId, isGlobal: true });
  const hire = async (fullName: string, employeeCode: string, hiredOn: string, more: Record<string, unknown> = {}) => {
    const hired = await hireEmployee(ctx, {
      person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fixture.invalid` },
      companyId, departmentId: b.deptA, positionId: b.positionId, costCenterId: b.costCenterId, businessUnitId: consumer, employmentType: 'full_time', hiredOn, employeeCode, ...more,
    } as never);
    await setCompensation(ctx, { employmentId: hired.employmentId, basicSalary: 4000, effectiveFrom: hiredOn });
    return hired;
  };
  const hr = await hire('Fictional Officer Amir', 'FIC00001', day(-900));
  await owner.db.update(s.appUser).set({ personId: hr.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  await hire('Fictional Manager Mei', 'FIC00002', day(-900));
  // Several later records: the Promotion and the last change take a corrected department or not, as each was recorded. The
  // Confirmation and the Job Grade change have no job details of their own: they show the ones in force on their date.
  const { employmentId: nadia } = await hire('Fictional Nadia Rahman', 'FIC00142', day(-600));
  const confirmed = day(-550), promoted = day(-500), graded = day(-450), transferred = day(-400), changedOn = day(-300);
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'confirmation', effectiveDate: confirmed });
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'promotion', effectiveDate: promoted, positionId: senior });
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'transfer', effectiveDate: graded, gradeId: gradeTwo });
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'transfer', effectiveDate: transferred, departmentId: b.deptB });
  await createMovementEvent(ctx, { employmentId: nadia, kind: 'orgAssignmentChange', effectiveDate: changedOn, positionId: lead });
  const takesDepartment = [`Confirmation ${formatDmy(confirmed)}`, `Promotion ${formatDmy(promoted)}`, `Transfer ${formatDmy(graded)}`];
  // Hired on a contract, and nothing recorded since.
  const { employmentId: farid } = await hire('Fictional Farid Hassan', 'FIC00143', day(-200), { employmentType: 'contract', provisionalEndOn: day(165) });
  // Company is on the form once the employee has any activity.
  for (const employmentId of [nadia, farid]) await owner.db.insert(s.attendance).values({ tenantId: b.tenantId, employmentId, attendanceDate: day(-20), checkInAt: '09:00:00', checkOutAt: '18:00:00' });

  // ── The browser ───────────────────────────────────────────────────────────────────────────────────────────────────
  const origin = 'http://127.0.0.1:3181';
  preview = new OwnedVisualPreview(origin, join(evidence, 'hire-choices-preview.log'), signal, evidence);
  const server = preview;
  // Playwright hides scrollbars unless told not to; one that comes or goes would move everything beside it.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await server.start();
  const checks: Record<string, unknown> = {}, pictures: string[] = [];
  const save = () => writeFileSync(join(evidence, 'hire-details-choices-still.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, pictures, checks }, null, 1));

  /** How many questions to Group structure are still open. */
  const asked = new WeakMap<Page, { open: number }>();
  const settled = async (page: Page) => {
    await expect.poll(() => asked.get(page)!.open, { timeout: 60_000 }).toBe(0);
    await page.locator(FORM).getByText(G.loading, { exact: true }).first().waitFor({ state: 'hidden' });
  };
  const open = async (employmentId: string, viewport: { width: number; height: number }) => {
    const context = await browser!.newContext({ viewport });
    await context.addInitScript(() => localStorage.setItem('theme', 'light'));
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const questions = { open: 0 }, isQuestion = (request: Request) => !!request.headers()['next-action'] && !!request.postData()?.includes('"asOf"');
    asked.set(page, questions);
    page.on('request', (request) => { if (isQuestion(request)) questions.open++; });
    const over = (request: Request) => { if (isQuestion(request)) questions.open--; };
    page.on('requestfinished', over);
    page.on('requestfailed', over);
    onFailure = async () => {
      await page.screenshot({ path: join(evidence, 'hire-choices-failure.png') });
      writeFileSync(join(evidence, 'hire-choices-failure.html'), await page.content());
    };
    expect((await server.goto(page, movementPageHref(employmentId, 'correct-hire'), { waitUntil: 'load', timeout: 180_000 }))?.status()).toBe(200);
    // While the page arrives it can hold the form twice, one of them waiting in a hidden part. As in new-event-still.test.ts.
    await expect.poll(async () => [await page.locator('div[hidden][id^="S:"]').count(), await page.locator(FORM).count()], { timeout: 90_000, message: 'the form has arrived' }).toEqual([0, 1]);
    await page.locator(FORM).waitFor();
    await settled(page);
    await page.waitForTimeout(1_000); // the shell's own entrance
    // Chrome keeps its place in a scrolled page by itself when something above it grows; Safari on an iPhone does not.
    await page.locator('main').evaluate((el) => { el.style.overflowAnchor = 'none'; });
    return page;
  };
  /** Every control on the form now, named by its row or its caption. */
  const controlsOf = async (page: Page): Promise<Control[]> => {
    const found = await page.locator(`${FORM} :is(select, textarea, input:not([type="hidden"], [aria-hidden="true"]), button[aria-haspopup="listbox"])`).elementHandles() as ElementHandle<HTMLElement>[];
    return Promise.all(found.map(async (at) => ({
      at, ...await at.evaluate((el) => {
        const cell = el.closest('form div.grid')?.firstElementChild ?? el.closest('label');
        return { name: (cell?.firstElementChild ?? cell)?.textContent?.trim() || cell?.textContent?.trim() || '', kind: el.tagName === 'INPUT' ? (el as HTMLInputElement).type : el.tagName.toLowerCase(),
          other: !(el instanceof HTMLSelectElement) || [...el.options].some((option) => option.value && option.value !== el.value) };
      }),
    })));
  };
  const control = async (page: Page, name: string) => {
    const found = (await controlsOf(page)).filter((one) => one.name === name);
    expect(found.map((one) => one.name), `one control named ${name}`).toEqual([name]);
    return found[0];
  };
  const centre = (one: Control) => one.at.evaluate((el) => new Promise<void>((done) => { el.scrollIntoView({ block: 'center' }); setTimeout(done, 200); }));
  /** Gives the control `value`, or any other than it has, without the browser's own scrolling to it. */
  const choose = async (page: Page, one: Control, value?: string) => {
    if (one.kind === 'button') {
      await one.at.evaluate((el) => el.click());
      const other = page.locator('[role="listbox"] [role="option"][aria-selected="false"]');
      await other.first().waitFor();
      // The list takes the choice when the mouse goes down.
      await (value ? other.filter({ hasText: value }) : other).first().dispatchEvent('mousedown', { bubbles: true, cancelable: true });
      await page.locator('[role="listbox"]').waitFor({ state: 'detached' });
      return;
    }
    await one.at.evaluate((el, wanted) => {
      const field = el as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      const next = wanted ?? (field instanceof HTMLSelectElement
        ? [...field.options].filter((option) => option.value && option.value !== field.value).at(-1)!.value
        : field.type === 'number' ? String(Number(field.value || 1) + 1) : 'Fictional correction');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, next);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    }, value ?? (one.kind === 'date' ? day(-100) : null));
  };
  /** Makes the choice while everything on the page is recorded. */
  const stands = async (label: string, page: Page, act: () => Promise<unknown>) => {
    await watchStill(page, PARTS, 'main');
    await page.waitForTimeout(150);
    await act();
    await page.waitForTimeout(100);
    await settled(page);
    await page.waitForTimeout(350);
    const { frames, places } = await stillSeen(page), parts = Object.keys(places).length, shifted = moved(places);
    checks[label] = { frames, parts, moved: shifted.length, first: shifted.slice(0, 4) };
    save();
    expect.soft(parts, `${label}: every row is measured`).toBeGreaterThan(60);
    expect.soft(frames, `${label}: over many frames`).toBeGreaterThan(10);
    expect.soft(shifted, `${label}: nothing else moves`).toEqual([]);
  };
  const picture = async (page: Page, name: string, caption: string) => {
    await page.evaluate(([form, words]) => {
      const rows = [...document.querySelectorAll(`${form} div.grid > :first-child, ${form} label`)];
      (rows.find((el) => el.textContent!.trim().startsWith(words)) ?? rows.at(-1)!).scrollIntoView({ block: 'center' });
    }, [FORM, caption] as const);
    await page.waitForTimeout(300);
    const file = `hire-choices-${page.viewportSize()!.width}-${name}.png`;
    await page.screenshot({ path: join(evidence, file) });
    pictures.push(file);
  };
  const posted = (page: Page) => page.locator(FORM).evaluate((form) => Object.fromEntries([...new FormData(form as HTMLFormElement).entries()].map(([name, value]) => [name, String(value)])));
  /** What the box about later records says, whether it is seen, and whether its last line can be reached. */
  const later = (page: Page) => page.locator(FORM).evaluate((form, title) => {
    const head = [...form.querySelectorAll('p')].find((el) => el.textContent === title && getComputedStyle(el).visibility === 'visible');
    return head ? [...head.parentElement!.querySelectorAll('li')].map((el) => el.textContent) : [];
  }, H.laterTitle);

  try {
    // ── 1. Every control, one after the other ───────────────────────────────────────────────────────────────────────
    for (const [who, employmentId] of [['later records', nadia], ['contract', farid]] as const) for (const viewport of SIZES) {
      const { width } = viewport, page = await open(employmentId, viewport), at = (name: string) => `${width}, ${who}: ${name}`;
      const all = await controlsOf(page), names = all.map((one) => one.name);
      checks[`${width}, ${who}`] = { controls: names, onlyOneValue: all.filter((one) => !one.other).map((one) => one.name) };
      for (const name of ['Company', 'Employment Type', 'Job Grade', 'Department', 'Position', 'Business Group', 'Direct Superior', 'Payment Method'])
        expect.soft(names, at('every choice is on the form')).toContain(name);
      const slug = who.replace(' ', '-');
      await picture(page, `${slug}-1-before`, 'Direct Superior');

      // One choice at a time, and every one of them again back to what it was: the note on later records comes and goes.
      for (const name of ['Department', 'Position']) {
        const one = await control(page, name), was = await one.at.evaluate((el) => (el instanceof HTMLSelectElement ? el.value : el.textContent!.trim()));
        await centre(one);
        await stands(at(`${name}, alone`), page, () => choose(page, one, name === 'Department' ? 'Human Resources' : undefined));
        if (name === 'Department' && who === 'later records') {
          const lines = await later(page);
          checks[at('later records named')] = lines;
          expect.soft(lines.slice(0, 3).map((line) => line!.split(' (')[0]), at('these take the department, by date')).toEqual(takesDepartment.map((record) => `${record} — Department`));
          expect.soft(lines.join(' | '), 'the Transfer set its own').toContain(`Transfer ${formatDmy(transferred)} — not changed (Department`);
        }
        await stands(at(`${name}, back again`), page, () => choose(page, one, was));
      }
      expect.soft(Object.keys(await posted(page)).filter((name) => /departmentId|positionId/.test(name)), at('back to nothing changed')).toEqual([]);

      const type = await control(page, 'Employment Type');
      await centre(type);
      for (const [value, field] of [['intern', INTERNSHIP], ['contract', CONTRACT], ['part_time', null], ['full_time', null], ['contract', CONTRACT], ['intern', INTERNSHIP]] as const) {
        await stands(at(`Employment Type ${value}`), page, () => choose(page, type, value));
        if (who === 'later records' && value === 'contract') {
          const lines = (await later(page)).join(' | ');
          for (const record of [...takesDepartment, `Transfer ${formatDmy(transferred)}`])
            expect.soft(lines, at('a later record takes the Employment Type')).toContain(`${record} — Employment Type`);
        }
        const ends = (await controlsOf(page)).map((one) => one.name).filter((name) => name === CONTRACT || name === INTERNSHIP);
        expect.soft(ends, at(`${value}: the end date that counts can be entered, and no other`)).toEqual(field ? [field] : []);
        if (!field) continue;
        const end = await control(page, field);
        await centre(end);
        await stands(at(`${field}, for ${value}`), page, () => choose(page, end, day(170)));
        expect.soft(await posted(page), at('posted')).toMatchObject({ [value === 'intern' ? 'internshipEndDate' : 'contractEndDate']: day(170) });
        await centre(type);
      }
      await picture(page, `${slug}-2-end-date`, INTERNSHIP);

      for (const { name, other } of await controlsOf(page)) {
        if (name === 'Employment Type' || !other) continue;
        const one = await control(page, name); // asked for again: the Business Group list is a new one once another company is read
        await centre(one);
        await stands(at(one.name), page, () => choose(page, one, one.name === 'Company' ? harbour : one.name === 'Department' ? 'Human Resources' : undefined));
      }
      const sent = await posted(page);
      checks[at('posted')] = sent;
      expect.soft(sent, at('what HR chose is what is posted')).toMatchObject({ hireInformation_companyId: harbour, hireInformation_employmentType: 'intern', businessUnitId: marine, hireBasicSalary: '4001' });
      expect.soft(Object.keys(sent), at('posted')).toEqual(expect.arrayContaining(['departmentId', 'positionId', 'costCenterId', 'locationId', 'managerEmploymentId']));
      await picture(page, `${slug}-3-everything`, 'Direct Superior');

      // The Review window names the same records; every line of the box on the page can be reached.
      const lines = await later(page);
      if (who === 'later records') {
        const reach = await page.locator(`${FORM} li`).last().evaluate((el) => {
          el.scrollIntoView({ block: 'nearest' });
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + 10, r.bottom - 4));
        });
        expect.soft(reach, at('the last line can be read')).toBe(true);
        for (const record of [...takesDepartment, `Transfer ${formatDmy(transferred)}`, formatDmy(changedOn)])
          expect.soft(lines.join(' | '), at('every later record is named')).toContain(record);
      } else expect.soft(lines, at('no later record')).toEqual([]);
      await page.locator(FORM).getByRole('button', { name: H.review, exact: true }).click();
      const dialog = page.getByRole('alertdialog');
      await dialog.waitFor();
      const reviewed = await dialog.innerText();
      checks[at('Review')] = reviewed.split('\n').filter(Boolean);
      expect.soft(reviewed, at('Review')).toContain('Human Resources');
      if (who === 'later records') for (const record of takesDepartment) expect.soft(reviewed, at('Review names it too')).toContain(record);
      await dialog.getByRole('button', { name: H.cancel, exact: true }).click();

      // The recording sees a row that is pushed down.
      await watchStill(page, PARTS, 'main');
      await page.waitForTimeout(150);
      await page.evaluate((form) => {
        const row = document.createElement('p');
        row.style.height = '10px';
        document.querySelector(`${form} div.grid > label`)!.closest('.grid')!.parentElement!.before(row);
      }, FORM);
      await page.waitForTimeout(350);
      const pushed = moved((await stillSeen(page)).places).length;
      checks[at('pushed down on purpose')] = pushed;
      expect(pushed, 'a pushed row is seen').toBeGreaterThan(60);
      await page.context().close();
    }

    // ── 2. A mapping in use: another company gives its own Business Group ───────────────────────────────────────────
    const maker = adminCtx(b), checker = { ...maker, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    const run = await prepareCompanyOrganisationRun(maker, { kind: 'mapping', companyIds: [companyId, harbour], effectiveOn: day(-700), changes: [
      { companyId, businessUnitId: consumer, parentCompanyId: null }, { companyId: harbour, businessUnitId: marine, parentCompanyId: null },
    ] });
    await decideCompanyOrganisationRun(checker, { id: run, digest: (await companyOrganisationRunReport(checker, run)).run.digest, approve: true, reason: 'Reviewed exact fictional scope and mapping' });
    let result = await processCompanyOrganisationRun(maker, run);
    for (let i = 0; result.state === 'staging' && i < 20; i++) result = await processCompanyOrganisationRun(maker, run);
    expect(result.state).toBe('published');
    for (const viewport of SIZES) {
      const page = await open(farid, viewport), at = (name: string) => `${viewport.width}, mapping: ${name}`;
      const group = () => page.locator(`${FORM} [data-business-group]`).innerText();
      expect.soft(await group(), at('the recorded company')).toBe('CONS');
      const company = await control(page, 'Company');
      await centre(company);
      await stands(at('another company'), page, async () => { await choose(page, company, harbour); await expect.poll(group, { timeout: 5_000 }).toBe('MARI').catch(() => undefined); });
      checks[at('Business Group for the other company')] = await group();
      expect.soft(await group(), at('the chosen company, not the recorded one')).toBe('MARI');
      await picture(page, 'mapping-other-company', 'Business Group');
      await stands(at('the recorded company again'), page, async () => { await choose(page, company, companyId); await expect.poll(group, { timeout: 5_000 }).toBe('CONS').catch(() => undefined); });
      expect.soft(await group(), at('back')).toBe('CONS');
      await page.context().close();
    }
    checks.complete = true;
  } finally {
    save();
  }
  expect(pictures).toHaveLength(14);
  await server.stop();
}, 900_000);
