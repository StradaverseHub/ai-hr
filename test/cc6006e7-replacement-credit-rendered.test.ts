/**
 * Board cc6006e7 (stage 1): Replacement Credit Configuration RENDERED in a real browser against the real page (Turbopack
 * preview, test database, fictional company). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 * THE PAGE HOLDS STILL is measured here, not judged: the position and size of every section, box and button on screen is
 * read before and after HR types, ticks, is refused, saves and closes, and must be the same to half a pixel. Opening a
 * section moves only what is below it; its own heading and the Save bar stay.
 *
 * The journey: HR saves a change in each of the four sections (the database is read after each), sees a refusal beside its
 * box, chooses who may ask with the panel, reads the list and the change history, stops and starts the company; an employee
 * outside the choice has no button on My Leave and one inside it has; one credit's details open on HR > Replacement Credit.
 *
 * Stage 2, the conversion tables: typing, a problem, copying, removing a row and adding the first new one move nothing at all, on a
 * desktop and at phone width; a longer table moves only what is below it, by whole rows.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, isNotNull, sql } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { setRestDay } from '../core/roster';
import { grantLeaveCreditRows, setToilPolicy } from '../core/toil';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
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
 * are what changed (the panel's count, a table's badge) is held to the edge it stands at, not to how long it is. The refusal
 * note is left out: it lies over the page and comes and goes by design. What is inside a conversion table is counted per table,
 * so a new row in one does not rename what is in the next.
 */
