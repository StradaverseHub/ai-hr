/**
 * Board acb42d8f — LEAVE › HR › LEAVE MANAGEMENT › LEAVE HISTORY RENDERED in a real browser against the real page (Turbopack
 * preview, test database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · At 1920, 1366, 768, 390 and 375 wide the page does not slide sideways and View Details stands inside the list's card.
 *  · The filter HOLDS STILL while it is filled in, applied and reset. An empty result says so and keeps the filter.
 *  · The panel opens and closes by keyboard and gives the focus back; a long reason, long names and long leave types wrap.
 *  · A link to the former Leave Taken tab opens Leave History for its year.
 *  · Both themes; all six languages with no missing words; nothing HR does on it sends anything but a read.
 *  · A manager and an employee get none of it.
 * The leave is of last year and the year before, so every sentence is the same on any day of the year. Only the applications
 * that go through the real services lie ahead, in whichever year that is.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { addLeaveAttachment, decideLeave } from '../core/leave';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { MON, TODAY, addDays, outsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'acb42d8f rendered cleanup failed');
}, 30_000);

const PATH = '/admin/leave-config/leave-management';
const SIZES = { wide: { width: 1920, height: 1080 }, desktop: { width: 1366, height: 768 }, tablet: { width: 768, height: 1024 }, phone: { width: 390, height: 844 }, small: { width: 375, height: 812 } } as const;
type Size = keyof typeof SIZES;
/** This year, last year and the year before. */
const Y = Number(TODAY.slice(0, 4)), L = Y - 1, P = Y - 2;
const LONG_TYPE = 'Extended Compassionate and Family Responsibility Leave', LONG_NAME = 'Muhammad Hafizuddin bin Abdul Rahman';
const REASON = `My cousin's wedding in Kuching. ${'The family travels together and comes back on the last ferry of the week. '.repeat(14)}`.slice(0, 1000);
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
/** The address of the tab. The employee list, which stays open beside it (1e25a432), keeps its own order and search there too. */
const at = (page: Page) => Object.fromEntries([...new URL(page.url()).searchParams.entries()].filter(([key]) => !key.startsWith('picker')));
const dialog = (page: Page) => page.getByRole('dialog');
const links = (page: Page) => page.getByTestId('leave-history-details-link');

/** Where the filter's fields and buttons and the first line under them stand, from the top of what scrolls. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY, form = document.querySelector<HTMLElement>('[data-testid="leave-history-filters"]')!;
  const out: Record<string, string> = {};
  const note = (name: string, el: Element, whole: boolean) => { const r = el.getBoundingClientRect(); out[name] = [r.x, r.y + scrolled, r.width, ...(whole ? [r.height] : [])].map(Math.round).join(' '); };
  form.querySelectorAll<HTMLElement>('select, button, a').forEach((el, i) => note(`${i} ${el.tagName}`, el, true));
  note('filter card', form.closest('[data-ui-card]')!, true);
  note('list card', document.querySelectorAll('[data-testid="leave-history-tab"] > [data-ui-card]')[1]!, false);
  return out;
});
/** How far the page and the list slide sideways, how many View Details links are not whole inside the list's card and the window,
 *  how many of them lie over the words before them, and how many references are broken into two lines. */
