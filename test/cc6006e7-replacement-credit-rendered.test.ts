/**
 * Board cc6006e7 (stage 1): Replacement Credit Configuration RENDERED in a real browser against the real page (Turbopack
 * preview, test database, fictional company). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 * THE PAGE HOLDS STILL is measured here, not judged: the position and size of every section, box and button on screen is
 * read before and after HR types, ticks, is refused, saves and closes, and must be the same to half a pixel. Opening a
 * section moves only what is below it; its own heading and the Save bar stay.
 *
 * The journey: HR saves a change in each of the four sections (the database is read after each), sees a refusal beside its
 * box, chooses who may ask with the panel, reads the list and the change history, stops and starts the company, then opens both
 * companies together, starts the second and saves one setting in both (29246f3d); an employee
 * outside the choice has no button on My Leave and one inside it has; one credit's details open on HR > Replacement Credit.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { setRestDay } from '../core/roster';
import { grantLeaveCreditRows, setToilPolicy } from '../core/toil';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.replacementCreditConfig;
const panelWords = en.admin.entitlementSelection;
const REQUEST_BUTTON = en.replacementRequest.trigger;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'cc6006e7 rendered cleanup failed');
}, 30_000);

type Rects = Record<string, [number, number, number, number]>;
type Watched = Window & { __rects: (root: string) => Rects; __watch?: { base: Rects; worst: Record<string, number>; on: boolean } };

/**
 * Installed in every page. `__rects` is where everything HR can see or press is: each section, its heading, summary and
 * body, every box, the bar and its buttons, the company list. Left, top, width, height in the window. A text whose own words
 * are what changed (the panel's count) is held to where it starts, not to how long it is. The refusal note is left out: it
 * lies over the page and comes and goes by design.
 */
