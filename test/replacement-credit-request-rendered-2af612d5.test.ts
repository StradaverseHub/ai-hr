/**
 * 2af612d5 — Replacement Credit Request in a real browser, against the real page (preview server, test database, fictional
 * people): the tabs, the filters, one row per date asked and per HR adjustment, and the View panel, at 1366 and 1920 wide,
 * on a tablet and on a phone, in both themes.
 *
 * THE PAGE HOLDS STILL is measured: the browser records, frame by frame, where the title, every tab, every filter field and
 * button stands (and the rows, while a panel opens and closes). The test fails when one of them moves. Keyboard: a tab,
 * Apply and View work with it, the focus stays inside the panel, and Escape gives it back to the same View button.
 * Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { setCompensation } from '../core/comp';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { grantLeaveCredit, reverseLeaveCredit, setToilPolicy } from '../core/toil';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { requestRefOf } from '../lib/leave-credit-history';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { addDays, outsideApproverFixture, TODAY } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { recordWorkedHours } from './helpers/replacement-credit-claims';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '2af612d5 rendered cleanup failed');
}, 30_000);

const SIZES = [
  ['laptop', { width: 1366, height: 768 }, 'classic'],
  ['desktop', { width: 1920, height: 1080 }, 'monolith'],
  ['tablet', { width: 820, height: 1180 }, 'classic'],
  ['phone', { width: 390, height: 844 }, 'monolith'],
] as const;
type Seen = Record<string, string[]>;
/** Everything that must stay where it is while tabs and filters are used. */
const FRAME = 'h1, [data-testid="lch-employee"], [data-testid^="lch-tab-"], [data-testid="lch-filters-toggle"], [data-testid="lch-filter-form"] :is(label, button, a)';
/** …and while a panel opens and closes, the rows too. */
const WITH_ROWS = `${FRAME}, [data-testid="lch-row"], [data-testid="lch-card"], [data-testid="lch-footnote"]`;

