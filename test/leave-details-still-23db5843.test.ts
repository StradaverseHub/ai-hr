/**
 * 23db5843 — nothing but the side panel moves when View Details opens and closes, in a real browser against the real pages
 * (preview server, test database, fictional people): HR's Leave Management and the employee's own Leave Details, at three
 * widths and in all three themes.
 *
 * MEASURED, FRAME BY FRAME, from before the click until after the close: where every heading, row, field and button stands and
 * how large it is, whether it was taken away and came back, how far everything that scrolls is scrolled, and how much there is
 * to scroll. With the employee list hidden (1e25a432: as HR left it, in the cookie) and open, on its first and second page and searched; by mouse and by keyboard; with
 * the page scrolled part way and with the button half hidden at the bottom edge; for a leave type with its own balance, one
 * that uses another's and one given per event; for two employees; after moving on inside the panel; and with a slow server.
 *
 * On a phone the browser's own help is switched off (`overflow-anchor`): Chrome moves the page back by itself when something
 * above it shrinks, Safari on an iPhone does not. This runs in Chrome only: Safari itself is looked at by hand.
 *
 * At the end the rule that hands the body its padding back is taken out, and the same measurement must show the 16 pixels: a
 * recording that sees nothing would prove nothing.
 *
 * 639fc85c: the same page while HR types a search over the leave types and presses the filters. Rows go and come back; the
 * search box, the filters, the count and every heading stay where they are and as wide as they are.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page, type Request } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveDetailsButtonId } from '../lib/leave-details';
import { detailsButtonId } from '../lib/leave-entitlement-overview';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { bothInView, moved, placesSeen, stillSeen, watchPlaces, watchStill } from './helpers/holds-still';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '23db5843 rendered cleanup failed');
}, 30_000);

const SIZES = [['desktop', { width: 1440, height: 900 }], ['laptop', { width: 1366, height: 768 }], ['phone', { width: 390, height: 844 }]] as const;
const HR = '/admin/leave-config/leave-management';
const OWN = '/leave/details';
/** Everything a reader sees behind the panel. The panel itself is drawn outside `main`, so it is not in it. */
const PARTS = 'aside, header, main, main :is(h1, h2, h3, p, label, input, select, button, a, summary, details, form, dl, table, tr, th, td, [data-testid], [class*="28rem"])';
/** Whatever can scroll: the page, the names, the table's own box. */
const SCROLLERS = 'html, body, main, main [tabindex="0"], main [class*="28rem"], main [class*="overflow-"]';
const LIST = '[class*="28rem"]';
/** 639fc85c: what stays while a search hides rows. */
const HEADS = 'main :is(h1, h2, h3), main [role="tab"], main select, [data-testid="leave-entitlement-filters"] :is(input, button, p), [data-testid="leave-entitlement-overview-table"] thead th';

