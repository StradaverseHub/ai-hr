/**
 * Board ff39792c — LEAVE › LEAVE CALENDAR RENDERED in a real browser against the real page (Turbopack preview, test database, fictional
 * people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · An employee, a manager and HR each get their own calendar, at 1280, 768 and 375 wide, in English and Tamil: the month, the List, the day
 *    panel and the details panel. Nothing slides sideways, and all six languages fit.
 *  · NOTHING MOVES while the period, the view or the leave type changes: every control is measured on every frame.
 *  · The panels work by keyboard, take the focus and give it back to what opened them.
 *  · The text of every colour HR can choose has a contrast of 4.5:1 and its marks 3:1, light and dark.
 *  · Nothing anybody does on it sends anything but a read, and the reason of a leave is not in what the server sends.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { LEAVE_COLOR_TOKENS } from '../lib/leave-visual';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { leaveTypeOf, storeLeave } from './helpers/leave-calendar-fixture';
import { outsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'ff39792c rendered cleanup failed');
}, 30_000);

const PATH = '/leave/calendar', JANUARY = 'date=2027-01-01', LIST = 'view=list&from=2027-01-01&to=2027-01-31';
const SIZES = { desktop: { width: 1280, height: 900 }, tablet: { width: 768, height: 1024 }, phone: { width: 375, height: 812 } } as const;
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
const jan = (day: number) => `2027-01-${String(day).padStart(2, '0')}`;

/** Measures every control of the page on every frame until `stop`, and says which of them were ever anywhere else. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { calendarWatch?: { stop: boolean; seen: Record<string, string[]> } };
  const state = (w.calendarWatch = { stop: false, seen: {} as Record<string, string[]> });
  const step = () => {
    const main = document.querySelector('main')!;
    document.querySelectorAll<HTMLElement>('h1, h2#leave-calendar-period, [data-testid="leave-calendar-region"], [data-testid="leave-calendar-filter"] > *, [data-testid^="leave-calendar-view-"], [data-testid="leave-calendar-previous"], [data-testid="leave-calendar-today"], [data-testid="leave-calendar-next"], [data-testid="leave-calendar-from"], [data-testid="leave-calendar-to"]').forEach((el, i) => {
      const r = el.getBoundingClientRect(), name = el.dataset.testid ?? `${el.tagName} ${i}`;
      // The region is as tall as what it shows; where it starts and how wide it is stay.
      const at = [r.x, r.y + main.scrollTop + window.scrollY, r.width, ...(name === 'leave-calendar-region' ? [] : [r.height])].map(Math.round).join(' ');
      const seen = (state.seen[name] ??= []);
      if (!seen.includes(at)) seen.push(at);
    });
    if (!state.stop) requestAnimationFrame(step);
  };
  step();
});
const moved = (page: Page) => page.evaluate(() => {
  const state = (window as unknown as { calendarWatch: { stop: boolean; seen: Record<string, string[]> } }).calendarWatch;
  state.stop = true;
  return { watched: Object.keys(state.seen).length, moved: Object.entries(state.seen).filter(([, places]) => places.length > 1) };
});
/** How far the page slides sideways, and which bars reach out of the month. */
const cutOff = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement, table = main.querySelector('[data-testid="leave-calendar-month"]')?.getBoundingClientRect();
  const beyond = [...main.querySelectorAll<HTMLElement>('[data-testid="leave-calendar-month"] button')].filter((b) => { const r = b.getBoundingClientRect(); return !table || r.width < 8 || r.left < table.left - 1 || r.right > table.right + 1 || r.bottom > table.bottom + 1; });
  // Two entries of one day never lie over each other.
  const boxes = [...main.querySelectorAll<HTMLElement>('[data-testid="leave-calendar-month"] button')].map((b) => b.getBoundingClientRect());
  const over = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((c) => a.left < c.right - 1 && c.left < a.right - 1 && a.top < c.bottom - 1 && c.top < a.bottom - 1)).length;
  // The period takes two lines at most, the ones that are kept for it.
  const period = Math.max(0, Math.round(main.querySelector('#leave-calendar-period')!.getBoundingClientRect().height) - 48);
  // The name of each day of the week is there in full.
  const heads = [...main.querySelectorAll<HTMLElement>('[data-testid="leave-calendar-month"] th[scope="col"]')].filter((th) => th.scrollWidth > th.clientWidth).length;
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), beyond: beyond.length, over, heads, period };
});
const FITS = { page: 0, main: 0, beyond: 0, over: 0, heads: 0, period: 0 };
/** The view on the screen is marked by its ground, the others are not, and all are as tall as each other. The app has looks of its own for links, so this is measured. */
const viewSwitch = (page: Page) => page.locator('[data-testid^="leave-calendar-view-"]').evaluateAll((els) => {
  const ground = (el: Element) => getComputedStyle(el).backgroundColor, chosen = els.filter((el) => el.getAttribute('aria-current') === 'true'), others = els.filter((el) => !chosen.includes(el));
  return { chosen: chosen.map((el) => (el as HTMLElement).dataset.testid!.replace('leave-calendar-view-', '')), marked: others.every((el) => ground(el) !== ground(chosen[0]!)), alike: new Set(others.map(ground)).size === 1, heights: new Set(els.map((el) => Math.round(el.getBoundingClientRect().height))).size };
});
/** How far the panel reaches out of the window, and how far it slides sideways. */
const panelCutOff = (page: Page) => page.getByRole('dialog').evaluate((el) => {
  const box = el.getBoundingClientRect();
  return { left: Math.max(0, Math.round(-box.left)), right: Math.max(0, Math.round(box.right - window.innerWidth)), sideways: Math.max(0, el.scrollWidth - el.clientWidth) };
});
const PANEL_FITS = { left: 0, right: 0, sideways: 0 };

