/**
 * Board 1e25a432 — THE EMPLOYEE LIST OF LEAVE MANAGEMENT STAYS AS HR LEFT IT, in a real browser against the real page (preview
 * server, test database, fictional people). Pictures and measurements go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · Widths: at 1280, 1366, 1440 and 1920, list open and hidden, on all three tabs, in English and Tamil, the page does not slide
 *    sideways; with the list open no table does either (its rows are blocks where it has too little room). The button stands in
 *    the same place in both states, and nothing in the list is cut off.
 *  · Choosing: the list stays open, on its page, as far scrolled and exactly where it stands, recorded frame by frame.
 *  · Hiding and showing: search, order, page, open filters and scroll stay; so do the tab, its year and its filter.
 *  · Remembered: hidden after a choice, a reload, Back and another page. Recorded from the first frame: no open list is painted
 *    first, on a wide screen that left it hidden or on a phone with an employee chosen. The same recording does see an open list.
 *  · Keyboard: the button is reached by Tab, works with Enter and Space, shows its ring and keeps the focus; nothing in a hidden
 *    list can be reached. Movement: the columns slide, and do not with reduced motion.
 *  · Phone: the list closes after a choice, which is not remembered.
 *  · Other screens with this list keep their button's place and their behaviour, and do not print the button.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { moved, stillSeen, watchStill } from './helpers/holds-still';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '1e25a432 rendered cleanup failed');
}, 30_000);

const PATH = '/admin/leave-config/leave-management', COOKIE = 'leave-management-list';
const TABS = ['entitlement', 'history', 'adjustments'] as const;
const WORDS = { en: en.employeePanel, ta: ta.employeePanel };
/** The names, and everything of the list that is on the screen. */
const LIST = 'main [class*="28rem"]';
const NAMES = `${LIST} button`;
/** The button that hides and shows the list; one of its two copies is on the screen. */
const BUTTON = 'main button[aria-controls][aria-expanded]:has(svg[class*="panel-left"])';
/** What must not move when HR chooses somebody: the page's heading, the whole list, the button and the tabs. */
const STAYS = `main h1, main [id]:has(> div [class*="28rem"]) :is(h2, p, label, input, select, button, summary, [class*="28rem"]), ${BUTTON}, main [role="tab"]`;

