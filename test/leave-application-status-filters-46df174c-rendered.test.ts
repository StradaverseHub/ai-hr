/**
 * Board 46df174c — THE FILTERS OF LEAVE › HR › APPLICATION HISTORY RENDERED in a real browser against the real page (Turbopack
 * preview, test database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · The page opens on Pending with the filters closed; opening and closing them moves the table, once, and nothing else.
 *  · ONE LINE of filters at 1280 beside the wide menu, at 1440 and at 1920, in all six languages and all three looks, empty and
 *    filled in, with no word cut; it wraps on a narrower screen, and nothing slides sideways at 390.
 *  · More Filters opens over the table, whole inside the window, also when the list is empty.
 *  · Choosing, applying, closing, another box, the tick, Clear All, a reload and the companies chosen at the top.
 *  · The keyboard: the button, the fields in order, Escape in More Filters.
 *  · Filtering sends nothing but reads.
 *
 * What is measured is collected and judged at the end, so one run says everything that does not fit. The list, the
 * panel and who may open the page are test/leave-application-status-40efe4ea-rendered.test.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { cancelOwnLeave, decideLeave } from '../core/leave';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { MON, addDays, outsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '46df174c rendered cleanup failed');
}, 30_000);

const PATH = '/leave/application-status';
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
const at = (page: Page) => { const out: Record<string, string | string[]> = {}; const asked = new URL(page.url()).searchParams; for (const key of new Set(asked.keys())) { const all = asked.getAll(key); out[key] = all.length === 1 ? all[0]! : all; } return out; };

/** Everything of the page but the list: where it stands, from the top of what scrolls. And where the table starts. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY;
  const box = (el: Element) => { const r = el.getBoundingClientRect(); return [r.x, r.y + scrolled, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(' '); };
  const out: Record<string, string> = {};
  const head = document.querySelector('[data-testid="application-status-filters"]')!.parentElement!.parentElement!;
  for (const el of [main.querySelector('h1')!, ...main.querySelectorAll('[data-testid^="application-status-total-"]'), head, ...head.querySelectorAll('p, button, a, span[aria-disabled]')])
    out[`${el.tagName} ${(el as HTMLElement).dataset.testid ?? el.textContent?.trim().slice(0, 40)}`] = box(el);
  return { fixed: out, table: Math.round((main.querySelector('table')!.getBoundingClientRect().top + scrolled) * 10) / 10 };
});

/** Gives the page `wants`: how wide the words of an element are when nothing holds them in. */
const measuring = (page: Page) => page.addInitScript(() => {
  (window as unknown as { wants: (el: HTMLElement) => number }).wants = (el) => {
    const twin = el.cloneNode(true) as HTMLElement;
    twin.removeAttribute('id');
    twin.style.cssText = 'position:absolute;visibility:hidden;width:max-content;max-width:none;overflow:visible';
    el.parentElement!.append(twin);
    const needs = twin.getBoundingClientRect().width;
    twin.remove();
    return needs;
  };
});
declare const wants: (el: HTMLElement) => number;
/** The open line of filters: its height, how many lines its fields and buttons stand on, and every word that is cut or box that is
 *  out of the line or over its neighbour. */
