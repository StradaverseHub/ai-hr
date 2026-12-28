/**
 * Board 40efe4ea — LEAVE › HR › APPLICATION STATUS RENDERED in a real browser against the real page (Turbopack preview, test
 * database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · At 1440, 1280 and 375 wide nothing is cut off in any of the six languages: the page and the list do not slide sideways, and
 *    View Details stands inside the list's card without scrolling. It stays there when a word needs more room than there is.
 *  · A superior above the first level is named by level, also one who works in another company.
 *  · The filter HOLDS STILL while a company is chosen, while the approvers' names arrive and while another total is opened.
 *  · A total, an approver, the pages and the panel each work, and the panel gives the focus back to its row.
 *  · Nothing HR does on it sends anything but a read.
 *  · All six languages fit, with no missing words.
 *  · An employee, a manager and a payroll partner do not get the page or the approvers' names.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { decideLeave } from '../core/leave';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { canDraw } from './helpers/script-fonts';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { MON, addDays, outsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '40efe4ea rendered cleanup failed');
}, 30_000);

const PATH = '/leave/application-status';
const SIZES = { wide: { width: 1440, height: 900 }, desktop: { width: 1280, height: 800 }, phone: { width: 375, height: 812 } } as const;
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });

/** Where each field, button and total of the page stands, from the top of what scrolls. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY;
  const out: Record<string, string> = {};
  document.querySelectorAll<HTMLElement>('[data-testid^="application-status-total-"], [data-testid="application-status-filter"] :is(input:not([type="hidden"]), select, button, a)').forEach((el, i) => {
    if (el.closest('[role="listbox"]')?.parentElement?.contains(el) || el.getAttribute('role') === 'combobox') return;
    const r = el.getBoundingClientRect();
    out[el.dataset.testid ?? el.getAttribute('name') ?? el.getAttribute('aria-label') ?? el.textContent ?? String(i)] = [r.x, r.y + scrolled, r.width, r.height].map(Math.round).join(' ');
  });
  return out;
});
/** What is cut off: how far the page and the list slide sideways, how many View Details links are not whole inside the list's card and the
 *  window, and how many of them lie over the words of the status before them. */
const cutOff = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement, table = main.querySelector('table');
  const links = [...main.querySelectorAll<HTMLElement>('[data-testid="application-status-view"]')];
  const cards = [...main.querySelectorAll<HTMLElement>('[data-testid^="application-status-total-"]')];
  const card = table?.closest('[data-ui-card]')?.getBoundingClientRect();
  const inside = (el: HTMLElement) => { const box = el.getBoundingClientRect(); return !!card && box.width > 0 && box.left >= Math.max(0, card.left) && box.right <= Math.min(window.innerWidth, card.right); };
  const covers = (el: HTMLElement) => {
    const cell = el.closest('td')!, before = cell.previousElementSibling!, words = document.createRange();
    words.selectNodeContents(before);
    return getComputedStyle(cell).position === 'sticky' && [...words.getClientRects()].some((box) => box.right > cell.getBoundingClientRect().left + 1);
  };
  return { cards: Math.max(0, ...cards.map((c) => c.scrollWidth - c.clientWidth)), page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), list: table ? Math.max(0, table.parentElement!.scrollWidth - table.parentElement!.clientWidth) : 0,
    beyond: links.filter((l) => !inside(l)).length, covering: links.filter(covers).length };
});
const NOTHING = { cards: 0, page: 0, main: 0, list: 0, beyond: 0, covering: 0 };

/** The focused workflow installs the pinned Noto fonts only beside a test it lists for them (test/security-center-sidebar.dom.test.tsx, for one): select this
 *  file together with it, or the widths of Tamil, Thai and Chinese are recorded but not judged (test/helpers/script-fonts.ts). */