it('keeps the employee list as HR left it, at every width and in both languages', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-1e25a432-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = adminCtx(b), { tenantId, annualLeaveTypeId: AL } = b;
  const year = Number(todayInKualaLumpur().slice(0, 4));

  // Sixty people on three pages of names, with names and departments as long as real ones.
  await owner.db.update(s.company).set({ legalName: 'Contoh Manufacturing and Trading Sdn Bhd' }).where(eq(s.company.id, b.companyId));
  await owner.db.update(s.department).set({ name: 'Human Resources and Administration' }).where(eq(s.department.id, b.deptA));
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 60; i++) {
    const no = String(i).padStart(2, '0');
    people.push(await hireEmployee(ctx, {
      person: { fullName: i % 5 === 1 ? `Fictional ${no} Muhammad Hafizuddin bin Abdul Rahman` : `Fictional ${no} Person`, primaryEmail: `person${i}@fixture.invalid` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    }));
    await owner.db.update(s.employment).set({ employeeCode: `CHGB00${no}` }).where(eq(s.employment.id, people[i - 1].employmentId));
  }
  const [first, second] = people, later = people[27];
  await owner.db.update(s.appUser).set({ personId: people[59].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  // Leave types of their own, one that uses Annual Leave's balance and one per event; leave of two years; adjustments by hand.
  const type = async (code: string, name: string, over: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: s.leaveType.id }))[0].id;
  const EL = await type('FXEL', 'Fictional Emergency Leave', { balanceSourceTypeId: AL });
  const ML = await type('FXML', 'Extended Compassionate and Family Responsibility Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const others: string[] = [];
  for (let i = 0; i < 6; i++) others.push(await type(`FX${i}`, `Fictional Leave ${i}`));
  const [grant] = await owner.db.insert(s.leaveAdjustmentBatch).values({
    tenantId, actorUserId: b.adminUserId, days: '2', effectiveOn: `${year}-01-01`, reason: 'Carried over from the former system after the merger of the two companies',
    targetMode: 'individual', targetedCount: 3, writtenCount: 3, createdAt: new Date(),
  }).returning({ id: s.leaveAdjustmentBatch.id });
  for (const { employmentId } of [first, second, later]) {
    const entry = (leaveTypeId: string, days: number, over: Partial<typeof s.leaveLedger.$inferInsert> = {}) => ({ tenantId, employmentId, leaveTypeId, entryType: 'accrual' as const, days: days.toFixed(2), effectiveOn: `${year}-01-01`, ...over });
    await owner.db.insert(s.leaveLedger).values([entry(AL, 14), ...others.map((id, i) => entry(id, i + 1)),
      entry(AL, 2, { entryType: 'adjustment', reason: 'Carried over from the former system after the merger of the two companies', adjustmentBatchId: grant.id }),
      entry(others[0], 1, { entryType: 'adjustment', reason: 'Fictional correction', adjustmentBatchId: grant.id })]);
    for (const [leaveTypeId, from, days, of] of [[AL, AL, 2, year], [EL, AL, 1, year], [ML, ML, 3, year], [AL, AL, 1, year - 1]] as const) {
      const on = `${of}-01-0${days}`, startDate = `${of}-01-01`;
      const [r] = await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId, leaveTypeId, startDate, endDate: on, days: days.toFixed(2), status: 'approved' }).returning({ id: s.leaveRequest.id });
      await owner.db.insert(s.leaveLedger).values(entry(from, -days, { entryType: 'debit', effectiveOn: startDate, sourceRequestId: r.id }));
    }
  }

  const origin = 'http://127.0.0.1:3221';
  preview = new OwnedVisualPreview(origin, join(evidence, '1e25a432-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '1e25a432-checks.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 1));

  type Options = { width: number; height?: number; locale?: 'en' | 'ta'; theme?: string; colours?: 'light' | 'dark'; left?: '0' | '1'; more?: BrowserContextOptions };
  /** A browser of its own. From its first frame on it notes in how many frames names of the list were on the screen. */
  const visit = async ({ width, height = 900, locale = 'en', theme = 'atelier', colours = 'light', left, more }: Options) => {
    const context = await browser!.newContext({ viewport: { width, height }, ...more });
    await context.addCookies([
      { name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin },
      ...(left ? [{ name: COOKIE, value: left, url: origin }] : []),
    ]);
    await context.addInitScript(([list, colour]) => {
      try { localStorage.setItem('theme', colour); } catch { /* blank page */ }
      const seen = { frames: 0, open: 0 };
      (window as unknown as { list: typeof seen }).list = seen;
      const tick = () => {
        seen.frames++;
        if ([...document.querySelectorAll(list)].some((el) => el.getClientRects().length > 0)) seen.open++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, [LIST, colours] as const);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${String(e).slice(0, 4_000)}`));
    page.on('console', (m) => { if (m.type() === 'error' && /hydrat|did not match/i.test(m.text())) errors.push(`${page.url()}: ${m.text().slice(0, 4_000)}`); });
    return page;
  };
  const settle = async (page: Page) => {
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600); // the shell's own entrance
  };
  const open = async (page: Page, query: Record<string, string> = {}, path = PATH) => {
    const address = Object.keys(query).length ? `${path}?${new URLSearchParams(query)}` : path;
    expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded' }))?.status()).toBe(200);
    await page.locator(`${BUTTON}:visible`).first().waitFor();
    await settle(page);
    expect(await page.locator('body').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `1e25a432-${name}.png`), animations: 'disabled' });
  const button = (page: Page) => page.locator(`${BUTTON}:visible`);
  const names = (page: Page) => page.locator(NAMES);
  const nextNames = (page: Page) => page.locator(`main [aria-label="${en.employeePanel.heading}"] button`, { hasText: en.employeePanel.nextPage }).click();
  const isOpen = (page: Page) => page.locator(LIST).isVisible();
  const remembered = async (page: Page) => (await page.context().cookies(origin)).find((c) => c.name === COOKIE)?.value;
  const box = async (page: Page) => { const r = (await button(page).boundingBox())!; return [r.x, r.y, r.width, r.height].map(Math.round); };
  const press = async (page: Page) => { await button(page).click(); await page.waitForTimeout(400); };
  const seen = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { list: { frames: number; open: number } }).list }));
  const forgetFrames = (page: Page) => page.evaluate(() => { Object.assign((window as unknown as { list: object }).list, { frames: 0, open: 0 }); });
  const header = (page: Page) => page.getByTestId('leave-management-header');
  const arrived = async (page: Page, who: { employmentId: string }) => {
    await page.locator(`[data-testid="leave-management-header"][data-employment-id="${who.employmentId}"]`).waitFor();
    await settle(page);
  };
  /** What slides sideways, what runs past the card it is in, and which words of the list are cut off. */
  const sideways = (page: Page) => page.evaluate((list) => {
    const main = document.querySelector('main')!, doc = document.documentElement, shown = (el: Element) => el.getClientRects().length > 0;
    const name = (el: Element) => `${el.tagName.toLowerCase()} ${(el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}`;
    const scrolls = (el: Element) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX);
    const inBox = (el: Element) => { for (let up = el.parentElement; up && up !== main; up = up.parentElement) if (scrolls(up)) return true; return false; };
    const table = main.querySelector('[data-testid="leave-management-tabpanel"] table');
    return {
      page: doc.scrollWidth - doc.clientWidth, main: main.scrollWidth - main.clientWidth,
      boxes: [...main.querySelectorAll('*')].filter((el) => scrolls(el) && el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1).map((el) => `${name(el)}: ${el.scrollWidth - el.clientWidth}`),
      past: [...main.querySelectorAll('h1, h2, h3, p, label, dt, dd, th, td, a, button, select, input, [data-testid="leave-management-header"] *')].filter((el) => {
        const r = el.getBoundingClientRect(), card = (el.closest('[data-ui-card]') ?? main).getBoundingClientRect();
        const head = el.closest('thead')?.getBoundingClientRect().width ?? 2; // one pixel: the headings of rows that are blocks
        return shown(el) && r.width > 1 && head > 1 && !inBox(el) && r.right > card.right + 1;
      }).map(name).slice(0, 8),
      cut: [...main.querySelectorAll<HTMLElement>(`${list} button span, [role="tab"]`)].filter((el) => shown(el) && getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1).map(name).slice(0, 8),
      // Every word of a name or a department stands on one line.
      split: [...main.querySelectorAll(`${list} button span`)].flatMap((el) => [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).flatMap((node) => [...node.textContent!.matchAll(/\S+/g)].filter((word) => {
        const range = document.createRange();
        range.setStart(node, word.index!);
        range.setEnd(node, word.index! + word[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
      }).map((word) => word[0]))).slice(0, 8),
      table: table ? { as: getComputedStyle(table).display, room: table.parentElement!.clientWidth, needs: table.parentElement!.scrollWidth } : null,
    };
  }, LIST);

  try {
    // ── 1. The widths ─────────────────────────────────────────────────────────────────────────────────────────────────
    for (const locale of ['en', 'ta'] as const) for (const width of [1280, 1366, 1440, 1920]) {
      const page = await visit({ width, height: width === 1920 ? 1080 : width === 1366 ? 768 : 900, locale });
      for (const tab of TABS) {
        const where = `${width} ${locale} ${tab}`;
        await open(page, { emp: first.employmentId, tab });
        expect.soft(await isOpen(page), `${where}: open the first time`).toBe(true);
        expect.soft(await button(page).getAttribute('title')).toBe(WORDS[locale].hideEmployees);
        const withList = await sideways(page), at = await box(page);
        await shot(page, `${where.replaceAll(' ', '-')}-open`);
        await press(page);
        expect.soft(await isOpen(page), `${where}: hidden`).toBe(false);
        expect.soft(await button(page).getAttribute('title')).toBe(WORDS[locale].showEmployees);
        const without = await sideways(page), then = await box(page);
        await shot(page, `${where.replaceAll(' ', '-')}-hidden`);
        // The button has one place in the header row; the row itself begins where the list ends, so it starts further left.
        const inRow = await button(page).evaluate((el) => { const row = el.parentElement!.getBoundingClientRect(), r = el.getBoundingClientRect(); return [r.x - row.x, r.y - row.y].map(Math.round); });
        await press(page);
        const back = await box(page), inRowOpen = await button(page).evaluate((el) => { const row = el.parentElement!.getBoundingClientRect(), r = el.getBoundingClientRect(); return [r.x - row.x, r.y - row.y].map(Math.round); });
        checks[where] = { withList, without, button: { open: at, hidden: then, back, inRow } };
        save();
        expect.soft([then[1], then[2], then[3]], `${where}: the button keeps its height and its size`).toEqual([at[1], at[2], at[3]]);
        expect.soft(back, `${where}: and comes back to the same place`).toEqual(at);
        expect.soft(inRow, `${where}: first in the row in both states`).toEqual(inRowOpen);
        if (!canDraw(locale)) continue;
        for (const [state, now] of [['open', withList], ['hidden', without]] as const) {
          expect.soft({ page: now.page, main: now.main, past: now.past, cut: now.cut, split: now.split }, `${where}, list ${state}: the page does not slide and nothing is cut off`).toEqual({ page: 0, main: 0, past: [], cut: [], split: [] });
        }
        expect.soft(withList.boxes, `${where}, list open: no table slides in its own box`).toEqual([]);
        expect.soft(without.table?.as, `${where}, list hidden: it is a table`).toBe('table');
      }
      await page.context().close();
    }

    // ── 2. The other themes, and dark ─────────────────────────────────────────────────────────────────────────────────
    for (const [theme, colours, width] of [['classic', 'light', 1280], ['monolith', 'light', 1280], ['atelier', 'dark', 1440], ['classic', 'dark', 1440]] as const) {
      const page = await visit({ width, theme, colours });
      for (const tab of TABS) {
        const where = `${theme} ${colours} ${width} ${tab}`;
        await open(page, { emp: first.employmentId, tab });
        const withList = await sideways(page);
        await shot(page, `${where.replaceAll(' ', '-')}-open`);
        await press(page);
        const without = await sideways(page);
        if (tab === 'entitlement') await shot(page, `${where.replaceAll(' ', '-')}-hidden`);
        await press(page);
        checks[where] = { withList, without };
        expect.soft({ page: withList.page, main: withList.main, past: withList.past, cut: withList.cut, boxes: withList.boxes }, `${where}, list open`).toEqual({ page: 0, main: 0, past: [], cut: [], boxes: [] });
        expect.soft({ page: without.page, main: without.main, past: without.past, as: without.table?.as }, `${where}, list hidden`).toEqual({ page: 0, main: 0, past: [], as: 'table' });
      }
      await page.context().close();
    }

    // ── 3. Choosing, hiding, showing ──────────────────────────────────────────────────────────────────────────────────
    {
      const page = await visit({ width: 1440 });
      await open(page);
      expect.soft(await isOpen(page), 'nobody chosen: the list is open').toBe(true);
      await shot(page, 'nobody-chosen');
      const nobody = await box(page);
      await names(page).filter({ hasText: 'Fictional 02' }).click();
      await arrived(page, second);
      expect.soft(await isOpen(page), 'open after the first choice').toBe(true);
      expect.soft(await box(page), 'the button stands where it stood with nobody chosen').toEqual(nobody);

      // From page 2 of the names, a little scrolled, on Leave History of last year.
      await page.getByRole('tab', { name: en.admin.leaveManagement.tabHistory }).click();
      await page.getByTestId('leave-history-tab').waitFor();
      await settle(page);
      await nextNames(page);
      await names(page).filter({ hasText: 'Fictional 28' }).waitFor();
      await settle(page);
      await page.locator(LIST).evaluate((el) => { el.scrollTop = 90; });
      await page.locator('main').evaluate((el) => { el.scrollTop = 30; });
      await page.waitForTimeout(150);
      const pageScroll = () => page.locator('main').evaluate((el) => Math.round(el.scrollTop)), listScroll = () => page.locator(LIST).evaluate((el) => Math.round(el.scrollTop));
      const before = [await pageScroll(), await listScroll()];
      await watchStill(page, STAYS, LIST);
      await page.waitForTimeout(150);
      await names(page).filter({ hasText: 'Fictional 28' }).click();
      await arrived(page, later);
      const { frames, places } = await stillSeen(page), changes = moved(places);
      checks['choosing from page 2'] = { frames, parts: Object.keys(places).length, scroll: [before, [await pageScroll(), await listScroll()]], changes: Object.fromEntries(changes.slice(0, 40)) };
      save();
      expect.soft(Object.keys(places).length, 'there was something to record').toBeGreaterThan(30);
      expect.soft(changes.slice(0, 6), 'choosing moves nothing of the list, the button or the tabs').toEqual([]);
      expect.soft([await pageScroll(), await listScroll()], 'scrolled as far as before').toEqual(before);
      expect.soft(new URL(page.url()).searchParams.get('tab'), 'the tab is kept').toBe('history');
      expect.soft(await remembered(page), 'a choice is not written down').toBeUndefined();
      await shot(page, 'chosen-from-page-2');

      // The same again with a typed search, another order and the filters open; then hide and show.
      await page.getByPlaceholder(en.employeePanel.searchPlaceholder).fill('fictional');
      await page.getByTestId('employee-panel-sort').selectOption('code_desc');
      await settle(page);
      await nextNames(page);
      await names(page).filter({ hasText: 'Fictional 35' }).waitFor();
      const searchBox = async () => { const r = (await page.getByPlaceholder(en.employeePanel.searchPlaceholder).boundingBox())!; return [r.x, r.width].map(Math.round); };
      const foldedBox = await searchBox();
      await page.locator('main details summary').filter({ hasText: en.employeePanel.moreFilters }).click();
      await page.waitForTimeout(200);
      expect.soft(await searchBox(), 'the longer list has a scroll bar, and is as wide as before').toEqual(foldedBox);
      await page.locator(LIST).evaluate((el) => { el.scrollTop = 110; });
      await page.locator('[data-testid="leave-history-filters"] select').first().selectOption(String(year - 1));
      await page.locator('[data-testid="leave-history-filters"] button[type="submit"]').click();
      await page.waitForURL((url) => url.search.includes(String(year - 1)));
      await settle(page);
      const state = () => page.evaluate((list) => ({
        names: [...document.querySelectorAll(`${list} button`)].map((el) => el.textContent), search: document.querySelector<HTMLInputElement>('main input[type="search"]')!.value,
        order: document.querySelector<HTMLSelectElement>('[data-testid="employee-panel-sort"]')!.value, filters: [...document.querySelectorAll('main details')].map((el) => (el as HTMLDetailsElement).open),
        scrolled: document.querySelector(list)!.scrollTop, address: location.search, tab: document.querySelector('[role="tab"][aria-selected="true"]')!.textContent,
        year: document.querySelector('[data-testid="leave-history-tab"]')!.getAttribute('data-year'),
      }), LIST);
      const was = await state();
      checks['before hiding'] = was;
      expect(was.scrolled, 'the names are scrolled').toBeGreaterThan(50);
      expect(was.filters, 'the filters are open').toContain(true);
      await shot(page, 'filters-open');
      await press(page);
      expect.soft(await remembered(page)).toBe('0');
      const hidden = await page.evaluate(() => ({ address: location.search, year: document.querySelector('[data-testid="leave-history-tab"]')!.getAttribute('data-year') }));
      expect.soft(hidden, 'hiding keeps the tab, its year and its filter').toEqual({ address: was.address, year: String(year - 1) });
      await press(page);
      expect.soft(await state(), 'everything is as it was').toEqual(was);
      expect.soft(await remembered(page)).toBe('1');

      // ── A reload with a search in the address: the server itself sends the searched list, in its order, and nothing is drawn twice.
      await page.locator('main details summary').filter({ hasText: en.employeePanel.moreFilters }).click();
      await page.getByPlaceholder(en.employeePanel.searchPlaceholder).fill('fictional 3');
      await settle(page);
      const listed = () => page.locator(NAMES).evaluateAll((all) => all.map((el) => el.textContent)), searched = await listed(), errorsBefore = errors.length;
      expect(searched, 'Fictional 03 is not among them: 30 to 39, the last code first').toHaveLength(10);
      // Without the scripts, which carry the names as data whatever is drawn.
      const sent = (await (await page.context().request.get(page.url())).text()).replace(/<script[\s\S]*?<\/script>/g, '');
      checks['what the server sends'] = { address: new URL(page.url()).search, search: /value="fictional 3"/.test(sent), names: [...new Set(sent.match(/Fictional 3\d/g))], loading: sent.includes(en.employeePanel.loadingEmployees) };
      expect.soft(checks['what the server sends']).toMatchObject({ search: true, loading: false, names: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((n) => `Fictional 3${n}`) });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      expect.soft(await listed(), 'the same names after a reload').toEqual(searched);
      expect.soft(errors.slice(errorsBefore), 'drawn once').toEqual([]);

      // ── Remembered: a choice by address, a reload, Back, another page and back.
      await press(page);
      await page.goBack();
      await settle(page);
      expect.soft(await isOpen(page), 'hidden after Back').toBe(false);
      await forgetFrames(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      const reload = await seen(page);
      await open(page, { emp: first.employmentId });
      const address = await seen(page);
      await forgetFrames(page);
      await page.evaluate((href) => { (document.querySelector(`a[href="${href}"]`) as HTMLElement | null)?.click(); }, '/');
      await page.waitForURL((url) => url.pathname !== PATH);
      await settle(page);
      await page.goBack();
      await page.waitForURL((url) => url.pathname === PATH);
      await header(page).waitFor();
      await settle(page);
      const back = await seen(page);
      checks['frames with the list on the screen'] = { reload, address, back };
      for (const [name, got] of Object.entries({ reload, address, back })) {
        expect.soft(got.frames, `${name}: it was recorded`).toBeGreaterThan(20);
        expect.soft(got.open, `${name}: a hidden list is never painted`).toBe(0);
      }
      await press(page);
      await open(page, { emp: first.employmentId });
      expect.soft((await seen(page)).open, 'the same recording sees an open list').toBeGreaterThan(5);
      await page.context().close();

      // What the page wrote down by itself before this change is not HR's choice.
      const old = await visit({ width: 1440 });
      await old.context().addCookies([{ name: 'leave-management-panel', value: '0', url: origin }, { name: 'leave-management-panel-selected', value: first.employmentId, url: origin }]);
      await open(old, { emp: first.employmentId });
      expect.soft(await isOpen(old), 'open the first time, whatever the old cookie says').toBe(true);
      await old.context().close();
    }

    // ── 4. Keyboard and movement ──────────────────────────────────────────────────────────────────────────────────────
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      const page = await visit({ width: 1440, more: { reducedMotion } });
      await open(page, { emp: first.employmentId });
      const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-controls') ?? document.activeElement?.tagName ?? null);
      const mine = (await button(page).getAttribute('aria-controls'))!;
      // Tab from the last control of the list: the button comes next.
      await page.locator('main details summary').filter({ hasText: en.employeePanel.moreFilters }).focus();
      for (let i = 0; i < 6 && (await focused()) !== mine; i++) await page.keyboard.press('Tab');
      expect.soft(await focused(), 'Tab reaches the button').toBe(mine);
      const ring = await button(page).evaluate((el) => { const c = getComputedStyle(el); return { outline: c.outlineStyle, width: c.outlineWidth, shadow: c.boxShadow }; });
      checks[`${reducedMotion}: ring`] = ring;
      expect.soft(ring.outline !== 'none' && parseFloat(ring.width) > 0, 'the focus can be seen').toBe(true);
      await shot(page, `focus-${reducedMotion}`);
      const slide = async (key: string) => {
        await page.evaluate(() => {
          const w = window as unknown as { lefts: number[]; until: number }, card = document.querySelector('[data-testid="leave-management-header"]')!.closest('[data-ui-card]')!;
          w.lefts = [];
          w.until = performance.now() + 700;
          const tick = () => { w.lefts.push(Math.round(card.getBoundingClientRect().left)); if (performance.now() < w.until) requestAnimationFrame(tick); };
          requestAnimationFrame(tick);
        });
        await page.waitForTimeout(80);
        await page.keyboard.press(key);
        await page.waitForTimeout(800);
        return page.evaluate(() => [...new Set((window as unknown as { lefts: number[] }).lefts)]);
      };
      const closing = await slide('Enter');
      expect.soft(await isOpen(page), 'Enter hides the list').toBe(false);
      expect.soft(await focused(), 'the focus stays on the button').toBe(mine);
      // Nothing of the hidden list can be reached, forwards or backwards.
      const reached: string[] = [];
      for (const key of ['Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab', 'Tab']) {
        await page.keyboard.press(key);
        reached.push(await page.evaluate((id) => (document.getElementById(id)!.contains(document.activeElement) ? 'in the list' : 'outside'), mine));
      }
      expect.soft(reached).not.toContain('in the list');
      expect.soft(await page.getByRole('searchbox', { name: en.employeePanel.searchLabel }).count(), 'a screen reader does not find it').toBe(0);
      await button(page).focus();
      const opening = await slide('Space');
      expect.soft(await isOpen(page), 'Space shows it').toBe(true);
      expect.soft(await focused()).toBe(mine);
      checks[`${reducedMotion}: places of the details`] = { closing, opening };
      if (reducedMotion === 'reduce') expect.soft([closing.length, opening.length], 'reduced motion: at once').toEqual([2, 2]);
      else for (const way of [closing, opening]) expect.soft(way.length, 'the columns slide').toBeGreaterThan(3);
      await page.context().close();
    }

    // ── 5. Phone and tablet ───────────────────────────────────────────────────────────────────────────────────────────
    for (const [width, height] of [[390, 844], [375, 812], [768, 1024]] as const) {
      const page = await visit({ width, height }), where = `${width}`;
      await open(page);
      expect.soft(await isOpen(page), `${where}: nobody chosen, the list is open`).toBe(true);
      await names(page).filter({ hasText: 'Fictional 02' }).click();
      await arrived(page, second);
      expect.soft(await isOpen(page), `${where}: it closes after a choice`).toBe(false);
      expect.soft(await remembered(page), `${where}: which is not remembered`).toBeUndefined();
      expect.soft(await button(page).evaluate((el) => el === document.activeElement), `${where}: the button has the focus`).toBe(true);
      expect.soft(await header(page).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; }), `${where}: the details are on the screen`).toBe(true);
      const now = await sideways(page);
      await shot(page, `phone-${where}-chosen`);
      await forgetFrames(page);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await settle(page);
      const reload = await seen(page);
      expect.soft(reload.open, `${where}: no open list is painted first`).toBe(0);
      expect.soft(reload.frames).toBeGreaterThan(20);
      await press(page);
      expect.soft(await isOpen(page), `${where}: the button opens it`).toBe(true);
      expect.soft(await remembered(page)).toBe('1');
      await shot(page, `phone-${where}-list`);
      const list = await sideways(page);
      await names(page).filter({ hasText: 'Fictional 03' }).click();
      await arrived(page, people[2]);
      expect.soft(await isOpen(page), `${where}: and the next choice closes it again`).toBe(false);
      expect.soft(await remembered(page)).toBe('1');
      checks[`phone ${where}`] = { now, list, reload };
      expect.soft([now.page, now.main, list.page, list.main], `${where}: the page does not slide`).toEqual([0, 0, 0, 0]);
      expect.soft(list.cut, `${where}: no name is cut off`).toEqual([]);
      await page.context().close();
    }

    // ── 6. Other screens with the list ────────────────────────────────────────────────────────────────────────────────
    {
      const page = await visit({ width: 1440 });
      const last = () => button(page).evaluate((el) => el.parentElement!.lastElementChild === el && el.parentElement!.firstElementChild !== el);
      await open(page, {}, '/leave/employee-balances');
      await shot(page, 'other-employee-balances');
      await names(page).filter({ hasText: 'Fictional 02' }).click();
      await page.waitForURL((url) => url.searchParams.has('emp'));
      await settle(page);
      expect.soft(await page.locator(LIST).count(), 'Employee Leave Inquiry closes its list after a choice, as before').toBe(0);
      expect.soft(await button(page).innerText()).toContain(en.leave.inquiry.panelShow);
      expect.soft(await last(), 'its button is at the end of the row').toBe(true);
      expect.soft(await button(page).locator('svg').count()).toBe(1);
      await shot(page, 'other-employee-balances-chosen');
      await open(page, {}, '/payroll/individual-payslip');
      expect.soft(await isOpen(page)).toBe(true);
      expect.soft(await last(), 'the payslip\'s button is at the end of the row').toBe(true);
      await page.emulateMedia({ media: 'print' });
      expect.soft(await button(page).count(), 'the button is not printed').toBe(0);
      await page.context().close();
    }
    expect.soft(errors, 'no error in the page, and nothing drawn twice').toEqual([]);
    checks.complete = true;
  } finally {
    save();
  }
  await preview.stop();
}, 900_000);
