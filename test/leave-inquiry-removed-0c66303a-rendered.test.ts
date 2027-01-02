/**
 * Board 0c66303a — WHERE THE WORK OF EMPLOYEE LEAVE INQUIRY IS DONE NOW, in a real browser against the real pages (preview server, test
 * database, fictional people). Pictures and measurements go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · Leave Management: Export Balances stands at the right of the title, in its row, on one line, at 1280, 1366, 1440, 1920, 768 and 375,
 *    in English and Tamil, with and without an employee, and does not move when one is chosen. Its window is whole inside the screen,
 *    gives a file, says why there is none without moving, and works with the keyboard. Its leave types are read when it is opened, and
 *    nothing of it moves while they are on their way, when they cannot be read, or when they arrive.
 *  · Leave Entitlement shows the Replacement Leave message, and Adjustment History the entitlement recalculations.
 *  · Application History: Export beside Filters, at the same widths; its box lies over the list and moves nothing, and gives a file.
 *  · View Details says which days are unpaid, and cancels an approved leave: the days are back, the filters are kept.
 *  · The former addresses open the new places, and no menu leads to them.
 *
 * What is measured is collected and judged softly, so one run says everything that does not fit.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { decideLeave } from '../core/leave';
import { LOCALE_COOKIE, type Locale } from '../i18n/config';
import { parseCsv } from '../lib/csv';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, ledgerBalance, migrateTestDb, owner, resetDb } from './harness';
import { moved, placesSeen, stillSeen, watchPlaces, watchStill } from './helpers/holds-still';
import { outsideApproverFixture } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '0c66303a rendered cleanup failed');
}, 30_000);

const MANAGEMENT = '/admin/leave-config/leave-management', HISTORY = '/leave/application-status';
const WIDTHS = [[1280, 800], [1366, 768], [1440, 900], [1920, 1080], [768, 1024], [375, 812]] as const;
const WORDS = { en: { balances: en.admin.leaveManagement.exportBalances.button, records: en.leaveApplicationStatus.export.button }, ta: { balances: ta.admin.leaveManagement.exportBalances.button, records: ta.leaveApplicationStatus.export.button } };

/** The row of the title: where the title and the button stand in it, and whether their words are on one line. */
const titleRow = (page: Page) => page.evaluate(() => {
  const head = document.querySelector('main [data-page-header]')!, title = head.querySelector('h1')!, button = head.querySelector<HTMLElement>('[data-testid="leave-balances-export"]')!;
  const lines = (el: Element) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size; };
  const words = document.createRange(); words.selectNodeContents(title);
  const row = head.getBoundingClientRect(), t = title.getBoundingClientRect(), b = button.getBoundingClientRect(), main = document.querySelector('main')!, doc = document.documentElement;
  return {
    title: [t.x, t.y, t.width, t.height].map(Math.round), button: [b.x, b.y, b.width, b.height].map(Math.round),
    // By its words: a title too long for its box would stand under the button.
    fromTheRight: Math.round(row.right - b.right), besideTitle: b.top < t.bottom && b.bottom > t.top && b.left >= words.getBoundingClientRect().right,
    lines: [lines(title), lines(button)], slides: [doc.scrollWidth - doc.clientWidth, main.scrollWidth - main.clientWidth],
  };
});
const buttonsOf = (at: Locator) => at.evaluate((el) => [...el.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(' '); }));
/** A panel that lies over the page: whole inside the window, and on top of what is behind it. */
const whole = (at: Locator) => at.evaluate((el) => {
  const r = el.getBoundingClientRect(), problems: string[] = [];
  if (r.left < 0 || r.right > window.innerWidth + 0.5 || r.top < 0 || r.bottom > window.innerHeight + 0.5) problems.push(`outside the window: ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(' ')} of ${window.innerWidth} ${window.innerHeight}`);
  for (const [x, y] of [[r.left + 8, r.top + 8], [r.right - 8, r.top + 8], [r.left + 8, r.bottom - 8], [r.right - 8, r.bottom - 8]] as const) {
    // The round button of the development build, at the bottom left, is not part of the application.
    const top = document.elementsFromPoint(x, y).find((on) => on.localName !== 'nextjs-portal');
    if (!top || !el.contains(top)) problems.push(`covered at ${Math.round(x - r.left)},${Math.round(y - r.top)}`);
  }
  if (el.scrollWidth > el.clientWidth + 1) problems.push(`slides sideways by ${el.scrollWidth - el.clientWidth}`);
  for (const word of el.querySelectorAll<HTMLElement>('button, h2, label, p')) if (word.getClientRects().length && word.scrollWidth > word.clientWidth + 1 && getComputedStyle(word).display !== 'inline') problems.push(`cut: ${word.textContent!.trim().slice(0, 30)}`);
  return problems;
});