it('fits, holds still, reads only, in every language, and is HR\'s alone', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-40efe4ea-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  const hr = await f.hire('Hana First HR', 'hr_admin'), partner = await f.hire('Priya Payroll', 'hr_admin');
  await owner.db.execute(sql`update role_assignment set company_id=${f.b.companyId}::uuid where app_user_id in (${hr.ctx.userId}::uuid,${partner.ctx.userId}::uuid)`);
  await owner.db.execute(sql`update role_assignment set role='payroll_partner' where app_user_id=${partner.ctx.userId}::uuid`);
  const long = await f.hire('Muhammad Hafizuddin bin Abdul Rahman'), farah = await f.hire('Farah Contoh'), jason = await f.hire('Jason Contoh');
  // Two more people above Marcus; the third above the employee works only in the other company.
  const siti = await f.hire('Siti Second', 'manager'), third = await f.hire('Tengku Third', 'employee', 'second');
  await f.line(long, f.manager); await f.line(f.manager, siti); await f.line(siti, third);
  await owner.db.update(s.department).set({ name: 'Regional Stores and Merchandising' }).where(eq(s.department.id, f.b.deptA));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, f.b.tenantId));
  for (const [n, who] of [f.nurul, f.manager, f.daniel, long, farah, jason, siti, third].entries()) await owner.db.update(s.employment).set({ employeeCode: `FIC-${100 + n}` }).where(eq(s.employment.id, who.employmentId));

  await f.levels(['direct_manager', 'hr_admin']);
  const first = await f.apply(long, 0), second = await f.apply(long, 1), given = await f.apply(long, 2);
  for (const id of [second, given]) await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
  await decideLeave(f.hr, { leaveRequestId: given, decision: 'approved' });
  await f.cancel(long, given, [addDays(MON, 14)]);
  await f.levels([{ ...f.named(farah), alternates: [f.named(jason)] }]);
  await f.apply(f.nurul, 0);
  await f.levels([f.named(f.daniel)]);
  await f.apply(f.nurul, 1);
  await f.levels(['third_level_manager']);
  const above = await f.apply(f.nurul, 2);
  // Enough of them for a second page.
  await owner.db.insert(s.leaveRequest).values(Array.from({ length: 24 }, (_, i) => ({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId,
    startDate: addDays(MON, 60 + i), endDate: addDays(MON, 60 + i), days: '1', status: 'pending' as const, createdAt: new Date(Date.now() + (i + 1) * 1000) })));

  const origin = 'http://127.0.0.1:3187';
  preview = new OwnedVisualPreview(origin, join(evidence, '40efe4ea-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, sent: string[] = [], errors: string[] = [];
  const as = async (who: Person, viewport: { width: number; height: number }, locale = 'en') => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.url().startsWith(origin)) sent.push(`${r.method()} ${new URL(r.url()).pathname}${r.headers()['next-action'] ? ' action' : ''}`); });
    return page;
  };
  const save = () => writeFileSync(join(evidence, '40efe4ea-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, sent, errors }, null, 2));
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `40efe4ea-${name}.png`) });
  /** The page to its end: `main` scrolls, not the window, so the window is made tall for the picture. */
  const whole = async (page: Page, name: string) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 2600 });
    await page.waitForTimeout(300);
    await shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  };
  const open = async (page: Page, query = '') => {
    expect((await page.goto(origin + PATH + query, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.getByTestId('application-status-filter').waitFor();
    await page.waitForLoadState('networkidle');
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveApplicationStatus\.|\[\[/);
  };
  const total = (page: Page, card: string) => page.getByTestId(`application-status-total-${card}`);
  const at = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());

  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport);
    await open(page);
    await shot(page, `${size}-1-opening`);
    await whole(page, `${size}-1-opening-whole`);
    checks[`${size} cut off`] = await cutOff(page);
    save();
    expect(checks[`${size} cut off`], size).toEqual(NOTHING);
    for (const [card, n] of [['waiting', 30], ['not_started', 28], ['in_progress', 1], ['cancellation', 1]] as const) expect(await total(page, card).innerText(), card).toMatch(new RegExp(`^${n}\\s`));
    expect(await page.getByTestId('application-status-view').count()).toBe(25);
    expect(await page.getByTestId('application-status-range').innerText()).toBe('1 to 25 of 30, oldest application first');

    // A company, the approvers' names, one of them: the fields keep their places.
    const before = await places(page);
    expect(Object.keys(before).length).toBeGreaterThan(13);
    const form = page.getByTestId('application-status-filter');
    // The open list's own choices: the preview's header has a list of every login.
    const choices = form.getByRole('listbox').getByRole('option');
    await form.getByRole('button', { name: 'Company', exact: true }).click();
    await choices.filter({ hasText: 'Contoh Retail Sdn Bhd' }).click();
    await form.getByRole('button', { name: 'Current approver', exact: true }).click();
    await choices.filter({ hasText: 'Jason Contoh' }).waitFor();
    await shot(page, `${size}-2-approvers`);
    const offered = await choices.allInnerTexts();
    expect(offered.map((o) => o.split('\n')[0])).toEqual(expect.arrayContaining(['HR', 'Payroll', 'Daniel Lim', 'Farah Contoh', 'Jason Contoh', 'Marcus Manager', 'Tengku Third']));
    await choices.filter({ hasText: 'Jason Contoh' }).click();
    checks[`${size} moved while choosing`] = Object.entries(await places(page)).filter(([k, v]) => before[k] !== v);
    save();
    expect(checks[`${size} moved while choosing`], `${size}: nothing moves while the filter is filled in`).toEqual([]);
    await form.getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => at(page)).toEqual({ company: f.b.companyId, approver: jason.employmentId });
    await soon(() => page.getByTestId('application-status-view').count()).toBe(1);
    expect(await page.locator('main').innerText()).toContain('Farah Contoh or Jason Contoh');
    await page.getByRole('link', { name: 'Clear', exact: true }).click();
    await soon(() => at(page)).toEqual({});
    await soon(() => page.getByTestId('application-status-view').count()).toBe(25);
    await page.waitForLoadState('networkidle');

    // Another total: the list changes, and what is above it does not move.
    await total(page, 'in_progress').click();
    await soon(() => at(page)).toEqual({ status: 'in_progress' });
    await soon(() => page.getByTestId('application-status-view').count()).toBe(1);
    await page.waitForLoadState('networkidle');
    checks[`${size} moved by a total`] = Object.entries(await places(page)).filter(([k, v]) => before[k] !== v);
    save();
    expect(checks[`${size} moved by a total`], `${size}: another total moves nothing above the list`).toEqual([]);
    expect(await page.locator('main').innerText()).toMatch(/1 of 2 approved/);

    // The panel, by keyboard, and back.
    const link = page.getByTestId('application-status-view');
    await link.focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog').getByTestId('application-status-details');
    await details.waitFor();
    await page.waitForTimeout(500); // its own slide-in
    await shot(page, `${size}-3-panel`);
    expect(at(page)).toEqual({ status: 'in_progress', request: second });
    const words = await page.getByRole('dialog').innerText();
    for (const want of ['Muhammad Hafizuddin bin Abdul Rahman', 'FIC-103', 'Submitted', 'Direct Superior: Marcus Manager', 'HR: Any HR administrator', 'Waiting for approval, since today', 'View only.']) expect(words).toContain(want);
    expect(words).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
    expect(await page.getByRole('dialog').getByRole('button').count(), 'only Close').toBe(1);
    expect(await page.getByRole('dialog').evaluate((el) => ({ left: el.getBoundingClientRect().left >= 0, right: el.getBoundingClientRect().right <= window.innerWidth, sideways: el.scrollWidth <= el.clientWidth }))).toEqual({ left: true, right: true, sideways: true });
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await soon(() => at(page)).toEqual({ status: 'in_progress' });
    expect(await link.evaluate((el) => el === document.activeElement), 'the focus is back on the row').toBe(true);

    // The pages.
    await total(page, 'waiting').click();
    await soon(() => at(page)).toEqual({});
    await soon(() => page.getByTestId('application-status-view').count()).toBe(25);
    await page.getByRole('link', { name: 'Next', exact: true }).first().click();
    await soon(() => page.getByTestId('application-status-range').innerText()).toBe('26 to 30 of 30, oldest application first');
    await page.getByRole('link', { name: 'Previous', exact: true }).first().click();
    await soon(() => page.getByTestId('application-status-range').innerText()).toBe('1 to 25 of 30, oldest application first');
    // The third person above the employee, who works only in the other company: the row, the filter and the panel name them.
    await open(page, `?approver=${third.employmentId}&request=${above}`);
    expect(await page.getByTestId('application-status-view').count()).toBe(1);
    expect(await page.getByRole('dialog').innerText()).toContain('Third-Level Direct Superior: Tengku Third');
    await page.waitForTimeout(500);
    await shot(page, `${size}-6-third-level-panel`);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    expect(await page.locator('main').innerText()).toMatch(/Tengku Third\s+Third-Level Direct Superior/);
    await open(page, `?request=${given}`);
    expect(await page.getByTestId('application-status-cancellation').innerText()).toContain('The wedding moved');
    await page.waitForTimeout(500);
    await shot(page, `${size}-4-cancellation-panel`);
    await page.context().close();
  }
  // Chosen dates show whole, and the fields stand as in the approved picture: two rows of four on a laptop.
  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport);
    await open(page, '?appliedFrom=2026-11-28&appliedTo=2027-12-30&from=2026-11-28&to=2027-12-30');
    checks[`${size} dates`] = await page.locator('[data-testid="application-status-filter"] [data-date-display]').evaluateAll((els) => els.map((el) => [el.textContent, el.scrollWidth <= el.clientWidth]));
    checks[`${size} rows of fields`] = await page.getByTestId('application-status-filter').evaluate((el) => new Set([...el.querySelectorAll(':scope > div:first-of-type > *')].map((f) => Math.round(f.getBoundingClientRect().top))).size);
    await shot(page, `${size}-5-dates`);
    save();
    expect(checks[`${size} dates`], size).toEqual([['28-Nov-2026', true], ['30-Dec-2027', true], ['28-Nov-2026', true], ['30-Dec-2027', true]]);
    expect(checks[`${size} rows of fields`], size).toBe(size === 'phone' ? 8 : 2);
    await page.context().close();
  }
  // The approved pictures are light: the page and an open panel, for whoever compares them.
  for (const [size, viewport] of [['desktop', SIZES.desktop], ['phone', SIZES.phone]] as const) for (const locale of ['en', 'ta']) {
    const page = await as(hr, viewport, locale);
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    await open(page);
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark')), 'light').toBe(false);
    await whole(page, `light-${locale}-${size}-list`);
    if (size === 'desktop') {
      // The last column stands over the others when the list slides, so it has the background of its row, also under the pointer.
      await page.locator('main tbody tr').first().hover();
      const [head, under, plain] = await page.locator('main table tr').evaluateAll((rows) => rows.slice(0, 3).map((row) => [row, row.lastElementChild!].map((el) => {
        for (let at: Element | null = el; at; at = at.parentElement) { const ground = getComputedStyle(at).backgroundColor; if (ground !== 'rgba(0, 0, 0, 0)') return ground; }
        return null;
      })));
      checks[`${locale} grounds`] = { head, under, plain };
      save();
      for (const pair of [head!, under!, plain!]) expect(pair[1], locale).toBe(pair[0]);
      expect(under![0], 'the row under the pointer stands out').not.toBe(plain![0]);
      // Two status screens in one menu: the person's own applications under Mine, HR's list under HR after Leave Management.
      const { nav } = locale === 'ta' ? ta : en;
      await page.getByRole('button', { name: nav.moduleLeave, exact: true }).first().click();
      const menu = page.locator('[id^="nav-flyout-"],[id^="atelier-flyout-"]').filter({ visible: true }).first();
      await menu.waitFor();
      await page.waitForTimeout(400);
      await shot(page, `light-${locale}-menu`);
      const lines = (await menu.innerText()).split('\n').map((line) => line.trim().toLowerCase()).filter(Boolean);
      const places = [nav.sectionMine, nav.leaveApprovalStatus, nav.sectionHR, nav.leaveManagement, nav.leaveApplicationStatus].map((label) => lines.indexOf(label.toLowerCase()));
      expect(places.every((at, i) => at >= 0 && (i === 0 || at > places[i - 1]!)), `${locale}: ${lines.join(' | ')}`).toBe(true);
      expect(places[4], `${locale}: directly after Leave Management`).toBe(places[3]! + 1);
      expect(await menu.locator('a[href^="/leave/ap"]').evaluateAll((links) => links.map((a) => a.getAttribute('href')))).toEqual(['/leave/approval-status', '/leave/application-status']);
      await page.keyboard.press('Escape');
    }
    await open(page, `?request=${second}`);
    await page.waitForTimeout(500);
    await shot(page, `light-${locale}-${size}-panel`);
    await page.context().close();
  }
  checks.sent = sent;
  save();
  expect(sent.filter((r) => r.includes(' action') || r.includes('/leave')), 'nothing HR did sent anything but a read').toEqual([]);
  expect(errors).toEqual([]);

  for (const locale of locales) for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport, locale);
    await open(page, `?request=${second}`);
    expect(await page.getByRole('dialog').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveApplicationStatus\.|\[\[/);
    await page.waitForTimeout(500);
    await shot(page, `${locale}-${size}-panel`);
    // Every date of the panel stands on one line, whatever the words around it need.
    expect(await page.getByTestId('application-status-details').evaluate((el) => {
      const broken: string[] = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) for (const found of node.textContent!.matchAll(/\d{2}-[A-Z][a-z]{2}-\d{4}/g)) {
        const range = document.createRange();
        range.setStart(node, found.index); range.setEnd(node, found.index + found[0].length);
        if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) broken.push(found[0]);
      }
      return broken;
    }), `${locale} ${size}: dates in one piece`).toEqual([]);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    // Opened by its address, the panel hid the page behind it; closed, it must not leave any of it hidden from a screen reader.
    expect(await page.locator('main').evaluate((el) => el.closest('[aria-hidden="true"]') === null), `${locale} ${size}: the page is back`).toBe(true);
    await whole(page, `${locale}-${size}`);
    checks[`${locale} ${size} cut off`] = await cutOff(page);
    save();
    await page.context().close();
  }
  const drawn = locales.filter(canDraw);
  checks['languages with a font here'] = drawn;
  save();
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const locale of drawn) for (const size of Object.keys(SIZES)) expect(checks[`${locale} ${size} cut off`], `${locale} ${size}`).toEqual(NOTHING);

  // A word longer than the list has room for: the list may slide, and View Details is there all the same.
  await owner.db.update(s.department).set({ name: 'InternationalisationTelecommunicationsMerchandising' }).where(eq(s.department.id, f.b.deptA));
  for (const locale of locales) for (const size of ['desktop', 'phone'] as const) {
    const page = await as(hr, SIZES[size], locale);
    await open(page);
    checks[`${locale} ${size} with a long word`] = await cutOff(page);
    if (locale === 'ta') await shot(page, `${locale}-${size}-long-word`);
    save();
    await page.context().close();
  }
  for (const locale of drawn) {
    expect(checks[`${locale} desktop with a long word`], locale).toMatchObject({ cards: 0, page: 0, main: 0, beyond: 0 });
    expect(checks[`${locale} phone with a long word`], locale).toEqual(NOTHING);
  }
  expect((checks['ta desktop with a long word'] as { list: number }).list, 'the word is too long for the list').toBeGreaterThan(0);

  // HR alone.
  const names = `${origin}/api/leave/application-status/approvers`;
  const own = await as(hr, SIZES.desktop);
  const allowed = await own.context().request.get(names);
  expect([allowed.status(), ((await allowed.json()) as { people: unknown[] }).people.length]).toEqual([200, 5]);
  await own.context().close();
  for (const [who, person] of [['employee', f.nurul], ['manager', f.manager], ['payroll partner', partner]] as const) {
    const page = await as(person, SIZES.desktop);
    // What the server itself sends them holds nothing of the page: it is refused before anything is read.
    const reply = await (await page.context().request.get(`${origin}${PATH}?status=all&request=${first}`, { maxRedirects: 0 })).text();
    // The Employee ID and the reason stand for the application: the preview's own "DEV AS" list names every login to everybody.
    // The manager's own shell may show their own team, so for them it is the page's parts alone.
    for (const secret of ['application-status-filter', 'application-status-total', 'application-status-details', ...(who === 'manager' ? [] : ['FIC-103', 'wedding'])]) expect(reply, `${who}: ${secret}`).not.toContain(secret);
    await page.goto(`${origin}${PATH}?status=all&request=${first}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await soon(() => new URL(page.url()).pathname).not.toBe(PATH);
    await page.waitForLoadState('networkidle');
    checks[`${who} is sent to`] = new URL(page.url()).pathname;
    save();
    expect(await page.getByTestId('application-status-filter').count(), who).toBe(0);
    expect(await page.getByTestId('application-status-details').count(), who).toBe(0);
    expect(new URL(page.url()).pathname, who).not.toBe(PATH);
    const asked = await page.context().request.get(names);
    expect([asked.status(), await asked.text()], who).toEqual([403, '{"error":"forbidden"}']);
    await page.context().close();
  }
  await preview.stop();
  save();
}, 1_100_000);
