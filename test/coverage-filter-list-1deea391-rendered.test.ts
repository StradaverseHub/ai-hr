/**
 * Board 1deea391 — THE OPEN FILTER LISTS OF EMPLOYEE COVERAGE STAND ON TOP OF THE TABLE, in a real browser on the real page
 * (Turbopack preview, test database, a fictional group of 49 employees in 12 companies). Pictures and measurements go to
 * AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact. Since 45febbb2 the list is in a drawer, which scrolls as one: the filters
 * go with the rows, and the heading stays.
 *
 *  · Each of the five filters, at 1440 and 1280, in every look, light and dark: what a person would hit at the middle of
 *    "Select all", "Clear", every choice and every box in view is that very thing. The table's heading lies under part of them,
 *    which is counted too, so the check cannot pass where nothing overlaps.
 *  · A mouse click on the first choice ticks it: the address and the number of employees follow, and a second click unticks it.
 *  · The heading still stays at the top while the rows scroll, and covers no employee at its start.
 *  · A list longer than its box has a scrollbar that takes room of its own, and scrolls with the wheel and the keyboard.
 *  · On a phone the table has no heading, and every choice can be hit as before.
 *
 * Everything is noted before anything is judged, so one failure leaves the whole account and its pictures.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { UI_THEME_COOKIE, UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '1deea391 rendered cleanup failed');
}, 30_000);

/** The filters in the order of the page, each with its name in the address and the employees one of its choices finds, by the
 *  arithmetic of the people below: 48 by number, and the administrator (the first company, the last grade, full time). */
const FILTERS: { name: string; finds: (choice: string) => number }[] = [
  { name: 'company', finds: (choice) => (choice === 'Acme Sdn Bhd' ? 5 : 4) },
  { name: 'grade', finds: (choice) => (choice === 'Fictional Grade 09' ? 4 : 5) },
  { name: 'type', finds: (choice) => (/^full/i.test(choice) ? 25 : 24) },
  { name: 'table', finds: (choice) => (choice === 'First Grade Table' ? 5 : 24) },
  { name: 'status', finds: (choice) => (choice === 'Covered' ? 29 : 20) },
];
const EVERYONE = '49 employees';