const cutOff = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement, table = main.querySelector('[data-testid="leave-history-tab"] table')!;
  const card = table.closest('[data-ui-card]')!.getBoundingClientRect(), all = [...main.querySelectorAll<HTMLElement>('[data-testid="leave-history-details-link"]')];
  const inside = (el: HTMLElement) => { const box = el.getBoundingClientRect(); return box.width > 0 && box.left >= Math.max(0, card.left) && box.right <= Math.min(window.innerWidth, card.right); };
  const covers = (el: HTMLElement) => {
    const cell = el.closest('td')!, words = document.createRange();
    words.selectNodeContents(cell.previousElementSibling!);
    return getComputedStyle(cell).position === 'sticky' && [...words.getClientRects()].some((box) => box.right > cell.getBoundingClientRect().left + 1);
  };
  const twoLines = (el: HTMLElement) => { const words = document.createRange(); words.selectNodeContents(el); return new Set([...words.getClientRects()].map((box) => Math.round(box.top))).size > 1; };
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), list: Math.max(0, table.parentElement!.scrollWidth - table.parentElement!.clientWidth),
    beyond: all.filter((l) => !inside(l)).length, covering: all.filter(covers).length,
    broken: [...main.querySelectorAll<HTMLElement>('[data-testid="leave-history-reference"]')].filter(twoLines).length };
});
const NOTHING = { page: 0, main: 0, list: 0, beyond: 0, covering: 0, broken: 0 };
/** The panel stands in the window, does not slide sideways, and nothing in it is wider than its own place. */
const panelFits = (page: Page) => dialog(page).evaluate((el) => {
  const box = el.getBoundingClientRect();
  return { left: box.left >= 0, right: box.right <= window.innerWidth, sideways: el.scrollWidth <= el.clientWidth,
    cut: [...el.querySelectorAll<HTMLElement>('dd, dt, p, li, h2, h3')].filter((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline').map((part) => part.textContent!.slice(0, 60)) };
});
const FITS = { left: true, right: true, sideways: true, cut: [] };

/** The focused workflow installs the pinned Noto fonts only beside a test it lists for them (test/security-center-sidebar.dom.test.tsx, for one): select this
 *  file together with it, or the widths of Tamil, Thai and Chinese are recorded but not judged (test/helpers/script-fonts.ts). */
it('fits, holds still, reads only, in every language, and is HR\'s alone', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-acb42d8f-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture(), tenantId = f.b.tenantId, annual = f.b.annualLeaveTypeId;
  const hr = await f.hire('Hana First HR', 'hr_admin'), aina = await f.hire('Aina Rahman'), superior = await f.hire(LONG_NAME, 'manager');
  await owner.db.execute(sql`update role_assignment set company_id=${f.b.companyId}::uuid where app_user_id=${hr.ctx.userId}::uuid`);
  await f.line(aina, superior);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, tenantId));
  await owner.db.update(s.employment).set({ employeeCode: 'FIC-0067' }).where(eq(s.employment.id, aina.employmentId));
  const [unpaid, long] = await owner.db.insert(s.leaveType).values([
    { tenantId, code: 'FUL', name: 'Unpaid Leave', paid: false, counting: 'calendar_days', allowNegativeBalance: true },
    { tenantId, code: 'FXL', name: LONG_TYPE, paid: true, counting: 'calendar_days', allowNegativeBalance: true },
  ]).returning({ id: s.leaveType.id });

  // Last year: one application of every kind the list can show, each applied for a day after the one before.
  await owner.db.insert(s.leaveLedger).values({ tenantId, employmentId: aina.employmentId, leaveTypeId: annual, entryType: 'accrual', days: '16', effectiveOn: `${L}-01-01` });
  let made = 0;
  const leave = async (from: string, to: string, days: number, over: Partial<typeof s.leaveRequest.$inferInsert> = {}) => {
    const type = over.leaveTypeId ?? annual, status = over.status ?? 'approved';
    const [row] = await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId: aina.employmentId, leaveTypeId: type, startDate: from, endDate: to, days: String(days), status, decidedAt: new Date(`${L}-01-05T02:00:00Z`),
      createdAt: new Date(Date.UTC(P, 11, 1 + made++, 2)), ...over }).returning({ id: s.leaveRequest.id });
    if (status === 'approved' && type === annual) await owner.db.insert(s.leaveLedger).values({ tenantId, employmentId: aina.employmentId, leaveTypeId: annual, entryType: 'debit', days: String(-days), effectiveOn: from, sourceRequestId: row!.id });
    return row!.id;
  };
  await leave(`${L}-03-12`, `${L}-03-12`, 0.5, { durationType: 'half_day_am' });
  await leave(`${L}-04-09`, `${L}-04-09`, 1, { status: 'rejected' });
  await leave(`${L}-05-18`, `${L}-05-19`, 2, { leaveTypeId: long!.id });
  const emergency = randomUUID(), split = randomUUID(), sentAt = new Date(Date.UTC(P, 11, 10, 2));
  await leave(`${L}-06-08`, `${L}-06-08`, 1, { parentGroupId: emergency, createdAt: sentAt });
  await leave(`${L}-06-09`, `${L}-06-09`, 1, { parentGroupId: emergency, createdAt: sentAt, leaveTypeId: unpaid!.id });
  await owner.db.insert(s.domainEvent).values({ tenantId, aggregateType: 'leave-request', aggregateId: emergency, eventType: 'leave-request.emergency.submitted', actorType: 'user', actorId: aina.ctx.userId!, subjectEmploymentId: aina.employmentId, payload: {}, occurredAt: sentAt });
  await leave(`${L}-07-06`, `${L}-07-07`, 2, { parentGroupId: split, createdAt: new Date(Date.UTC(P, 11, 11, 2)) });
  await leave(`${L}-07-08`, `${L}-07-08`, 1, { parentGroupId: split, createdAt: new Date(Date.UTC(P, 11, 11, 2)), status: 'cancelled' });
  const main = await leave(`${L}-08-10`, `${L}-08-12`, 3, { createdAt: new Date(Date.UTC(P, 11, 12, 2)), reason: 'My cousin\'s wedding in Kuching', employeeRemark: 'Back at work on Thursday', submittedByUserId: aina.ctx.userId! });
  await owner.db.insert(s.leaveApprovalStep).values([[superior, 'direct_manager'], [hr, 'hr_admin']].map(([who, kind], n) => ({ tenantId, leaveRequestId: main, subjectEmploymentId: aina.employmentId, stepIndex: n, approverKind: kind as string,
    status: 'approved' as const, decidedByEmploymentId: (who as Person).employmentId, decidedAt: new Date(Date.UTC(L, 0, 2 + n, 1, 5)) })));
  await owner.db.insert(s.leaveRequestAttachment).values({ tenantId, leaveRequestId: main, employmentId: aina.employmentId, content: Buffer.from('%PDF-1.4 fictional'), fileName: 'wedding-invitation-from-the-family-in-kuching.pdf', mimeType: 'application/pdf', sizeBytes: 18, createdAt: new Date(Date.UTC(P, 11, 12, 2, 1)) });
  await leave(`${L}-12-30`, `${Y}-01-02`, 4, { createdAt: new Date(Date.UTC(P, 11, 13, 2)) });
  // The year before: enough of them for a second page.
  for (let n = 0; n < 28; n++) await leave(addDays(`${P}-03-01`, n), addDays(`${P}-03-01`, n), 1, { status: 'rejected' });
  // Through the real services: refused by the second level, with a reason of 1,000 characters and a document; and one that waits.
  await f.levels(['direct_manager', 'hr_admin']);
  const ahead = MON.slice(0, 4), refused = await f.apply(aina, 0, { reason: REASON });
  await addLeaveAttachment(aina.ctx, { leaveRequestId: refused, fileName: 'invitation.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional') });
  await decideLeave(superior.ctx, { leaveRequestId: refused, decision: 'approved' });
  await decideLeave(f.hr, { leaveRequestId: refused, decision: 'rejected', rejectReason: 'Year-end closing: the whole team is needed for the count. Please choose another week, and speak to me first.' });
  await f.apply(aina, 1);

  const origin = 'http://127.0.0.1:3187';
  preview = new OwnedVisualPreview(origin, join(evidence, 'acb42d8f-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, sent: string[] = [], errors: string[] = [];
  const as = async (who: Person, size: Size, locale = 'en', theme: 'light' | 'dark' = 'light') => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.url().startsWith(origin)) sent.push(`${r.method()} ${new URL(r.url()).pathname}${r.headers()['next-action'] ? ' action' : ''}`); });
    return page;
  };
  const save = () => writeFileSync(join(evidence, 'acb42d8f-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, sent, errors }, null, 2));
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `acb42d8f-${name}.png`) });
  /** The page to its end: `main` scrolls, not the window, so the window is made tall for the picture. */
  const whole = async (page: Page, name: string, height = 1500) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height });
    await page.waitForTimeout(300);
    await shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  };
  const BASE = { emp: aina.employmentId, tab: 'history' };
  const url = (query: Record<string, string>) => `${origin}${PATH}?${new URLSearchParams(query)}`;
  const open = async (page: Page, query: Record<string, string> = {}) => {
    expect((await page.goto(url({ ...BASE, ...query }), { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // While the page streams in, a hidden copy of a part can stand beside the one that is seen.
    await page.getByTestId('leave-history-filters').filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await soon(() => page.getByTestId('leave-history-filters').count()).toBe(1);
    if (query.open) await page.waitForTimeout(500); // the panel's own slide-in
    expect(await page.locator('body').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|admin\.leaveManagement|leaveApplicationStatus\.|\[\[/);
  };
  const year = (page: Page) => page.getByTestId('leave-history-tab').getAttribute('data-year');

  for (const size of Object.keys(SIZES) as Size[]) {
    const page = await as(hr, size);
    await open(page, { year: String(L) });
    await shot(page, `${size}-1-list`);
    await whole(page, `${size}-1-list-whole`);
    checks[`${size} cut off`] = await cutOff(page);
    save();
    // The list may slide inside its card between a phone and a laptop; the page never does, and View Details is always there.
    expect(checks[`${size} cut off`], size).toEqual(size === 'tablet' ? { ...NOTHING, list: expect.any(Number), covering: expect.any(Number) } : NOTHING);
    expect(await page.getByTestId('leave-management-tabs').getByRole('tab').allInnerTexts()).toEqual(['Leave Entitlement', 'Leave History', 'Adjustment History']);
    expect(await page.getByTestId('leave-history-taken').allInnerTexts()).toEqual([`Taken: 2.00 in ${L}`, 'Taken: 3.00', 'Taken: 2.00', 'Taken: 2.00', 'Taken: 2.00', 'Not counted as taken', 'Taken: 0.50']);
    expect(await page.getByTestId('leave-history-tab').locator('[data-status]').evaluateAll((pills) => pills.map((pill) => (pill as HTMLElement).dataset.status))).toEqual(['approved', 'approved', 'partiallyCancelled', 'approved', 'approved', 'rejected', 'approved']);
    expect(await page.getByTestId('leave-history-count').innerText()).toBe('7 applications');

    // Another year and a leave type it has nothing of: the fields keep their places while they are filled in and after Apply.
    const before = await places(page), form = page.getByTestId('leave-history-filters');
    expect(Object.keys(before)).toHaveLength(6);
    const moved = async (when: string) => {
      checks[`${size} moved ${when}`] = Object.entries(await places(page)).filter(([name, place]) => before[name] !== place);
      save();
      expect(checks[`${size} moved ${when}`], `${size}: nothing moves ${when}`).toEqual([]);
    };
    expect(await form.getByLabel('Year').locator('option').allTextContents()).toEqual([...new Set([ahead, String(Y), String(L), String(P)])]);
    await form.getByLabel('Year').selectOption(String(P));
    await form.getByRole('button', { name: /^Leave Type/ }).click();
    const choices = form.getByRole('listbox').getByRole('option');
    await choices.filter({ hasText: LONG_TYPE }).waitFor();
    if (size !== 'wide') await shot(page, `${size}-2-leave-types`);
    await choices.filter({ hasText: LONG_TYPE }).click();
    await moved('while the filter is filled in');
    expect(at(page)).toEqual({ ...BASE, year: String(L) });
    await form.getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => at(page)).toEqual({ ...BASE, year: String(P), type: long!.id });
    await page.getByTestId('leave-history-empty').waitFor();
    expect(await page.getByTestId('leave-history-empty').innerText()).toBe('No leave records found for the selected year and leave type.');
    await moved('when nothing matches');
    await shot(page, `${size}-3-empty`);
    await page.getByTestId('leave-history-reset').click();
    await soon(() => at(page)).toEqual(BASE);
    await soon(() => year(page)).toBe(String(Y));
    expect(await form.getByLabel('Year').inputValue()).toBe(String(Y));
    expect(await form.innerText()).toContain('All Leave Types');

    // More than one page of a year.
    await open(page, { year: String(P) });
    expect([await links(page).count(), await page.getByTestId('leave-history-count').innerText()]).toEqual([25, '28 applications']);
    const pages = page.getByRole('navigation', { name: 'Pages of leave applications' });
    await pages.getByRole('link', { name: 'Next', exact: true }).click();
    await soon(() => links(page).count()).toBe(3);
    expect([at(page).year, (await pages.innerText()).split(/\s+/)]).toEqual([String(P), ['Previous', '2', 'Next']]);
    await pages.getByRole('link', { name: 'Previous', exact: true }).click();
    await soon(() => links(page).count()).toBe(25);

    // The panel, by keyboard, and back.
    await open(page, { year: String(L) });
    const link = links(page).nth(1);
    await link.focus();
    await page.keyboard.press('Enter');
    await dialog(page).getByTestId('leave-history-details').waitFor();
    await page.waitForTimeout(500);
    expect(at(page)).toEqual({ ...BASE, year: String(L), open: main });
    await shot(page, `${size}-4-panel`);
    await whole(page, `${size}-4-panel-whole`, 1700);
    const words = await dialog(page).innerText();
    for (const want of ['Leave Details', 'Aina Rahman · FIC-0067', `10 Aug ${L} to 12 Aug ${L}`, '3.00 days: 10 Aug to 12 Aug', `leave year ${L}, as at 31 Dec ${L}`, 'Available Balance', 'Level 1, Direct Superior: Approved', LONG_NAME, 'Level 2, HR: Approved', 'Hana First HR', 'No remark recorded', 'Back at work on Thursday']) expect(words, want).toContain(want);
    expect(await page.getByTestId('leave-history-balance').locator('[data-kind]').getAttribute('data-kind')).toBe('row');
    expect(await dialog(page).getByRole('button').count(), 'only Close').toBe(1);
    checks[`${size} panel`] = await panelFits(page);
    save();
    expect(checks[`${size} panel`], size).toEqual(FITS);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    await soon(() => at(page)).toEqual({ ...BASE, year: String(L) });
    expect(await links(page).nth(1).evaluate((el) => el === document.activeElement), 'the focus is back on the row').toBe(true);

    // A reason of 1,000 characters, and a remark on the level that refused; its remark link opens the same application.
    await open(page, { year: ahead });
    await page.getByTestId('leave-history-remark-link').click();
    await dialog(page).getByTestId('leave-history-details').waitFor();
    await page.waitForTimeout(500);
    expect(at(page).open).toBe(refused);
    const told = await dialog(page).innerText();
    for (const want of [REASON.trim(), 'Year-end closing: the whole team', 'Level 2, HR: Rejected', 'invitation.pdf', 'Not deducted']) expect(told).toContain(want);
    checks[`${size} long panel`] = await panelFits(page);
    await whole(page, `${size}-5-long-panel`, 2200);
    save();
    expect(checks[`${size} long panel`], size).toEqual(FITS);
    await page.context().close();
  }

  // Links to the former Leave Taken tab open the year they were about, and the right tab.
  const old = await as(hr, 'desktop');
  for (const [query, want] of [[{ tab: 'taken', period: 'custom', from: `${L}-03-01`, to: `${L}-03-31` }, L], [{ tab: 'taken' }, Y], [{ tab: 'history', period: 'lastYear' }, L]] as const) {
    await open(old, query as Record<string, string>);
    checks[`old link ${new URLSearchParams(query as Record<string, string>)}`] = await year(old);
    save();
    expect(await year(old)).toBe(String(want));
    expect(await old.getByRole('tab', { selected: true }).innerText()).toBe('Leave History');
  }
  await old.context().close();

  // Both themes: the last column stands over the others when the list slides, so it has the background of its row, also under the pointer.
  for (const theme of ['light', 'dark'] as const) {
    const page = await as(hr, 'desktop', 'en', theme);
    await open(page, { year: String(L) });
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
    await whole(page, `${theme}-list`);
    await page.locator('[data-testid="leave-history-tab"] tbody tr').first().hover();
    const [head, under, plain] = await page.locator('[data-testid="leave-history-tab"] table tr').evaluateAll((rows) => rows.slice(0, 3).map((row) => [row, row.lastElementChild!].map((el) => {
      for (let node: Element | null = el; node; node = node.parentElement) { const ground = getComputedStyle(node).backgroundColor; if (ground !== 'rgba(0, 0, 0, 0)') return ground; }
      return null;
    })));
    checks[`${theme} grounds`] = { head, under, plain };
    save();
    for (const pair of [head!, under!, plain!]) expect(pair[1], theme).toBe(pair[0]);
    expect(under![0], 'the row under the pointer stands out').not.toBe(plain![0]);
    await open(page, { year: String(L), open: main });
    await whole(page, `${theme}-panel`, 1300);
    await page.context().close();
  }
  checks.sent = sent;
  save();
  // The employee list asks for its people with a POST; it changes nothing.
  expect(sent.filter((r) => r.includes(' action') || (r.includes('/leave') && !r.endsWith('/api/leave/inquiry/employees'))), 'nothing HR did sent anything but a read').toEqual([]);
  expect(errors).toEqual([]);

  for (const locale of locales) for (const size of ['desktop', 'small'] as const) {
    const page = await as(hr, size, locale);
    await open(page, { year: String(L), open: main });
    checks[`${locale} ${size} panel`] = await panelFits(page);
    await whole(page, `${locale}-${size}-panel`, size === 'small' ? 2200 : 1500);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    // Opened by its address, the panel hid the page behind it; closed, it must not leave any of it hidden from a screen reader.
    expect(await page.locator('main').evaluate((el) => el.closest('[aria-hidden="true"]') === null), `${locale} ${size}: the page is back`).toBe(true);
    await whole(page, `${locale}-${size}-list`, size === 'small' ? 2600 : 1200);
    checks[`${locale} ${size} cut off`] = await cutOff(page);
    save();
    await page.context().close();
  }
  const drawn = locales.filter(canDraw);
  checks['languages with a font here'] = drawn;
  save();
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const locale of drawn) for (const size of ['desktop', 'small'] as const) {
    expect(checks[`${locale} ${size} cut off`], `${locale} ${size}`).toEqual(NOTHING);
    expect(checks[`${locale} ${size} panel`], `${locale} ${size}`).toEqual(FITS);
  }

  // HR alone.
  for (const [who, person] of [['employee', aina], ['manager', superior]] as const) {
    const page = await as(person, 'desktop'), address = url({ ...BASE, year: String(L), open: main });
    // What the server itself sends them holds nothing of the page: it is refused before anything is read.
    const reply = await (await page.context().request.get(address, { maxRedirects: 0 })).text();
    for (const part of ['leave-history-tab', 'leave-history-filters', 'leave-history-details', 'leave-history-timeline', 'wedding-invitation', 'Back at work on Thursday']) expect(reply, `${who}: ${part}`).not.toContain(part);
    await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await soon(() => new URL(page.url()).pathname).not.toBe(PATH);
    await page.waitForLoadState('networkidle');
    checks[`${who} is sent to`] = new URL(page.url()).pathname;
    save();
    expect([await page.getByTestId('leave-history-tab').count(), await page.getByTestId('leave-history-details').count()], who).toEqual([0, 0]);
    await page.context().close();
  }
  await preview.stop();
  save();
}, 1_100_000);