/** From now on, on every frame, where each part stands. A line is kept only when it differs from the frame before. */
const record = (page: Page, parts: string) => page.evaluate((selector) => {
  const w = window as unknown as { seen: Record<string, string[]>; stop: boolean };
  w.seen = {};
  w.stop = false;
  const tick = () => {
    if (w.stop) return;
    [...document.querySelectorAll<HTMLElement>(selector)].forEach((el, i) => {
      // A pressed button is drawn slightly smaller for a moment; its place is measured without that.
      const r = el.getBoundingClientRect(), pressed = el.tagName === 'BUTTON';
      if (r.width === 0 && r.height === 0) return;
      const at = pressed ? [r.x + r.width / 2, r.y + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.x, r.y, r.width, r.height];
      const lines = (w.seen[`${i} ${el.dataset.testid ?? el.textContent?.trim().slice(0, 24)}`] ??= []), now = at.map(Math.round).join(' ');
      if (lines.at(-1) !== now) lines.push(now);
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, parts);
const recorded = (page: Page) => page.evaluate(() => { const w = window as unknown as { seen: Record<string, string[]>; stop: boolean }; w.stop = true; return w.seen; }) as Promise<Seen>;
const moved = (seen: Seen) => Object.entries(seen).filter(([, lines]) => lines.length !== 1);

it('lists, filters and explains every record at four widths and in both themes, and holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-2af612d5-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await setModule(f.b.tenantId, 'toil', 'active');
  const admin = await entitledCtx(f.b);
  const { entitlements } = admin;
  const nurul = { ...f.nurul.ctx, entitlements }, manager = { ...f.manager.ctx, entitlements };
  const hana = await f.hire('Hana Personnel', 'hr_admin'), hr = { ...hana.ctx, entitlements };
  const E = f.nurul.employmentId;
  await setCompensation(admin, { employmentId: E, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await setToilPolicy(admin, { companyId: f.b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true });
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, f.nurul.ctx.userId!));
  const [code] = await owner.db.update(s.employment).set({ employeeCode: 'FX-0110' }).where(eq(s.employment.id, E)).returning({ code: s.employment.employeeCode });

  const day = (n: number) => addDays(TODAY, n);
  for (const n of [-6, -7, -12, -20, -27]) await setRestDay(admin, { employmentId: E, shiftDate: day(n) });
  const ask = async (dates: string[]) => {
    await recordWorkedHours(admin, E, dates.map((workedDate) => ({ workedDate, days: 1 })));
    return (await submitReplacementLeaveRequest(nurul, { employmentId: E, unit: 'day', lines: dates.map((workedDate) => ({ workedDate, days: 1 })), reason: 'Year-end stock count', today: TODAY })).requestId;
  };
  const pending = await ask([day(-6), day(-7)]), approved = await ask([day(-12)]);
  await decideReplacementLeaveRequest(manager, { requestId: approved, decision: 'approved', note: 'Thank you' });
  // HR added two, and took one back. Their days are set as a finer conversion would store them.
  const kept = await grantLeaveCredit(hr, { employmentId: E, workedDate: day(-20), days: 1, reason: 'Fire drill marshal', expiresOn: day(60), today: TODAY });
  const wrong = await grantLeaveCredit(hr, { employmentId: E, workedDate: day(-27), days: 1, reason: 'Stocktake', expiresOn: day(60), today: TODAY });
  await owner.db.update(s.toilAccrual).set({ daysCredited: '1.25' }).where(eq(s.toilAccrual.id, kept.accrualId));
  await owner.db.update(s.toilAccrual).set({ daysCredited: '0.37' }).where(eq(s.toilAccrual.id, wrong.accrualId));
  await reverseLeaveCredit(hr, { accrualId: wrong.accrualId, reason: 'Entered for the wrong date', today: TODAY });
  const [lot] = await owner.db.select({ leaveTypeId: s.leaveLedger.leaveTypeId }).from(s.leaveLedger).innerJoin(s.toilAccrual, eq(s.toilAccrual.ledgerEntryId, s.leaveLedger.id)).where(eq(s.toilAccrual.id, kept.accrualId));
  await owner.db.insert(s.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: E, leaveTypeId: lot!.leaveTypeId, entryType: 'adjustment', days: '-2.00', effectiveOn: '2025-02-03', reason: 'Counted twice in the old system' });
  // Enough older credits for a page that scrolls, with a second page.
  await owner.db.insert(s.toilAccrual).values(Array.from({ length: 24 }, (_, i) => ({ tenantId: f.b.tenantId, employmentId: E, workedDate: day(-60 - 7 * i), otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked' as const,
    dayType: 'rest_day' as const, source: i % 2 ? 'roster' as const : 'auto_approval' as const, approvedOn: new Date(`${day(-59 - 7 * i)}T04:00:00Z`), expiresOn: day(30 - 7 * i) })));

  const origin = 'http://127.0.0.1:3194';
  preview = new OwnedVisualPreview(origin, join(evidence, '2af612d5-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {};
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `2af612d5-${name}.png`) });
  const open = async (viewport: { width: number; height: number }, theme: string, address: string) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: f.nurul.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    expect((await page.goto(origin + address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.getByTestId('lch-tabs').waitFor();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(600);
    return page;
  };

  for (const [size, viewport, theme] of SIZES) {
    const phone = size === 'phone';
    const page = await open(viewport, theme, '/leave/credit?size=50');
    const list = page.getByTestId(phone ? 'lch-cards' : 'lch-table');
    const rows = list.getByTestId(phone ? 'lch-card' : 'lch-row');
    const label = (words: string) => `${size}: ${words}`;
    await shot(page, `${size}-1-all`);

    // ── What is listed. 3 dates asked, 2 credits HR added, 1 taken back, 1 older deduction, 24 from roster and attendance.
    expect(await rows.count()).toBe(31);
    expect(await page.getByTestId('lch-employee').innerText()).toBe(`Nurul Aina · ${code!.code}`);
    expect(await page.getByTestId('lch-tabs').getByRole('link').allInnerTexts().then((all) => all.map((x) => x.replace(/\s+/g, ' ')))).toEqual(['All 31', 'Pending 2', 'Approved 1', 'Rejected 0', 'Cancelled 0']);
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveCreditHistory\./);
    for (const words of ['Apply Credit', '−0.37', '+0.37', '+1.25', '−2.00', `Reversed by HR on ${formatDmy(TODAY)}`]) expect(text, words).toContain(words);
    // Nothing about use, in the page or in the data sent with it.
    expect(await page.content()).not.toMatch(/\\?"(used|remaining|usage|settled|daysTaken)\\?":/);

    // ── It fits: the page never scrolls sideways, and on a computer neither does the table.
    const fits = () => page.evaluate(() => {
      const box = document.querySelector('[data-testid="lch-table"]')!.parentElement!;
      return { page: document.documentElement.scrollWidth <= window.innerWidth, table: box.scrollWidth <= box.clientWidth };
    });
    const fit = await fits();
    checks[label('fits')] = fit;
    expect(fit.page, label('no sideways scrolling')).toBe(true);
    if (size === 'laptop' || size === 'desktop') expect(fit.table, label('the whole table is visible')).toBe(true);

    // ── Tabs and filters: nothing in the frame of the page moves.
    if (phone) {
      expect(await page.getByTestId('lch-filter-form').isVisible()).toBe(false);
      await page.getByTestId('lch-filters-toggle').click();
      await page.getByTestId('lch-filter-form').waitFor();
      await shot(page, 'phone-2-filters');
    } else expect(await page.getByTestId('lch-filters-toggle').isVisible()).toBe(false);
    await record(page, FRAME);
    await page.getByTestId('lch-tab-approved').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL((url) => url.searchParams.get('status') === 'approved');
    await expect.poll(() => rows.count()).toBe(1);
    await page.getByTestId('lch-tab-all').click();
    await page.waitForURL((url) => !url.searchParams.has('status'));
    await expect.poll(() => rows.count()).toBe(31);
    await page.locator('[data-testid="lch-filter-form"] select[name="year"]').selectOption(day(-6).slice(0, 4));
    await page.locator('[data-testid="lch-filter-form"] select[name="day"]').selectOption('rest_day');
    await page.locator('[data-testid="lch-filter-form"] button[type="submit"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL((url) => url.searchParams.get('day') === 'rest_day' && url.searchParams.get('size') === '50');
    await page.waitForTimeout(700);
    const using = await recorded(page);
    checks[label('tabs and filters')] = using;
    expect(Object.keys(using).length).toBeGreaterThanOrEqual(12);
    // On a phone the button gains the number of filters set, inside a fixed row above the list: the button alone may widen.
    expect(moved(using).filter(([key]) => !(phone && key.includes('lch-filters-toggle'))), label('nothing moves while tabs and filters are used')).toEqual([]);
    expect(await page.locator('main').innerText(), 'an older deduction has no year').not.toContain('−2.00');
    await shot(page, `${size}-3-filtered`);
    await page.getByTestId('lch-filter-form').getByRole('link', { name: 'Clear' }).click();
    await page.waitForURL((url) => !url.searchParams.has('day'));
    await expect.poll(() => rows.count()).toBe(31);
    await page.waitForTimeout(500);

    // ── View: by keyboard, the focus stays inside, Escape gives it back to the same button, and the list behind stays.
    const panels: [string, string, RegExp[]][] = [
      ['request', `View the Replacement Credit request for ${formatDmy(day(-12))}`, [new RegExp(requestRefOf(approved)), /Requested\s+1\.00 day/, /Approved by\s+Marcus Manager/, /Approved amount\s+\+1\.00 day/, /Approval remarks\s+Thank you/]],
      ['deduction', `View HR Adjustment, −0.37 on ${formatDmy(TODAY)}`, [/Deduct Credit/, /Adjustment amount\s+−0\.37 days/, /Created by\s+Hana Personnel/, /Reason\s+Entered for the wrong date/, /Reverses\s+Credit of \+0\.37 days/]],
    ];
    for (const [name, button, words] of panels) {
      const view = list.getByRole('button', { name: button, exact: true });
      await view.scrollIntoViewIfNeeded();
      await view.focus();
      await page.waitForTimeout(300);
      await record(page, WITH_ROWS);
      await page.keyboard.press('Enter');
      const panel = page.getByRole('dialog');
      await panel.waitFor();
      await page.waitForTimeout(700);
      await shot(page, `${size}-4-panel-${name}`);
      const said = await panel.innerText();
      for (const w of words) expect(said, label(name)).toMatch(w);
      expect(said, label(name)).toMatch(/Nurul Aina · FX-0110/);
      expect(said.replace('This credit can no longer be used.', ''), label('no word on use')).not.toMatch(/\bused\b|remaining|available|RM ?\d/i);
      const inside = await panel.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left >= 0, right: r.right <= window.innerWidth + 0.5, sideways: [...el.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= window.innerWidth + 0.5) }; });
      expect(inside, label(name)).toEqual({ left: true, right: true, sideways: true });
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        expect(await panel.evaluate((el) => el.contains(document.activeElement)), label('the focus stays in the panel')).toBe(true);
      }
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
      await page.waitForTimeout(200);
      const behind = await recorded(page);
      expect(Object.keys(behind).length).toBeGreaterThan(30);
      expect(moved(behind), label(`the page behind ${name} stays`)).toEqual([]);
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), label('the focus is back on View')).toBe(button);
    }
    await page.context().close();
  }

  // ── The form opens from its new button, and a cancellation returns to the same view with new counts.
  const page = await open({ width: 1366, height: 768 }, 'classic', '/leave/credit?status=pending');
  await page.getByRole('button', { name: 'Apply Credit' }).click();
  await page.getByRole('dialog').getByText('Replacement Credit request').first().waitFor();
  await shot(page, 'laptop-5-form');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.getByTestId('lch-table').getByTestId('lch-cancel').first().click();
  const confirm = page.getByRole('alertdialog');
  expect(await confirm.innerText()).toContain(`${formatDmy(day(-7))}, ${formatDmy(day(-6))}`);
  await confirm.getByRole('button', { name: 'Cancel request' }).click();
  await page.getByTestId('lch-empty').waitFor();
  expect(new URL(page.url()).searchParams.get('status')).toBe('pending');
  expect((await page.getByTestId('lch-tab-cancelled').innerText()).replace(/\s+/g, ' ')).toBe('Cancelled 2');
  expect((await owner.db.select({ status: s.replacementLeaveRequest.status }).from(s.replacementLeaveRequest).where(eq(s.replacementLeaveRequest.id, pending)))[0]!.status).toBe('cancelled');
  await shot(page, 'laptop-6-cancelled');
  await page.context().close();

  // The same table in the dark, and in the longest language.
  for (const [name, locale] of [['dark', 'en'], ['tamil', 'ta']] as const) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await context.addCookies([{ name: 'dev_user', value: f.nurul.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: 'monolith', url: origin }]);
    if (name === 'dark') await context.addInitScript(() => { try { localStorage.setItem('theme', 'dark'); } catch { /* blank page */ } });
    const other = await context.newPage();
    other.setDefaultTimeout(90_000);
    expect((await other.goto(`${origin}/leave/credit`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await other.getByTestId('lch-table').waitFor();
    await other.waitForLoadState('networkidle');
    expect(await other.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), name).toBe(true);
    expect(await other.locator('main').innerText(), name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveCreditHistory\./);
    await shot(other, `laptop-7-${name}`);
    await other.getByTestId('lch-table').getByTestId('lch-view').first().click();
    await other.getByRole('dialog').waitFor();
    await other.waitForTimeout(600);
    await shot(other, `laptop-8-${name}-panel`);
    await context.close();
  }
  await preview.stop();
  writeFileSync(join(evidence, '2af612d5-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