it('keeps the page still behind View Details, at three widths and in every theme', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-23db5843-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = adminCtx(b), { tenantId, annualLeaveTypeId: AL } = b;
  const year = todayInKualaLumpur().slice(0, 4);

  // Sixty people: three pages of names. The first two are looked at, the last one is the administrator.
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 60; i++) {
    people.push(await hireEmployee(ctx, { person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `person${i}@fixture.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' }));
  }
  const [first, second] = people, employeeUserId = await createAppUser(tenantId, first.personId, 'employee');
  await owner.db.update(s.appUser).set({ personId: people[59].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, employeeUserId));

  // Fictional leave types: one that uses Annual Leave's balance, one given per event, and enough others to scroll.
  const type = async (code: string, name: string, over: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: s.leaveType.id }))[0].id;
  const EL = await type('FXEL', 'Fictional Emergency Leave', { balanceSourceTypeId: AL });
  const ML = await type('FXML', 'Fictional Marriage Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const others: string[] = [];
  for (let i = 0; i < 14; i++) others.push(await type(`FX${String(i).padStart(2, '0')}`, `Fictional Leave ${i}`));
  const entry = (employmentId: string, leaveTypeId: string, days: number, over: Partial<typeof s.leaveLedger.$inferInsert> = {}) => ({ tenantId, employmentId, leaveTypeId, entryType: 'accrual' as const, days: days.toFixed(2), effectiveOn: `${year}-01-01`, ...over });
  for (const { employmentId } of [first, second]) {
    await owner.db.insert(s.leaveLedger).values([entry(employmentId, AL, 14), ...others.map((id, i) => entry(employmentId, id, i + 1))]);
    // From the first day of the year, so it counts whenever this runs: the employee's own page lists no type whose figures are all zero today.
    for (const [leaveTypeId, from, days] of [[AL, AL, 2], [EL, AL, 1], [ML, ML, 3]] as const) {
      const [r] = await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId, leaveTypeId, startDate: `${year}-01-01`, endDate: `${year}-01-0${days}`, days: days.toFixed(2), status: 'approved' }).returning({ id: s.leaveRequest.id });
      await owner.db.insert(s.leaveLedger).values(entry(employmentId, from, -days, { entryType: 'debit', effectiveOn: `${year}-01-01`, sourceRequestId: r.id }));
    }
  }

  const origin = 'http://127.0.0.1:3199';
  preview = new OwnedVisualPreview(origin, join(evidence, '23db5843-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();
  const checks: Record<string, unknown> = {}, still: string[] = [], notStill: string[] = [];
  const save = () => writeFileSync(join(evidence, '23db5843-still.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, still, notStill, checks }, null, 1));

  /** What the page asks the server for: the page behind an address, and the names. */
  const asked = new WeakMap<Page, { open: number; last: number }>();
  const quiet = async (page: Page) => {
    const a = asked.get(page)!;
    // 180 ms is how long the list waits before it asks; twice that with nothing asked is quiet.
    await expect.poll(() => a.open === 0 && performance.now() - a.last > 450, { timeout: 60_000, interval: 50 }).toBe(true);
  };
  const open = async (userId: string, theme: string, viewport: { width: number; height: number }, address: string, locale = 'en') => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }, { name: 'leave-management-list', value: '0', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    const a = { open: 0, last: performance.now() }, mine = (url: string) => /[?&]_rsc=|\/api\/leave\/inquiry\/employees/.test(url);
    asked.set(page, a);
    page.on('request', (r) => { if (mine(r.url())) { a.open++; a.last = performance.now(); } });
    const done = (r: Request) => { if (mine(r.url())) { a.open--; a.last = performance.now(); } };
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded' }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1_000); // the shell's own entrance
    if (viewport.width < 600) await page.locator('main').evaluate((el) => { el.style.overflowAnchor = 'none'; });
    return page;
  };
  const main = (page: Page) => page.locator('main');
  const scrollTo = async (page: Page, top: number) => { await main(page).evaluate((el, y) => { el.scrollTop = y; }, top); await page.waitForTimeout(100); };
  /** A mouse press in the middle of what can be seen of it. Playwright's own click would first scroll it into view. */
  const press = async (page: Page, button: Locator) => {
    const at = await button.evaluate((el) => {
      const r = el.getBoundingClientRect(), box = document.querySelector('main')!, edge = box.getBoundingClientRect().top + box.clientTop;
      const top = Math.max(r.top, edge, 0), bottom = Math.min(r.bottom, edge + box.clientHeight, window.innerHeight), x = r.left + r.width / 2, y = (top + bottom) / 2;
      return { x, y, seen: Math.round(bottom - top), of: Math.round(r.height), hit: el.contains(document.elementFromPoint(x, y)) };
    });
    expect(at, 'the button can be pressed where it stands').toMatchObject({ hit: true });
    await page.mouse.click(at.x, at.y);
    return at;
  };
  type Way = { by?: 'mouse' | 'keyboard'; inside?: (panel: Locator, page: Page) => Promise<void>; close: 'button' | 'Escape'; focusOn?: string };
  /** One opening and closing, recorded from before the click until the page has nothing left to do after the close. */
  const measure = async (page: Page, id: string, { by = 'mouse', inside, close, focusOn = id }: Way) => {
    const button = page.locator(`[id="${id}"]`), panel = page.getByRole('dialog');
    if (by === 'keyboard') await button.evaluate((el) => el.focus({ preventScroll: true }));
    await quiet(page);
    await watchStill(page, PARTS, SCROLLERS);
    await page.waitForTimeout(150);
    if (by === 'keyboard') await page.keyboard.press('Enter'); else await press(page, button);
    await panel.waitFor();
    await page.waitForURL((url) => url.searchParams.has('type'));
    await quiet(page);
    await page.waitForTimeout(350); // past its entrance
    expect(await page.evaluate(() => document.body.hasAttribute('data-scroll-locked')), 'the page is locked while the panel is open').toBe(true);
    await inside?.(panel, page);
    if (close === 'Escape') await page.keyboard.press('Escape');
    else await panel.getByRole('button', { name: en.leaveDetails.panel.close, exact: true }).click();
    await panel.waitFor({ state: 'detached' });
    await page.waitForURL((url) => !url.searchParams.has('type'));
    await quiet(page);
    const seen = await stillSeen(page);
    expect.soft(await page.evaluate(() => document.activeElement?.id), 'the focus is on the button of the leave type that was open').toBe(focusOn);
    return seen;
  };
  const check = async (name: string, page: Page, id: string, way: Way) => {
    const { frames, places } = await measure(page, id, way);
    const changes = moved(places);
    checks[name] = { frames, parts: Object.keys(places).length, scroll: Object.fromEntries(Object.entries(places).filter(([key, lines]) => key.startsWith('scroll of') && lines.length > 1)), changes: Object.fromEntries(changes.slice(0, 60)), changed: changes.length };
    (changes.length ? notStill : still).push(`${name}${changes.length ? `: ${changes.length} parts` : ''}`);
    save();
    expect.soft(frames, `${name}: it was recorded`).toBeGreaterThan(30);
    expect.soft(Object.keys(places).length, `${name}: there was something to record`).toBeGreaterThan(60);
    expect.soft(changes.slice(0, 6), `${name}: nothing behind the panel moves`).toEqual([]);
  };
  /** Scrolls until one of these buttons is cut in half by the bottom edge, and names it. */
  const halfHidden = async (page: Page, ids: string[]) => {
    const id = await main(page).evaluate((el, wanted) => {
      // Without the sideways scroll bar, which covers the last pixels of a narrow page.
      const bottom = Math.min(el.getBoundingClientRect().top + el.clientTop + el.clientHeight, window.innerHeight);
      for (const one of wanted) {
        const r = document.getElementById(one)!.getBoundingClientRect(), to = Math.round(el.scrollTop + r.top + r.height / 2 - bottom);
        if (to > 0 && to < el.scrollHeight - el.clientHeight) { el.scrollTop = to; return one; }
      }
      return null;
    }, ids);
    expect(id, 'a button can be cut in half by the bottom edge').not.toBeNull();
    await page.waitForTimeout(100);
    return id!;
  };
  const show = async (page: Page, id: string) => { await page.locator(`[id="${id}"]`).evaluate((el) => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(100); };

  const hrAddress = (who: { employmentId: string }) => `${HR}?emp=${who.employmentId}&tab=entitlement`;
  const names = (page: Page) => page.locator(`main ${LIST} button`);
  const openList = async (page: Page) => {
    await page.locator('main button[aria-expanded="false"]:visible', { hasText: en.employeePanel.showEmployees }).click();
    await names(page).first().waitFor();
    expect(await names(page).count()).toBe(25);
    await page.waitForTimeout(400); // the details make room for it in 200 ms (1e25a432); what is recorded begins after that
  };
  const nextPage = async (page: Page) => {
    await page.locator(`main [aria-label="${en.employeePanel.heading}"] button`, { hasText: en.employeePanel.nextPage }).click();
    await names(page).filter({ hasText: 'Fictional Person 26' }).waitFor();
  };
  /** Moves on inside the panel, twice by Next and then to the last leave type, whose row is far from the first one. */
  const moveOn = (last: string) => async (panel: Locator, page: Page) => {
    for (let i = 0; i < 2; i++) { const was = page.url(); await panel.getByTestId('leave-details-next').click(); await page.waitForURL((url) => url.href !== was); await quiet(page); }
    await panel.getByTestId('leave-details-picker').selectOption(last);
    await page.waitForURL((url) => url.searchParams.get('type') === last);
    await quiet(page);
  };

  try {
    for (const theme of UI_THEMES) for (const [size, viewport] of SIZES) {
      const at = (words: string) => `Leave Management, ${theme}, ${size}: ${words}`;
      const page = await open(b.adminUserId, theme, viewport, hrAddress(first));
      const buttons = await page.locator('[data-testid="view-details"]').evaluateAll((all) => all.map((el) => ({ id: el.id, type: (el as HTMLElement).dataset.leaveTypeId! })));
      expect(buttons.map((x) => x.type), 'the three kinds of leave type are here').toEqual(expect.arrayContaining([AL, EL, ML]));

      // ── 639fc85c: a search over the leave types, letter by letter, then each filter, then everything back. The row it leaves
      // is a narrow one, so the columns would follow it.
      const find = page.getByTestId('leave-entitlement-search'), rowsLeft = () => page.locator('tr[data-filter-row]:visible').count();
      const every = await rowsLeft();
      // Scrolled a little: a page that gets shorter would be scrolled back, and would lose its scroll bar.
      await scrollTo(page, 120);
      // On a phone the search box can then stand below the edge. HR types in a box they can see; into one they cannot, the browser
      // itself scrolls to the first letter. So the box, the filters and the count are on the screen before anything is recorded.
      expect(await bothInView(page, '[data-testid="leave-entitlement-search"]', '[data-testid="leave-entitlement-filter-count"]', 'center'), at('the search and the filters are on the screen')).toBe(true);
      await find.evaluate((el) => el.focus({ preventScroll: true }));
      const scrolled = () => main(page).evaluate((el) => Math.round(el.scrollTop)), before = await scrolled();
      expect(before, at('the page is scrolled, so it could be scrolled back')).toBeGreaterThan(0);
      await watchPlaces(page, HEADS);
      await page.waitForTimeout(150); // it is recorded before the first letter, so what that letter does is always seen
      await page.keyboard.type('fxm', { delay: 80 });
      await expect.poll(rowsLeft).toBe(1);
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(evidence, `639fc85c-${theme}-${size}-search.png`) });
      await page.keyboard.type(' nothing', { delay: 40 });
      await expect.poll(rowsLeft).toBe(0);
      await find.fill('');
      for (const filter of ['with_balance', 'zero_balance', 'shared', 'all']) { await page.locator(`[data-filter="${filter}"]`).evaluate((el: HTMLElement) => el.click()); await page.waitForTimeout(150); }
      await expect.poll(rowsLeft).toBe(every);
      const typed = await placesSeen(page), slid = moved(typed), after = await scrolled();
      checks[at('searching the leave types')] = { parts: Object.keys(typed).length, scroll: [before, after], changes: Object.fromEntries(slid) };
      (slid.length ? notStill : still).push(at('searching the leave types'));
      save();
      expect.soft(Object.keys(typed).length, `${at('searching')}: there was something to record`).toBeGreaterThan(20);
      expect.soft(slid.slice(0, 6), `${at('searching')}: the headings, the search and the filters stay`).toEqual([]);
      expect.soft(after, `${at('searching')}: the page is scrolled as far as before`).toBe(before);
      if (theme === 'classic' && size === 'desktop') {
        // Without the widths the page gives them, the same search does slide the headings: the recording can see it.
        await find.fill('fxm');
        await expect.poll(rowsLeft).toBe(1);
        await watchPlaces(page, HEADS);
        await page.waitForTimeout(100);
        await page.getByTestId('leave-entitlement-overview-table').evaluate((table: HTMLElement) => { table.style.width = table.style.tableLayout = ''; table.querySelectorAll<HTMLElement>('thead th').forEach((th) => { th.style.width = ''; }); });
        await page.waitForTimeout(100);
        expect(moved(await placesSeen(page)).length, 'the headings slide without the widths').toBeGreaterThan(3);
        await find.fill('');
        await expect.poll(rowsLeft).toBe(every);
      }

      // ── The list hidden, as HR left it.
      await show(page, detailsButtonId(AL));
      await check(at('own balance, by mouse'), page, detailsButtonId(AL), { close: 'button' });
      await check(at('the button half hidden at the bottom edge'), page, await halfHidden(page, buttons.map((x) => x.id)), { close: 'Escape' });
      await scrollTo(page, 0);
      await show(page, buttons[0].id);
      await check(at('moved on to the last leave type inside the panel'), page, buttons[0].id, { inside: moveOn(buttons.at(-1)!.type), close: 'Escape', focusOn: buttons.at(-1)!.id });

      // ── The list open: its first page, its second, and searched.
      await scrollTo(page, 0);
      await openList(page);
      await page.screenshot({ path: join(evidence, `23db5843-${theme}-${size}-list.png`) });
      await show(page, detailsButtonId(EL));
      await check(at('the list open, a borrower, by mouse'), page, detailsButtonId(EL), { close: 'Escape' });
      await nextPage(page);
      await show(page, detailsButtonId(ML));
      await check(at('the list on page 2, per event, by mouse'), page, detailsButtonId(ML), { close: 'button' });
      await page.getByPlaceholder(en.employeePanel.searchPlaceholder).fill('person 07');
      await expect.poll(() => names(page).count()).toBe(1);
      await show(page, detailsButtonId(AL));
      await check(at('the list searched, by keyboard'), page, detailsButtonId(AL), { by: 'keyboard', close: 'Escape' });

      if (theme !== 'monolith') {
        // ── A server that needs 600 ms more for every answer, so that the wait itself is seen. Atelier says it with a line
        // of its own, inside the page.
        await page.getByPlaceholder(en.employeePanel.searchPlaceholder).fill('');
        await expect.poll(() => names(page).count()).toBe(25);
        await nextPage(page);
        await page.route((url) => url.pathname === HR || url.pathname === '/api/leave/inquiry/employees', async (route) => { await new Promise((done) => setTimeout(done, 600)); await route.continue(); });
        await show(page, detailsButtonId(AL));
        await check(at('a slow server, the list on page 2'), page, detailsButtonId(AL), { close: 'Escape' });
        await page.unrouteAll({ behavior: 'wait' });
        // ── Another employee.
        const other = await open(b.adminUserId, theme, viewport, hrAddress(second));
        await openList(other);
        await show(other, detailsButtonId(AL));
        await check(at('another employee, the list open'), other, detailsButtonId(AL), { close: 'button' });
        await other.context().close();
      }
      await page.context().close();

      // ── The employee's own page.
      const mine = (words: string) => `Leave Details, ${theme}, ${size}: ${words}`;
      const own = await open(employeeUserId, theme, viewport, OWN);
      const ids = await own.locator('[data-testid="leave-details-table"] [data-testid="leave-details-view"]').evaluateAll((all) => all.map((el) => el.id));
      await show(own, leaveDetailsButtonId(AL));
      await check(mine('own balance, by mouse'), own, leaveDetailsButtonId(AL), { close: 'button' });
      await show(own, leaveDetailsButtonId(EL));
      await check(mine('a borrower, by keyboard'), own, leaveDetailsButtonId(EL), { by: 'keyboard', close: 'Escape' });
      await show(own, leaveDetailsButtonId(ML));
      await check(mine('per event, by mouse'), own, leaveDetailsButtonId(ML), { close: 'Escape' });
      // The table scrolls in its own box here: the button is cut in half by that box, or by the page.
      const half = await own.getByTestId('leave-details-scroll').evaluate((el, wanted) => {
        for (const id of wanted) {
          const r = document.getElementById(id)!.getBoundingClientRect(), to = Math.round(el.scrollTop + r.top + r.height / 2 - (el.getBoundingClientRect().top + el.clientHeight));
          if (to > 0 && to < el.scrollHeight - el.clientHeight) { el.scrollTop = to; return id; }
        }
        return null;
      }, ids);
      expect(half, 'the box can cut a button in half').not.toBeNull();
      await own.getByTestId('leave-details-scroll').evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await own.waitForTimeout(100);
      await check(mine('the button half hidden at the bottom of the box'), own, half!, { by: 'keyboard', close: 'Escape' });
      await own.context().close();
    }

    // ── Every column of the entitlement table can be reached. At 1280 it once ran past its card, with Available Balance cut off
    // and nothing to scroll: the page hides what is outside it.
    for (const [theme, width, locale] of [['atelier', 1280, 'en'], ['atelier', 1440, 'en'], ['atelier', 1024, 'en'], ['atelier', 1280, 'ms'], ['atelier', 1280, 'ta'], ['atelier', 1440, 'ta'], ['classic', 1280, 'en'], ['monolith', 1280, 'en']] as const) {
      const where = `the entitlement table, ${theme}, ${width}, ${locale}`, page = await open(b.adminUserId, theme, { width, height: 900 }, hrAddress(first), locale);
      const seen = await page.getByTestId('leave-entitlement-overview-table').evaluate((table) => {
        // 1e25a432: with too little room the rows are blocks, and the headings are for a screen reader only.
        const box = table.parentElement!, as = getComputedStyle(table).display, end = Math.max(...[...table.querySelectorAll(as === 'table' ? 'th, td' : 'td')].map((el) => el.getBoundingClientRect().right));
        return { end: Math.round(end), box: Math.round(box.getBoundingClientRect().right), room: box.clientWidth, scrolls: getComputedStyle(box).overflowX === 'auto', as };
      });
      checks[where] = seen;
      await page.screenshot({ path: join(evidence, `23db5843-table-${theme}-${width}-${locale}.png`) });
      if (locale === 'en' && width >= 1280) expect.soft(seen.end, `${where}: it fits`).toBeLessThanOrEqual(seen.box + 1);
      expect.soft(seen.as, `${where}: a table, or blocks`).toBe(width >= 1280 ? 'table' : 'block');
      expect.soft(seen.end <= seen.box + 1 || seen.scrolls, `${where}: it fits, or it can be scrolled`).toBe(true);
      await page.context().close();
    }

    // ── Without the rule the same measurement sees the page move, so the stillness above means something.
    for (const [where, userId, address, id] of [['Leave Management', b.adminUserId, hrAddress(first), detailsButtonId(AL)], ['Leave Details', employeeUserId, OWN, leaveDetailsButtonId(AL)]] as const) {
      const page = await open(userId, 'classic', SIZES[0][1], address);
      expect(await page.evaluate(() => {
        let removed = 0;
        for (const sheet of [...document.styleSheets]) for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
          const rule = sheet.cssRules[i];
          if (rule instanceof CSSStyleRule && rule.selectorText === 'html body[data-scroll-locked]') { sheet.deleteRule(i); removed++; }
        }
        return removed;
      }), 'the rule is in the page').toBe(1);
      await show(page, id);
      const { places } = await measure(page, id, { close: 'Escape' });
      const [was, there] = places[Object.keys(places).find((key) => key.startsWith('main '))!].map((line) => line.split(' ').map(Number));
      checks[`${where} without the rule`] = { was, there };
      expect([there[0] - was[0], there[1] - was[1]], `${where}: the page moves 16px left and up without the rule`).toEqual([-16, -16]);
      await page.context().close();
    }
    checks.complete = true;
  } finally {
    save();
  }
  await preview.stop();
}, 1_020_000);