it('HR finds every part of Employee Leave Inquiry in its new place', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-0c66303a-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture(), { tenantId, annualLeaveTypeId } = f.b;
  const hana = await f.hire('Hana Group HR', 'hr_admin'), siti = await f.hire('Siti Contoh');
  await f.line(siti, f.manager);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, tenantId));
  for (const [n, who] of [f.nurul, f.manager, f.daniel, hana, siti].entries()) await owner.db.update(s.employment).set({ employeeCode: `FIC-${100 + n}` }).where(eq(s.employment.id, who.employmentId));
  await owner.db.insert(s.leaveType).values([{ tenantId, code: 'REPLACEMENT', name: 'Replacement Leave' }, { tenantId, code: 'UNPAID', name: 'Unpaid Leave', paid: false }]);
  await f.levels(['direct_manager']);
  const approve = (leaveRequestId: string) => decideLeave(f.hr, { leaveRequestId, decision: 'approved' });
  // Nurul: one leave to cancel, one the balance covered only in part, one that waits. Siti and Daniel: one each.
  const toCancel = await f.apply(f.nurul), inPart = await f.apply(f.nurul, 1), waiting = await f.apply(f.nurul, 2);
  for (const id of [toCancel, inPart, await f.apply(siti)]) await approve(id);
  await owner.db.update(s.leaveRequest).set({ unpaidDays: '1' }).where(eq(s.leaveRequest.id, inPart));
  await f.apply(f.daniel);
  for (const [reason, previous, next, on] of [['employment_info_changed', 14, 16, '2026-03-01'], ['leave_type_rules', 16, 18, '2026-07-01']] as const)
    await owner.db.insert(s.leaveEntitlementRecalcAudit).values({ tenantId, employmentId: f.nurul.employmentId, leaveTypeId: annualLeaveTypeId, previousEntitlement: `${previous}`, newEntitlement: `${next}`, delta: `${next - previous}`, reason, effectiveOn: on });
  const before = await ledgerBalance(f.nurul.employmentId, annualLeaveTypeId);

  const origin = 'http://127.0.0.1:3222';
  preview = new OwnedVisualPreview(origin, join(evidence, '0c66303a-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '0c66303a-checks.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 1));

  const visit = async ({ width, height, locale = 'en', theme = 'atelier', colours = 'light' }: { width: number; height: number; locale?: Locale; theme?: string; colours?: 'light' | 'dark' }) => {
    const context = await browser!.newContext({ viewport: { width, height } });
    await context.addCookies([{ name: 'dev_user', value: hana.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    await context.addInitScript((colour) => { try { localStorage.setItem('theme', colour); } catch { /* blank page */ } }, colours);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${String(e).slice(0, 2_000)}`));
    page.on('console', (m) => { if (m.type() === 'error' && /hydrat|did not match/i.test(m.text())) errors.push(`${page.url()}: ${m.text().slice(0, 2_000)}`); });
    return page;
  };
  const settle = async (page: Page) => { await page.waitForLoadState('networkidle'); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(600); };
  /** A press before React holds the button is lost, and a slow page can be quiet before it does. */
  const hydrated = (at: Locator) => expect.poll(() => at.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber'))), { timeout: 60_000 }).toBe(true);
  const open = async (page: Page, address: string, ready: string) => {
    expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded' }))?.status(), address).toBe(200);
    await page.getByTestId(ready).first().waitFor();
    await settle(page);
    await hydrated(page.getByTestId(ready).first());
    expect(await page.locator('body').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `0c66303a-${name}.png`), animations: 'disabled' });
  const fileOf = async (page: Page, press: () => Promise<void>) => {
    const [download] = await Promise.all([page.waitForEvent('download'), press()]);
    const [head, ...rows] = parseCsv(readFileSync((await download.path())!, 'utf8'));
    return { name: download.suggestedFilename(), head: head!, rows };
  };
  const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName);
  const balances = (page: Page) => page.getByTestId('leave-balances-export'), window_ = (page: Page) => page.getByTestId('leave-balances-export-dialog');
  const records = (page: Page) => page.getByTestId('application-status-export'), box = (page: Page) => page.getByTestId('application-status-export-panel');

  try {
    // ── 1. The title row of Leave Management. ──
    for (const locale of ['en', 'ta'] as const) for (const [width, height] of WIDTHS) {
      const page = await visit({ width, height, locale }), where = `${width} ${locale}`;
      await open(page, MANAGEMENT, 'leave-balances-export');
      expect.soft(await balances(page).innerText(), where).toBe(WORDS[locale].balances);
      const nobody = await titleRow(page);
      await shot(page, `management-${width}-${locale}-nobody`);
      // Choosing somebody: on a wide screen the list is beside the page, and nothing of the title moves in any frame.
      await watchPlaces(page, 'main [data-page-header] h1, main [data-testid="leave-balances-export"]');
      const nurul = page.locator('main button', { hasText: 'Nurul Aina' }).first();
      await hydrated(nurul);
      await nurul.click();
      await page.getByTestId('leave-management-header').waitFor();
      await settle(page);
      const held = moved(await placesSeen(page));
      await page.evaluate(() => document.querySelector('main')!.scrollTo({ top: 0, behavior: 'instant' }));
      const chosen = await titleRow(page);
      await shot(page, `management-${width}-${locale}-chosen`);
      checks[`title ${where}`] = { nobody, chosen, held };
      save();
      // (On a phone the page goes to the top of the employee, and the title with it.)
      if (width >= 768) expect.soft(held, `${where}: the title and the button hold still`).toEqual([]);
      expect.soft([chosen.title, chosen.button], `${where}: the same place with and without an employee`).toEqual([nobody.title, nobody.button]);
      if (canDraw(locale)) for (const [state, now] of [['nobody', nobody], ['chosen', chosen]] as const)
        // The Tamil title alone is almost as wide as a phone: there, and nowhere else, its two words stand below each other.
        expect.soft({ fromTheRight: now.fromTheRight, besideTitle: now.besideTitle, lines: now.lines, slides: now.slides }, `${where} ${state}`).toEqual({ fromTheRight: 0, besideTitle: true, lines: [where === '375 ta' ? 2 : 1, 1], slides: [0, 0] });
      // Its window.
      await balances(page).click();
      await window_(page).waitFor();
      await page.waitForTimeout(300);
      checks[`window ${where}`] = await whole(window_(page));
      expect.soft(checks[`window ${where}`], `${where}: the window`).toEqual([]);
      await shot(page, `balances-${width}-${locale}`);
      if (width === 375) {
        const still = await buttonsOf(window_(page));
        await window_(page).locator('input[type="date"]').fill('');
        await window_(page).getByRole('button', { name: 'CSV', exact: true }).click();
        await expect.poll(() => page.getByTestId('leave-balances-export-refused').innerText()).not.toBe('');
        expect.soft(await buttonsOf(window_(page)), `${where}: the refusal moves no button`).toEqual(still);
        checks[`refused ${where}`] = await whole(window_(page));
        expect.soft(checks[`refused ${where}`], `${where}: the window with a refusal`).toEqual([]);
        await shot(page, `balances-refused-${where.replace(' ', '-')}`);
      }
      await page.context().close();
    }
    // The other languages, where the words are of another length: the title row and both boxes.
    for (const locale of ['ms', 'th', 'vi', 'zh'] as const) for (const [width, height] of [[1280, 800], [768, 1024], [375, 812]] as const) {
      const page = await visit({ width, height, locale }), where = `${width} ${locale}`;
      await open(page, MANAGEMENT, 'leave-balances-export');
      const now = await titleRow(page);
      await balances(page).click();
      await window_(page).waitFor();
      await page.waitForTimeout(300);
      const window = await whole(window_(page));
      await open(page, `${HISTORY}?status=approved`, 'application-status-export');
      await records(page).click();
      await box(page).waitFor();
      await page.waitForTimeout(200);
      const export_ = await whole(box(page));
      checks[`language ${where}`] = { now, window, box: export_ };
      save();
      if (canDraw(locale)) expect.soft({ fromTheRight: now.fromTheRight, besideTitle: now.besideTitle, slides: now.slides, window, box: export_ }, where).toEqual({ fromTheRight: 0, besideTitle: true, slides: [0, 0], window: [], box: [] });
      if (width === 375) await shot(page, `export-${width}-${locale}`);
      await page.context().close();
    }
    for (const [theme, colours, width] of [['classic', 'light', 1280], ['monolith', 'light', 1440], ['atelier', 'dark', 1440], ['classic', 'dark', 768], ['atelier', 'dark', 375]] as const) {
      const page = await visit({ width, height: 900, theme, colours }), where = `${theme}-${colours}-${width}`;
      await open(page, `${MANAGEMENT}?emp=${f.nurul.employmentId}`, 'leave-balances-export');
      const now = await titleRow(page);
      checks[`title ${where}`] = now;
      expect.soft([now.fromTheRight, now.besideTitle, now.lines, now.slides], where).toEqual([0, true, [1, 1], [0, 0]]);
      await shot(page, `management-${where}`);
      await balances(page).click();
      await window_(page).waitFor();
      await shot(page, `balances-${where}`);
      await page.context().close();
    }

    // ── 2. The file of balances, with the keyboard, and what it says without one. ──
    {
      const page = await visit({ width: 1440, height: 900 });
      await open(page, MANAGEMENT, 'leave-balances-export');
      await balances(page).focus();
      await page.keyboard.press('Enter');
      await window_(page).waitFor();
      expect.soft(await page.evaluate(() => (document.activeElement as HTMLInputElement).type), 'the keyboard starts on the date').toBe('date');
      await page.keyboard.press('Escape');
      await window_(page).waitFor({ state: 'hidden' });
      expect.soft(await focused(page), 'and comes back to the button').toBe('leave-balances-export');
      await balances(page).click();
      const still = await buttonsOf(window_(page));
      await window_(page).locator('input[type="date"]').fill('');
      await window_(page).getByRole('button', { name: 'CSV', exact: true }).click();
      await expect.poll(() => page.getByTestId('leave-balances-export-refused').innerText()).toBe(en.admin.leaveManagement.exportBalances.dateNeeded);
      expect.soft(await buttonsOf(window_(page)), 'the refusal moves no button').toEqual(still);
      await shot(page, 'balances-refused');
      await window_(page).locator('input[type="date"]').fill('2026-12-31');
      await window_(page).getByRole('button', { name: en.admin.leaveManagement.exportBalances.type, exact: true }).click();
      await window_(page).getByRole('checkbox', { name: 'Annual Leave' }).check();
      checks['window with an open list'] = await whole(window_(page));
      await shot(page, 'balances-open-list');
      await window_(page).getByRole('heading').click();
      const got = await fileOf(page, () => window_(page).getByRole('button', { name: 'CSV', exact: true }).click());
      checks['file of balances'] = got;
      expect.soft([got.head.length, got.rows.map((row) => [row[1], row[2], row[4]])]).toEqual([23, expect.arrayContaining([['Nurul Aina', 'Contoh Retail Sdn Bhd', 'ANNUAL'], ['Daniel Lim', 'Contoh Logistics Sdn Bhd', 'ANNUAL']])]);
      await window_(page).waitFor({ state: 'hidden' });
      await page.context().close();
    }

    // Its leave types: held back, refused, asked for again, and given. On every frame of it each part stands where it stood.
    for (const [width, height, colours] of [[1440, 900, 'light'], [768, 1024, 'dark'], [375, 812, 'light']] as const) {
      const page = await visit({ width, height, colours }), where = `${width}-${colours}`, words = en.components.pagedSearch;
      let asked = 0, next: (how: 'refuse' | 'give') => void = () => {};
      await page.route('**/api/leave/inquiry/leave-types', async (route) => {
        asked += 1;
        const how = await new Promise<'refuse' | 'give'>((done) => { next = done; });
        await (how === 'refuse' ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.continue());
      });
      await open(page, MANAGEMENT, 'leave-balances-export');
      expect.soft(asked, `${where}: looking at the page reads no leave types`).toBe(0);
      await balances(page).click();
      const trigger = window_(page).getByRole('button', { name: en.admin.leaveManagement.exportBalances.type, exact: true });
      await trigger.click();
      const at = `[id="${await trigger.getAttribute('aria-controls')}"]`, panel = page.locator(at), dialog = '[data-testid="leave-balances-export-dialog"]';
      await panel.getByText(words.loading).waitFor();
      await page.waitForTimeout(300);
      await shot(page, `types-loading-${where}`);
      const fits = { loading: await whole(panel), failed: [] as string[], ready: [] as string[] };
      await watchStill(page, `${dialog}, ${dialog} button:not([role="status"] button), ${at}, ${at} input[type="text"]`, dialog);
      await expect.poll(() => asked).toBe(1);
      next('refuse');
      await panel.getByText(words.failed).waitFor();
      await page.waitForTimeout(300);
      fits.failed = await whole(panel);
      await shot(page, `types-failed-${where}`);
      await panel.getByRole('button', { name: words.retry }).click();
      await expect.poll(() => asked).toBe(2);
      await page.waitForTimeout(300);
      next('give');
      await panel.getByRole('checkbox', { name: 'Annual Leave' }).waitFor();
      await page.waitForTimeout(300);
      const seen = await stillSeen(page), held = moved(seen.places);
      fits.ready = await whole(panel);
      await shot(page, `types-ready-${where}`);
      checks[`leave types ${where}`] = { asked, frames: seen.frames, parts: Object.keys(seen.places).length, held, fits };
      save();
      expect.soft(seen.frames, where).toBeGreaterThan(20);
      expect.soft(Object.keys(seen.places).length, `${where}: the box, its buttons, the menu and its search field were watched`).toBeGreaterThanOrEqual(9);
      expect.soft(held, `${where}: nothing of the box moves`).toEqual([]);
      expect.soft(fits, `${where}: the menu is whole`).toEqual({ loading: [], failed: [], ready: [] });
      expect.soft(await page.evaluate((menu) => document.activeElement === document.querySelector(`${menu} input[type="text"]`), at), `${where}: the keyboard is on the search field`).toBe(true);
      await page.context().close();
    }

    // ── 3. The two parts that moved into the tabs of Leave Management. ──
    for (const [width, height, colours] of [[1440, 900, 'light'], [375, 812, 'light'], [768, 1024, 'dark']] as const) {
      const page = await visit({ width, height, colours });
      await open(page, `${MANAGEMENT}?emp=${f.nurul.employmentId}`, 'replacement-availability-notice');
      const notice = page.getByTestId('replacement-availability-notice');
      await notice.scrollIntoViewIfNeeded();
      await shot(page, `replacement-${width}-${colours}`);
      await open(page, `${MANAGEMENT}?emp=${f.nurul.employmentId}&tab=adjustments`, 'leave-management-tabpanel');
      const card = page.locator('#section-entitlement-recalc');
      await card.scrollIntoViewIfNeeded();
      expect.soft(await card.getByRole('row').count(), `${width}: two recalculations under their headings`).toBe(3);
      expect.soft(await card.innerText()).toContain(en.people.detail.recalcReason.employment_info_changed);
      await shot(page, `recalculations-${width}-${colours}`);
      checks[`tabs ${width}`] = await page.evaluate(() => { const main = document.querySelector('main')!, doc = document.documentElement; return [doc.scrollWidth - doc.clientWidth, main.scrollWidth - main.clientWidth]; });
      expect.soft(checks[`tabs ${width}`], `${width}: the page does not slide`).toEqual([0, 0]);
      await page.context().close();
    }

    // ── 4. Export on Application History. ──
    for (const locale of ['en', 'ta'] as const) for (const [width, height] of WIDTHS) {
      const page = await visit({ width, height, locale }), where = `${width} ${locale}`;
      await open(page, `${HISTORY}?status=approved`, 'application-status-export');
      expect.soft(await records(page).innerText(), where).toBe(WORDS[locale].records);
      const places = () => page.evaluate(() => {
        const main = document.querySelector('main')!, doc = document.documentElement, at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(' '); };
        const [filters, exported] = ['application-status-filters', 'application-status-export'].map((id) => document.querySelector(`[data-testid="${id}"]`)!);
        return { filters: at(filters!), exported: at(exported!), table: at(main.querySelector('table')!), sameLine: Math.abs(filters!.getBoundingClientRect().top - exported!.getBoundingClientRect().top) < 2, slides: [doc.scrollWidth - doc.clientWidth, main.scrollWidth - main.clientWidth] };
      });
      const closed = await places();
      await records(page).click();
      await box(page).waitFor();
      await page.waitForTimeout(200);
      const opened = await places(), fits = await whole(box(page));
      await shot(page, `export-${width}-${locale}`);
      checks[`export ${where}`] = { closed, opened, fits };
      save();
      expect.soft(opened, `${where}: the box moves nothing`).toEqual(closed);
      expect.soft(fits, `${where}: the box`).toEqual([]);
      if (canDraw(locale)) expect.soft([closed.sameLine, closed.slides], where).toEqual([true, [0, 0]]);
      await page.context().close();
    }
    for (const [theme, colours, width] of [['classic', 'light', 1280], ['monolith', 'light', 1280], ['atelier', 'dark', 1440], ['classic', 'dark', 375]] as const) {
      const page = await visit({ width, height: 850, theme, colours });
      await open(page, HISTORY, 'application-status-export');
      await records(page).click();
      await box(page).waitFor();
      expect.soft(await whole(box(page)), `${theme} ${colours} ${width}`).toEqual([]);
      await shot(page, `export-${theme}-${colours}-${width}`);
      await page.context().close();
    }

    // ── 5. The file of records, View Details and Cancel Leave. ──
    for (const [width, height, colours] of [[375, 812, 'light'], [768, 1024, 'dark'], [1440, 900, 'light']] as const) {
      const page = await visit({ width, height, colours }), where = `${width}-${colours}`;
      await open(page, `${HISTORY}?status=approved&request=${inPart}`, 'application-status-cancel');
      expect.soft(await page.getByTestId('application-status-details').innerText(), 'what is paid and what is not').toContain('Annual Leave 2.00 · Unpaid Leave 1.00');
      await shot(page, `unpaid-${where}`);
      await open(page, `${HISTORY}?request=${waiting}`, 'application-status-cancel');
      await page.getByTestId('application-status-cancel').scrollIntoViewIfNeeded();
      await shot(page, `cancel-pending-${where}`);
      const sizes = await page.getByTestId('application-status-details').getByRole('button', { name: new RegExp(`^(${en.leaveApplicationStatus.decide.approve}|${en.leaveApplicationStatus.cancel.button})$`) }).evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().height)));
      expect.soft(sizes, `${where}: as high as Approve, and on a phone large enough for a finger`).toEqual(width === 375 ? [44, 44] : [32, 32]);
      await open(page, `${HISTORY}?status=approved&request=${toCancel}`, 'application-status-cancel');
      const foot = page.getByTestId('application-status-cancel');
      await foot.scrollIntoViewIfNeeded();
      expect.soft(await foot.innerText()).toContain("3 days go back to the employee's Annual Leave. The employee is informed.");
      await shot(page, `cancel-${where}`);
      if (width !== 1440) { await page.context().close(); continue; }

      await open(page, `${HISTORY}?status=approved&q=nurul`, 'application-status-export');
      await records(page).focus();
      await page.keyboard.press('Enter');
      await box(page).waitFor();
      await page.keyboard.press('Escape');
      expect.soft([await box(page).count(), await focused(page)], 'Escape closes the box').toEqual([0, 'application-status-export']);
      await records(page).click();
      const approved = await fileOf(page, () => box(page).getByRole('button', { name: 'CSV', exact: true }).click());
      await records(page).click();
      await box(page).getByRole('radio', { name: en.leaveApplicationStatus.export.every }).check();
      const every = await fileOf(page, () => box(page).getByRole('button', { name: 'CSV', exact: true }).click());
      checks['files of records'] = { approved, every };
      const refs = (rows: string[][]) => rows.map((row) => `${row[1]} ${row[9]}`).sort();
      const ref = (id: string, status: string) => `#${id.slice(0, 8)} ${status}`;
      expect.soft(approved.head).toHaveLength(14);
      expect.soft(refs(approved.rows)).toEqual([ref(toCancel, 'Approved'), ref(inPart, 'Approved')].sort());
      expect.soft(refs(every.rows)).toEqual([ref(toCancel, 'Approved'), ref(inPart, 'Approved'), ref(waiting, 'Pending')].sort());

      // Found by its reference, opened, cancelled.
      await open(page, `${HISTORY}?status=approved&q=%23${toCancel.slice(0, 6)}`, 'application-status-view');
      expect.soft(await page.getByTestId('application-status-view').count(), 'the reference finds one application').toBe(1);
      await page.getByTestId('application-status-view').click();
      await foot.waitFor();
      await foot.getByLabel(en.leaveApplicationStatus.cancel.reason).fill('Asked by the employee');
      await foot.getByRole('button', { name: en.leaveApplicationStatus.cancel.button }).click();
      await page.getByText('Leave cancelled. The employee is informed.').first().waitFor();
      await page.getByTestId('application-status-details').waitFor({ state: 'detached' });
      await shot(page, 'cancelled');
      expect.soft(new URL(page.url()).searchParams.get('q'), 'the search is kept').toBe(`#${toCancel.slice(0, 6)}`);
      expect.soft([await f.status(toCancel), await ledgerBalance(f.nurul.employmentId, annualLeaveTypeId)]).toEqual(['cancelled', before + 3]);
      await open(page, `${HISTORY}?status=cancelled&request=${toCancel}`, 'application-status-details');
      expect.soft(await page.getByTestId('application-status-cancel').count(), 'nothing left to cancel').toBe(0);
      await shot(page, 'cancelled-details');
      await page.context().close();
    }

    // ── 6. The former addresses, and the menu. ──
    {
      const page = await visit({ width: 1440, height: 900 }), emp = f.nurul.employmentId;
      await open(page, HISTORY, 'application-status-export');
      for (const [from, to] of [
        ['/leave/employee-balances', MANAGEMENT], [`/leave/employee-balances?emp=${emp}&q=x&page=2`, `${MANAGEMENT}?emp=${emp}`],
        ['/leave/employee-records', HISTORY], [`/leave/employee-records?emp=${emp}&status=approved`, `${MANAGEMENT}?emp=${emp}&tab=history`], ['/leave/employee-records?emp=not-an-id', HISTORY],
        [`/leave/tracker?emp=${emp}`, `${MANAGEMENT}?emp=${emp}`],
      ] as const) {
        const answer = await page.context().request.get(`${origin}${from}`, { maxRedirects: 0 });
        const location = answer.headers().location;
        checks[`forwards ${from}`] = [answer.status(), location];
        // Next answers a page below a loading frame with 200 and forwards in the browser, or with a temporary redirect; never with an error.
        expect.soft([200, 307], from).toContain(answer.status());
        if (answer.status() === 307) expect.soft(new URL(location!, origin).href, from).toBe(`${origin}${to}`);
        expect((await preview.goto(page, from, { waitUntil: 'domcontentloaded' }))?.status(), from).toBe(200);
        await page.waitForURL(`${origin}${to}`);
      }
      await settle(page);
      await shot(page, 'menu');
      expect.soft(await page.locator('a[href*="/leave/employee-"]').count(), 'no link leads to a former address').toBe(0);
      expect.soft(await page.locator('body').innerText()).not.toContain('Employee Leave Inquiry');
      await page.context().close();
    }
  } finally {
    save();
  }
  // A dialog hides the app frame behind it (aria-hidden). When that reaches the frame's status line before React has started
  // it, the development build reports the attribute it did not draw. That is the frame's, on every page with a dialog.
  const ofTheFrame = (m: string) => {
    const differences = m.split('\n').filter((line) => /^[-+]\s{4,}\S/.test(line));
    return /hydrat/.test(m) && m.includes('action-navigation-feedback') && differences.length > 0 && differences.every((line) => /aria-hidden=/.test(line));
  };
  expect(errors.filter((m) => !ofTheFrame(m)), 'no error in the browser').toEqual([]);
}, 1_200_000);
