/**
 * 2af612d5 — Apply Credit on Replacement Credit Request, in a real browser against the real pages (preview server, test
 * database, fictional people), at 1366, 1920, 768, 390 and 375 wide, in the three themes and in six languages.
 *
 *  - Somebody who may apply: Apply Credit is the one filled button, on a phone it is as wide as the page and comes first,
 *    and nothing (title, buttons, notice, tabs, filters, list) moves when a filter is applied, matches nothing or is cleared.
 *  - The form opens from it by keyboard, says Apply Credit, and a request sent from it is listed.
 *  - The permission goes while the form is open: the request is refused, nothing is written, and the screen says why.
 *  - Nobody may apply: one plain sentence and no button; neither the screen nor the data sent with it has a settings path, the
 *    name of a setting, or a word about pay. HR of that company also gets a link, which opens the switch the sentence names.
 *
 * Widths and line counts are judged only in languages this machine has a font for, and recorded in the others: the full release
 * check has no Tamil, Thai or Chinese font here (test/helpers/script-fonts.ts).
 *
 * What is measured is checked softly: the journey goes on, so one run names everything that is wrong. Pictures and measurements go
 * to AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { setToilPolicy } from '../core/toil';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { addDays, outsideApproverFixture, TODAY, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { recordWorkedHours } from './helpers/replacement-credit-claims';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '2af612d5 Apply Credit rendered cleanup failed');
}, 30_000);

const WORDS = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof WORDS;
const SIZES = {
  laptop: { width: 1366, height: 768 }, desktop: { width: 1920, height: 1080 }, tablet: { width: 768, height: 1024 },
  phone: { width: 390, height: 844 }, small: { width: 375, height: 812 },
} as const;
type Size = keyof typeof SIZES;
const isPhone = (size: Size) => SIZES[size].width < 640;
const APPLY = '[data-tour="replacement-leave-request"]', NOTICE = '[data-testid="replacement-availability-notice"]', LINK = '[data-testid="replacement-open-setting"]';
const NO_PERMISSION = 'You cannot apply for credit yet.\nYour company has not switched this on for employees. Please ask HR.';

/** Where every part of the page stands. The list is as long as its rows, so only where it starts and how wide it is counts. */
const standing = (page: Page) => page.evaluate((apply) => {
  const parts: [string, string][] = [
    ['title', 'main h1'], ['name', '[data-testid="lch-employee"]'], ['export', '[data-testid^="lch-export"]'], ['apply', apply], ['notice', '[data-testid="replacement-availability-notice"]'],
    ['tab', '[data-testid^="lch-tab-"]'], ['filters button', '[data-testid="lch-filters-toggle"]'], ['filter', '[data-testid="lch-filter-form"] :is(label, button, a)'],
  ];
  // The app scrolls inside <main>, and the browser scrolls to a control before it is used: that is not the page moving.
  // The row of tabs scrolls sideways in the same way where it is wider than the screen.
  const down = document.querySelector('main')!.scrollTop, tabs = document.querySelector('[data-testid="lch-tabs"]')!;
  const at = (el: Element, whole = true) => { const r = el.getBoundingClientRect(); return [r.x + (tabs.contains(el) ? tabs.scrollLeft : 0), r.y + down, r.width, ...(whole ? [r.height] : [])].map(Math.round).join(' '); };
  const out: Record<string, string> = {};
  for (const [name, selector] of parts) [...document.querySelectorAll(selector)].filter((el) => el.getBoundingClientRect().width > 0).forEach((el, i) => { out[`${name} ${i}`] = at(el); });
  out.list = at(document.querySelector('[data-testid="lch-list"]')!, false);
  return out;
}, APPLY);
/** The words on every button and link of the page that is filled with the main colour. */
const filled = (page: Page) => page.evaluate(() => {
  const probe = Object.assign(document.createElement('i'), { className: 'bg-primary' });
  document.body.append(probe);
  const main = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return [...document.querySelectorAll<HTMLElement>('main :is(a, button)')].filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).backgroundColor === main).map((el) => el.textContent!.trim());
});
/** The notice's two lines, as the person reads them. */
const said = async (page: Page, role: 'status' | 'alert') => (await page.locator(`${NOTICE}[role="${role}"] p`).allInnerTexts()).join('\n');
const fits = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!;
  return { page: document.documentElement.scrollWidth - innerWidth, main: main.scrollWidth - main.clientWidth };
});

