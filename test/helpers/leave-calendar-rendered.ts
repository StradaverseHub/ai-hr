/** Board ff39792c — what the two rendered tests of Leave > Leave Calendar share: the fictional people and their leave, the preview and its pages, and
 * the measurements (what moved, what is cut off, contrast). */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { expect } from 'vitest';
import * as s from '../../db/schema';
import { LOCALE_COOKIE } from '../../i18n/config';
import { closeAll, migrateTestDb, owner, resetDb } from '../harness';
import { leaveTypeOf, storeLeave } from './leave-calendar-fixture';
import { outsideApproverFixture, type Person } from './outside-approver-fixture';
import { OwnedVisualPreview } from './owned-visual-preview';

export const PATH = '/leave/calendar', JANUARY = 'date=2027-01-01', LIST = 'view=list&from=2027-01-01&to=2027-01-31';
export const SIZES = { desktop: { width: 1280, height: 900 }, tablet: { width: 768, height: 1024 }, phone: { width: 375, height: 812 } } as const;
export const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
export const jan = (day: number) => `2027-01-${String(day).padStart(2, '0')}`;

/** Measures every control of the page on every frame until `stop`, and says which of them were ever anywhere else. */
export const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { calendarWatch?: { stop: boolean; seen: Record<string, string[]> } };
  const state = (w.calendarWatch = { stop: false, seen: {} as Record<string, string[]> });
  const step = () => {
    const main = document.querySelector('main')!;
    document.querySelectorAll<HTMLElement>('h1, h2#leave-calendar-period, [data-testid="leave-calendar-region"], [data-testid="leave-calendar-filter"] > *, [data-testid^="leave-calendar-view-"], [data-testid="leave-calendar-previous"], [data-testid="leave-calendar-today"], [data-testid="leave-calendar-next"], [data-testid="leave-calendar-from"], [data-testid="leave-calendar-to"], [data-testid="leave-calendar-everyone"], [data-testid="leave-calendar-chosen"]').forEach((el, i) => {
      const r = el.getBoundingClientRect(), test = el.dataset.testid, name = test === 'leave-calendar-everyone' || test === 'leave-calendar-chosen' ? 'who is chosen' : (test ?? `${el.tagName} ${i}`);
      // The region is as tall as what it shows; where it starts and how wide it is stay.
      const at = [r.x, r.y + main.scrollTop + window.scrollY, r.width, ...(name === 'leave-calendar-region' ? [] : [r.height])].map(Math.round).join(' ');
      const seen = (state.seen[name] ??= []);
      if (!seen.includes(at)) seen.push(at);
    });
    if (!state.stop) requestAnimationFrame(step);
  };
  step();
});
export const moved = (page: Page) => page.evaluate(() => {
  const state = (window as unknown as { calendarWatch: { stop: boolean; seen: Record<string, string[]> } }).calendarWatch;
  state.stop = true;
  return { watched: Object.keys(state.seen).length, moved: Object.entries(state.seen).filter(([, places]) => places.length > 1) };
});
/** How far the page slides sideways, and which bars reach out of the month. */
export const cutOff = (page: Page) => page.evaluate(() => {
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
export const FITS = { page: 0, main: 0, beyond: 0, over: 0, heads: 0, period: 0 };
/** The view on the screen is marked by its ground, the others are not, and all are as tall as each other. The app has looks of its own for links, so this is measured. */
export const viewSwitch = (page: Page) => page.locator('[data-testid^="leave-calendar-view-"]').evaluateAll((els) => {
  const ground = (el: Element) => getComputedStyle(el).backgroundColor, chosen = els.filter((el) => el.getAttribute('aria-current') === 'true'), others = els.filter((el) => !chosen.includes(el));
  return { chosen: chosen.map((el) => (el as HTMLElement).dataset.testid!.replace('leave-calendar-view-', '')), marked: others.every((el) => ground(el) !== ground(chosen[0]!)), alike: new Set(others.map(ground)).size === 1, heights: new Set(els.map((el) => Math.round(el.getBoundingClientRect().height))).size };
});
/** How far the panel reaches out of the window, and how far it slides sideways. */
export const panelCutOff = (page: Page) => page.getByRole('dialog').evaluate((el) => {
  const box = el.getBoundingClientRect();
  return { left: Math.max(0, Math.round(-box.left)), right: Math.max(0, Math.round(box.right - window.innerWidth)), sideways: Math.max(0, el.scrollWidth - el.clientWidth) };
});
export const PANEL_FITS = { left: 0, right: 0, sideways: 0 };

/** The contrast of the words of an element, and of a filled mark, against what is really behind them. */
export const contrasts = (page: Page, selector: string, kind: 'text' | 'fill') => page.locator(selector).evaluateAll((els, what) => {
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

/** Leave of January and February 2027 for thirteen people of one company: Nurul, Aisyah and Muhammad report to Marcus, Priya to Aisyah, the rest to nobody. */
export async function calendarStory() {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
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
  for (const [i, who] of crowd.entries()) await owner.db.update(s.employment).set({ orgTeam: i < 3 ? 'Day Shift' : 'Night Shift' }).where(eq(s.employment.id, who.employmentId));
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
  return { f, b, hr, aisyah, long, priya, crowd, medical, unpaid, compassionate, half, waiting };
}

/** The real page in a real browser: `as` signs somebody in, `open` loads an address of the calendar and waits for it. */
export class RenderedCalendar {
  static readonly origin = 'http://127.0.0.1:3187';
  readonly evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-ff39792c-evidence');
  readonly checks: Record<string, unknown> = {};
  readonly sent: string[] = [];
  readonly errors: string[] = [];
  private preview?: OwnedVisualPreview;
  private browser?: Browser;
  constructor(private readonly name: string) {}

  async start(signal: AbortSignal) {
    mkdirSync(this.evidence, { recursive: true });
    this.preview = new OwnedVisualPreview(RenderedCalendar.origin, join(this.evidence, `${this.name}-preview.log`), signal, this.evidence);
    this.browser = await chromium.launch({ channel: 'chrome', headless: true });
    await this.preview.start();
  }
  async stop() { await this.preview?.stop(); this.save(); }
  async close() {
    const results = await Promise.allSettled([this.browser?.close(), this.preview?.close()]);
    await closeAll();
    const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
    if (failures.length) throw new AggregateError(failures, `${this.name} rendered cleanup failed`);
  }
  save() { writeFileSync(join(this.evidence, `${this.name}-rendered-results.json`), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks: this.checks, sent: this.sent, errors: this.errors }, null, 2)); }

  async as(who: Person, viewport: { width: number; height: number }, locale = 'en', theme: 'light' | 'dark' = 'light', /** The name of a phone's browser, for a real one: it also says that it is a phone. */ phone?: string): Promise<Page> {
    const context = await this.browser!.newContext({ viewport, ...(phone ? { userAgent: phone, isMobile: true, hasTouch: true } : {}) });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: RenderedCalendar.origin }, { name: LOCALE_COOKIE, value: locale, url: RenderedCalendar.origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    page.on('pageerror', (e) => this.errors.push(String(e).slice(0, 400)));
    page.on('request', (r) => { if (r.method() !== 'GET' && r.method() !== 'HEAD' && r.url().startsWith(RenderedCalendar.origin)) this.sent.push(`${r.method()} ${new URL(r.url()).pathname}${r.headers()['next-action'] ? ' action' : ''}`); });
    return page;
  }
  shot(page: Page, name: string) { return page.screenshot({ path: join(this.evidence, `ff39792c-${name}.png`) }); }
  /** The page to its end: `main` scrolls, not the window, so the window is made tall for the picture. */
  async whole(page: Page, name: string) {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 1500 });
    await page.waitForTimeout(250);
    await this.shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
  }
  async settled(page: Page) { await page.waitForLoadState('networkidle'); await soon(() => page.getByTestId('leave-calendar-region').getAttribute('aria-busy')).toBeNull(); }
  async open(page: Page, query: string) {
    expect((await page.goto(`${RenderedCalendar.origin}${PATH}${query ? `?${query}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // While the page streams in, a hidden copy of a part can stand beside the one that is seen; once it has settled there is one.
    await page.getByTestId('leave-calendar-controls').filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await soon(() => page.getByTestId('leave-calendar-controls').count()).toBe(1);
    await this.settled(page);
    expect(await page.locator('body').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveCalendar\.|\[\[/);
  }
  /** Nothing anybody did sent an action or a change; the employee search is the one request that is not a GET. */
  readOnly() {
    this.checks.sent = this.sent;
    this.save();
    expect(this.sent.filter((r) => r.includes(' action') || (r.includes('/leave') && r !== 'POST /api/leave/calendar/people')), 'nothing on it sends anything but a read').toEqual([]);
    expect(this.errors).toEqual([]);
  }
}
export const at = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
export const dialog = (page: Page) => page.getByRole('dialog');
/** How many people the calendar shows. */
export const names = (page: Page) => page.locator('[data-testid="leave-calendar-region"] [data-leave-request]').evaluateAll((els) => [...new Set(els.map((el) => (el as HTMLElement).dataset.person))].length);