const line = (page: Page) => page.evaluate(() => {
  const form = document.querySelector<HTMLElement>('[data-testid="application-status-filter"]')!, grid = form.firstElementChild as HTMLElement, bounds = form.getBoundingClientRect();
  const problems: string[] = [], shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== 'hidden'; };
  const fields = [...grid.children].slice(0, 5), buttons = [...grid.lastElementChild!.querySelectorAll<HTMLElement>('button, a')].filter(shown);
  const items = [...fields, ...buttons];
  const bottoms = new Set(items.map((el) => Math.round(el.getBoundingClientRect().bottom)));
  items.forEach((el, i) => {
    const r = el.getBoundingClientRect(), next = items[i + 1]?.getBoundingClientRect(), name = el.textContent!.trim().slice(0, 30);
    if (r.right > bounds.right + 1 || r.left < bounds.left - 1) problems.push(`${name}: out of the line by ${Math.round(Math.max(r.right - bounds.right, bounds.left - r.left))}`);
    if (next && Math.abs(next.bottom - r.bottom) < 2 && next.left < r.right + 3) problems.push(`${name}: touches the next (${Math.round(next.left - r.right)})`);
  });
  // Every caption, chosen value and date shows all its letters, on one line. The buttons are as wide as their words.
  for (const el of grid.querySelectorAll<HTMLElement>('span:not(:has(*))')) {
    if (!shown(el) || el.closest('[data-testid="application-status-more-panel"], [data-testid="application-status-more-filters"]')) continue;
    const [needs, has] = [wants(el), el.getBoundingClientRect().width];
    if (needs > has + 0.1) problems.push(`${el.textContent}: ${needs.toFixed(1)} in ${has.toFixed(1)}`);
  }
  const search = grid.querySelector<HTMLInputElement>('input[type="search"]')!, style = getComputedStyle(search), pen = document.createElement('canvas').getContext('2d')!;
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const words = pen.measureText(search.placeholder).width, room = search.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (words > room + 0.5) problems.push(`${search.placeholder}: ${Math.round(words)} in ${Math.round(room)}`);
  const heights = [...grid.querySelectorAll<HTMLElement>(':scope > div:first-child > div, button[aria-labelledby], input[type="search"]'), ...buttons].map((el) => Math.round(el.getBoundingClientRect().height));
  return { width: Math.round(bounds.width), height: Math.round(bounds.height), lines: bottoms.size, heights: [...new Set(heights)], problems };
});
/** What slides sideways. */
const sideways = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement, card = document.querySelector<HTMLElement>('[data-testid="application-status-filter-row"]')!.parentElement!;
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), card: Math.max(0, card.scrollWidth - card.clientWidth) };
});
/** The open panel of More Filters: whole inside the window, on top of what is behind it, and no word cut. */
const over = (page: Page) => page.evaluate(() => {
  const panel = document.querySelector<HTMLElement>('[data-testid="application-status-more-panel"]')!, r = panel.getBoundingClientRect(), problems: string[] = [];
  if (r.left < 0 || r.right > window.innerWidth || r.top < 0 || r.bottom > window.innerHeight) problems.push(`outside the window: ${[r.left, r.top, r.right, r.bottom].map(Math.round).join(' ')}`);
  for (const [x, y] of [[r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]] as const)
    if (!panel.contains(document.elementFromPoint(x, y))) problems.push(`covered or cut at ${Math.round(x - r.left)},${Math.round(y - r.top)}`);
  for (const el of panel.querySelectorAll<HTMLElement>('span:not(:has(*))')) {
    const has = el.getBoundingClientRect().width;
    if (has > 1 && wants(el) > has + 0.1) problems.push(`${el.textContent}: ${wants(el).toFixed(1)} in ${has.toFixed(1)}`);
  }
  if (panel.scrollWidth > panel.clientWidth + 1) problems.push('the panel scrolls sideways');
  // A phone may have less room than the panel is tall: it then scrolls inside itself.
  const scrolls = panel.scrollHeight - panel.clientHeight;
  if (scrolls > 1 && (window.innerWidth >= 640 || r.height < 280)) problems.push(`the panel is ${Math.round(r.height)} tall and scrolls by ${scrolls}`);
  return { width: Math.round(r.width), height: Math.round(r.height), scrolls, problems };
});

/** The pinned Noto fonts are installed beside a test the focused workflow lists for them (test/security-center-sidebar.dom.test.tsx, for one): select
 *  this file together with it, or the widths of Tamil, Thai and Chinese are recorded but not judged (test/helpers/script-fonts.ts). */