function installRects() {
  (window as unknown as Watched).__rects = (root) => {
    const out: Record<string, [number, number, number, number]> = {};
    const seen: Record<string, number> = {};
    for (const el of document.querySelectorAll<HTMLElement>(`${root} :is([data-testid], input, select, button, th, legend, label, h2)`)) {
      const r = el.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || el.closest('[data-testid="replacement-credit-note"]')) continue;
      const base = el.dataset.testid ?? `${el.tagName.toLowerCase()}:${el.getAttribute('name') ?? el.getAttribute('aria-labelledby') ?? el.id ?? ''}`;
      seen[base] = (seen[base] ?? 0) + 1;
      out[`${base}#${seen[base]}`] = base === 'selection-count' ? [r.left, r.top, 0, 0] : [r.left, r.top, r.width, r.height];
    }
    return out;
  };
}
const PAGE = '[data-testid="replacement-credit-configuration"]';
const PANEL = '[role="dialog"]';
/** After two drawn frames and the end of every animation. */
async function positions(page: Page, root = PAGE): Promise<Rects> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  return page.evaluate((r) => (window as unknown as Watched).__rects(r), root);
}
/** What moved or changed size by more than half a pixel, and what came or went. */
function moved(before: Rects, after: Rects): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => {
    const [a, b] = [before[key], after[key]];
    if (!a || !b) return [`${key} ${a ? 'went' : 'came'}`];
    return a.some((v, i) => Math.abs(v - b[i]) > 0.5) ? [`${key} ${a.map(Math.round).join(',')} -> ${b.map(Math.round).join(',')}`] : [];
  });
}
/** Runs one thing HR does and returns what moved: at the end, and in ANY frame drawn while it ran (a jump that comes back). */
async function movement(page: Page, act: () => Promise<unknown>, root = PAGE): Promise<string[]> {
  const before = await positions(page, root);
  await page.evaluate((r) => {
    const w = window as unknown as Watched;
    const watch = (w.__watch = { base: w.__rects(r), worst: {} as Record<string, number>, on: true });
    const frame = () => {
      if (!watch.on) return;
      const now = w.__rects(r);
      for (const [key, a] of Object.entries(watch.base)) {
        const b = now[key];
        const by = b ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : 0;
        if (by > 0.5) watch.worst[key] = Math.max(watch.worst[key] ?? 0, by);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, root);
  await act();
  const after = await positions(page, root);
  const during = await page.evaluate(() => {
    const watch = (window as unknown as Watched).__watch!;
    watch.on = false;
    return watch.worst;
  });
  const end = moved(before, after);
  return [...end, ...Object.entries(during).filter(([key]) => !end.some((m) => m.startsWith(`${key} `))).map(([key, by]) => `${key} by ${by.toFixed(1)} and back`)];
}

it('HR sets up, stops and starts a company while the page holds still, and the choice reaches the employees', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-cc6006e7-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const ctx = await entitledCtx(b);
  const people: Record<string, { employmentId: string; personId: string }> = {};
  for (const [name, departmentId] of [['Aina', b.deptB], ['Bala', b.deptA], ['Chong', b.deptA], ['Devi', b.deptB], ['Eddy', b.deptA], ['Farah', b.deptB]] as const) {
    people[name] = await hireEmployee(ctx, { person: { fullName: `${name} Fictional`, primaryEmail: `${name.toLowerCase()}@fixture.invalid` }, companyId: b.companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01' });
    await setCompensation(ctx, { employmentId: people[name].employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  }
  await owner.db.update(s.appUser).set({ personId: people.Aina.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [second] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Services Sdn Bhd' }).returning({ id: s.company.id });
  await setToilPolicy(ctx, {
    companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false, autoAccrueOnApproval: true,
    carryForwardAtYearEnd: true, employeeRequestEnabled: true, requestEligibility: { departmentIds: [b.deptB], employmentIds: [people.Bala.employmentId] },
  });
  const { employmentId: holder } = people.Chong;
  await setRestDay(ctx, { employmentId: holder, shiftDate: '2026-07-04' });
  await grantLeaveCreditRows(ctx, { employmentId: holder, rows: [{ workedDate: '2026-07-04', dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take' });
  const stored = async () => (await owner.db.select().from(s.toilPolicy).where(eq(s.toilPolicy.companyId, b.companyId)))[0];
  const checks: Record<string, unknown> = {};
  const movements: Record<string, string[]> = {};
  const browserErrors: string[] = [];

  const origin = 'http://127.0.0.1:3191';
  preview = new OwnedVisualPreview(origin, join(evidence, 'cc6006e7-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const session = async (userId: string, viewport = { width: 1440, height: 900 }) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    await context.addInitScript(installRects);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('console', (m) => { if (m.type() === 'error') browserErrors.push(m.text().slice(0, 8000)); });
    page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
    return { context, page };
  };
  await preview.start();
  const { context, page } = await session(b.adminUserId);
  const url = `${origin}/admin/leave-config/leave-credit/rules?company=${b.companyId}`;
  const shot = (name: string, target: Page = page) => target.screenshot({ path: join(evidence, `cc6006e7-${name}.png`), fullPage: true, caret: 'initial' });
  const open = async (target: Page, address: string) => {
    expect((await target.goto(address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // Every island is running before anything is pressed.
    await target.waitForLoadState('networkidle');
    expect(await target.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  const box = (name: string) => page.locator(`form [name="${name}"]`);
  const status = page.getByTestId('replacement-credit-status');
  const bar = page.getByTestId('replacement-credit-bar');
  const heading = (section: string) => page.getByTestId(`replacement-credit-section-${section}`).locator('h2 > button');
  const still = async (label: string, act: () => Promise<unknown>) => { movements[label] = await movement(page, act); };
  /** Save, "Saved.", and the page below the frame drawn again. */
  const save = async (label: string) => still(`save: ${label}`, async () => {
    const redrawn = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes('/leave-credit/rules') && r.url().includes('_rsc='));
    await bar.getByRole('button', { name: words.save, exact: true }).click();
    await status.getByText(words.saved, { exact: true }).waitFor();
    await (await redrawn).finished();
    await page.waitForTimeout(700);
  });
  const centre = (name: string) => box(name).evaluate((el) => el.scrollIntoView({ block: 'center' }));

  // ── The page as it opens: three sections, section 3 open, the older choice in words, nothing about automatic credits. ──
  await open(page, url);
  await page.getByTestId('replacement-credit-section-requests').waitFor();
  expect(await page.locator('[data-testid^="replacement-credit-section-"]').count()).toBe(3);
  expect(await heading('requests').getAttribute('aria-expanded')).toBe('true');
  const opened = await page.getByTestId('replacement-credit-configuration').innerText();
  expect(opened).not.toMatch(/automatic/i);
  expect(opened).toContain('4 of 6 employees may ask today');
  await shot('01-page');

  // ── Opening and closing a section: only what is below it moves. Its heading, everything above it, and the bar stay. ──
  const order = ['conversion', 'expiry', 'requests'];
  for (const [label, sections] of [['close', ['requests']], ['open', ['requests', 'conversion', 'expiry']]] as const) {
    for (const section of sections) {
      await heading(section).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const all = await movement(page, () => heading(section).click());
      const below = order.slice(order.indexOf(section) + 1);
      movements[`${label} ${section}`] = all.filter((m) => /^replacement-credit-(bar|status|history-open|stop|company)#/.test(m) || order.some((o) => !below.includes(o) && m.startsWith(`replacement-credit-summary-${o}#`)));
      checks[`everything that moved: ${label} ${section}`] = all.length;
      expect(await heading(section).getAttribute('aria-expanded')).toBe(String(label === 'open'));
      const place = (await bar.boundingBox())!;
      expect(place.y + place.height, 'Save and Cancel are in view').toBeLessThanOrEqual(900);
    }
  }
  await shot('02-all-open');

  // ── Section 1: type, be refused, correct, save. ──
  await centre('extendedHalfDayMinutes');
  await still('type a number', () => box('extendedHalfDayMinutes').fill('5'));
  expect(await page.getByTestId('replacement-credit-summary-conversion').innerText()).toBe('5 hours = 0.5 day, 8 hours = 1 day');
  expect(await status.innerText()).toBe('1 unsaved change.');
  await still('type a number that is too low', () => box('extendedFullDayMinutes').fill('3.5'));
  await still('be refused', async () => {
    await bar.getByRole('button', { name: words.save, exact: true }).click();
    await page.getByTestId('replacement-credit-note').waitFor();
  });
  expect(await page.getByTestId('replacement-credit-note').innerText()).toContain(words.errorCheckBoxes);
  expect(await page.getByTestId('replacement-credit-section-conversion').innerText()).toContain(words.limitsOrder);
  expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name)).toBe('extendedFullDayMinutes');
  expect((await stored()).extendedHalfDayMinutes, 'a refused save writes nothing').toBe(240);
  await shot('03-refused');
  await still('not hours at all', async () => {
    await box('extendedFullDayMinutes').fill('4,5');
    await bar.getByRole('button', { name: words.save, exact: true }).click();
    await page.getByTestId('replacement-credit-note').waitFor();
  });
  expect(await page.getByTestId('replacement-credit-section-conversion').innerText()).toContain(words.limitsHours);
  await still('correct the box', () => box('extendedFullDayMinutes').fill('10'));
  await centre('extendedBreakMinutes');
  await still('a part of an hour', () => box('extendedBreakMinutes').fill('0.25'));
  expect(await page.getByTestId('replacement-credit-section-conversion').innerText()).toContain('0.25 hours is 15 minutes');
  await shot('03b-hours');
  await save('conversion');
  expect(await stored()).toMatchObject({ extendedHalfDayMinutes: 300, extendedFullDayMinutes: 600, extendedBreakMinutes: 15, autoAccrueOnApproval: true, enabled: true });

  // ── Section 2. ──
  await centre('expiryUnit');
  await still('days to months', () => box('expiryUnit').selectOption('months'));
  movements['days to months'] = movements['days to months'].filter((m) => !/^input:expiry(Days|Months)#1 (came|went)$/.test(m));
  // Stage 3: the fixed calendar date takes the count's place; the box itself changes, nothing beside or below it moves.
  const itsOwnBox = (label: string) => { movements[label] = movements[label].filter((m) => !/^(input:expiry(Days|Months)|select:expiryFixed(Day|Month))#1 (came|went)$/.test(m)); };
  const life = page.getByTestId('replacement-credit-life');
  await still('months to a fixed date', () => box('expiryUnit').selectOption('fixed_date'));
  itsOwnBox('months to a fixed date');
  expect(await life.innerText()).toContain('Shortest life: a credit with Approval Date 31 December expires that same day');
  await shot('02b-fixed-date');
  await still('another basis, a longer sentence', () => box('expiryBasis').selectOption('worked_date'));
  expect(await life.innerText()).toContain('If approval comes after that date, no credit is given');
  await still('a day that month does not have', () => box('expiryFixedMonth').selectOption('2'));
  expect(await page.getByTestId('replacement-credit-section-expiry').innerText()).toContain(words.fixedDateBad);
  await shot('02c-no-such-day');
  await still('29 February', () => box('expiryFixedDay').selectOption('29'));
  expect(await life.innerText()).toContain('In a year without 29 February, the credit expires on 28 February.');
  await shot('02d-29-february');
  await save('fixed date');
  expect(await stored()).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedMonth: 2, expiryFixedDay: 29, expiryBasis: 'worked_date', expiryDays: 90, expiryMonths: 3 });
  await still('a fixed date back to months', () => box('expiryUnit').selectOption('months'));
  itsOwnBox('a fixed date back to months');
  await still('back to Approval Date', () => box('expiryBasis').selectOption('approval_date'));
  await still('type the months', () => box('expiryMonths').fill('6'));
  expect(await page.getByTestId('replacement-credit-own-date').innerText()).toContain('choose Fixed calendar date and 31 December');
  await still('unused credits are forfeited', () => box('onExpiry').selectOption('lapse'));
  await save('expiry');
  expect(await stored(), 'the carry forward the company has stored is not on the page and stays').toMatchObject({ expiryUnit: 'months', expiryMonths: 6, expiryDays: 90, onExpiry: 'lapse', carryForwardAtYearEnd: true });

  // ── Section 3: the switch, then the panel. ──
  await centre('employeeRequestEnabled');
  await still('employees may not ask', () => box('employeeRequestEnabled').uncheck());
  await still('cancel', () => bar.getByRole('button', { name: words.cancel, exact: true }).click());
  expect(await box('employeeRequestEnabled').isChecked()).toBe(true);
  await page.getByTestId('replacement-request-select').click();
  const panel = page.getByRole('dialog');
  await panel.getByText('3 matching', { exact: true }).waitFor();
  expect(await panel.getByTestId('replacement-request-earlier-note').innerText()).toContain('4 employees may ask now');
  await shot('04-panel');
  /** The rows are the answer and may change; everything HR presses must not move. */
  const search = async (label: string, typed: string, matching: string) => {
    const all = await movement(page, async () => {
      await panel.getByLabel(panelWords.searchLabel, { exact: true }).fill(typed);
      await panel.getByText(matching, { exact: true }).waitFor();
    }, PANEL);
    movements[label] = all.filter((m) => !/^input:#\d+ (came|went)$/.test(m));
  };
  const department = panel.getByRole('button', { name: 'Department', exact: true });
  await department.click();
  await panel.getByRole('checkbox', { name: 'Operations' }).waitFor();
  await panel.getByRole('checkbox', { name: 'Operations' }).uncheck();
  await panel.getByRole('checkbox', { name: 'Finance' }).check();
  await panel.getByRole('heading').first().click();
  await panel.getByText('3 matching', { exact: true }).waitFor();
  await search('panel: search', 'Bala', '1 matching');
  await search('panel: search cleared', '', '3 matching');
  await shot('05-panel-finance');
  await panel.getByRole('button', { name: panelWords.saveSelection, exact: true }).click();
  await page.getByTestId('replacement-request-number').getByText('3 of 6 employees may ask today').waitFor();
  expect(await page.getByTestId('replacement-request-choice').innerText()).toMatch(/Finance/);
  expect(await stored()).toMatchObject({ requestSelectionMode: 'criteria', requestCriteria: { departmentIds: [b.deptA] } });
  await page.getByTestId('replacement-request-view-list').click();
  await page.getByRole('dialog').getByText('Eddy Fictional').waitFor();
  expect(await page.getByRole('dialog').innerText()).not.toMatch(/Devi|Farah/);
  await shot('06-view-list');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  // ── The employees: one inside the choice, one outside it. ──
  const employees: Record<string, number> = {};
  for (const name of ['Eddy', 'Farah'] as const) {
    const userId = await createAppUser(b.tenantId, people[name].personId, 'employee');
    await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, userId));
    const own = await session(userId);
    // The request is made on My Leave > Replacement Credit Request, no longer on /leave (c507f512).
    await open(own.page, `${origin}/leave/credit`);
    await own.page.getByTestId('lch-filter-form').waitFor();
    employees[name] = await own.page.getByRole('button', { name: REQUEST_BUTTON, exact: true }).count();
    await shot(`07-credit-request-${name.toLowerCase()}`, own.page);
    await own.context.close();
  }
  expect(employees, 'the button is there for the one who may ask only').toEqual({ Eddy: 1, Farah: 0 });

  // ── Change history, then Stop and Start. ──
  await page.getByTestId('replacement-credit-history-open').click();
  const history = page.getByTestId('replacement-credit-history');
  await history.getByText('Aina Fictional').first().waitFor();
  expect(await history.innerText()).toMatch(/4 hours[\s\S]*5 hours/);
  expect(await history.innerText(), 'the old and the new date, in words').toMatch(/29 February/);
  await shot('08-history');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByTestId('replacement-credit-stop').click();
  await page.getByText(words.stopBody, { exact: false }).waitFor();
  await shot('09-stop');
  expect((await stored()).enabled, 'nothing before the confirmation').toBe(true);
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: words.stop, exact: true }).click();
  await page.getByTestId('replacement-credit-not-in-use').waitFor();
  expect(await stored()).toMatchObject({ enabled: false, extendedHalfDayMinutes: 300, requestSelectionMode: 'criteria' });
  expect((await owner.db.select().from(s.toilAccrual)).map((c) => c.status), 'the credit already held').toEqual(['active']);
  await shot('10-not-in-use');
  await page.getByTestId('replacement-credit-start').click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: words.start, exact: true }).click();
  await page.getByTestId('replacement-credit-section-requests').waitFor();
  expect((await stored()).enabled).toBe(true);
  await open(page, `${origin}/admin/leave-config/leave-credit/rules?company=${second.id}`);
  await page.getByTestId('replacement-credit-not-in-use').waitFor();
  expect(await page.getByTestId('replacement-credit-not-in-use').innerText()).toContain('Fictional Services Sdn Bhd does not use Replacement Credit');
  expect(await owner.db.select().from(s.toilPolicy).where(eq(s.toilPolicy.companyId, second.id)), 'looking starts nothing').toEqual([]);

  // ── 29246f3d stage 2: the two companies together. The list ticks them, the second starts, one setting is saved in both. ──
  const others = ({ createdAt: _c, updatedAt: _u, ...settings }: Awaited<ReturnType<typeof stored>>) => settings;
  const of = async (companyId: string) => others((await owner.db.select().from(s.toilPolicy).where(eq(s.toilPolicy.companyId, companyId)))[0]);
  const picker = page.getByTestId('replacement-credit-company');
  await still('several: the company list opens', () => picker.getByRole('button').first().click());
  // The list itself comes, over the page. Nothing that was there may move or go.
  movements['several: the company list opens'] = movements['several: the company list opens'].filter((m) => !m.endsWith(' came'));
  await still('several: Select all', () => picker.getByRole('button', { name: words.companySelectAll, exact: true }).click());
  await shot('13-company-list');
  await picker.getByRole('button', { name: words.companyShow, exact: true }).click();
  await page.waitForURL(/company=all/);
  await page.getByTestId('replacement-credit-bar').waitFor();
  expect(await page.getByTestId('replacement-credit-not-in-use').innerText()).toContain('Not in use: Fictional Services Sdn Bhd');
  await page.getByTestId('replacement-credit-start').click();
  expect(await page.getByRole('alertdialog').getByTestId('replacement-credit-starting').innerText()).toBe('Fictional Services Sdn Bhd');
  await page.getByRole('alertdialog').getByRole('button', { name: words.start, exact: true }).click();
  await page.getByTestId('replacement-credit-not-in-use').waitFor({ state: 'detached' });
  await page.waitForLoadState('networkidle');
  const [firstBefore, secondBefore] = [await of(b.companyId), await of(second.id)];
  expect([secondBefore.enabled, firstBefore.extendedHalfDayMinutes === secondBefore.extendedHalfDayMinutes]).toEqual([true, false]);
  expect(await page.getByTestId('replacement-credit-section-conversion').innerText()).toMatch(/5.*4|4.*5/);
  await shot('14-several');
  await centre('extendedGraceMinutes');
  await still('several: change a number', () => box('extendedGraceMinutes').fill('0.75'));
  await bar.getByRole('button', { name: 'Save in 2 companies', exact: true }).click();
  const plan = page.getByRole('alertdialog');
  expect(await plan.innerText()).toMatch(/becomes 0\.75 hours[\s\S]*Fictional Services Sdn Bhd: was 0 hours/);
  await shot('15-several-confirm');
  expect([await of(b.companyId), await of(second.id)], 'nothing before the confirmation').toEqual([firstBefore, secondBefore]);
  await still('several: save', async () => {
    const redrawn = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes('/leave-credit/rules') && r.url().includes('_rsc='));
    await plan.getByRole('button', { name: words.save, exact: true }).click();
    await status.getByText(words.saved, { exact: true }).waitFor();
    await (await redrawn).finished();
    await page.waitForTimeout(700);
  });
  expect([await of(b.companyId), await of(second.id)], 'one setting, and nothing else').toEqual([{ ...firstBefore, extendedGraceMinutes: 45 }, { ...secondBefore, extendedGraceMinutes: 45 }]);
  await shot('16-several-saved');

  // ── One credit's details, on HR > Replacement Credit. ──
  await owner.db.update(s.person).set({ fullName: 'Fictional Muhammad Kamaruddin bin Abdul Rahman' }).where(eq(s.person.id, people.Chong.personId));
  // The Action column is on the screen of a usual laptop, the side menu open or closed: it was cut off at the right edge.
  for (const [width, menu] of [[1440, 'open'], [1366, 'open'], [1366, 'closed'], [1280, 'open']] as const) {
    await context.addCookies([{ name: 'rail_collapsed', value: menu === 'closed' ? '1' : '0', url: origin }]);
    await page.setViewportSize({ width, height: 900 });
    await open(page, `${origin}/admin/leave-config/leave-credit`);
    const list = await page.getByTestId('earned-leave-credits').evaluate((table) => {
      const box = table.parentElement!;
      const details = table.querySelector('[data-testid="replacement-credit-details"]')!;
      return { room: box.clientWidth, over: box.scrollWidth - box.clientWidth, actionInside: details.getBoundingClientRect().right <= box.getBoundingClientRect().right };
    });
    checks[`credit list at ${width}, menu ${menu}`] = list;
    expect(list, `at ${width}, menu ${menu}`).toMatchObject({ over: 0, actionInside: true });
    await shot(`17-credit-list-${width}-menu-${menu}`);
  }
  const room = (at: string) => (checks[`credit list at ${at}`] as { room: number }).room;
  expect(room('1366, menu closed'), 'the menu did close').toBeGreaterThan(room('1366, menu open') + 100);
  await context.addCookies([{ name: 'rail_collapsed', value: '0', url: origin }]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, `${origin}/admin/leave-config/leave-credit`);
  await page.getByTestId('replacement-credit-details').first().click();
  await page.getByTestId('replacement-credit-details-panel').waitFor();
  expect(await page.getByTestId('replacement-credit-details-panel').innerText()).toMatch(/Stock take/);
  expect(await page.getByTestId('replacement-credit-details-panel').innerText(), 'why it expires on that day').toMatch(/90 days from \d{1,2}[-/ ].+\(Approval Date\)/);
  await shot('11-details');
  await context.close();

  // ── A phone-sized window: nothing wider than the window, and typing still moves nothing. ──
  const narrow = await session(b.adminUserId, { width: 390, height: 844 });
  await open(narrow.page, url);
  await narrow.page.getByTestId('replacement-credit-section-conversion').locator('h2 > button').click();
  const half = narrow.page.locator('form [name="extendedHalfDayMinutes"]');
  await half.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  movements['phone width: type a number'] = await movement(narrow.page, () => half.fill('4.25'));
  await narrow.page.getByTestId('replacement-credit-section-expiry').locator('h2 > button').click();
  const unit = narrow.page.locator('form [name="expiryUnit"]');
  await unit.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  movements['phone width: a fixed date'] = await movement(narrow.page, () => unit.selectOption('fixed_date'));
  itsOwnBox('phone width: a fixed date');
  movements['phone width: a longer sentence'] = await movement(narrow.page, () => narrow.page.locator('form [name="expiryBasis"]').selectOption('applied_date'));
  await shot('12b-phone-width-fixed-date', narrow.page);
  checks.overflow = await narrow.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await shot('12-phone-width', narrow.page);
  await narrow.context.close();
  await preview.stop();

  writeFileSync(join(evidence, 'cc6006e7-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, movements, browserErrors }, null, 2));
  console.log('CC6006E7_MOVEMENT ' + JSON.stringify(movements));
  expect(Object.fromEntries(Object.entries(movements).filter(([, m]) => m.length)), 'nothing moved').toEqual({});
  expect(Object.keys(movements).length).toBeGreaterThan(20);
  expect(checks.overflow).toBeLessThanOrEqual(0);
  // A dialog hides the app frame behind it (aria-hidden). When that reaches the frame's status line before React has started
  // it, the development build reports the attribute it did not draw. That is the frame's, on every page with a dialog.
  const ofTheFrame = (m: string) => {
    const differences = m.split('\n').filter((line) => /^[-+]\s{4,}\S/.test(line));
    return /hydrat/.test(m) && m.includes('action-navigation-feedback') && differences.length > 0 && differences.every((line) => /aria-hidden=/.test(line));
  };
  expect(browserErrors.filter((m) => !m.startsWith('Failed to load resource') && !ofTheFrame(m)), 'no error in the browser').toEqual([]);
}, 900_000);