function installRects() {
  (window as unknown as Watched).__rects = (root) => {
    const out: Record<string, [number, number, number, number]> = {};
    const seen: Record<string, number> = {};
    for (const el of document.querySelectorAll<HTMLElement>(`${root} :is([data-testid], input, select, button, th, legend, label, h2)`)) {
      const r = el.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || el.closest('[data-testid="replacement-credit-note"]')) continue;
      const table = el.closest<HTMLElement>('[data-testid^="conversion-table-"]');
      const own = el.dataset.testid ?? `${el.tagName.toLowerCase()}:${el.getAttribute('name') ?? el.getAttribute('aria-labelledby') ?? (table ? el.getAttribute('aria-label') : null) ?? el.id ?? ''}`;
      const base = table && table !== el ? `${table.dataset.testid}/${own}` : own;
      seen[base] = (seen[base] ?? 0) + 1;
      out[`${base}#${seen[base]}`] = base === 'selection-count' ? [r.left, r.top, 0, 0] : own === 'conversion-badge' ? [r.right, r.top, 0, r.height] : [r.left, r.top, r.width, r.height];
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

type Still = (label: string, act: () => Promise<unknown>) => Promise<void>;
/** One row of a conversion table, in pixels (h-13). */
const ROW = 52;
/**
 * Everything HR can do in a conversion table, on the Rest Day table and the Off Day one that copies it. Leaves both at 6 hours for 0.75
 * day and 8 hours for a day.
 */
async function tablesHoldStill(page: Page, still: Still, bar: Locator, note: (label: string, moved: string[]) => void, at = '') {
  const table = page.getByTestId('conversion-table-rest_day');
  const row = (n: number, part: 'hours' | 'minutes' | 'days') => table.locator(`[name="conversion-rest_day-${part}"]`).nth(n - 1);
  const say = (testId: string) => table.getByTestId(testId).innerText();
  const status = page.getByTestId('replacement-credit-status');
  await table.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  expect([await say('conversion-badge'), await table.getByTestId('conversion-row').count()]).toEqual([words.tableSame, 2]);
  await still(`${at}tables: a problem`, () => row(1, 'hours').fill('99'));
  expect([await say('conversion-badge'), await say('conversion-note')]).toEqual(['1 problem', 'Enter a start from 0h 01m to 24h 00m.']);
  expect(await status.innerText()).toBe('Fix 1 problem before saving: Rest Day.');
  expect(await bar.getByRole('button', { name: words.save, exact: true }).isDisabled()).toBe(true);
  await still(`${at}tables: two rows that start together`, () => row(1, 'hours').fill('8'));
  expect(await say('conversion-note')).toBe('Two rows start at 8h 00m. Change or remove one.');
  await still(`${at}tables: a start`, () => row(1, 'hours').fill('6'));
  await still(`${at}tables: a credit`, () => row(1, 'days').fill('0.75'));
  expect([await say('conversion-badge'), await say('conversion-note')]).toEqual([words.tableChanged, 'Today: 4h 00m = 0.50, 8h 00m = 1.00']);
  expect(await table.getByTestId('conversion-up-to').allInnerTexts()).toEqual(['less than 8h 00m', words.tableOpen]);

  /** The new or the removed row's own cells, and nothing else. */
  const itsOwnRow = (n: number, moved: string[]) => moved.filter((m) => !new RegExp(`^conversion-table-rest_day/(conversion-row|conversion-up-to|input:conversion-rest_day-(hours|minutes|days))#${n} (came|went)$|^conversion-table-rest_day/button:Rest Day: remove row ${n}#1 (came|went)$`).test(m));
  const add = table.getByRole('button', { name: words.tableAdd, exact: true });
  const remove = (n: number) => table.getByRole('button', { name: `Rest Day: remove row ${n}`, exact: true });
  /** A button behind the Save bar cannot be pressed, and the test driver would scroll the page to reach it: brought clear of the bar
   *  first, as a person does, so what is counted is what the page does. */
  const clear = async (button: Locator) => {
    await button.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    return button;
  };
  const press = async (button: Locator) => {
    await clear(button);
    return movement(page, () => button.click());
  };
  const first = await press(add);
  expect(await row(3, 'hours').inputValue()).toBe('9');
  expect(first.length, 'the new row is seen').toBeGreaterThan(0);
  note(`${at}tables: the first new row`, itsOwnRow(3, first));

  // A fourth row: the table is longer now. What is above, beside the row and the Save bar stay; what is below goes down one whole row.
  await clear(add);
  const before = await positions(page);
  const second = itsOwnRow(4, await movement(page, () => add.click()));
  const after = await positions(page);
  const down = Object.keys(before).filter((k) => after[k] && Math.abs(after[k][1] - before[k][1]) > 0.5);
  expect(down.length, 'something is below the table').toBeGreaterThan(0);
  note(`${at}tables: a longer table, by whole rows`, down.filter((k) => Math.abs(after[k][1] - before[k][1] - ROW) > 0.5));
  const rows = /^conversion-table-rest_day\/(conversion-(row|up-to|badge)|th:|h2|input:|button:Rest Day)/;
  note(`${at}tables: what stays when a table gets longer`, second.filter((m) => rows.test(m) || /^(replacement-credit-(bar|status|history-open|stop|summary-conversion)|input:conversionStartsOn|conversion-table-(workday|off_day)\/)/.test(m)));
  note(`${at}tables: and shorter again`, itsOwnRow(4, await press(remove(4))).filter((m) => rows.test(m)));
  note(`${at}tables: a row removed`, itsOwnRow(3, await press(remove(3))));
  expect(await page.evaluate(() => document.activeElement?.textContent), 'the keyboard stays in the table').toBe(words.tableAdd);
  // Copy: the other table takes the rows, and neither moves.
  const other = page.getByTestId('conversion-table-off_day');
  await other.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await still(`${at}tables: copied`, () => other.getByRole('combobox').selectOption('rest_day'));
  expect(await other.locator('input').evaluateAll((all) => all.map((x) => (x as HTMLInputElement).value))).toEqual(['6', '00', '0.75', '8', '00', '1.00']);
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

  // ── The page as it opens: four sections, section 4 open, the older choice in words, nothing about automatic credits. ──
  await open(page, url);
  await page.getByTestId('replacement-credit-section-requests').waitFor();
  expect(await page.locator('[data-testid^="replacement-credit-section-"]').count()).toBe(4);
  expect(await heading('requests').getAttribute('aria-expanded')).toBe('true');
  const opened = await page.getByTestId('replacement-credit-configuration').innerText();
  expect(opened).not.toMatch(/automatic/i);
  expect(opened).toContain('4 of 6 employees may ask today');
  await shot('01-page');

  // ── Opening and closing a section: only what is below it moves. Its heading, everything above it, and the bar stay. ──
  const order = ['conversion', 'expiry', 'carryForward', 'requests'];
  for (const [label, sections] of [['close', ['requests']], ['open', ['requests', 'conversion', 'expiry', 'carryForward']]] as const) {
    for (const section of sections) {
      await heading(section).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const all = await movement(page, () => heading(section).click());
      const below = order.slice(order.indexOf(section) + 1);
      movements[`${label} ${section}`] = all.filter((m) => /^(replacement-credit-(bar|status|history-open|stop)|select:replacement-credit-company)#/.test(m) || order.some((o) => !below.includes(o) && m.startsWith(`replacement-credit-summary-${o}#`)));
      checks[`everything that moved: ${label} ${section}`] = all.length;
      expect(await heading(section).getAttribute('aria-expanded')).toBe(String(label === 'open'));
      const place = (await bar.boundingBox())!;
      expect(place.y + place.height, 'Save and Cancel are in view').toBeLessThanOrEqual(900);
    }
  }
  const outlines = await page.locator('[data-testid^="replacement-credit-section-"]').evaluateAll((all) => all.map((el) => { const c = getComputedStyle(el); return `${c.borderTopColor} ${c.borderTopLeftRadius}`; }));
  expect(outlines, 'the section that holds the tables is drawn like the other three').toEqual(Array(4).fill(outlines[1]));
  await shot('02-all-open');

  // ── Section 1: type, be refused, correct, save. ──
  await centre('extendedBreakMinutes');
  await still('type a number', () => box('extendedBreakMinutes').fill('60'));
  expect(await page.getByTestId('replacement-credit-summary-conversion').innerText()).toBe('4 h = 0.5 day, 8 h = 1 day');
  expect(await status.innerText()).toBe('1 unsaved change.');
  await still('type a number that is too high', () => box('extendedGraceMinutes').fill('2000'));
  await still('be refused', async () => {
    await bar.getByRole('button', { name: words.save, exact: true }).click();
    await page.getByTestId('replacement-credit-note').waitFor();
  });
  expect(await page.getByTestId('replacement-credit-note').innerText()).toContain(words.errorCheckBoxes);
  expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name)).toBe('extendedGraceMinutes');
  expect((await stored()).extendedBreakMinutes, 'a refused save writes nothing').toBe(0);
  await shot('03-refused');
  await still('correct the box', () => box('extendedGraceMinutes').fill('10'));
  await save('conversion');
  expect(await stored()).toMatchObject({ extendedBreakMinutes: 60, extendedGraceMinutes: 10, autoAccrueOnApproval: true, enabled: true });

  // ── The four conversion tables (stage 2). ──
  await tablesHoldStill(page, still, bar, (key, m) => { movements[key] = m; });
  await shot('03b-tables');
  const later = new Date(Date.parse(`${todayInKualaLumpur()}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  expect(await status.innerText()).toBe('2 unsaved changes.');
  await centre('conversionStartsOn');
  await still('be refused: a changed table needs a start date', async () => {
    await bar.getByRole('button', { name: words.save, exact: true }).click();
    await page.getByTestId('conversion-date-hint').getByText(words.conversionDateMissing, { exact: true }).waitFor();
  });
  expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name)).toBe('conversionStartsOn');
  expect(await owner.db.select().from(s.toilConversionVersion), 'a refused save writes nothing').toHaveLength(1);
  await still('the date the new rules start on', () => box('conversionStartsOn').fill(later));
  const credits = await owner.db.select().from(s.toilAccrual);
  await save('conversion tables');
  const versions = await owner.db.select().from(s.toilConversionVersion).orderBy(sql`${s.toilConversionVersion.validFrom} nulls first`);
  const steps = [{ from: 240, days: 0.5 }, { from: 480, days: 1 }];
  const changed = [{ from: 360, days: 0.75 }, { from: 480, days: 1 }];
  expect(versions.map((v) => [v.validFrom, v.workday, v.offDay, v.restDay, v.holiday, v.withdrawnAt])).toEqual([
    [null, steps, steps, steps, steps, null],
    [later, steps, changed, changed, steps, null],
  ]);
  expect(await owner.db.select().from(s.toilAccrual), 'the credit already held').toEqual(credits);
  expect(await stored(), 'the minutes the first version came from').toMatchObject({ extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480 });
  await shot('03c-tables-saved');

  // ── Sections 2 and 3. ──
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
  await still('unused credits lapse', () => box('onExpiry').selectOption('lapse'));
  await save('expiry');
  expect(await stored()).toMatchObject({ expiryUnit: 'months', expiryMonths: 6, expiryDays: 90, onExpiry: 'lapse' });
  await centre('carryForwardAtYearEnd');
  await still('carry forward off', () => box('carryForwardAtYearEnd').uncheck());
  await save('carry forward');
  expect((await stored()).carryForwardAtYearEnd).toBe(false);

  // ── Section 4: the switch, then the panel. ──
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
  // The conversion tables, before and after, beside the settings.
  expect(await history.innerText()).toMatch(/No change waiting[\s\S]*New rules for days worked from \d{2}-[A-Z][a-z]{2}-\d{4}[\s\S]*Rest Day: 6h 00m = 0\.75, 8h 00m = 1\.00/);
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
  expect(await stored()).toMatchObject({ enabled: false, extendedBreakMinutes: 60, requestSelectionMode: 'criteria' });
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

  // ── One credit's details, on HR > Replacement Credit. ──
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
  const breakBox = narrow.page.locator('form [name="extendedBreakMinutes"]');
  await breakBox.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  movements['phone width: type a number'] = await movement(narrow.page, () => breakBox.fill('45'));
  // The change of the tables is waiting; take it back first, so both widths start from today's rules.
  await owner.db.update(s.toilConversionVersion).set({ withdrawnAt: new Date() }).where(isNotNull(s.toilConversionVersion.validFrom));
  await open(narrow.page, url);
  await narrow.page.getByTestId('replacement-credit-section-conversion').locator('h2 > button').click();
  await tablesHoldStill(narrow.page, async (label, act) => { movements[label] = await movement(narrow.page, act); }, narrow.page.getByTestId('replacement-credit-bar'), (key, m) => { movements[key] = m; }, 'phone width: ');
  checks.tables = await narrow.page.locator('[data-testid^="conversion-table-"] table').evaluateAll((all) => all.map((t) => [t.scrollWidth - t.clientWidth, Math.round(t.getBoundingClientRect().right)]));
  await shot('12a-phone-width-tables', narrow.page);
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
  for (const [wider, right] of checks.tables as [number, number][]) expect([wider <= 0, right <= 390], 'a table fits the phone').toEqual([true, true]);
  // A dialog hides the app frame behind it (aria-hidden). When that reaches the frame's status line before React has started
  // it, the development build reports the attribute it did not draw. That is the frame's, on every page with a dialog.
  const ofTheFrame = (m: string) => {
    const differences = m.split('\n').filter((line) => /^[-+]\s{4,}\S/.test(line));
    return /hydrat/.test(m) && m.includes('action-navigation-feedback') && differences.length > 0 && differences.every((line) => /aria-hidden=/.test(line));
  };
  expect(browserErrors.filter((m) => !m.startsWith('Failed to load resource') && !ofTheFrame(m)), 'no error in the browser').toEqual([]);
}, 900_000);