it('four boxes, and filters that are closed until asked for and stand on one line', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-46df174c-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture(), tenantId = f.b.tenantId;
  await owner.db.insert(s.company).values({ tenantId, legalName: 'Contoh Foods Manufacturing Sdn Bhd' });
  const [medical] = await owner.db.insert(s.leaveType).values([{ code: 'FMED', name: 'Medical Leave' }, { code: 'FCAL', name: 'Prolonged Illness and Hospitalisation Leave' }].map((type) => ({ ...type, tenantId, paid: true }))).returning({ id: s.leaveType.id });
  await owner.db.update(s.department).set({ name: 'Regional Stores and Merchandising' }).where(eq(s.department.id, f.b.deptA));
  // HR of the whole group, of three companies.
  const hr = await f.hire('Hana Group HR', 'hr_admin'), siti = await f.hire('Siti Contoh'), ravi = await f.hire('Ravi Contoh'), mei = await f.hire('Mei Ling Contoh'), dewi = await f.hire('Dewi Example');
  for (const who of [siti, ravi, mei, dewi]) await f.line(who, f.manager);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, tenantId));
  for (const [n, who] of [f.nurul, f.manager, f.daniel, siti, ravi, mei, dewi, hr].entries()) await owner.db.update(s.employment).set({ employeeCode: `FIC-${100 + n}` }).where(eq(s.employment.id, who.employmentId));

  // Pending in the first company: eleven nobody approved and two with one approval of two; one in the second company.
  await f.levels(['direct_manager', 'hr_admin']);
  const yes = (who: Person['ctx'], leaveRequestId: string) => decideLeave(who, { leaveRequestId, decision: 'approved' });
  for (const [who, weeks] of [[f.nurul, 4], [siti, 3], [ravi, 3], [mei, 3]] as const) for (let week = 0; week < weeks; week++) {
    const id = await f.apply(who, week);
    if (week === 1 && who !== mei && who !== f.nurul) await yes(f.manager.ctx, id);
  }
  // Approved: two, one of them waiting to be cancelled. One rejected, one cancelled.
  const given = await f.apply(siti, 3), leaving = await f.apply(ravi, 3), refused = await f.apply(mei, 3), withdrawn = await f.apply(dewi, 0);
  for (const id of [given, leaving]) { await yes(f.manager.ctx, id); await yes(f.hr, id); }
  await f.cancel(ravi, leaving, [addDays(MON, 21)]);
  await decideLeave(f.manager.ctx, { leaveRequestId: refused, decision: 'rejected', rejectReason: 'Stock count that week' });
  await cancelOwnLeave(dewi.ctx, { leaveRequestId: withdrawn });
  await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId: f.daniel.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: MON, endDate: addDays(MON, 1), days: '2', status: 'pending' });

  const origin = 'http://127.0.0.1:3188';
  preview = new OwnedVisualPreview(origin, join(evidence, '46df174c-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, wrong: string[] = [], sent: string[] = [], errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '46df174c-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, wrong, checks, sent, errors }, null, 2));
  const as = async (viewport: { width: number; height: number }, more: { locale?: string; look?: string; companies?: string } = {}) => {
    const context = await browser!.newContext({ viewport });
    const cookie = (name: string, value: string) => ({ name, value, url: origin });
    // The side menu open, as wide as it gets.
    await context.addCookies([cookie('dev_user', hr.ctx.userId!), cookie(LOCALE_COOKIE, more.locale ?? 'en'), cookie(UI_THEME_COOKIE, more.look ?? 'atelier'), cookie('rail_collapsed', '0'),
      ...(more.companies ? [cookie('company_scope', more.companies)] : [])]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch { /* blank page */ } });
    await measuring(page);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.url().startsWith(origin)) sent.push(`${r.method()} ${new URL(r.url()).pathname}${r.headers()['next-action'] ? ' action' : ''}`); });
    return page;
  };
  /** A picture of the page at rest, without the button of the development server. */
  const shot = async (page: Page, name: string) => {
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('nextjs-portal').forEach((el) => { el.style.display = 'none'; }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(evidence, `46df174c-${name}.png`) });
  };
  /** The page is there and its controls listen: a press before that is lost. */
  const ready = async (page: Page) => {
    await page.waitForLoadState('load');
    // A streamed part first lies in a hidden box at the end of the page and is then moved into its place: until then the
    // page can hold the same element twice.
    await soon(() => page.locator('div[hidden][id^="S:"]').count()).toBe(0);
    await page.waitForFunction(() => { const button = document.querySelector('[data-testid="application-status-filters"]'); return !!button && Object.keys(button).some((key) => key.startsWith('__reactFiber')); });
    await page.waitForLoadState('networkidle');
  };
  const open = async (page: Page, query = '') => {
    expect((await page.goto(origin + PATH + query, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await ready(page);
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveApplicationStatus\.|\[\[/);
  };
  const button = (page: Page) => page.getByTestId('application-status-filters');
  const form = (page: Page) => page.getByTestId('application-status-filter');
  const more = (page: Page) => page.getByTestId('application-status-more-filters');
  const panel = (page: Page) => page.getByTestId('application-status-more-panel');
  const total = (page: Page, box: string) => page.getByTestId(`application-status-total-${box}`);
  const rows = (page: Page) => page.getByTestId('application-status-view').count();
  const said = async (page: Page) => (await page.getByRole('button', { name: /^Filters/ }).getAttribute('aria-expanded')) + ' ' + (await button(page).evaluate((el) => [...el.querySelectorAll('span span')].filter((one) => one.getAttribute('aria-hidden') !== 'true').map((one) => one.textContent).join('')));
  /** Ticks these in one of the menus and closes it with Escape. */
  const choose = async (page: Page, menu: string, ...options: string[]) => {
    await form(page).getByRole('button', { name: menu, exact: true }).click();
    for (const option of options) await form(page).getByRole('checkbox', { name: option }).check();
    await page.keyboard.press('Escape');
  };

  // ── 1. Closed, open, closed: the table moves once, and nothing else. ──
  for (const [size, viewport] of [['1440', { width: 1440, height: 900 }], ['1280', { width: 1280, height: 800 }], ['390', { width: 390, height: 844 }]] as const) {
    const page = await as(viewport);
    await open(page);
    expect([await said(page), await form(page).isVisible()]).toEqual(['false Filters', false]);
    for (const [box, n] of [['pending', 14], ['approved', 2], ['rejected', 1], ['cancelled', 1]] as const) expect(await total(page, box).innerText(), box).toMatch(new RegExp(`^${n}\\s`));
    expect(await rows(page)).toBe(14);
    expect(await page.getByTestId('application-status-range').innerText()).toBe('1 to 14 of 14, oldest first');
    await shot(page, `${size}-1-closed`);
    const before = await places(page);
    // The top of the table in every frame while the line opens.
    await page.evaluate(() => {
      const seen: number[] = ((window as unknown as { tops: number[] }).tops = []);
      const table = document.querySelector('main table')!;
      const look = () => { const top = Math.round(table.getBoundingClientRect().top); if (seen.at(-1) !== top) seen.push(top); if (seen.length < 50) requestAnimationFrame(look); };
      look();
    });
    await button(page).click();
    await form(page).waitFor();
    await page.waitForTimeout(600);
    const after = await places(page);
    const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
    checks[`${size} opening`] = { down: after.table - before.table, tops };
    expect(Object.entries(after.fixed).filter(([key, box]) => before.fixed[key] !== box), `${size}: only the table moves`).toEqual([]);
    expect(tops, `${size}: once`).toHaveLength(2);
    await shot(page, `${size}-2-open`);
    // More Filters lies over the table: nothing moves for it.
    await more(page).click();
    await panel(page).waitFor();
    expect(await places(page), `${size}: More Filters moves nothing`).toEqual(after);
    const measured = await over(page);
    checks[`${size} more filters`] = measured;
    wrong.push(...measured.problems.map((problem) => `${size} More Filters: ${problem}`));
    await shot(page, `${size}-3-more-filters`);
    await page.keyboard.press('Escape');
    await panel(page).waitFor({ state: 'detached' });
    await button(page).click();
    await form(page).waitFor({ state: 'hidden' });
    expect(await places(page), `${size}: closed, everything is back`).toEqual(before);
    checks[`${size} sideways`] = await sideways(page);
    expect(checks[`${size} sideways`], size).toEqual({ page: 0, main: 0, card: 0 });
    save();
    await page.context().close();
  }

  // ── 2. Choosing and applying, on a laptop, a wider screen and a phone. ──
  for (const [size, viewport] of [['1280', { width: 1280, height: 800 }], ['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    const page = await as(viewport);
    await open(page);
    await button(page).click();
    const still = await line(page);
    await choose(page, 'Company', 'Contoh Retail Sdn Bhd', 'Contoh Logistics Sdn Bhd');
    await choose(page, 'Leave Type', 'Annual Leave');
    await form(page).getByRole('searchbox').fill('contoh');
    await more(page).click();
    await panel(page).getByRole('button', { name: 'Current approver', exact: true }).click();
    const offered = panel(page).getByRole('listbox').getByRole('option');
    await offered.filter({ hasText: 'Marcus Manager' }).waitFor();
    await shot(page, `${size}-4-approvers`);
    await offered.filter({ hasText: 'Marcus Manager' }).click();
    // The fields hold still while they are filled in.
    const filled = await line(page);
    expect([filled.width, filled.height, filled.lines], `${size}: filling in moves nothing`).toEqual([still.width, still.height, still.lines]);
    // Typed and not applied: it survives closing and another box, and the list and the number do not change for it.
    expect([await said(page), await rows(page)]).toEqual(['true Filters', 14]);
    await button(page).click();
    await total(page, 'approved').click();
    await soon(() => at(page)).toEqual({ status: 'approved' });
    await total(page, 'pending').click();
    await soon(() => at(page)).toEqual({});
    await button(page).click();
    expect(await form(page).getByRole('searchbox').inputValue()).toBe('contoh');
    await form(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => at(page)).toEqual({ q: 'contoh', company: [f.b.companyId, f.secondCompanyId], type: f.b.annualLeaveTypeId, approver: f.manager.employmentId });
    // Siti, Ravi and Mei Ling, each with three; Marcus has approved two of them already.
    await soon(() => rows(page)).toBe(7);
    expect(await said(page), 'open after Apply, and it counts them').toBe('true Filters (4)');
    expect(await form(page).getByRole('button', { name: 'Company', exact: true }).textContent()).toBe('2 chosen');
    await shot(page, `${size}-5-applied`);
    // "2 chosen" and "Annual Leave" show whole.
    wrong.push(...(await line(page)).problems.map((problem) => `${size} applied: ${problem}`));
    await button(page).click();
    expect([await said(page), await rows(page)]).toEqual(['false Filters (4)', 7]);
    await shot(page, `${size}-6-applied-closed`);
    // Another box keeps the filters. Marcus is asked for one cancellation.
    await total(page, 'approved').click();
    await soon(() => at(page)).toMatchObject({ status: 'approved', q: 'contoh', approver: f.manager.employmentId });
    await soon(() => rows(page)).toBe(1);
    expect(await page.locator('main table').innerText()).toContain('Cancellation waiting');
    expect(await said(page)).toBe('false Filters (4)');
    // Opened again by its address, the page has the filters and the number, and the line is closed.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    expect([await said(page), await form(page).isVisible(), await rows(page)]).toEqual(['false Filters (4)', false, 1]);
    // Clear All is the opening view.
    await button(page).click();
    await form(page).getByRole('link', { name: 'Clear All', exact: true }).click();
    await soon(() => at(page)).toEqual({});
    await soon(() => rows(page)).toBe(14);
    expect(await said(page)).toBe('true Filters');
    // The tick opens Approved; Pending lets go of it, so it never opens empty.
    await more(page).click();
    await panel(page).getByRole('checkbox').check();
    await form(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => at(page)).toEqual({ status: 'approved', cancelling: '1' });
    await soon(() => rows(page)).toBe(1);
    expect([await said(page), await total(page, 'approved').getAttribute('aria-current')]).toEqual(['true Filters (1)', 'true']);
    await shot(page, `${size}-7-waiting-to-be-cancelled`);
    await total(page, 'pending').click();
    await soon(() => at(page)).toEqual({});
    await soon(() => rows(page)).toBe(14);
    expect(await said(page)).toBe('true Filters');
    save();
    await page.context().close();
  }

  // ── 3. By keyboard alone. ──
  {
    const page = await as({ width: 1280, height: 800 });
    await open(page);
    const holds = () => page.evaluate(() => { const el = document.activeElement as HTMLElement; return el.getAttribute('aria-label') ?? (el.getAttribute('aria-labelledby') ? document.getElementById(el.getAttribute('aria-labelledby')!)!.textContent : el.closest('label')?.querySelector('span')?.textContent ?? el.textContent!.trim()); });
    await button(page).focus();
    await page.keyboard.press('Enter');
    await form(page).waitFor();
    const passed: string[] = [];
    for (let i = 0; i < 40 && passed.at(-1) !== 'Clear All'; i++) { await page.keyboard.press('Tab'); const name = (await holds())!; if (passed.at(-1) !== name) passed.push(name); }
    checks['tab order'] = passed;
    // Export (0c66303a) stands on the line of Filters, and the fields open under that line.
    expect(passed).toEqual(['Export', 'Leave Date, from', 'Leave Date, to', 'Company', 'Department', 'Leave Type', 'Employee', 'More Filters', 'Apply', 'Clear All']);
    await more(page).focus();
    await page.keyboard.press('Space');
    await panel(page).waitFor();
    await page.keyboard.press('Tab');
    expect(await holds()).toBe('Applied from');
    await page.keyboard.press('Escape');
    await panel(page).waitFor({ state: 'detached' });
    expect(await more(page).evaluate((el) => el === document.activeElement), 'the focus is back on More Filters').toBe(true);
    // Enter in Employee applies.
    const employee = form(page).getByRole('searchbox', { name: 'Employee', exact: true });
    expect([await employee.getAttribute('placeholder'), await employee.getAttribute('title')], 'the line has room for the first, and the second says the rest').toEqual(['Name or ID', 'Name, ID or reference']);
    await employee.focus();
    await page.keyboard.type('FIC-103');
    await page.keyboard.press('Enter');
    await soon(() => at(page)).toEqual({ q: 'FIC-103' });
    await soon(() => rows(page)).toBe(3);
    // An empty list has no table under the line: More Filters is whole all the same.
    await open(page, '?q=nobody&appliedFrom=2026-01-01&appliedTo=2026-01-31');
    expect([await rows(page), await said(page)]).toEqual([0, 'false Filters (2)']);
    await button(page).click();
    await more(page).click();
    await panel(page).waitFor();
    const empty = await over(page);
    checks['more filters over an empty list'] = empty;
    wrong.push(...empty.problems.map((problem) => `empty list, More Filters: ${problem}`));
    await shot(page, '1280-8-empty-list');
    await page.context().close();
  }

  // ── 4. The companies chosen at the top narrow the list, and the head of the list names them. ──
  {
    const page = await as({ width: 1280, height: 800 }, { companies: f.secondCompanyId });
    await open(page);
    expect([await rows(page), await page.getByTestId('application-status-range').innerText(), await said(page)]).toEqual([1, '1 to 1 of 1, oldest first · Contoh Logistics Sdn Bhd', 'false Filters']);
    await shot(page, '1280-9-company-chosen-at-the-top');
    // One of the others is refused, not read.
    await page.goto(`${origin}${PATH}?company=${f.secondCompanyId}&company=${f.b.companyId}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('alert').filter({ hasText: /\S/ }).first().waitFor();
    expect(await page.getByTestId('application-status-totals').count()).toBe(0);
    await page.context().close();
  }
  save();

  // ── 5. One line, in every language and look. Each page is measured empty and filled in with the longest a field can hold. ──
  const full = `?from=2026-11-28&to=2027-12-30&company=${f.b.companyId}&company=${f.secondCompanyId}&department=${f.b.deptA}&department=${f.secondDepartmentId}&type=${f.b.annualLeaveTypeId}&type=${medical!.id}&appliedFrom=2026-11-28&cancelling=1&q=FIC-103`;
  const judged = (locale: string, where: string, problems: string[]) => { if (canDraw(locale)) wrong.push(...problems.map((problem) => `${where}: ${problem}`)); };
  for (const look of UI_THEMES) for (const locale of locales) {
    const page = await as({ width: 1280, height: 800 }, { locale, look });
    for (const [state, query] of [['empty', ''], ['full', full]] as const) {
      await open(page, query);
      await button(page).click();
      await form(page).waitFor();
      for (const width of [1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(250);
        const measured = await line(page), slides = await sideways(page), where = `${look} ${locale} ${width} ${state}`;
        checks[where] = measured;
        judged(locale, where, [...measured.problems, ...(measured.lines === 1 ? [] : [`${measured.lines} lines`]), ...(measured.heights.length === 1 ? [] : [`heights ${measured.heights.join(', ')}`]),
          ...(measured.height <= 66 ? [] : [`${measured.height} high`]), ...Object.entries(slides).filter(([, by]) => by > 0).map(([what, by]) => `${what} slides by ${by}`)]);
        if (look === 'atelier' && width === 1280) await shot(page, `line-${locale}-${state}`);
        if (look !== 'atelier' && locale === 'en' && width === 1280) await shot(page, `line-${look}-${state}`);
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(250);
      if (state === 'empty') {
        await more(page).click();
        await panel(page).waitFor();
        const measured = await over(page), where = `${look} ${locale} 1280 More Filters`;
        checks[where] = measured;
        judged(locale, where, measured.problems);
        if (look === 'atelier') await shot(page, `more-${locale}`);
        await page.keyboard.press('Escape');
      }
    }
    if (look === 'atelier' && locale === 'ta') {
      await open(page, `?q=contoh&company=${f.b.companyId}&company=${f.secondCompanyId}&type=${f.b.annualLeaveTypeId}&appliedFrom=2026-01-01`);
      await button(page).click();
      await form(page).waitFor();
      await shot(page, 'in-use-ta-1280');
    }
    save();
    // Narrower screens: the fields go under each other and nothing slides sideways.
    if (look === 'atelier') for (const width of [1024, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(250);
      const measured = await line(page), slides = await sideways(page), where = `${locale} ${width}`;
      checks[where] = { ...measured, slides };
      judged(locale, where, [...measured.problems, ...Object.entries(slides).filter(([, by]) => by > 0).map(([what, by]) => `${what} slides by ${by}`)]);
      if (width !== 768) await shot(page, `line-${locale}-${width}`);
      if (width === 390) {
        await more(page).scrollIntoViewIfNeeded();
        await more(page).click();
        await panel(page).waitFor();
        await page.waitForTimeout(250);
        const opened = await over(page);
        checks[`${where} More Filters`] = opened;
        judged(locale, `${where} More Filters`, opened.problems);
        await shot(page, `more-${locale}-390`);
      }
      save();
    }
    await page.context().close();
  }
  checks['languages with a font here'] = locales.filter(canDraw);
  save();
  expect(checks['languages with a font here']).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  expect(wrong).toEqual([]);
  expect(sent.filter((r) => r.includes(' action') || r.includes('/leave')), 'nothing HR did sent anything but a read').toEqual([]);
  expect(errors).toEqual([]);
  await preview.stop();
}, 1_000_000);
