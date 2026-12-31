/**
 * Board 790f6fbc: GENERATE ENTITLEMENT UNTIL MONTH, RENDERED in a real browser against the real page (Turbopack preview, test
 * database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  - Desktop (1440), tablet (768) and phone (390): the month field, the table at the top of an employee's details, the month in the
 *    confirmation; nothing wider than the window; the six columns fit a desktop, and scroll with the leave type in view on a phone.
 *  - The form holds still while HR chooses leave types, a year and a month; the month is chosen from the keyboard.
 *  - The figures on screen are the service's own. The run started from the page, finished by the worker, adds them, and its record,
 *    its message and View Results say the month.
 *  - In all six languages every step draws, with no missing words and no words out of their box.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import { eq } from 'drizzle-orm';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { formatDays } from '../lib/day-format';
import { todayInKualaLumpur } from '../lib/hr-date';
import { defaultUntilMonth, generationMonthName } from '../lib/leave-generation-month';
import { GENERATE_HREF } from '../lib/leave-generation-results';
import en from '../messages/en.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';
import { lineOf, untilMonthWorld } from './helpers/until-month-world';

const G = en.admin.leaveGenerate;
const L = en.admin.leave;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-790f6fbc-evidence');
mkdirSync(evidence, { recursive: true });
/** What was wrong, by where. */
const moved: Record<string, string[]> = {};
const spills: Record<string, string[]> = {};
const wide: Record<string, number> = {};
const browserErrors: string[] = [];
const found = <T,>(all: Record<string, T[]>) => Object.fromEntries(Object.entries(all).filter(([, list]) => list.length));
afterAll(async () => {
  writeFileSync(join(evidence, '790f6fbc-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, moved, spills, wide, browserErrors }, null, 2));
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '790f6fbc rendered cleanup failed');
}, 30_000);

/** Two drawn frames, and the end of every animation that ends by itself. */
async function atRest(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) =>
    a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity));
}
/** Where everything HR reads or presses in the form is, from the form's own corner. The tags of chosen leave types may change. */
const places = async (page: Page) => {
  await atRest(page);
  return page.evaluate(() => {
    const form = document.querySelector('[data-testid="generate-form"]')!;
    const from = form.getBoundingClientRect();
    return [...form.querySelectorAll<HTMLElement>('select, button, h2, h3, label, dt, dd, [data-testid]')]
      .filter((el) => el.getClientRects().length > 0 && !el.closest('li'))
      .map((el) => { const r = el.getBoundingClientRect(); return [`${el.tagName.toLowerCase()} ${el.dataset.testid ?? el.getAttribute('name') ?? (el.textContent ?? '').trim().slice(0, 30)}`, r.left - from.left, r.top - from.top, r.height] as const; });
  });
};
/** Words that come out of the box they are in. */
const outOfTheirBox = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main :is(h2, h3, th, td, button, dt, dd, label, p, span, select)')]
  .filter((el) => el.clientWidth > 1 && !el.closest('.sr-only') && getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).overflowX === 'visible' && el.scrollWidth - el.clientWidth > 1)
  .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 50)}" by ${el.scrollWidth - el.clientWidth}`));
/** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
const sideways = (page: Page) => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));

it('the month field, the six columns and the record, at three widths and in six languages', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const w = untilMonthWorld(b);
  // Last year: every month of it has started, whatever the day this runs.
  const today = todayInKualaLumpur(), THIS = Number(today.slice(0, 4)), YEAR = THIS - 1;
  await w.monthlyAnnual(16);
  const medical = await w.upFront('FICT_MED', 'Medical Leave', 14);
  await w.setType(w.annual, { name: 'Annual Leave' });
  const aina = await w.hire('Fictional Aina', '2020-01-02'), daniel = await w.hire('Fictional Daniel', '2020-01-02'), nur = await w.hire('Fictional Nur', `${YEAR}-10-05`);
  const [officer] = await owner.db.select({ personId: s.employment.personId }).from(s.employment).where(eq(s.employment.id, daniel));
  await owner.db.update(s.appUser).set({ personId: officer.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const request = (untilMonth: number, over = {}) => ({ year: YEAR, targetMode: 'criteria' as const, criteria: {}, untilMonth, ...over });
  await runLeaveGeneration(w.ctx, request(8, { targetMode: 'individual', employmentIds: [aina] }));
  await runLeaveGeneration(w.ctx, request(9, { targetMode: 'individual', employmentIds: [daniel] }));
  // A run from before the month was recorded.
  await owner.db.insert(s.leaveGenerationRun).values({ tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, targetMode: 'criteria', employeesSelected: 41, employeesPassed: 41, granted: 41, createdAt: new Date(`${YEAR}-01-02T01:10:00Z`) });
  const service = await previewLeaveGeneration(w.ctx, request(9));
  const said = lineOf(service, aina, w.annual).summary!;
  expect(said).toMatchObject({ earnedToDate: 12, existing: 10.67, additional: 1.33 });

  const origin = 'http://127.0.0.1:3190';
  preview = new OwnedVisualPreview(origin, join(evidence, '790f6fbc-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const session = async (width: number, height: number) => {
    const context = await browser!.newContext({ viewport: { width, height } });
    const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
    await cookie('dev_user', b.adminUserId);
    await cookie(LOCALE_COOKIE, 'en');
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('console', (m) => { if (m.type() === 'error') browserErrors.push(m.text().slice(0, 2000)); });
    page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
    return { context, cookie, page };
  };
  const shot = async (page: Page, name: string) => { await atRest(page); await page.screenshot({ path: join(evidence, `790f6fbc-${name}.png`), fullPage: true, caret: 'initial' }); };
  const answered = (page: Page) => page.waitForFunction(() => document.querySelector('[data-testid="generate-form"]')?.getAttribute('aria-busy') === 'false');
  const open = async (page: Page) => {
    expect((await page.goto(origin + GENERATE_HREF, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    await answered(page);
  };
  const goTo = async (page: Page, key: string) => { await page.locator(`[data-step="${key}"] button`).click(); await page.locator(`[data-step="${key}"][data-state="current"]`).waitFor(); await answered(page); };
  const month = (page: Page) => page.locator('select[name="untilMonth"]');
  const year = (page: Page) => page.locator('select[name="year"]');
  const typesStep = (page: Page) => page.locator('section[data-generate-step="types"]');
  const toggleType = async (page: Page, name: string) => {
    await typesStep(page).getByRole('button', { name: G.types.label, exact: true }).click();
    await typesStep(page).getByRole('checkbox', { name, exact: true }).click();
    await page.keyboard.press('Escape');
    await answered(page);
  };
  /** Opens one employee's details on step 3 and returns the table at their top. */
  const details = async (page: Page, employmentId: string): Promise<Locator> => {
    const row = page.locator(`tr[data-employee="${employmentId}"]`).last();
    await row.getByRole('button').last().click();
    const table = page.locator(`tr[data-details="${employmentId}"]`).getByTestId('generate-summary-table');
    await table.waitFor();
    await table.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    return table;
  };
  const cells = (table: Locator) => table.locator('tr').evaluateAll((rows) => rows.map((tr) => [...tr.children].map((c) => (c.textContent ?? '').trim())));

  for (const [device, width, height] of [['desktop', 1440, 900], ['tablet', 768, 1024], ['phone', 390, 844]] as const) {
    const { context, page } = await session(width, height);
    const still = async (label: string, act: () => Promise<unknown>) => {
      const before = await places(page);
      expect(before.length, 'something to watch').toBeGreaterThan(10);
      await act();
      const after = new Map((await places(page)).map(([name, ...at]) => [name, at]));
      moved[`${device}: ${label}`] = before.flatMap(([name, ...at]) => { const now = after.get(name); return now && at.some((v, i) => Math.abs(v - now[i]) > 0.5) ? [`${name} ${at.map(Math.round)} -> ${now.map(Math.round)}`] : []; });
    };
    await open(page);
    expect(await month(page).inputValue(), 'the current month to begin with').toBe(String(defaultUntilMonth(THIS, today)));
    await still('another leave year', async () => { await year(page).selectOption(String(THIS + 1)); await answered(page); });
    expect(await month(page).isDisabled(), 'no month of a year that has not started').toBe(true);
    await shot(page, `01-next-year-${device}`);
    await still('last year', async () => { await year(page).selectOption(String(YEAR)); await answered(page); });
    expect(await month(page).inputValue()).toBe('12');
    // From the keyboard: Tab from the leave year reaches it, and typing names a month.
    await year(page).focus();
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => (document.activeElement as HTMLSelectElement).name)).toBe('untilMonth');
    await still('a month from the keyboard', async () => { await page.keyboard.type('Sep'); await answered(page); });
    expect(await month(page).inputValue()).toBe('9');
    await still('a leave type that does not use it', async () => { await toggleType(page, 'Medical Leave'); });
    expect(await month(page).isVisible(), 'not used, so not seen').toBe(false);
    await still('and one that does', async () => { await toggleType(page, 'Annual Leave'); });
    expect([await month(page).isVisible(), await month(page).inputValue()]).toEqual([true, '9']);
    await shot(page, `02-step1-${device}`);
    wide[`${device} step 1`] = await sideways(page);

    await goTo(page, 'validate');
    const table = await details(page, aina);
    const monthYear = `September ${YEAR}`;
    expect(await cells(table)).toEqual([
      ['Leave Type', L.subStep.earning, G.summary.month, G.summary.earned, G.summary.existing, G.summary.additional],
      ['Annual Leave', L.subStep.earningByMonth, monthYear, formatDays(said.earnedToDate), formatDays(said.existing), formatDays(said.additional)],
      ['Medical Leave', L.subStep.earningYearlyStartName, G.summary.notUsed, '14.00', '14.00', '0.00'],
    ]);
    const box = await table.evaluate((el) => {
      const frame = el.parentElement!, type = el.querySelector<HTMLElement>('tbody th')!;
      const at = () => Math.round(type.getBoundingClientRect().left);
      const before = at(), room = frame.scrollWidth - frame.clientWidth;
      frame.scrollLeft = room;
      const last = el.querySelector<HTMLElement>('tbody td:last-child')!.getBoundingClientRect(), r = frame.getBoundingClientRect();
      const out = { room, stays: at() === before, lastInView: last.right <= r.right + 1 && last.left >= type.getBoundingClientRect().right - 1, frameInWindow: r.left >= 0 && r.right <= window.innerWidth };
      frame.scrollLeft = 0;
      return out;
    });
    expect(box, `${device}: the six columns`).toMatchObject({ stays: true, lastInView: true, frameInWindow: true });
    if (device === 'desktop') expect(box.room, 'all six fit').toBe(0);
    // fed8129b: Nur still gets Medical Leave, which makes them Ready to Generate; why Annual Leave gives nothing is in the details.
    await details(page, nur);
    expect(await page.locator(`tr[data-details="${nur}"]`).innerText()).toContain(`05-Oct-${YEAR}`);
    await shot(page, `03-step3-${device}`);
    wide[`${device} step 3`] = await sideways(page);
    spills[`${device} step 3`] = await outOfTheirBox(page);
    await goTo(page, 'process');
    expect(await page.locator('section[data-generate-step="process"]').innerText()).toContain(monthYear);
    await shot(page, `04-step4-${device}`);
    wide[`${device} step 4`] = await sideways(page);
    await context.close();
  }

  // ── Every language, at the three widths ──────────────────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['tablet', 768, 1024], ['phone', 390, 844]] as const) {
    const { context, cookie, page } = await session(width, height);
    for (const locale of locales) {
      await cookie(LOCALE_COOKIE, locale);
      const words = (JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8')) as typeof en).admin.leaveGenerate;
      await open(page);
      for (const of of [String(THIS), String(THIS + 1), String(YEAR)]) {
        await year(page).selectOption(of);
        await answered(page);
        spills[`${device} ${locale} step 1, ${of}`] = await outOfTheirBox(page);
      }
      await month(page).selectOption('9');
      await answered(page);
      expect(await typesStep(page).innerText(), locale).toContain(words.month.label);
      expect(await month(page).locator('option:checked').innerText(), locale).toBe(generationMonthName(9, locale));
      await shot(page, `05-${device}-${locale}-step1`);
      wide[`${device} ${locale} step 1`] = await sideways(page);
      await goTo(page, 'validate');
      expect((await cells(await details(page, aina)))[0].slice(2), locale).toEqual([words.summary.month, words.summary.earned, words.summary.existing, words.summary.additional]);
      await shot(page, `06-${device}-${locale}-step3`);
      wide[`${device} ${locale} step 3`] = await sideways(page);
      spills[`${device} ${locale} step 3`] = await outOfTheirBox(page);
      await goTo(page, 'process');
      spills[`${device} ${locale} step 4`] = await outOfTheirBox(page);
      const text = await page.locator('main').innerText();
      expect(text, locale).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
      const records = page.getByTestId('generate-records');
      expect(await records.innerText(), locale).toContain(generationMonthName(9, locale));
      // The month stands beside the year (fed8129b), and the fifteen columns fit the screen in every language this machine can draw,
      // except Tamil: whole Tamil words make the table about 1190 pixels wide, so it scrolls. The two links of a run stay in sight.
      if (device === 'desktop') {
        const { by, hidden } = await records.locator('table').evaluate((el) => {
          if (el.querySelectorAll('thead th').length !== 15) throw new Error('The records table is not the one this measures.');
          const place = el.parentElement!.getBoundingClientRect();
          const links = [...el.querySelectorAll('tr[data-run] td:last-child :is(button, a)')];
          if (links.length === 0 || links.length !== 2 * el.querySelectorAll('tr[data-run]').length) throw new Error('A run in the records has two links.');
          return {
            by: el.parentElement!.scrollWidth - el.parentElement!.clientWidth,
            hidden: links.filter((link) => link.getBoundingClientRect().right > place.right + 1 || link.getBoundingClientRect().left < place.left).map((link) => `"${link.textContent}" is out of sight`),
          };
        });
        if (locale !== 'ta' && canDraw(locale)) wide[`the records, ${locale}`] = by;
        spills[`the links of the records, ${locale}`] = hidden;
      }
      spills[`${device} ${locale} records`] = await outOfTheirBox(page);
      if (device !== 'phone' && ['en', 'ta'].includes(locale)) {
        await records.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await shot(page, `08-records-${device}-${locale}`);
      }
    }
    await context.close();
  }

  // ── The run HR confirms: queued with the month, finished by the worker, and what is said and kept of it ──────────────
  {
    const { context, page } = await session(1440, 900);
    await open(page);
    await year(page).selectOption(String(YEAR));
    await month(page).selectOption('9');
    await goTo(page, 'process');
    await page.getByTestId('generate-footer').getByRole('button', { name: L.generateButton, exact: true }).click();
    await page.waitForURL((url) => url.searchParams.has('job'));
    const [job] = await owner.db.select({ id: s.bulkJob.id, input: s.bulkJob.input }).from(s.bulkJob);
    expect(job.input).toMatchObject({ untilYear: YEAR, untilMonth: 9 });
    for (let i = 0; i < 500; i += 1) if (!(await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler] }))) break;
    await page.getByText(L.generateToastMonth.replace('{month}', `September ${YEAR}`)).first().waitFor();
    await shot(page, '07-finished');
    expect(await w.rows(aina)).toEqual([`10.67 on ${YEAR}-08-31 accrual`, `1.33 on ${YEAR}-09-30 accrual`]);
    expect(await w.rows(aina, medical)).toHaveLength(1);
    expect(await w.rows(nur)).toEqual([]);
    const records = page.getByTestId('generate-records');
    const yearCells = () => records.locator('tr[data-run]').evaluateAll((rows) => rows.map((tr) => (tr.children[2] as HTMLElement).innerText.trim().split('\n')[0]));
    await expect.poll(yearCells, { timeout: 60_000 }).toEqual([`${YEAR} · September`, `${YEAR} · September`, `${YEAR} · August`, String(YEAR)]);
    await records.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, '08-records');
    await records.locator('tr[data-run]').first().getByRole('button').first().click();
    await expect.poll(() => page.getByRole('dialog').getByTestId('generate-run-facts').innerText()).toMatch(new RegExp(`${YEAR}[\\s\\S]*September`));
    await shot(page, '09-view-results');
    await context.close();
  }
  await preview.stop();

  expect.soft(found(moved), 'nothing moved').toEqual({});
  expect.soft(Object.fromEntries(Object.entries(wide).filter(([, by]) => by > 0)), 'nothing wider than its place').toEqual({});
  expect.soft(found(spills), 'no words out of their box').toEqual({});
  expect(browserErrors, 'no error in the browser').toEqual([]);
}, 1_500_000);
