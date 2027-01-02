/**
 * Board ef42c78b — THE ENTITLEMENT TABLE STEP RENDERED in a real browser against the real pages (Turbopack preview, test
 * database, a fictional company of 61 employees). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · 45febbb2: one line above the list says how many employees no table reaches, or how many only the default table reaches while a
 *    detail of their profile is missing, and opens exactly them. Nothing else is there about employees until HR asks.
 *  · THE PAGE HOLDS STILL, on a desktop of 1280 and on a phone of 390: the place and size of everything on it is read before
 *    and after Employee Coverage and a table open over it, and in their drawers before and after a filter, a page of the list, the
 *    carry method and its expiry, and must be the same to half a pixel. Opening a table's ranges moves only what is under them,
 *    down. The browser draws real scrollbars here, so a drawer that took one away would show.
 *  · All ten columns of the table list, Edit and Stop included, are on the screen at 1440 and at 1280, every row starts level at
 *    its top, and the icon of Employees Covered stands on the line of its last word.
 *  · The form posts what the old form posted; saving it unchanged stores exactly what was stored, the carry forward days and
 *    maximum balance of each range included; and Save keeps its width while it saves.
 *  · The keyboard: the line, an employee, back to their row and back to the line, where nothing has scrolled.
 *  · The address of the employees without a table opens them, also as it was written before; a link to one table brings HR to it.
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
import { entitlementTableHref } from '../lib/leave-configuration-tabs';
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
/** What a filter or a page of the list is about: the rows themselves. Everything else keeps its place. */
const LIST_ROWS = '[data-testid="coverage-panel"] *';
/** Their words say what changed, so it is where they stand that counts. */
const WORDS = ['coverage-count', 'coverage-shown'];
/** As high as the rows in them. */
const HOLD_ROWS = ['coverage-panel', 'employee-coverage'];
/** Measured in the page itself; in the page from the window, for a drawer that opens over it; or in the open drawer. */
type Where = 'page' | 'window' | 'drawer';

/** Every animation that ends by itself has ended. The line under the page header follows the scroll, not the clock. */
const AT_REST = () => document.getAnimations().every((a) => a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity);

/**
 * Where everything HR can see or press on the page is, once it has drawn and no animation runs. Measured from the top of what
 * scrolls, and in the bar that stays from the bar, so a scroll is not a move.
 */
async function positions(page: Page, where: Where = 'page'): Promise<Rects> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(AT_REST);
  return page.evaluate(
    ({ rows, words, holdRows, where }) => {
      const out: Record<string, number[]> = {};
      const seen: Record<string, number> = {};
      const onScreen = where === 'window';
      const main = where === 'drawer' ? document.querySelector('[role="dialog"]')! : document.querySelector('main')!;
      const start = main.getBoundingClientRect();
      const content = onScreen ? { left: 0, top: 0 } : { left: start.left, top: start.top - main.scrollTop };
      // 10581fd1 — the tables scroll in a part of their own, below the name, the bar and the steps (on a phone with the page).
      const body = main.querySelector(where === 'drawer' ? '[data-drawer-body]' : '[data-testid="leave-type-scroll-body"]')!;
      const tables = onScreen ? content : { left: start.left, top: body.getBoundingClientRect().top - body.scrollTop };
      for (const el of main.querySelectorAll<HTMLElement>(':is([data-testid], input:not([type="hidden"]), select, button, a, tr, p, h1, h2, h3, h4)')) {
        // 10581fd1 — what the bar says and the dots on the steps come and go, each in a place of its own; so does what a drawer's foot says.
        if (el.matches(rows) || el.closest('[data-testid="tab-save-says"], [data-testid^="step-marker"], [data-testid="entitlement-drawer-says"]')) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        const pinned = onScreen ? null : el.closest('[data-testid="tab-save-bar"]');
        const zero = pinned ? { left: start.left, top: pinned.getBoundingClientRect().top } : body.contains(el) && el !== body ? tables : content;
        const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('');
        // By the part it is in, so rows that come above do not renumber it. A form's own button is itself whatever it says.
        const called = el.getAttribute('name') ?? el.getAttribute('aria-label') ?? (pinned && el.tagName === 'BUTTON' ? 'one of the bar' : el.getAttribute('type') === 'submit' ? 'submit' : own.slice(0, 40));
        const base = el.dataset.testid ?? `${el.closest<HTMLElement>('[data-testid]')?.dataset.testid ?? 'page'} ${el.tagName.toLowerCase()}:${called}`;
        seen[base] = (seen[base] ?? 0) + 1;
        const at = [r.left - zero.left, r.top - zero.top];
        out[`${base}#${seen[base]}`] = words.includes(base) || /^H\d$/.test(el.tagName) ? at : holdRows.includes(base) ? [...at, r.width] : [...at, r.width, r.height];
      }
      return out;
    },
    { rows: LIST_ROWS, words: WORDS, holdRows: HOLD_ROWS, where },
  );
}
/** How far below the top of the part that scrolls, which ends under the steps, a part of the page starts. */
const belowHeader = (page: Page, selector: string) =>
  page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top - document.querySelector('[data-testid="leave-type-scroll-body"]')!.getBoundingClientRect().top, selector);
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