/** The contrast of the words of an element, and of a filled mark, against what is really behind them. */
const contrasts = (page: Page, selector: string, kind: 'text' | 'fill') => page.locator(selector).evaluateAll((els, what) => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const paint = (colours: string[]) => {
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, 1, 1);
    for (const c of colours) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); }
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  return els.map((el) => {
    const behind: string[] = [];
    for (let at: Element | null = what === 'text' ? el : el.parentElement; at; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
    const ground = paint(behind), front = paint([...behind, what === 'text' ? getComputedStyle(el).color : getComputedStyle(el).backgroundColor]);
    return Math.round(((Math.max(ground, front) + 0.05) / (Math.min(ground, front) + 0.05)) * 100) / 100;
  });
}, kind);

/** The focused workflow installs the pinned Noto fonts only beside a test it lists for them (test/security-center-sidebar.dom.test.tsx, for one): select this
 *  file together with it, or Tamil, Thai and Chinese are measured as empty boxes. */
it('fits, holds still, reads only, and shows each person their own calendar', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-ff39792c-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture(), b = f.b;
  const hr = await f.hire('Hana First HR', 'hr_admin');
  await owner.db.execute(sql`update role_assignment set company_id=${b.companyId}::uuid where app_user_id=${hr.ctx.userId}::uuid`);
  await owner.db.update(s.leaveType).set({ code: 'AL', color: 'blue' }).where(eq(s.leaveType.id, b.annualLeaveTypeId));
  const medical = await leaveTypeOf(b, 'ML', 'Medical Leave', 'red'), unpaid = await leaveTypeOf(b, 'UL', 'Unpaid Leave', 'grey'), compassionate = await leaveTypeOf(b, 'CL', 'Compassionate Leave', 'purple');
  await owner.db.update(s.department).set({ name: 'Regional Stores and Merchandising' }).where(eq(s.department.id, b.deptA));

  // Nurul reports to Marcus (the fixture); Aisyah and Muhammad do too, and Priya reports to Aisyah.
  const aisyah = await f.hire('Aisyah Contoh', 'manager'), long = await f.hire('Muhammad Hafizuddin bin Abdul Rahman'), priya = await f.hire('Priya Contoh');
  await f.line(aisyah, f.manager); await f.line(long, f.manager); await f.line(priya, aisyah);
  const [storekeeper] = await owner.db.insert(s.position).values({ tenantId: b.tenantId, companyId: b.companyId, title: 'Storekeeper' }).returning({ id: s.position.id });
  await owner.db.update(s.assignment).set({ positionId: storekeeper!.id }).where(eq(s.assignment.employmentId, long.employmentId));
  const crowd: Person[] = [];
  for (const name of ['Badrul', 'Chong Wei', 'Devi', 'Farid', 'Gomathi', 'Hafiz', 'Irene', 'Jamal']) crowd.push(await f.hire(`${name} Contoh`));
  for (const [n, who] of [f.nurul, f.manager, aisyah, long, priya, ...crowd].entries()) await owner.db.update(s.employment).set({ employeeCode: `CH-0${100 + n}` }).where(eq(s.employment.id, who.employmentId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, b.tenantId));

  await storeLeave(b, f.nurul, jan(11), jan(14));
  const half = await storeLeave(b, f.nurul, jan(20), jan(20), { durationType: 'half_day_pm', days: '0.5', leaveTypeId: medical });
  await storeLeave(b, f.nurul, jan(28), '2027-02-02', { halfDayEdge: 'both', days: '3' });
  await storeLeave(b, f.nurul, jan(6), jan(6), { durationType: 'hourly', days: '0.25', hours: '2' });
  await storeLeave(b, aisyah, jan(11), jan(13));
  const waiting = await storeLeave(b, long, jan(11), jan(22), { leaveTypeId: medical, days: '10' });
  await owner.db.insert(s.leaveCancellationRequest).values({ tenantId: b.tenantId, leaveRequestId: waiting, employmentId: long.employmentId, cancelDates: [jan(22)], requestedDays: '1', reason: 'A private change of plan', status: 'pending' });
  await storeLeave(b, priya, jan(11), jan(11), { durationType: 'half_day_am', days: '0.5', leaveTypeId: compassionate });
  for (const [i, who] of crowd.entries()) {
    await storeLeave(b, who, jan(11), jan(11 + (i % 3)), { leaveTypeId: [b.annualLeaveTypeId, medical, unpaid][i % 3]! });
    if (i % 2 === 0) await storeLeave(b, who, jan(18 + i), jan(18 + i), { leaveTypeId: unpaid });
  }
  // March: one leave of every colour HR can choose, and one of a type without a colour, each on a day of its own.
  const looks = [...LEAVE_COLOR_TOKENS, null];
  for (const [i, color] of looks.entries()) await storeLeave(b, crowd[i % crowd.length]!, `2027-03-${String(8 + i).padStart(2, '0')}`, undefined, { leaveTypeId: await leaveTypeOf(b, `C${i}`, `Colour ${color ?? 'none'}`, color) });

  const origin = 'http://127.0.0.1:3187';
  preview = new OwnedVisualPreview(origin, join(evidence, 'ff39792c-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, sent: string[] = [], errors: string[] = [];
  const save = () => writeFileSync(join(evidence, 'ff39792c-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, sent, errors }, null, 2));
  const as = async (who: Person, viewport: { width: number; height: number }, locale = 'en', theme: 'light' | 'dark' = 'light') => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.url().startsWith(origin)) sent.push(`${r.method()} ${new URL(r.url()).pathname}${r.headers()['next-action'] ? ' action' : ''}`); });
    return page;
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `ff39792c-${name}.png`) });
  /** The page to its end: `main` scrolls, not the window, so the window is made tall for the picture. */
  const whole = async (page: Page, name: string) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 1500 });
    await page.waitForTimeout(250);
    await shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
  };
  const settled = async (page: Page) => { await page.waitForLoadState('networkidle'); await soon(() => page.getByTestId('leave-calendar-region').getAttribute('aria-busy')).toBeNull(); };
  const open = async (page: Page, query: string) => {
    expect((await page.goto(`${origin}${PATH}?${query}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // While the page streams in, a hidden copy of a part can stand beside the one that is seen; once it has settled there is one.
    await page.getByTestId('leave-calendar-controls').filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await soon(() => page.getByTestId('leave-calendar-controls').count()).toBe(1);
    await settled(page);
    expect(await page.locator('body').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveCalendar\.|\[\[/);
  };
  const at = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
  const dialog = (page: Page) => page.getByRole('dialog');
  const names = (page: Page) => page.locator('[data-testid="leave-calendar-region"] [data-leave-request]').evaluateAll((els) => [...new Set(els.map((el) => (el as HTMLElement).dataset.person))].length);

  // Each person's own calendar, in pictures.
  const PEOPLE = [['hr', hr, 12], ['manager', f.manager, 4], ['employee', f.nurul, 1]] as const;
  for (const [role, who, people] of PEOPLE) for (const [size, viewport] of Object.entries(SIZES)) for (const locale of ['en', 'ta']) {
    const page = await as(who, viewport, locale), name = `${role}-${size}-${locale}`;
    await open(page, JANUARY);
    await whole(page, `${name}-1-month`);
    checks[`${name} month`] = await cutOff(page);
    expect(await viewSwitch(page), `${name}: Month is marked`).toEqual({ chosen: ['month'], marked: true, alike: true, heights: 1 });
    const more = page.locator('[data-more-day="2027-01-11"]');
    expect(await more.count(), `${name}: "+X more" on the crowded day`).toBe(role === 'employee' ? 0 : 1);
    if (role !== 'employee') expect(await more.evaluate((el) => getComputedStyle(el).textDecorationLine), `${name}: "+X more" looks like something to press`).toBe('underline');
    await open(page, LIST);
    expect(await names(page), `${name}: whose leave is listed`).toBe(people);
    await whole(page, `${name}-2-list`);
    checks[`${name} list`] = await cutOff(page);
    expect(await viewSwitch(page), `${name}: List is marked`).toEqual({ chosen: ['list'], marked: true, alike: true, heights: 1 });
    await open(page, `${JANUARY}&day=${jan(11)}`);
    await dialog(page).waitFor();
    await page.waitForTimeout(500); // its own slide-in
    await shot(page, `${name}-3-day-panel`);
    expect(Number(await page.getByTestId('leave-calendar-day').getAttribute('data-total')), `${name}: the day`).toBe({ hr: 12, manager: 4, employee: 1 }[role]);
    await open(page, `${JANUARY}&leave=${role === 'employee' ? half : waiting}`);
    await dialog(page).waitFor();
    await page.waitForTimeout(500);
    await shot(page, `${name}-4-details`);
    const words = await dialog(page).innerText();
    if (role !== 'employee') {
      for (const want of ['Muhammad Hafizuddin bin Abdul Rahman', 'CH-0103', 'Storekeeper', '11-Jan-2027', '22-Jan-2027']) expect(words, name).toContain(want);
      expect(await page.getByTestId('leave-calendar-cancelling').count(), `${name}: a request to cancel waits`).toBe(1);
    }
    expect(words).not.toMatch(/private/i);
    checks[`${name} panel`] = await panelCutOff(page);
    save();
    await page.context().close();
  }
  // A width is judged only in a language this machine has letters for (test/helpers/script-fonts.ts); the pictures are of all of them.
  const drawn = locales.filter(canDraw);
  checks['languages with a font here'] = drawn;
  save();
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const [role] of PEOPLE) for (const size of Object.keys(SIZES)) for (const locale of ['en', 'ta'].filter((l) => (drawn as readonly string[]).includes(l))) {
    for (const view of ['month', 'list']) expect(checks[`${role}-${size}-${locale} ${view}`], `${role} ${size} ${locale} ${view}`).toMatchObject(FITS);
    expect(checks[`${role}-${size}-${locale} panel`], `${role} ${size} ${locale} panel`).toEqual(PANEL_FITS);
  }

  // Nothing moves, and the panels by keyboard.
  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport);
    await open(page, JANUARY);
    const month = () => page.getByTestId('leave-calendar-month').evaluate((el) => Math.round(el.getBoundingClientRect().height));
    const height = await month();
    await watch(page);
    // January has five weeks, February four and May six.
    for (const want of ['February 2027', 'March 2027', 'April 2027', 'May 2027']) {
      await page.getByTestId('leave-calendar-next').click();
      await soon(() => page.locator('#leave-calendar-period').innerText()).toBe(want);
      await settled(page);
      expect(await month(), `${size}: ${want} is as tall as January`).toBe(height);
    }
    await page.getByTestId('leave-calendar-previous').click();
    await soon(() => at(page).date).toBe('2027-04-01');
    await page.getByTestId('leave-calendar-view-list').click();
    await soon(() => at(page)).toEqual({ view: 'list', date: '2027-04-01' });
    await page.getByTestId('leave-calendar-empty').waitFor();
    for (const want of ['2027-03-01', '2027-02-01', '2027-01-01']) { await page.getByTestId('leave-calendar-previous').click(); await soon(() => at(page).date).toBe(want); }
    await page.getByTestId('leave-calendar-list').waitFor();
    await page.getByTestId('leave-calendar-filter').getByRole('button', { name: /^Leave type/ }).click();
    await page.getByTestId('leave-calendar-filter').getByRole('option', { name: 'Medical Leave' }).click();
    await soon(() => at(page).type).toBe(medical);
    await settled(page);
    await page.getByTestId('leave-calendar-view-month').click();
    await soon(() => at(page)).toEqual({ date: '2027-01-01', type: medical });
    await settled(page);
    checks[`${size} moved`] = await moved(page);
    save();
    expect(checks[`${size} moved`], `${size}: nothing moves`).toEqual({ watched: 11, moved: [] });

    // From and To open the List of those dates.
    await open(page, JANUARY);
    await page.getByLabel(/^From/).fill(jan(11));
    await soon(() => at(page)).toEqual({ view: 'list', from: jan(11), to: jan(31) });
    await settled(page);
    expect(await page.locator('#leave-calendar-period').innerText()).toBe('11 to 31 January 2027');
    await open(page, JANUARY);

    // "+X more", a person of that day, back, and close: the focus goes in and comes back.
    const more = page.locator('[data-more-day="2027-01-11"]');
    expect(await more.getAttribute('aria-label')).toBe('9 more people on leave on Mon, 11-Jan-2027. Show everyone.');
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('leave-calendar-day').waitFor();
    expect(at(page)).toEqual({ date: '2027-01-01', day: jan(11) });
    expect(await dialog(page).evaluate((el) => el.contains(document.activeElement)), 'the focus is in the panel').toBe(true);
    expect(await dialog(page).innerText()).toContain('12 people on leave');
    await dialog(page).getByRole('button', { name: /^Priya Contoh/ }).click();
    await page.getByTestId('leave-calendar-details').waitFor();
    await page.getByRole('button', { name: 'Back to Mon, 11-Jan-2027' }).click();
    await page.getByTestId('leave-calendar-day').waitFor();
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    await soon(() => at(page)).toEqual({ date: '2027-01-01' });
    expect(await more.evaluate((el) => el === document.activeElement), `${size}: the focus is back on "+X more"`).toBe(true);
    // Tab goes on by date: from the 11th to an entry that starts later.
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => (document.activeElement?.closest('[data-day]') as HTMLElement | null)?.dataset.day ?? '')).toMatch(/^2027-01-1[2-9]|^2027-01-2/);
    const entry = page.locator(`[data-leave-request="${half}"]`);
    await entry.focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('leave-calendar-details').waitFor();
    expect(await dialog(page).innerText()).toMatch(/Nurul Aina[\s\S]*Medical Leave[\s\S]*20-Jan-2027[\s\S]*Half day \(PM\)[\s\S]*Approved[\s\S]*View only/);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    expect(await entry.evaluate((el) => el === document.activeElement), `${size}: the focus is back on the entry`).toBe(true);
    await page.context().close();
  }

  // Every colour, light and dark.
  for (const theme of ['light', 'dark'] as const) {
    const page = await as(hr, SIZES.desktop, 'en', theme);
    await open(page, 'date=2027-03-01');
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
    await whole(page, `colours-${theme}`);
    const bars = await contrasts(page, '[data-testid="leave-calendar-month"] [data-leave-request]', 'text');
    const chips = await contrasts(page, '[data-testid="leave-calendar-month"] [data-leave-request] span', 'text');
    const more = await contrasts(page, '[data-testid="leave-calendar-key"] li, [data-testid="leave-calendar-key"] span:not([data-color]), [data-testid="leave-calendar-month"] th', 'text');
    const marks = await contrasts(page, '[data-testid="leave-calendar-key"] [data-color]', 'fill');
    checks[`contrast ${theme}`] = { bars, chips, more, marks };
    save();
    expect([bars.length, marks.length]).toEqual([looks.length, looks.length + 4]);
    expect(Math.min(...bars, ...chips, ...more), `${theme}: words`).toBeGreaterThanOrEqual(4.5);
    expect(Math.min(...marks), `${theme}: marks`).toBeGreaterThanOrEqual(3);
    await page.context().close();
  }

  // The other languages.
  for (const locale of locales.filter((l) => l !== 'en' && l !== 'ta')) for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport, locale);
    await open(page, JANUARY);
    await whole(page, `${locale}-${size}-month`);
    checks[`${locale} ${size} month`] = await cutOff(page);
    await open(page, `${LIST}&leave=${waiting}`);
    await page.waitForTimeout(500);
    await shot(page, `${locale}-${size}-list-details`);
    checks[`${locale} ${size} list`] = await cutOff(page);
    checks[`${locale} ${size} panel`] = await panelCutOff(page);
    save();
    await page.context().close();
  }
  for (const locale of drawn.filter((l) => l !== 'en' && l !== 'ta')) for (const size of Object.keys(SIZES)) {
    for (const view of ['month', 'list']) expect(checks[`${locale} ${size} ${view}`], `${locale} ${size} ${view}`).toMatchObject(FITS);
    expect(checks[`${locale} ${size} panel`], `${locale} ${size} panel`).toEqual(PANEL_FITS);
  }

  // What the server itself sends an employee for another person's leave holds nothing of it, and nobody is sent a reason.
  const employee = await as(f.nurul, SIZES.desktop), body = async (page: Page, query: string) => (await page.context().request.get(`${origin}${PATH}?${query}`)).text();
  const other = await body(employee, `${JANUARY}&day=${jan(11)}&leave=${waiting}`);
  expect(other).toContain('This leave is not available to you');
  // (The menu of the app has a row "My private cases", so it is the stored reasons that are looked for.)
  expect(other).not.toMatch(/CH-0103|Storekeeper|private (reason|change)/i);
  await employee.context().close();
  const own = await as(hr, SIZES.desktop);
  expect(await body(own, `${JANUARY}&day=${jan(11)}&leave=${waiting}`)).not.toMatch(/private (reason|change)/i);
  await own.context().close();
  checks.sent = sent;
  save();
  expect(sent.filter((r) => r.includes(' action') || r.includes('/leave')), 'nothing on it sends anything but a read').toEqual([]);
  expect(errors).toEqual([]);
  await preview.stop();
  save();
}, 1_100_000);