it('offers Apply Credit, or says in one plain sentence why not, and holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-2af612d5-apply-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await setModule(f.b.tenantId, 'toil', 'active');
  const admin = await entitledCtx(f.b);
  // Nurul has records; Rosli has none; Omar has no salary on record. Hana is HR of every company; Farid is HR of the other one only.
  const nurul = f.nurul, rosli = await f.hire('Rosli Quiet'), omar = await f.hire('Omar Unpaid');
  const hana = await f.hire('Hana Personnel', 'hr_admin'), farid = await f.hire('Farid Personnel', 'hr_admin');
  for (const who of [nurul, rosli, hana, farid]) await setCompensation(admin, { employmentId: who.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  await owner.db.update(s.roleAssignment).set({ companyId: f.secondCompanyId }).where(eq(s.roleAssignment.appUserId, farid.ctx.userId!));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(inArray(s.appUser.id, [nurul, rosli, omar, hana, farid].map((who) => who.ctx.userId!)));
  const policy = (employeeRequestEnabled: boolean) => setToilPolicy(admin, { companyId: f.b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse', allowFirstScheduleEligible: false,
    autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled, extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 });
  await policy(true);
  const day = (n: number) => addDays(TODAY, n), sent = day(-6), refused = day(-7);
  for (const worked of [sent, refused]) {
    await setRestDay(admin, { employmentId: nurul.employmentId, shiftDate: worked });
    await recordWorkedHours(admin, nurul.employmentId, [{ workedDate: worked, days: 1 }]);
  }
  // Older credits, enough for a second page.
  await owner.db.insert(s.toilAccrual).values(Array.from({ length: 14 }, (_, i) => ({ tenantId: f.b.tenantId, employmentId: nurul.employmentId, workedDate: day(-60 - 7 * i), otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked' as const,
    dayType: 'rest_day' as const, source: 'roster' as const, approvedOn: new Date(`${day(-59 - 7 * i)}T04:00:00Z`), expiresOn: day(30 - 7 * i) })));
  const asked = () => owner.db.select({ workedDate: s.replacementLeaveRequestDate.workedDate }).from(s.replacementLeaveRequestDate).where(eq(s.replacementLeaveRequestDate.subjectEmploymentId, nurul.employmentId)).then((all) => all.map((r) => r.workedDate));

  const origin = 'http://127.0.0.1:3188';
  preview = new OwnedVisualPreview(origin, join(evidence, '2af612d5-apply-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {};
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `2af612d5-apply-${name}.png`) });
  const visit = async (page: Page, address: string, name: string) => {
    expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), name).toBe(200);
    // While the page streams in, a hidden copy of the list can stand beside the one on the screen for a moment. Wait for the one that
    // is seen; once the page has settled there is exactly one.
    await page.getByTestId('lch-list').filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => page.getByTestId('lch-list').count(), { timeout: 30_000, message: `${name}: one list` }).toBe(1);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.locator('main').innerText(), name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveCreditHistory\.|replacementRequest\.|\[\[/);
    const wide = await fits(page);
    checks[`${name}: wider than the screen by`] = wide;
    if (!canDraw(await page.evaluate(() => document.documentElement.lang))) return;
    expect.soft(wide.page, `${name}: the page does not scroll sideways`).toBeLessThanOrEqual(1);
    expect.soft(wide.main, `${name}: nor does its own area`).toBeLessThanOrEqual(1);
  };
  const as = async (who: Person, size: Size, more: { locale?: Locale; theme?: 'atelier' | 'classic' | 'monolith'; light?: boolean; address?: string; name?: string } = {}) => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: more.locale ?? 'en', url: origin }, { name: UI_THEME_COOKIE, value: more.theme ?? 'atelier', url: origin }]);
    if (more.light) await context.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch { /* blank page */ } });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await visit(page, more.address ?? '/leave/credit', more.name ?? `${who.name}, ${size}`);
    return page;
  };
  /** On a phone the filters open from a button. The button is on the screen before the page answers it, and a press in that moment is
   *  lost (full check 53072643970: the filters stayed closed). Press it once, when it answers, and see the filters open. */
  const openFilters = async (page: Page) => {
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="lch-filters-toggle"]'); return !!el && Object.keys(el).some((key) => key.startsWith('__reactFiber')); });
    await page.getByTestId('lch-filters-toggle').click();
    await page.getByTestId('lch-filter-form').waitFor();
  };
  /** Rejected (none), a filter that matches nothing, dates the wrong way round, and all of it cleared again. */
  const holdsStill = async (page: Page, size: Size, name: string) => {
    if (isPhone(size)) {
      expect(await page.getByTestId('lch-filter-form').isVisible(), `${name}: the filters are behind their button`).toBe(false);
      await openFilters(page);
    }
    const before = await standing(page), form = page.getByTestId('lch-filter-form');
    checks[`${name}: stands`] = before;
    expect(Object.keys(before).length, name).toBeGreaterThanOrEqual(12);
    // A phone's Filters button says how many are set, so it alone may grow, inside its own row.
    const same = async (step: string) => {
      const [was, now] = [before, await standing(page)].map((all) => ({ ...all, ...(isPhone(size) ? { 'filters button 0': '' } : {}) }));
      expect.soft(now, `${name}: ${step}`).toEqual(was);
    };
    await page.getByTestId('lch-tab-rejected').click();
    await page.waitForURL((url) => url.searchParams.get('status') === 'rejected');
    await page.getByTestId('lch-empty').waitFor();
    await same('a tab with nothing in it');
    await form.locator('select[name="day"]').selectOption('holiday');
    await form.getByRole('button', { name: 'Apply Filter', exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get('day') === 'holiday');
    await page.waitForTimeout(400);
    await same('a filter that matches nothing');
    await form.getByRole('link', { name: 'Clear Filter', exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has('day') && !url.searchParams.has('status'));
    await page.getByTestId('lch-empty').waitFor({ state: 'detached' });
    await same('cleared');
    if (isPhone(size)) return;
    await visit(page, `/leave/credit?from=${day(-1)}&to=${day(-9)}`, `${name}, dates reversed`);
    await page.getByTestId('lch-dates-reversed').waitFor();
    await same('dates the wrong way round');
  };

  // ── 1. Somebody who may apply, at every width and in the three themes.
  for (const [size, theme] of [['laptop', 'atelier'], ['desktop', 'monolith'], ['tablet', 'classic'], ['phone', 'monolith'], ['small', 'atelier']] as const) {
    const page = await as(nurul, size, { theme }), apply = page.locator(APPLY);
    await shot(page, `${size}-1-allowed`);
    expect.soft(await filled(page), `${size}: one filled button`).toEqual(['Apply Credit']);
    expect.soft(await page.locator(NOTICE).count(), `${size}: nothing to explain`).toBe(0);
    const [button, list, exportButton] = [(await apply.boundingBox())!, (await page.getByTestId('lch-list').boundingBox())!, (await page.getByTestId('lch-export').boundingBox())!];
    checks[`${size}: Apply Credit, the list, Export`] = { button, list, exportButton };
    if (isPhone(size)) {
      expect.soft(Math.abs(button.width - list.width), `${size}: as wide as the page`).toBeLessThanOrEqual(1);
      expect.soft(button.y, `${size}: above Export`).toBeLessThan(exportButton.y);
    } else {
      expect.soft(Math.abs(button.x + button.width - (list.x + list.width)), `${size}: at the right edge`).toBeLessThanOrEqual(1);
      expect.soft(button.x, `${size}: after Export`).toBeGreaterThan(exportButton.x);
    }
    // The pages are under the list and in the same card; the second one opens.
    const pager = page.getByTestId('lch-pager'), rows = page.locator('[data-testid="lch-card"]:visible, [data-testid="lch-row"]:visible');
    expect(await rows.count(), `${size}: ten to a page`).toBe(10);
    expect.soft((await pager.boundingBox())!.y, `${size}: pages under the list`).toBeGreaterThan((await rows.last().boundingBox())!.y);
    await holdsStill(page, size, size);
    await visit(page, '/leave/credit', `${size}, all again`);
    await pager.getByRole('link', { name: /^Next/ }).click();
    await page.waitForURL((url) => url.searchParams.has('page'));
    await expect.poll(() => rows.count(), { timeout: 30_000 }).toBe(4);
    await shot(page, `${size}-2-second-page`);
    await page.context().close();
  }

  // ── 2. The form, by keyboard; a request sent from it; and one sent after the permission went.
  const fill = async (page: Page, workedDate: string) => {
    await page.locator(APPLY).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByTestId('leave-credit-request-dialog');
    await dialog.waitFor();
    expect(await dialog.getByRole('heading').first().innerText()).toBe('Apply Credit');
    await dialog.getByTestId('leave-credit-row').first().locator('input[type="date"]').fill(workedDate);
    await dialog.locator('textarea[name="reason"]').fill('Year-end stock count');
    await expect.poll(() => dialog.getByTestId('leave-credit-submit').isEnabled(), { timeout: 60_000 }).toBe(true);
    return dialog;
  };
  const page = await as(nurul, 'laptop');
  let dialog = await fill(page, sent);
  await page.waitForTimeout(500);
  await shot(page, 'laptop-3-form');
  await dialog.getByTestId('leave-credit-submit').click();
  await page.locator(`[data-testid="lch-row"]:has-text("${formatDmy(sent)}")`).waitFor();
  expect(await asked()).toEqual([sent]);
  await visit(page, '/leave/credit', 'Nurul Aina, second form');
  dialog = await fill(page, refused);
  await policy(false);
  await dialog.getByTestId('leave-credit-submit').click();
  await page.waitForURL((url) => url.searchParams.get('refused') === '1');
  const alert = page.locator(`${NOTICE}[role="alert"]`);
  await alert.waitFor();
  expect(await said(page, 'alert')).toBe(NO_PERMISSION);
  expect(await page.locator(APPLY).count(), 'the button is gone').toBe(0);
  expect(await asked(), 'nothing was written').toEqual([sent]);
  await shot(page, 'laptop-4-refused');
  await page.context().close();

  // ── 3. Nobody may apply: the employee's sentence, and nothing beside it, on the screen or in what was sent to the browser.
  const settings = [en.admin.replacementCreditConfig.requestsSwitch, en.admin.replacementCreditConfig.requestsTitle, 'leave-credit/rules', en.nav.leaveSettings + ' ›'];
  const saysOnly = async (who: Person, size: Size, sentence: string, name: string, more: Parameters<typeof as>[2] = {}) => {
    const p = await as(who, size, { ...more, name });
    expect(await said(p, 'status'), name).toBe(sentence);
    expect(await p.locator(APPLY).count(), `${name}: no button`).toBe(0);
    expect(await p.locator(LINK).count(), `${name}: no link`).toBe(0);
    expect.soft(await filled(p), `${name}: nothing filled`).toEqual([]);
    const sentToBrowser = await p.content();
    for (const word of settings) expect.soft(sentToBrowser.includes(word), `${name}: "${word}" was sent`).toBe(false);
    expect.soft(await p.locator('main').innerHTML(), `${name}: nothing about pay`).not.toMatch(/salary|wage|ceiling/i);
    for (const hint of [en.replacementRequest.unavailable.hrCheckBodyAdmin, 'No current salary']) expect.soft(sentToBrowser.includes(hint), `${name}: "${hint}" was sent`).toBe(false);
    await shot(p, name);
    return p;
  };
  for (const size of ['laptop', 'small'] as const) {
    const none = await saysOnly(rosli, size, NO_PERMISSION, `${size}-5-employee-no-permission`);
    expect(await none.getByTestId('lch-empty').innerText(), 'no hint about a button that is not there').toBe('No records yet.');
    await none.context().close();
  }
  for (const size of ['laptop', 'phone'] as const) {
    const listed = await saysOnly(nurul, size, NO_PERMISSION, `${size}-6-employee-with-records`);
    await holdsStill(listed, size, `${size}, no permission`);
    await listed.context().close();
  }
  await (await saysOnly(rosli, 'laptop', NO_PERMISSION, 'laptop-5-employee-no-permission-light', { light: true, theme: 'classic' })).context().close();
  await (await saysOnly(farid, 'laptop', NO_PERMISSION, 'laptop-7-hr-of-another-company')).context().close();

  // ── 4. HR of this company: which switch, for which company, and a link that opens it.
  for (const size of ['laptop', 'small'] as const) {
    const hr = await as(hana, size, { name: `${size}, HR` });
    await shot(hr, `${size}-8-hr-no-permission`);
    expect(await hr.locator(`${NOTICE} p`).allInnerTexts()).toEqual(['You cannot apply for credit yet.', 'Employees of Contoh Retail Sdn Bhd may not ask for a credit. Switch on “Employees may ask for a credit” under Employee Request Permission.']);
    expect.soft(await filled(hr), 'the link is outlined').toEqual([]);
    await hr.locator(LINK).focus();
    await hr.keyboard.press('Enter');
    await hr.waitForURL((url) => url.pathname === '/admin/leave-config/leave-credit/rules');
    const opened = new URL(hr.url());
    expect([opened.searchParams.get('company'), opened.hash]).toEqual([f.b.companyId, '#employee-request-permission']);
    const section = hr.locator('#employee-request-permission');
    await section.waitFor();
    await hr.waitForLoadState('networkidle');
    await hr.waitForTimeout(500);
    await shot(hr, `${size}-9-setting-opened`);
    expect(await section.innerText()).toContain('Employee Request Permission');
    const choice = section.getByText('Employees may ask for a credit', { exact: true }).first();
    expect(await choice.isVisible()).toBe(true);
    const box = (await choice.boundingBox())!;
    checks[`${size}: the switch on the page the link opens`] = box;
    expect.soft(box.y >= 0 && box.y + box.height <= SIZES[size].height, `${size}: the switch is on the screen`).toBe(true);
    // Neither the heading nor the bar with Save, which both stay in place, covers it.
    expect.soft(await choice.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return top !== null && (el.contains(top) || top.contains(el)) && document.getElementById('employee-request-permission')!.contains(top); }), `${size}: nothing covers the switch`).toBe(true);
    expect(await hr.locator('main').innerText()).toContain('Contoh Retail Sdn Bhd');
    await hr.context().close();
  }

  // ── 5. A missing salary is HR's to put right; the employee is not told that it is missing.
  await policy(true);
  await (await saysOnly(omar, 'laptop', 'Credit is not available.\nPlease contact HR.', 'laptop-10-contact-hr')).context().close();
  const hint = await as(rosli, 'laptop', { name: 'Rosli Quiet, may apply' });
  expect(await hint.getByTestId('lch-empty').innerText()).toBe('No records yet. Select Apply Credit to ask for credit for a day you worked.');
  await shot(hint, 'laptop-11-no-records-may-apply');
  await hint.context().close();

  // ── 6. The six languages: everything stays inside the page, and the two buttons of the filter row on one line on a computer.
  const drawn = (Object.keys(WORDS) as Locale[]).filter(canDraw);
  checks['languages with a font here'] = drawn;
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const allowed of [true, false]) {
    await policy(allowed);
    for (const locale of Object.keys(WORDS) as Locale[]) for (const size of ['laptop', 'small'] as const) {
      const words = WORDS[locale], name = `${locale}-${size}-${allowed ? 'allowed' : 'hr'}`;
      const p = await as(allowed ? nurul : hana, size, { locale, name });
      if (allowed) {
        expect.soft(await filled(p), name).toEqual([words.replacementRequest.trigger]);
        if (isPhone(size)) await openFilters(p);
        const form = p.getByTestId('lch-filter-form');
        const [clear, apply] = await Promise.all([form.getByRole('link', { name: words.leaveCreditHistory.filters.clear, exact: true }).boundingBox(), form.getByRole('button', { name: words.leaveCreditHistory.filters.apply, exact: true }).boundingBox()]);
        checks[`${name}: filter buttons`] = { clear, apply };
        if (drawn.includes(locale)) {
          if (!isPhone(size)) expect.soft(Math.abs(clear!.y - apply!.y), `${name}: side by side`).toBeLessThanOrEqual(1);
          expect.soft(Math.abs(clear!.height - apply!.height), `${name}: one line each`).toBeLessThanOrEqual(1);
          expect.soft((await fits(p)).main, `${name}: the filters fit`).toBeLessThanOrEqual(1);
        }
      } else expect.soft(await p.locator(LINK).innerText(), name).toBe(words.replacementRequest.unavailable.openSetting);
      if (locale === 'ta' || locale === 'ms') await shot(p, `12-${name}`);
      await p.context().close();
    }
  }
  await preview.stop();
  writeFileSync(join(evidence, '2af612d5-apply-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 1_080_000);
