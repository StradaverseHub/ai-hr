/**
 * Board ef42c78b — THE ENTITLEMENT TABLE STEP RENDERED in a real browser against the real pages (Turbopack preview, test
 * database, a fictional company of 61 employees). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · The four figures add up, each opens exactly its own employees, and Review & Activate says the same number.
 *  · THE PAGE HOLDS STILL, on a desktop of 1280 and on a phone of 390: the place and size of everything on it is read before
 *    and after a figure, a filter, a page of the list, an employee, the carry method and its expiry, and must be the same to
 *    half a pixel. Opening a table's ranges moves only what is under them, down. The browser draws real scrollbars here, so a
 *    panel that took one away would show.
 *  · All ten columns of the table list, Edit and Stop included, are on the screen at 1440 and at 1280, every row starts level at
 *    its top, and the icon of Employees Covered stands on the line of its last word.
 *  · The form posts what the old form posted; saving it unchanged stores exactly what was stored, the carry forward days and
 *    maximum balance of each range included; and Save keeps its width while it saves.
 *  · The keyboard: a figure, an employee and back to their row, where the page has not scrolled.
 *  · Fix in Review & Activate, and a link to one table, bring HR to that part of the page.
 *  · Old Employee Assignment addresses open the same employee on the same day.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import { entitlementTableHref, leavePolicySectionHref } from '../lib/leave-configuration-tabs';
import en from '../messages/en.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const c = en.admin.entitlementCoverage;
const tt = en.admin.entitlementTemplates;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'ef42c78b rendered cleanup failed');
}, 30_000);

/** A page of this preview takes a second or two to answer; `expect.poll` alone gives up after one. */
const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);

type Rects = Record<string, number[]>;
/** What a figure, a filter or a page of the list is about: the rows themselves. Everything else keeps its place. */
const LIST_ROWS = '[data-testid="coverage-panel"] *';
/** Their words say what changed, so it is where they stand that counts. */
const WORDS = ['coverage-count', 'coverage-shown'];

/** Every animation that ends by itself has ended. The line under the page header follows the scroll, not the clock. */
const AT_REST = () => document.getAnimations().every((a) => a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity);

/**
 * Where everything HR can see or press on the page is, once it has drawn and no animation runs. Measured from the top of what
 * `main` scrolls, and in the pinned header from the header, so a scroll is not a move; `onScreen` measures from the window
 * instead, for a panel over the page.
 */
async function positions(page: Page, onScreen = false): Promise<Rects> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(AT_REST);
  return page.evaluate(
    ({ rows, words, onScreen }) => {
      const out: Record<string, number[]> = {};
      const seen: Record<string, number> = {};
      const main = document.querySelector('main')!;
      const start = main.getBoundingClientRect();
      const content = onScreen ? { left: 0, top: 0 } : { left: start.left, top: start.top - main.scrollTop };
      for (const el of main.querySelectorAll<HTMLElement>(':is([data-testid], input:not([type="hidden"]), select, button, a, tr, p, h1, h2, h3, h4)')) {
        if (el.matches(rows)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const pinned = onScreen ? null : el.closest('[data-page-header]');
        const zero = pinned ? { left: start.left, top: pinned.getBoundingClientRect().top } : content;
        const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('');
        // By the part it is in, so rows that come above do not renumber it. A form's own button is itself whatever it says.
        const called = el.getAttribute('name') ?? el.getAttribute('aria-label') ?? (el.getAttribute('type') === 'submit' ? 'submit' : own.slice(0, 40));
        const base = el.dataset.testid ?? `${el.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? 'page'} ${el.tagName.toLowerCase()}:${called}`;
        seen[base] = (seen[base] ?? 0) + 1;
        const at = [r.left - zero.left, r.top - zero.top];
        out[`${base}#${seen[base]}`] = words.includes(base) || /^H\d$/.test(el.tagName) ? at : [...at, r.width, r.height];
      }
      return out;
    },
    { rows: LIST_ROWS, words: WORDS, onScreen },
  );
}
/** How far below the pinned header a part of the page starts. */
const belowHeader = (page: Page, selector: string) =>
  page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top - document.querySelector('main [data-page-header]')!.getBoundingClientRect().bottom, selector);