it('every choice of every filter can be seen and clicked', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-1deea391-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Twelve companies with four employees each, ten job grades, every second employee part time, and the administrator. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const { tenantId } = b;
  const year = Number(todayInKualaLumpur().slice(0, 4));
  const no = (n: number) => String(n).padStart(2, '0');
  const more = await owner.db.insert(s.company).values(Array.from({ length: 11 }, (_, i) => ({ tenantId, legalName: `Fictional Trading ${no(i + 1)} Sdn Bhd` }))).returning({ id: s.company.id });
  const places = [{ companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId }];
  for (const { id: companyId } of more) {
    const [department] = await owner.db.insert(s.department).values({ tenantId, companyId, name: 'Fictional Stores' }).returning({ id: s.department.id });
    const [position] = await owner.db.insert(s.position).values({ tenantId, companyId, title: 'Fictional Officer' }).returning({ id: s.position.id });
    places.push({ companyId, departmentId: department.id, positionId: position.id });
  }
  const grades = (await owner.db.insert(s.jobGrade).values(Array.from({ length: 10 }, (_, i) => ({ tenantId, code: `FL${no(i + 1)}`, name: `Fictional Grade ${no(i + 1)}` }))).returning({ id: s.jobGrade.id })).map((g) => g.id);
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Filter Reviewer', primaryEmail: 'filter-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 3}-01-01` });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  // The last grade, which no table selects: a grade that is missing would be a question of its own.
  await owner.db.update(s.employment).set({ gradeId: grades[9] }).where(eq(s.employment.id, admin.employmentId));
  const people = await owner.db.insert(s.person).values(Array.from({ length: 48 }, (_, n) => ({ tenantId, fullName: `Fictional Person ${no(n)}`, primaryEmail: `filter-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = await owner.db
    .insert(s.employment)
    .values(people.map((p, n) => ({ tenantId, personId: p.id, companyId: places[n % 12].companyId, employeeCode: `FL-${no(n)}`, hiredOn: `${year - 2}-02-01`, gradeId: grades[n % 10] })))
    .returning({ id: s.employment.id });
  await owner.db.insert(s.assignment).values(employments.map((e, n) => ({ tenantId, employmentId: e.id, departmentId: places[n % 12].departmentId, positionId: places[n % 12].positionId, employmentType: (n % 2 ? 'part_time' : 'full_time') as 'part_time' | 'full_time', validFrom: `${year - 2}-02-01` })));
  // Five of the first grade, all of them full time, and the twenty-four part time: 29 of 49 are covered.
  const start = `${year - 1}-01-01`;
  const type = await leaveTypeWith(b, 'Filter Leave', [
    { name: 'First Grade Table', bands: [{ fromYears: 0, toYears: null, days: 14 }], validFrom: start, rules: [{ name: 'First grade', criteria: { gradeIds: [grades[0]] }, validFrom: start }] },
    { name: 'Part-time Table', bands: [{ fromYears: 0, toYears: null, days: 8 }], validFrom: start, rules: [{ name: 'Part time', criteria: { employmentTypes: ['part_time'] }, validFrom: start }] },
  ]);

  const origin = 'http://127.0.0.1:3231';
  const errors: string[] = [];
  preview = new OwnedVisualPreview(origin, join(evidence, '1deea391-preview.log'), signal, evidence);
  // The bars are drawn, as on a computer with a mouse: whether a list shows one is part of what is measured.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();

  /** The page with Employee Coverage open and its list read. */
  const open = async (size: { width: number; height: number }, theme: UiTheme = 'atelier', colours: 'light' | 'dark' = 'light') => {
    const context = await browser!.newContext({ viewport: size });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    await context.addInitScript((colour) => { try { localStorage.setItem('theme', colour); } catch { /* blank page */ } }, colours);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    expect((await preview!.goto(page, `/admin/leave-config/types?view=tables&leaveType=${type.id}&coverage=1`, { waitUntil: 'domcontentloaded' }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await toTheList(page);
    return page;
  };
  const toTheList = async (page: Page) => {
    await page.getByTestId('coverage-row').first().waitFor();
    await scrollTo(page, 0);
    await expect.poll(() => count(page), { timeout: 30_000 }).toBe(EVERYONE);
    await page.waitForTimeout(300);
  };
  const scrollTo = (page: Page, top: number) => page.locator('[data-drawer-body]').evaluate((el, to) => { el.scrollTop = to; return el.scrollTop; }, top);
  const count = (page: Page) => page.getByTestId('coverage-count').innerText();
  const trigger = (page: Page, i: number) => page.getByTestId('coverage-filters').locator('button[aria-expanded]').nth(i);
  const toggle = async (page: Page, i: number, to: boolean) => {
    if ((await trigger(page, i).getAttribute('aria-expanded')) !== String(to)) await trigger(page, i).click();
    await expect.poll(() => trigger(page, i).getAttribute('aria-expanded')).toBe(String(to));
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `1deea391-${name}.png`) });

  /** What a person hits at the middle of everything in the open list of filter `i`, where that is something else. */
  const look = (page: Page, i: number) =>
    trigger(page, i).evaluate((button) => {
      const list = document.getElementById(button.getAttribute('aria-controls')!)!;
      const options = list.querySelector('label')!.parentElement!;
      const box = options.getBoundingClientRect();
      const heading = document.querySelector('[data-testid="coverage-table"] thead')!.getBoundingClientRect();
      const inView = (el: Element) => { const r = el.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; };
      const choices = [...options.querySelectorAll('label')].filter(inView);
      const things = [list.querySelector('input')!, ...list.querySelectorAll('button'), ...choices, ...choices.map((l) => l.querySelector('input')!)];
      const middle = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2] as const; };
      return {
        first: choices[0].textContent!.trim(),
        choices: options.querySelectorAll('label').length,
        inView: choices.length,
        /** Things whose middle lies on the heading of the table: these it covered. */
        overTheHeading: things.filter((el) => { const [x, y] = middle(el); return x > heading.left && x < heading.right && y > heading.top && y < heading.bottom; }).length,
        covered: things.flatMap((el) => {
          const hit = document.elementFromPoint(...middle(el));
          // The middle of a choice can be its box or its words: both are the choice.
          return el.contains(hit) ? [] : [`${el.textContent?.trim() || (el as HTMLInputElement).placeholder || `the box of ${el.parentElement!.textContent?.trim()}`}: ${hit ? `${hit.tagName} ${hit.textContent?.slice(0, 20)}` : 'nothing'}`];
        }),
        longer: options.scrollHeight > options.clientHeight,
        bar: options.offsetWidth - options.clientWidth,
      };
    });
  /** A press of the mouse on the box of the first choice, where it stands, whatever is drawn there. What the page says then. */
  const clickFirst = async (page: Page, i: number, expected: string) => {
    if ((await trigger(page, i).getAttribute('aria-expanded')) !== 'true') return 'the list has closed';
    const at = await trigger(page, i).evaluate((button) => {
      const r = document.getElementById(button.getAttribute('aria-controls')!)!.querySelector('label input')!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(at.x, at.y);
    for (let wait = 0; wait < 50 && (await count(page)) !== expected; wait++) await page.waitForTimeout(100);
    return count(page);
  };
  const inAddress = (page: Page, name: string) => new URL(page.url()).searchParams.getAll(name).length;

  const hidden: Record<string, string[]> = {};
  const overlap: Record<string, number> = {};
  const clicks: Record<string, { finds: string; ticked: string; chosen: number; unticked: string; left: number }> = {};
  const other: Record<string, unknown> = {};
  const note = () => writeFileSync(join(evidence, '1deea391-checks.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, browser: `Chrome ${browser!.version()}`, hidden, overlap, clicks, other, errors }, null, 1));

  // ── Every look, light and dark, at both widths; the mouse in the look everybody has. ──
  for (const theme of UI_THEMES) for (const colours of ['light', 'dark'] as const) {
    const page = await open({ width: 1440, height: 1000 }, theme, colours);
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 1000 });
      await toTheList(page);
      for (const [i, filter] of FILTERS.entries()) {
        const where = `${theme} ${colours} ${width} ${filter.name}`;
        await toggle(page, i, true);
        const seen = await look(page, i);
        hidden[where] = seen.covered;
        overlap[where] = seen.overTheHeading;
        if (theme === 'atelier' || i === 0) await shot(page, `${theme}-${colours}-${width}-${filter.name}`);
        if (theme === 'atelier') {
          const finds = `${filter.finds(seen.first)} employees`;
          const ticked = await clickFirst(page, i, finds);
          const chosen = inAddress(page, filter.name);
          if (i === 0) await shot(page, `${theme}-${colours}-${width}-${filter.name}-ticked`);
          clicks[where] = { finds, ticked, chosen, unticked: await clickFirst(page, i, EVERYONE), left: inAddress(page, filter.name) };
        }
        await toggle(page, i, false);
      }
    }
    note();
    await page.context().close();
  }

  // ── The heading and the scrollbar, at 1280. ──
  const page = await open({ width: 1280, height: 1000 });
  const heading = () =>
    page.getByTestId('coverage-panel').evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      const at = el.querySelector('th')!.getBoundingClientRect();
      // The line around the table is one pixel.
      return { heading: Math.round(at.top - top - 1), rowUnder: el.querySelector('tbody tr')!.getBoundingClientRect().top >= at.bottom - 1, inDrawer: Math.round(at.top - el.closest('[data-drawer-body]')!.getBoundingClientRect().top) };
    });
  const atStart = await heading();
  other['at the start of the table'] = { heading: atStart.heading, rowUnder: atStart.rowUnder, below: atStart.inDrawer > 100 };
  // As far as the filters are still there to press.
  const filtersAt = await page.getByTestId('coverage-filters').evaluate((el) => Math.floor(el.getBoundingClientRect().top - el.closest('[data-drawer-body]')!.getBoundingClientRect().top));
  other['the drawer scrolls'] = (await scrollTo(page, filtersAt)) === filtersAt && filtersAt > 20;
  for (const [i, filter] of FILTERS.entries()) {
    await toggle(page, i, true);
    hidden[`table scrolled, ${filter.name}`] = (await look(page, i)).covered;
    if (i === 0) await shot(page, 'table-scrolled');
    await toggle(page, i, false);
  }
  await scrollTo(page, 900);
  other['the table scrolled'] = (await heading()).inDrawer;
  await shot(page, 'heading-stays');
  await scrollTo(page, 0);
  await toggle(page, 0, true);
  const list = page.getByTestId('coverage-filters').locator('label input[type="checkbox"]').first().locator('xpath=ancestor::label/..');
  const long = await look(page, 0);
  other['a long list'] = { choices: long.choices, longer: long.longer, bar: long.bar };
  const scrolled = () => list.evaluate((el) => el.scrollTop);
  await list.hover();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(300);
  other['the wheel scrolls it'] = (await scrolled()) > 0;
  await shot(page, 'long-list-scrolled');
  await list.evaluate((el) => { el.scrollTop = 0; });
  await list.locator('input').first().focus();
  for (let n = 1; n < long.choices; n++) await page.keyboard.press('Tab');
  other['the keyboard reaches the last choice'] = await list.evaluate((el) => {
    const last = [...el.querySelectorAll('input')].at(-1)!, r = last.getBoundingClientRect();
    return document.activeElement === last && el.scrollTop > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === last;
  });
  await page.context().close();

  // ── A phone: no heading, and nothing covered, as before. ──
  const phone = await open({ width: 390, height: 844 });
  other['390: the heading is drawn'] = await phone.getByTestId('coverage-table').locator('thead').isVisible();
  for (const [i, filter] of FILTERS.entries()) {
    await trigger(phone, i).evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await toggle(phone, i, true);
    hidden[`390 ${filter.name}`] = (await look(phone, i)).covered;
    if (i === 0) await shot(phone, 'phone');
    await toggle(phone, i, false);
  }
  other['390: the page slides sideways by'] = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  other['390: the drawer slides sideways by'] = await phone.locator('[data-drawer-body]').evaluate((el) => el.scrollWidth - el.clientWidth);
  note();
  await phone.context().close();

  expect(Object.keys(hidden)).toHaveLength(UI_THEMES.length * 2 * 2 * 5 + 5 + 5);
  // Not one of them passes because the list and the heading are apart.
  expect(Object.entries(overlap).filter(([, n]) => n < 2)).toEqual([]);
  expect(Object.entries(hidden).filter(([, what]) => what.length > 0)).toEqual([]);
  expect(Object.keys(clicks)).toHaveLength(2 * 2 * 5);
  for (const [where, click] of Object.entries(clicks)) expect(click, where).toEqual({ finds: click.finds, ticked: click.finds, chosen: 1, unticked: EVERYONE, left: 0 });
  expect(other).toEqual({
    'at the start of the table': { heading: 0, rowUnder: true, below: true },
    'the drawer scrolls': true,
    'the table scrolled': 0,
    'a long list': { choices: 12, longer: true, bar: 12 },
    'the wheel scrolls it': true,
    'the keyboard reaches the last choice': true,
    '390: the heading is drawn': false,
    '390: the page slides sideways by': 0,
    '390: the drawer slides sideways by': 0,
  });
  expect(errors).toEqual([]);
}, 900_000);