it('the page holds still, says one number everywhere, and a table stores what it always stored', async ({ signal }) => {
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
  const TABLES = `/admin/leave-config/types?view=tables&leaveType=${type.id}`;
  // 10581fd1 — the leave type's one Save, at the top.
  const bar = page.getByTestId('tab-save-bar');
  const save = bar.locator('button').last();
  const savedNow = () => bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  const listed = async () => {
    await soon(() => page.getByTestId('coverage-panel').getAttribute('aria-busy')).toBe('false');
    await page.getByTestId('coverage-row').or(page.getByTestId('coverage-empty')).first().waitFor();
  };
  const count = () => page.getByTestId('coverage-count').innerText();
  const line = page.getByTestId('coverage-line');
  const names = page.getByTestId('coverage-line-see');
  const dialog = page.getByRole('dialog');
  const closed = async () => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
  };
  /** Does something, and says what else moved. */
  const still = async (what: string, act: () => Promise<unknown>, where: Where = 'page') => {
    const before = await positions(page, where);
    expect(Object.keys(before).length, `${what}: something was measured`).toBeGreaterThan(where === 'drawer' ? 15 : 30);
    await act();
    checks[`moved: ${what}`] = moved(before, await positions(page, where));
  };
  const drawerSideways = () => page.locator('[data-drawer-body]').evaluate((el) => el.scrollWidth - el.clientWidth);
  /** One of the filters of Employee Coverage, with one choice pressed. */
  const filterBy = async (filter: string, choice: string) => {
    await page.getByTestId('coverage-filters').getByRole('button', { name: filter }).click();
    await page.getByRole('checkbox', { name: choice }).click();
    await page.keyboard.press('Escape');
  };

  // ── The step: one line, and ten columns on the screen. ──
  await open(TABLES);
  expect(await line.innerText()).toBe(`${UNCOVERED} employees receive no table. ${c.line.see}`);
  expect([await dialog.count(), await page.getByTestId('coverage-panel').count()], 'no employees before HR asks').toEqual([0, 0]);
  await shot('00-top-1440');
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
    await shot(`02-tables-${width}`);
    await names.click();
    await listed();
    checks[`${width}: words outside their cell in the coverage list`] = await outsideTheirCell(page, 'coverage-table');
    checks[`${width}: Employee Coverage slides sideways by`] = await drawerSideways();
    await shot(`01-coverage-${width}`);
    await closed();
  }
  const eligibility = await page.locator(`#table-${executives}`).innerText();
  expect(eligibility, 'the hire date limit is in the words of the selection').toContain('01-Jan-1990');
  expect(await page.locator(`#table-${type.tables['Long Service Table']}`).innerText(), 'and the years of service limit').toMatch(/: 10\b/);

  // ── A desktop of 1280: the line by the keyboard, filters, pages, an employee and ranges. ──
  await names.focus();
  const scrolled = () => page.evaluate(() => [window.scrollY, document.querySelector('main')!.scrollTop, document.querySelector('[data-testid="leave-type-scroll-body"]')!.scrollTop, document.querySelector('[data-drawer-body]')?.scrollTop ?? 0]);
  const pageAt = await scrolled();
  await still('1280, Employee Coverage opens over the page', async () => {
    await page.keyboard.press('Enter');
    await soon(count).toBe('25 employees');
    await listed();
  }, 'window');
  expect(here()).toEqual({ view: 'tables', leaveType: type.id, coverage: '1', status: 'uncovered' });
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null), 'the keyboard is in the drawer').toBe(true);
  await shot('03-uncovered');
  await still('1280, a filter', async () => {
    await filterBy(c.filter.status, c.status.uncovered);
    await soon(count).toBe('61 employees');
    await listed();
  }, 'drawer');
  await still('1280, the next page', async () => {
    await page.getByRole('button', { name: c.nextPage }).click();
    await soon(() => page.getByTestId('coverage-row').count()).toBe(11);
    await listed();
  }, 'drawer');
  await still('1280, a search nobody matches', async () => {
    await page.getByRole('searchbox', { name: c.search }).fill('nobody has this name');
    await page.getByTestId('coverage-empty').waitFor();
    await listed();
  }, 'drawer');
  await page.getByRole('button', { name: c.clearFilters }).click();
  await soon(count).toBe('61 employees');

  await filterBy(c.filter.status, c.status.review);
  await soon(count).toBe(`${REVIEW} employees`);
  await listed();
  const third = page.getByTestId('coverage-row').nth(2).getByRole('button');
  await third.focus();
  const at = await scrolled();
  await still('1280, an employee is read in the same drawer', async () => {
    await page.keyboard.press('Enter');
    await dialog.getByTestId('coverage-drawer-result').waitFor();
    expect(await dialog.count()).toBe(1);
  }, 'window');
  const why = await dialog.getByTestId('coverage-drawer-why').innerText();
  expect(why).toContain(c.why.several);
  expect(why).toMatch(/also matches, by /);
  await dialog.getByRole('button', { name: c.everyTableChecked }).click();
  await dialog.getByRole('table').waitFor();
  expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  await shot('04-employee-panel');
  await page.keyboard.press('Escape');
  await dialog.getByTestId('coverage-drawer-result').waitFor({ state: 'detached' });
  expect(await third.evaluate((el) => el === document.activeElement), 'the keyboard is back on the row').toBe(true);
  expect([await scrolled(), await count()], 'nothing has scrolled, and the list is as it was').toEqual([at, `${REVIEW} employees`]);
  await still('1280, Employee Coverage closes', closed, 'window');
  await soon(() => names.evaluate((el) => el === document.activeElement)).toBe(true);
  expect([here(), await scrolled()], 'the page is where it was').toEqual([{ view: 'tables', leaveType: type.id }, pageAt]);

  // Employees Covered lists exactly the employees it counts.
  const covered = page.getByTestId(`entitlement-table-employees-${executives}`);
  const counted = Number(await covered.innerText());
  await covered.click();
  await soon(count).toBe(`${counted} employees`);
  await listed();
  expect(await dialog.innerText()).toContain('Executives Table');
  await closed();

  const row = page.locator(`#table-${executives}`);
  const before = await positions(page);
  const under = await row.evaluate((el) => {
    const body = el.closest('[data-testid="leave-type-scroll-body"]')!;
    return el.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop;
  });
  await row.getByRole('button', { name: 'Service ranges of Executives Table' }).click();
  const after = await positions(page);
  const added = Object.keys(after).filter((k) => !before[k]);
  expect(added.some((k) => k.startsWith('entitlement-tiers-')), 'the ranges are there').toBe(true);
  checks['moved: ranges open, gone'] = Object.keys(before).filter((k) => !after[k]);
  const shifts = Object.keys(before).filter((k) => after[k]).map((k) => ({ k, below: before[k][1] >= under - 1, dx: after[k][0] - before[k][0], dy: after[k][1] - before[k][1], dw: (after[k][2] ?? 0) - (before[k][2] ?? 0) }));
  checks['moved: ranges open, above them'] = shifts.filter((x) => !x.below && (Math.abs(x.dy) > 0.5 || Math.abs(x.dx) > 0.5 || Math.abs(x.dw) > 0.5)).map((x) => x.k);
  const down = shifts.filter((x) => x.below);
  expect(down.length).toBeGreaterThan(5);
  checks['moved: ranges open, below them, other than straight down together'] = down.filter((x) => Math.abs(x.dx) > 0.5 || Math.abs(x.dw) > 0.5 || Math.abs(x.dy - down[0].dy) > 0.5).map((x) => x.k);
  await shot('05-ranges');

  // ── A table in its drawer: today's fields, and nothing moves while one of them changes. ──
  const form = page.getByTestId('entitlement-table-form');
  const posted = () => form.evaluate((el) => Object.fromEntries([...new FormData(el as HTMLFormElement).entries()].filter(([k]) => !k.startsWith('$ACTION')).map(([k, v]) => [k, String(v)])));
  const edit = page.getByTestId('entitlement-table-list').getByLabel('Edit Executives Table', { exact: true });
  /** The table is drawn, and its employees are counted: their number is the last thing to arrive. */
  const tableIsThere = async () => {
    await soon(() => form.locator('input[name="name"]').inputValue()).toBe('Executives Table');
    await page.waitForLoadState('networkidle');
    await soon(() => page.getByTestId('entitlement-selection-selected').innerText()).toMatch(/\d/);
  };
  await still('1280, a table opens over the page', async () => {
    await edit.click();
    await tableIsThere();
  }, 'window');
  const unchanged = { tablesLeaveTypeId: type.id, lineageId: executives, name: 'Executives Table', serviceBands: JSON.stringify(RANGES), tableCarry: '1', carryMethod: 'fixed', carryDays: '', carryExpiryMode: 'months', carryExpiryMonths: '3', validFrom: start };
  expect(await posted()).toEqual(unchanged);
  expect(await dialog.getByRole('heading', { level: 2 }).innerText()).toBe('Edit Entitlement Table: Executives Table');
  expect(await page.locator('[data-drawer-body]').evaluate((el) => el.scrollTop), 'from its first field').toBe(0);
  checks['1280: a table slides sideways by'] = await drawerSideways();
  expect(await page.getByTestId('entitlement-form-carry').innerText()).toMatch(/Years of Service[^]*5 years and above/);
  const ground = (box: string) => form.locator(box).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await ground('[data-testid="entitlement-form-basic"] input[readonly]'), 'the leave type does not look like a box to type in').not.toBe(await ground('input[name="name"]'));
  await shot('06-form');
  const method = page.getByTestId('table-carry-method');
  const expiry = page.getByTestId('table-carry-expiry');
  await still('1280, Percentage of Leave Balance', () => method.selectOption('percent'), 'drawer');
  await still('1280, no carry forward', () => method.selectOption('none'), 'drawer');
  expect(await posted(), 'another method posts only its own fields').toEqual({ ...Object.fromEntries(Object.entries(unchanged).filter(([k]) => !/^carry(Days|ExpiryMonths)$/.test(k))), carryMethod: 'none' });
  await still('1280, Fixed Days again', () => method.selectOption('fixed'), 'drawer');
  await still('1280, expiry on a date', () => expiry.selectOption('date'), 'drawer');
  await still('1280, no expiry', () => expiry.selectOption('never'), 'drawer');
  await expiry.selectOption('months');
  expect(await posted(), 'and back to where it was').toEqual(unchanged);

  const saveTable = page.getByTestId('entitlement-drawer-save');
  // Unchanged there is nothing to save. One change stores one change (the ranges keep their carry forward days and maximum balance), and
  // the Save is held on its way so what the page does meanwhile can be measured.
  const rules = await selections();
  expect([await saveTable.isDisabled(), await save.isDisabled()], 'back to where it was').toEqual([true, true]);
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  await page.route('**/leave-config/types**', async (route) => {
    if (route.request().method() === 'POST') await held;
    await route.continue();
  });
  await still('1280, Percentage of Leave Balance to save', async () => {
    await method.selectOption('percent');
    await form.locator('input[name="carryPercent"]').fill('50');
  }, 'drawer');
  expect(Object.keys(await positions(page, 'drawer')), 'Save is one of the things measured').toContain('entitlement-drawer-save#1');
  await still('1280, while it saves', async () => {
    await saveTable.click();
    await soon(() => saveTable.innerText()).toMatch(/Saving/);
  }, 'drawer');
  await shot('06-saving');
  release();
  // Saved, the drawer closes over a page that says so.
  await dialog.waitFor({ state: 'detached' });
  await savedNow();
  await page.waitForLoadState('networkidle');
  await page.unroute('**/leave-config/types**');
  await soon(async () => (await versionsOf(executives)).map((v) => [v.carry_method, Number(v.carry_percent)]), { timeout: 60_000 }).toEqual([['percent', 50]]);
  expect((await versionsOf(executives))[0].service_bands).toEqual(RANGES);
  expect(await selections()).toEqual(rules);
  expect([here(), await save.isDisabled()]).toEqual([{ view: 'tables', leaveType: type.id }, true]);
  // Opened again it is as it is stored now.
  await edit.click();
  await tableIsThere();
  expect(await posted()).toMatchObject({ lineageId: executives, carryMethod: 'percent', carryPercent: '50' });
  await closed();

  // A new table (test/entitlement-table-create-1472380d-rendered.test.ts), here without employees.
  await page.getByTestId('add-entitlement-table').click();
  const create = page.getByTestId('entitlement-table-create');
  await create.locator('input[name="name"]').fill('Fictional New Table');
  await create.getByLabel(`Tier 1: ${tt.entitledDays}`, { exact: true }).fill('16');
  await page.getByTestId('entitlement-create-carry-open').click();
  await page.getByTestId('entitlement-range-maximum').getByLabel(tt.bandMaxBalance, { exact: true }).fill('20');
  await page.getByTestId('entitlement-create-review').click();
  await page.getByTestId('entitlement-create-confirm').click();
  await page.getByTestId('entitlement-table-created').waitFor();
  await page.getByTestId('entitlement-table-list').getByText('Fictional New Table').waitFor();
  await dialog.waitFor({ state: 'detached' });
  const [made] = Array.from(await owner.db.execute<{ bands: unknown; carry: string | null; from: string }>(sql`select service_bands as bands, carry_method::text as carry, valid_from::text as "from" from entitlement_template where leave_type_id = ${type.id}::uuid and name = 'Fictional New Table'`));
  expect(made).toMatchObject({ bands: [{ fromYears: 0, toYears: null, days: 16, maxBalanceDays: 20 }], from: today });
  expect(made.carry, 'its carry forward is stored with it').not.toBeNull();
  await shot('07-new-table');

  // ── A phone. ──
  await page.setViewportSize({ width: 390, height: 844 });
  await open(TABLES);
  await line.waitFor();
  checks['390: the page scrolls sideways by'] = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await shot('08-phone');
  await still('390, Employee Coverage opens over the page', async () => {
    await names.click();
    await soon(count).toBe('25 employees');
    await listed();
  }, 'window');
  await still('390, a filter', async () => {
    await filterBy(c.filter.grade, 'Fictional Clerk');
    await soon(count).toBe('12 employees');
    await listed();
  }, 'drawer');
  checks['390: Employee Coverage slides sideways by'] = await drawerSideways();
  await shot('09-phone-list');
  await page.getByTestId('coverage-row').first().getByRole('button').click();
  await dialog.getByTestId('coverage-drawer-result').waitFor();
  expect([await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), await drawerSideways()], 'an employee fits a phone').toEqual([0, 0]);
  // It slides in: what counts, and what the picture shows, is where it comes to rest.
  await page.waitForFunction(AT_REST);
  const rest = (await dialog.boundingBox())!;
  expect(rest.x, 'its left edge is on the screen').toBeGreaterThanOrEqual(0);
  expect(rest.x + rest.width, 'and its right edge').toBeLessThanOrEqual(390);
  await shot('10-phone-panel');
  await dialog.getByTestId('coverage-back').click();
  await soon(count).toBe('12 employees');
  await closed();
  await open(`${TABLES}&editTemplate=${executives}#new-entitlement-table`);
  await tableIsThere();
  checks['390: the form scrolls sideways by'] = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  checks['390: a table slides sideways by'] = await drawerSideways();
  await still('390, no carry forward', () => method.selectOption('none'), 'drawer');
  await still('390, Fixed Days', () => method.selectOption('fixed'), 'drawer');
  await shot('11-phone-form');
  await page.setViewportSize({ width: 1280, height: 1000 });

  // ── The address of the employees without a table opens them, with the anchor it had until 45febbb2 and without it. ──
  const inView = async (selector: string) => {
    // At the top of what scrolls, or as near to it as the end of the step lets it come: its first lines are on the screen.
    const room = await page.getByTestId('leave-type-scroll-body').first().evaluate((el) => el.clientHeight);
    await soon(() => belowHeader(page, selector), { timeout: 10_000 }).toBeLessThan(room - 60);
    expect(await belowHeader(page, selector), 'not behind the pinned header').toBeGreaterThanOrEqual(0);
  };
  const uncovered = `${TABLES}&coverage=1&status=uncovered#employee-coverage`;
  for (const address of [uncovered, uncovered.split('#')[0]]) {
    await open(TABLES);
    await open(address);
    await soon(count).toBe('25 employees');
    await listed();
    expect([here(), new URL(page.url()).hash], address).toEqual([{ view: 'tables', leaveType: type.id, coverage: '1', status: 'uncovered' }, '']);
  }
  // One table's row, on a window too short to show it from the top of the page.
  await page.setViewportSize({ width: 1280, height: 500 });
  const standard = type.tables['Standard Table'];
  await open(TABLES);
  expect(await page.locator(`#table-${standard}`).evaluate((el) => el.getBoundingClientRect().top), 'it starts out of sight').toBeGreaterThan(500);
  await open(entitlementTableHref(type.id, standard));
  await inView(`#table-${standard}`);
  // The carry forward comparison stopped with its title behind the pinned header (69d66f90). Opening it saves nothing.
  await open(`${TABLES}#table-carry-compare`);
  await inView('#table-carry-compare');
  await page.getByTestId('table-carry-compare-link').click();
  await page.getByTestId('table-carry-comparison').waitFor();
  await inView('#table-carry-compare');
  await page.setViewportSize({ width: 1280, height: 1000 });
  expect(await save.isDisabled()).toBe(true);
  await still('1280, another default table is chosen', () => page.getByTestId('default-table-select').selectOption({ label: 'Standard Table' }));
  await save.click();
  await savedNow();
  // Everybody has a table now. Thirteen have no job grade, which a table selects by: the default table alone reaches them, and the line
  // counts them. It opens everybody HR should look at, the six in several tables with them.
  await soon(() => line.innerText(), { timeout: 60_000 }).toBe(`13 employees receive only the default table, and a detail of their profiles is missing. ${c.line.see}`);
  await shot('12-default-table');
  await names.click();
  await soon(count).toBe(`${13 + REVIEW} employees`);
  await listed();
  expect(here()).toEqual({ view: 'tables', leaveType: type.id, coverage: '1', status: 'review' });
  await shot('12-default-table-names');
  await closed();

  // ── Old addresses. ──
  const [someone] = employments;
  const day = `${year}-02-01`;
  await open(`/admin/leave-config/assignment?leaveType=${type.id}&explainEmployment=${someone.id}&explainAsOf=${day}`);
  await dialog.getByTestId('coverage-drawer-result').waitFor();
  expect(new URL(page.url()).pathname).toBe('/admin/leave-config/types');
  expect(here()).toEqual({ view: 'tables', leaveType: type.id, employee: someone.id, asOf: day });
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