const moved = (before: Rects, after: Rects) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !before[key] || !after[key] || before[key].some((v, i) => Math.abs(v - after[key][i]) > 0.5));
/** Cells of a table whose words stand outside them. */
const outsideTheirCell = (page: Page, testId: string) =>
  page.getByTestId(testId).first().evaluate((root) =>
    [...root.querySelectorAll('td, th')]
      .filter((cell) => cell.getBoundingClientRect().width > 0)
      .flatMap((cell) => [...cell.querySelectorAll('*:not(.sr-only)')].filter((el) => el.getBoundingClientRect().right > cell.getBoundingClientRect().right + 1).map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)}`)),
  );
/** Rows of the table list whose cells do not start level (the arrow, the words, Edit), and a heading whose icon left its line. */
const notLevel = (page: Page) =>
  page.getByTestId('entitlement-table-list').evaluate((root) => {
    const middle = (r: DOMRect) => r.top + r.height / 2;
    const texts = (cell: Element) => {
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const out: DOMRect[] = [];
      while (walk.nextNode()) {
        if (!walk.currentNode.textContent!.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        out.push(...range.getClientRects());
      }
      return out;
    };
    const rows = [...root.querySelectorAll('tr[data-testid^="entitlement-table-row-"]')].filter((row) => row.getClientRects().length > 0);
    const out = rows.length < 5 ? [`only ${rows.length} rows`] : [];
    for (const row of rows) {
      const lines = [...row.children].map((cell) => middle(texts(cell)[0] ?? cell.querySelector('svg')!.getBoundingClientRect()));
      if (Math.max(...lines) - Math.min(...lines) > 2 || lines[0] - row.getBoundingClientRect().top > 25) out.push(`${row.textContent?.slice(0, 30)}: ${lines.join(' ')}`);
    }
    const heading = root.querySelector('[data-testid="entitlement-list-employees"]')!;
    const apart = Math.abs(middle(texts(heading).at(-1)!) - middle(heading.querySelector('svg')!.getBoundingClientRect()));
    if (apart > 4) out.push(`the icon stands ${apart} px from its line`);
    return out;
  });

it('the page holds still, says one number everywhere, and the form stores what it always stored', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-ef42c78b-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Sixty employees by number, and the administrator. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const today = todayInKualaLumpur();
  const year = Number(today.slice(0, 4));
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Page Reviewer', primaryEmail: 'page-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 3}-01-01` });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [executive, clerk] = (await owner.db.insert(s.jobGrade).values(['Fictional Executive', 'Fictional Clerk'].map((name, i) => ({ tenantId: b.tenantId, code: `EF${i}`, name }))).returning({ id: s.jobGrade.id })).map((g) => g.id);
  /** 0: no job grade. 1, 2: executive (1 and under 30: ten years of service and more). 3, 4: clerk, every second one part time. */
  const kind = (n: number) => n % 5;
  const long = (n: number) => kind(n) === 1 && n < 30;
  const people = await owner.db.insert(s.person).values(Array.from({ length: 60 }, (_, n) => ({ tenantId: b.tenantId, fullName: `Fictional Person ${String(n).padStart(2, '0')}`, primaryEmail: `page-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = await owner.db
    .insert(s.employment)
    .values(people.map((p, n) => ({ tenantId: b.tenantId, personId: p.id, companyId: b.companyId, employeeCode: `FX-${String(n).padStart(3, '0')}`, hiredOn: long(n) ? `${year - 15}-02-01` : `${year - 1 - (n % 6)}-02-01`, gradeId: [null, executive, executive, clerk, clerk][kind(n)] })))
    .returning({ id: s.employment.id });
  await owner.db.insert(s.assignment).values(employments.map((e, n) => ({ tenantId: b.tenantId, employmentId: e.id, departmentId: b.deptA, positionId: b.positionId, employmentType: (n % 2 ? 'full_time' : 'part_time') as 'full_time' | 'part_time', validFrom: `${year - 15}-02-01` })));
  const numbers = Array.from({ length: 60 }, (_, n) => n);
  const REVIEW = numbers.filter(long).length;
  const COVERED = numbers.filter((n) => (kind(n) === 1 && !long(n)) || kind(n) === 2 || (kind(n) >= 3 && n % 2 === 1)).length;
  const UNCOVERED = 61 - REVIEW - COVERED;
  expect([COVERED, UNCOVERED, REVIEW]).toEqual([30, 25, 6]);

  const start = `${year - 1}-01-01`;
  const RANGES = [
    { fromYears: 0, toYears: 2, days: 14, carryForwardDays: 5, maxBalanceDays: 20 },
    { fromYears: 2, toYears: 5, days: 18, carryForwardDays: 6, maxBalanceDays: 24 },
    { fromYears: 5, toYears: null, days: 22, carryForwardDays: 8, maxBalanceDays: 30 },
  ];
  const type = await leaveTypeWith(b, 'Page Leave', [
    { name: 'Executives Table', bands: RANGES, validFrom: start, rules: [{ name: 'Executives', criteria: { gradeIds: [executive], hiredFrom: '1990-01-01' }, validFrom: start }] },
    { name: 'Full-time Clerks Table', bands: [{ fromYears: 0, toYears: null, days: 12 }], validFrom: start, rules: [{ name: 'Clerks', criteria: { gradeIds: [clerk], employmentTypes: ['full_time'] }, validFrom: start }] },
    { name: 'Long Service Table', bands: [{ fromYears: 0, toYears: null, days: 25 }], validFrom: start, rules: [{ name: 'Ten years', criteria: { minYearsOfService: 10 }, validFrom: start }] },
    { name: 'Standard Table', bands: [{ fromYears: 0, toYears: null, days: 8 }], validFrom: start },
    { name: 'Next Year Table', bands: [{ fromYears: 0, toYears: null, days: 15 }], validFrom: `${year + 1}-01-01` },
    { name: 'Old Table', bands: [{ fromYears: 0, toYears: null, days: 10 }], validFrom: `${year - 3}-01-01`, validTo: `${year - 1}-12-31` },
  ]);
  const executives = type.tables['Executives Table'];
  await owner.client`update entitlement_template set carry_method='fixed', carry_expiry_mode='months', carry_expiry_months=3 where lineage_id=${executives}::uuid`;
  const versionsOf = async (table: string) => Array.from(await owner.db.execute<Record<string, unknown>>(sql`select * from entitlement_template where lineage_id = ${table}::uuid order by valid_from`));
  const selections = async () => Array.from(await owner.db.execute<Record<string, unknown>>(sql`select * from entitlement_eligibility_rule where tenant_id = ${b.tenantId}::uuid order by id`));

  const origin = 'http://127.0.0.1:3193';
  const browserErrors: string[] = [];
  const checks: Record<string, unknown> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, 'ef42c78b-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
  await preview.start();

  // What the window shows. A picture of the whole page takes the scrollbars away while it is taken, and the page moves.
  const shot = (name: string) => page.screenshot({ path: join(evidence, `ef42c78b-${name}.png`) });
  const open = async (path: string) => {
    expect((await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  const here = () => Object.fromEntries(new URL(page.url()).searchParams.entries());
  const TABLES = `/admin/leave-config/entitlement-tables?leaveType=${type.id}`;
  const listed = async () => {
    await soon(() => page.getByTestId('coverage-panel').getAttribute('aria-busy')).toBe('false');
    await page.getByTestId('coverage-row').or(page.getByTestId('coverage-empty')).first().waitFor();
  };
  const count = () => page.getByTestId('coverage-count').innerText();
  const card = (name: string) => page.getByTestId(`coverage-card-${name}`);
  /** Does something, and says what else moved. */
  const still = async (what: string, act: () => Promise<unknown>, onScreen = false) => {
    const before = await positions(page, onScreen);
    expect(Object.keys(before).length, `${what}: something was measured`).toBeGreaterThan(30);
    await act();
    checks[`moved: ${what}`] = moved(before, await positions(page, onScreen));
  };

  // ── The step: four figures that add up, and ten columns on the screen. ──
  await open(TABLES);
  for (const [name, n] of [['covered', COVERED], ['uncovered', UNCOVERED], ['review', REVIEW], ['tables', 4]] as const) expect(await card(name).innerText(), name).toMatch(new RegExp(`(^|\\s)${n}(\\s|$)`));
  expect(await page.getByTestId('coverage-sum').innerText()).toContain('30 + 25 + 6 = 61 active employees');
  await shot('00-top-1440');
  await page.getByTestId('employee-coverage').scrollIntoViewIfNeeded();
  await listed();
  await shot('01-step-1440');
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const name of ['Edit', 'Stop']) {
      const action = page.getByTestId('entitlement-table-list').getByLabel(`${name} Executives Table`, { exact: true });
      const box = (await action.boundingBox())!;
      expect(box.x + box.width, `${name} is on the screen at ${width}`).toBeLessThanOrEqual(width);
    }
    const scroller = page.getByTestId('entitlement-table-list').locator('table').first().locator('..');
    checks[`${width}: the table list scrolls sideways by`] = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
    checks[`${width}: the page scrolls sideways by`] = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    checks[`${width}: not level in the table list`] = await notLevel(page);
    checks[`${width}: words outside their cell in the table list`] = await outsideTheirCell(page, 'entitlement-table-list');
    checks[`${width}: words outside their cell in the coverage list`] = await outsideTheirCell(page, 'coverage-table');
    await shot(`02-tables-${width}`);
  }
  const eligibility = await page.locator(`#table-${executives}`).innerText();
  expect(eligibility, 'the hire date limit is in the words of the selection').toContain('01-Jan-1990');
  expect(await page.locator(`#table-${type.tables['Long Service Table']}`).innerText(), 'and the years of service limit').toMatch(/: 10\b/);

  // ── A desktop of 1280: figures, filters, pages, an employee and ranges. ──
  await still('1280, the Uncovered figure', async () => {
    await card('uncovered').click();
    await soon(count).toBe('25 employees');
    await listed();
  });
  expect(here()).toEqual({ leaveType: type.id, coverage: '1', status: 'uncovered' });
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('employee-coverage');
  await shot('03-uncovered');
  await still('1280, a filter', async () => {
    const filter = page.getByTestId('coverage-filters').getByRole('button', { name: c.filter.status });
    await filter.click();
    await page.getByRole('checkbox', { name: c.status.uncovered }).click();
    await page.keyboard.press('Escape');
    await soon(count).toBe('61 employees');
    await listed();
  });
  await still('1280, the next page', async () => {
    await page.getByRole('button', { name: c.nextPage }).click();
    await soon(() => page.getByTestId('coverage-row').count()).toBe(11);
    await listed();
  });
  await still('1280, a search nobody matches', async () => {
    await page.getByRole('searchbox', { name: c.search }).fill('nobody has this name');
    await page.getByTestId('coverage-empty').waitFor();
    await listed();
  });
  await page.getByRole('button', { name: c.clearFilters }).click();
  await soon(count).toBe('61 employees');

  await card('review').focus();
  await page.keyboard.press('Enter');
  await soon(count).toBe('6 employees');
  await listed();
  const third = page.getByTestId('coverage-row').nth(2).getByRole('button');
  await third.focus();
  const scrolled = () => page.evaluate(() => [window.scrollY, document.querySelector('main')!.scrollTop]);
  const at = await scrolled();
  const dialog = page.getByRole('dialog');
  await still('1280, an employee\'s panel opens', async () => {
    await page.keyboard.press('Enter');
    await dialog.getByTestId('coverage-drawer-result').waitFor();
  }, true);
  const why = await dialog.getByTestId('coverage-drawer-why').innerText();
  expect(why).toContain(c.why.several);
  expect(why).toMatch(/also matches, by /);
  await dialog.getByRole('button', { name: c.everyTableChecked }).click();
  await dialog.getByRole('table').waitFor();
  expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  await shot('04-employee-panel');
  await still('1280, the panel closes', async () => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  }, true);
  expect(await third.evaluate((el) => el === document.activeElement), 'the keyboard is back on the row').toBe(true);
  expect(await scrolled(), 'and the page has not scrolled').toEqual(at);

  // Employees Covered lists exactly the employees it counts.
  const covered = page.getByTestId(`entitlement-table-employees-${executives}`);
  const counted = Number(await covered.innerText());
  await covered.click();
  await soon(count).toBe(`${counted} employees`);

  const row = page.locator(`#table-${executives}`);
  const before = await positions(page);
  const line = await row.evaluate((el) => {
    const main = document.querySelector('main')!;
    return el.getBoundingClientRect().bottom - main.getBoundingClientRect().top + main.scrollTop;
  });
  await row.getByRole('button', { name: 'Service ranges of Executives Table' }).click();
  const after = await positions(page);
  const added = Object.keys(after).filter((k) => !before[k]);
  expect(added.some((k) => k.startsWith('entitlement-tiers-')), 'the ranges are there').toBe(true);
  checks['moved: ranges open, gone'] = Object.keys(before).filter((k) => !after[k]);
  const shifts = Object.keys(before).filter((k) => after[k]).map((k) => ({ k, below: before[k][1] >= line - 1, dx: after[k][0] - before[k][0], dy: after[k][1] - before[k][1], dw: (after[k][2] ?? 0) - (before[k][2] ?? 0) }));
  checks['moved: ranges open, above them'] = shifts.filter((x) => !x.below && (Math.abs(x.dy) > 0.5 || Math.abs(x.dx) > 0.5 || Math.abs(x.dw) > 0.5)).map((x) => x.k);
  const down = shifts.filter((x) => x.below);
  expect(down.length).toBeGreaterThan(5);
  checks['moved: ranges open, below them, other than straight down together'] = down.filter((x) => Math.abs(x.dx) > 0.5 || Math.abs(x.dw) > 0.5 || Math.abs(x.dy - down[0].dy) > 0.5).map((x) => x.k);
  await shot('05-ranges');

  // ── The form: today's fields, and nothing moves while one of them changes. ──
  const form = page.getByTestId('entitlement-table-form');
  const posted = () => form.evaluate((el) => Object.fromEntries([...new FormData(el as HTMLFormElement).entries()].filter(([k]) => !k.startsWith('$ACTION')).map(([k, v]) => [k, String(v)])));
  await page.getByTestId('entitlement-table-list').getByLabel('Edit Executives Table', { exact: true }).click();
  await soon(() => form.locator('input[name="name"]').inputValue()).toBe('Executives Table');
  await page.waitForLoadState('networkidle');
  const unchanged = { tablesLeaveTypeId: type.id, lineageId: executives, name: 'Executives Table', serviceBands: JSON.stringify(RANGES), tableCarry: '1', carryMethod: 'fixed', carryDays: '', carryExpiryMode: 'months', carryExpiryMonths: '3', validFrom: start };
  expect(await posted()).toEqual(unchanged);
  expect(await page.locator('#new-entitlement-table').innerText()).toBe('Edit Entitlement Table: Executives Table');
  // Edit brings HR to the form: its title was behind the pinned header.
  await soon(() => belowHeader(page, '#new-entitlement-table'), { timeout: 10_000 }).toBeGreaterThanOrEqual(0);
  expect(await belowHeader(page, '#new-entitlement-table')).toBeLessThan(100);
  expect(await page.getByTestId('entitlement-form-carry').innerText()).toMatch(/Years of Service[^]*5 years and above/);
  const ground = (box: string) => form.locator(box).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await ground('[data-testid="entitlement-form-table"] input[readonly]'), 'the leave type does not look like a box to type in').not.toBe(await ground('input[name="name"]'));
  await shot('06-form');
  const method = page.getByTestId('table-carry-method');
  const expiry = page.getByTestId('table-carry-expiry');
  await still('1280, Percentage of Leave Balance', () => method.selectOption('percent'));
  await still('1280, no carry forward', () => method.selectOption('none'));
  expect(await posted(), 'another method posts only its own fields').toEqual({ ...Object.fromEntries(Object.entries(unchanged).filter(([k]) => !/^carry(Days|ExpiryMonths)$/.test(k))), carryMethod: 'none' });
  await still('1280, Fixed Days again', () => method.selectOption('fixed'));
  await still('1280, expiry on a date', () => expiry.selectOption('date'));
  await still('1280, no expiry', () => expiry.selectOption('never'));
  await expiry.selectOption('months');
  expect(await posted(), 'and back to where it was').toEqual(unchanged);

  // Save, unchanged, held on its way so what the page does meanwhile can be measured.
  const versions = await versionsOf(executives);
  const rules = await selections();
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/entitlement-tables**', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  const save = form.locator('button[type="submit"]');
  expect(Object.keys(await positions(page)), 'Save is one of the things measured').toContain('entitlement-table-form button:submit#1');
  await still('1280, while it saves', async () => {
    await save.click();
    await soon(() => save.innerText()).toMatch(/Saving/);
  });
  release();
  await page.waitForURL((url) => !url.searchParams.has('editTemplate'));
  await page.waitForLoadState('networkidle');
  await page.unroute('**/entitlement-tables**');
  expect(await versionsOf(executives), 'saving it unchanged changes nothing that is stored').toEqual(versions);
  expect(await selections()).toEqual(rules);

  // One change stores one change: the ranges keep their carry forward days and maximum balance.
  await page.getByTestId('entitlement-table-list').getByLabel('Edit Executives Table', { exact: true }).click();
  await soon(() => form.locator('input[name="name"]').inputValue()).toBe('Executives Table');
  await method.selectOption('percent');
  await form.locator('input[name="carryPercent"]').fill('50');
  await save.click();
  await soon(async () => (await versionsOf(executives)).map((v) => [v.carry_method, Number(v.carry_percent)]), { timeout: 60_000 }).toEqual([['percent', 50]]);
  expect((await versionsOf(executives))[0].service_bands).toEqual(RANGES);
  await page.waitForURL((url) => !url.searchParams.has('editTemplate'));
  await soon(() => form.locator('input[name="name"]').inputValue()).toBe('');

  // A new table: saved first, its employees afterwards.
  await page.getByTestId('add-entitlement-table').click();
  await form.locator('input[name="name"]').fill('Fictional New Table');
  await page.getByTestId('entitlement-range-days').getByLabel(tt.entitledDays, { exact: true }).fill('16');
  await page.getByTestId('entitlement-range-maximum').getByLabel(tt.bandMaxBalance, { exact: true }).fill('20');
  expect(await posted()).toMatchObject({ tablesLeaveTypeId: type.id, leaveTypeId: type.id, name: 'Fictional New Table', validFrom: today, tableCarry: '1', serviceBands: JSON.stringify([{ fromYears: 0, toYears: null, days: 16, maxBalanceDays: 20 }]) });
  expect(await page.getByTestId('entitlement-form-eligibility').innerText()).toContain(tt.form.saveFirst);
  await save.click();
  await page.getByTestId('entitlement-table-list').getByText('Fictional New Table').waitFor();
  expect(await card('tables').innerText()).toMatch(/\b5\b/);
  // 4a310717: choosing them is the next step, so the save comes back to the table with its panel open. Closing it asks nothing.
  await page.getByTestId('entitlement-selection-panel').waitFor();
  expect(await page.getByRole('dialog').innerText()).toContain('Select Eligible Employees: Fictional New Table');
  await shot('07-new-table');
  await page.getByRole('dialog').getByRole('button', { name: en.admin.entitlementSelection.cancel, exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  expect(new URL(page.url()).hash).toBe('');

  // ── A phone. ──
  await page.setViewportSize({ width: 390, height: 844 });
  await open(TABLES);
  await page.getByTestId('employee-coverage').scrollIntoViewIfNeeded();
  await listed();
  checks['390: the page scrolls sideways by'] = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await shot('08-phone');
  await still('390, the Uncovered figure', async () => {
    await card('uncovered').click();
    await soon(count).toBe('25 employees');
    await listed();
  });
  await still('390, a filter', async () => {
    await page.getByTestId('coverage-filters').getByRole('button', { name: c.filter.grade }).click();
    await page.getByRole('checkbox', { name: 'Fictional Clerk' }).click();
    await page.keyboard.press('Escape');
    await soon(count).toBe('12 employees');
    await listed();
  });
  await shot('09-phone-list');
  await page.getByTestId('coverage-row').first().getByRole('button').click();
  await dialog.getByTestId('coverage-drawer-result').waitFor();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), 'the panel fits a phone').toBeLessThanOrEqual(0);
  // It slides in: what counts, and what the picture shows, is where it comes to rest.
  await page.waitForFunction(AT_REST);
  const rest = (await dialog.boundingBox())!;
  expect(rest.x, 'its left edge is on the screen').toBeGreaterThanOrEqual(0);
  expect(rest.x + rest.width, 'and its right edge').toBeLessThanOrEqual(390);
  await shot('10-phone-panel');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await open(`${TABLES}&editTemplate=${executives}#new-entitlement-table`);
  checks['390: the form scrolls sideways by'] = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await still('390, no carry forward', () => method.selectOption('none'));
  await still('390, Fixed Days', () => method.selectOption('fixed'));
  await shot('11-phone-form');
  await page.setViewportSize({ width: 1280, height: 1000 });

  // ── Review & Activate says the figure's number; the default table ends it in both places. ──
  const review = leavePolicySectionHref(type.id, 'review');
  await open(review);
  expect(await page.getByTestId('review-check-employeesUncovered').innerText()).toMatch(/\b25\b/);
  await page.getByTestId('review-check-employeesUncovered').getByRole('link').first().click();
  await page.waitForURL((url) => url.pathname.endsWith('/entitlement-tables') && url.searchParams.get('status') === 'uncovered');
  await soon(count).toBe('25 employees');
  // Fix brings HR to the list, and so does its address opened on its own: it stayed at the top of the page (69d66f90).
  const inView = async (selector: string) => {
    await soon(() => belowHeader(page, selector), { timeout: 10_000 }).toBeLessThan(100);
    expect(await belowHeader(page, selector), 'not behind the pinned header').toBeGreaterThanOrEqual(0);
  };
  await inView('#employee-coverage');
  await listed();
  await shot('12-fix-opens-the-list');
  const fix = new URL(page.url());
  expect(fix.hash).toBe('#employee-coverage');
  await open(TABLES);
  await open(`${fix.pathname}${fix.search}${fix.hash}`);
  await inView('#employee-coverage');
  // One table's row, on a window too short to show it from the top of the page.
  await page.setViewportSize({ width: 1280, height: 600 });
  const standard = type.tables['Standard Table'];
  await open(TABLES);
  expect(await page.locator(`#table-${standard}`).evaluate((el) => el.getBoundingClientRect().top), 'it starts out of sight').toBeGreaterThan(600);
  await open(entitlementTableHref(type.id, standard));
  await inView(`#table-${standard}`);
  // The carry forward comparison stopped with its title behind the pinned header (69d66f90). Opening it saves nothing.
  await open(`${TABLES}#table-carry-compare`);
  await inView('#table-carry-compare');
  await page.getByTestId('table-carry-compare-link').click();
  await page.getByTestId('table-carry-comparison').waitFor();
  await inView('#table-carry-compare');
  await page.setViewportSize({ width: 1280, height: 1000 });
  // The employee list is read when it comes near the window. Its "Showing" line is empty until then, so it is here before anything is measured.
  await page.getByTestId('employee-coverage').scrollIntoViewIfNeeded();
  await listed();
  const saveDefault = page.getByRole('button', { name: tt.defaultTableSave, exact: true });
  expect(await saveDefault.isDisabled()).toBe(true);
  await still('1280, another default table is chosen', () => page.getByTestId('default-table-select').selectOption({ label: 'Standard Table' }));
  await saveDefault.click();
  await soon(() => card('uncovered').innerText(), { timeout: 60_000 }).toMatch(/(^|\s)0(\s|$)/);
  // Everybody without a job grade is reached by the default table alone, and a table selects by it: they need a look.
  expect(await page.getByTestId('coverage-sum').innerText()).toContain('42 + 0 + 19 = 61 active employees');
  await shot('12-default-table');
  await open(review);
  expect(await page.getByTestId('review-check-employeesUncovered').count(), 'nobody is missed').toBe(0);

  // ── Old addresses. ──
  const [someone] = employments;
  const day = `${year}-02-01`;
  await open(`/admin/leave-config/assignment?leaveType=${type.id}&explainEmployment=${someone.id}&explainAsOf=${day}`);
  await dialog.getByTestId('coverage-drawer-result').waitFor();
  expect(new URL(page.url()).pathname).toBe('/admin/leave-config/entitlement-tables');
  expect(here()).toEqual({ leaveType: type.id, employee: someone.id, asOf: day });
  expect(await dialog.innerText()).toContain('Fictional Person 00');
  expect(await dialog.locator('[data-date-display]').innerText()).toBe(formatDmy(day));
  await open(`/admin/leave-config/assignment?explainEmployment=${someone.id}`);
  await dialog.getByTestId('employee-tables').waitFor();
  await dialog.getByText('Fictional Page Leave').waitFor();
  await shot('13-look-up');

  await context.close();
  writeFileSync(join(evidence, 'ef42c78b-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  const zero = Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, Array.isArray(v) ? [] : 0]));
  expect(checks).toEqual(zero);
  expect(browserErrors).toEqual([]);
}, 900_000);
