/**
 * c507f512 Stage 2 — Edit & Resubmit in a real browser, against the real pages (preview server, test database, fictional
 * people): it opens from the panel filled in and HOLDS STILL. The browser itself records, frame by frame, where every
 * field and button stands and what it holds, from before the form opens; the test fails when anything moves or changes by
 * itself, at desktop, tablet and phone width. Then the same while the person changes the duration, the dates and the
 * document, and while a refusal shows. Keyboard: Escape gives the focus back to the button. Finally one resubmission is sent
 * and read back in the panel and on the approver's page. Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 * The server reads the real clock, so the dates used are today and up to three days before it, inside this leave year.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { decideLeave, requestLeave } from '../core/leave';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { requestRefOf } from '../lib/leave-credit-history';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, outsideApproverFixture, TODAY, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'c507f512 rendered cleanup failed');
}, 30_000);

const REASON = 'Year-end stock count. Please choose other dates.';
const SIZES = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 390, height: 844 } } as const;
type Seen = Record<string, string[]>;

/** From now on, on every frame: each field and button of the form, where it stands in the form's scrolled content, its size
 *  and its value. A new line is kept only when something differs from the frame before. */
const record = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { seen: Record<string, string[]>; stop: boolean };
  w.seen = {};
  w.stop = false;
  const tick = () => {
    if (w.stop) return;
    const form = document.querySelector('[data-testid="resubmit-form"]'), body = document.querySelector('[data-testid="resubmit-body"]');
    if (form && body) {
      const parts = [...form.querySelectorAll<HTMLInputElement>('select, input:not([type="hidden"]):not([type="file"]):not([data-testid="leave-type-field"] input), textarea'),
        ...form.querySelectorAll<HTMLElement>('[data-testid="leave-type-field"], [data-testid="resubmit-from"], [data-testid="resubmit-figures"], [data-testid="resubmit-document"], [data-half-day-end], [data-testid="resubmit-foot"] button')];
      parts.forEach((el, i) => {
        const r = el.getBoundingClientRect(), inBody = body.contains(el);
        const key = el.getAttribute('name') ?? el.getAttribute('data-testid') ?? (el.getAttribute('data-half-day-end') ? `half ${el.getAttribute('data-half-day-end')}` : el.tagName === 'BUTTON' ? (el.getAttribute('type') === 'submit' ? 'send' : 'cancel') : `other ${i}`);
        // A pressed button is drawn slightly smaller for a moment (every button here is); its place is measured without that.
        const at = el.tagName === 'BUTTON' ? [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight] : [r.x, r.y + (inBody ? body.scrollTop : 0), r.width, r.height].map(Math.round);
        const now = [...at, 'value' in el && el.tagName !== 'BUTTON' ? (el as HTMLInputElement).value : ''].join(' ');
        const lines = (w.seen[key] ??= []);
        if (lines.at(-1) !== now) lines.push(now);
      });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const recorded = (page: Page) => page.evaluate(() => { const w = window as unknown as { seen: Record<string, string[]>; stop: boolean }; w.stop = true; return w.seen; }) as Promise<Seen>;
/** The recording without the values: only where things stood. */
const places = (seen: Seen) => Object.fromEntries(Object.entries(seen).map(([key, lines]) => [key, [...new Set(lines.map((l) => l.split(' ').slice(0, 4).join(' ')))]]));
const moved = (seen: Record<string, string[]>) => Object.entries(seen).filter(([, lines]) => lines.length !== 1);

it('opens filled in and holds still at every width, keeps still while it is changed, and sends one new application', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-c507f512-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await f.levels(['direct_manager', 'hr_admin']);
  const annual = f.b.annualLeaveTypeId, year = TODAY.slice(0, 4);
  const from = addDays(TODAY, -3).startsWith(year) ? addDays(TODAY, -3) : TODAY;
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(inArray(s.appUser.id, [f.nurul.ctx.userId!, f.manager.ctx.userId!]));
  await owner.db.update(s.leaveType).set({ durations: ['full_day', 'half_day_am', 'half_day_pm'] }).where(eq(s.leaveType.id, annual));
  await owner.db.insert(s.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: annual, entryType: 'accrual', days: '20.00', effectiveOn: `${year}-01-01` });
  const [study] = await owner.db.insert(s.leaveType).values({ tenantId: f.b.tenantId, code: 'FIC_STUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days' }).returning({ id: s.leaveType.id });
  await owner.db.insert(s.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: study!.id, entryType: 'accrual', days: '20.00', effectiveOn: `${year}-01-01` });
  const rejected = async (leaveTypeId: string) => {
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId, startDate: from, endDate: TODAY, reason: 'Family trip', employeeRemark: 'Flights are booked', today: TODAY,
      document: { fileName: 'travel-booking.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional booking') } });
    await decideLeave(f.manager.ctx, { leaveRequestId, decision: 'rejected', rejectReason: REASON });
    return leaveRequestId;
  };
  const original = await rejected(annual), ofStudy = await rejected(study!.id);
  await owner.db.update(s.leaveType).set({ archivedAt: new Date() }).where(eq(s.leaveType.id, study!.id));

  const origin = 'http://127.0.0.1:3193';
  preview = new OwnedVisualPreview(origin, join(evidence, 'c507f512-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const as = async (who: Person, viewport: { width: number; height: number }) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    return page;
  };
  const panel = async (page: Page, id: string) => {
    expect((await page.goto(`${origin}/leave?hStatus=rejected&request=${id}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.getByTestId('resubmit-leave').waitFor();
    await page.waitForLoadState('load');
    await page.waitForTimeout(600); // the panel's own slide-in
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `c507f512-${name}.png`) });
  const checks: Record<string, unknown> = {};

  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(f.nurul, viewport);
    await panel(page, original);
    await shot(page, `${size}-1-panel`);
    await record(page);
    await page.getByTestId('resubmit-leave').click();
    await page.getByTestId('resubmit-form').waitFor();
    await page.waitForTimeout(2_000);
    const opening = await recorded(page);
    await shot(page, `${size}-2-form`);
    checks[`${size} opening`] = opening;
    expect(Object.keys(opening)).toEqual(expect.arrayContaining(['leave-type-field', 'durationType', 'startDate', 'endDate', 'reason', 'employeeRemark', 'half start', 'half end', 'resubmit-figures', 'send', 'cancel']));
    expect(moved(opening), `${size}: nothing moves or changes after the form opened`).toEqual([]);
    expect([opening.startDate![0]!.split(' ')[4], opening.reason![0]!.endsWith('Family trip')]).toEqual([from, true]);
    const text = await page.getByTestId('resubmit-form').innerText();
    expect(text).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leave\.resubmit/);
    for (const words of [requestRefOf(original), REASON, `Was ${formatDmy(from)}`, 'travel-booking.pdf', 'Resubmit for approval']) expect(text).toContain(words);
    // It fits the screen: nothing is cut off sideways, and the buttons are inside it.
    const fit = await page.evaluate(() => {
      const form = document.querySelector('[data-testid="resubmit-form"]')!, body = document.querySelector('[data-testid="resubmit-body"]')!, r = form.getBoundingClientRect();
      const send = form.querySelector('[data-testid="resubmit-foot"] button[type="submit"]')!.getBoundingClientRect();
      return { left: r.left >= 0, right: r.right <= window.innerWidth, bottom: send.bottom <= window.innerHeight, sideways: body.scrollWidth <= body.clientWidth };
    });
    expect(fit, size).toEqual({ left: true, right: true, bottom: true, sideways: true });

    // Changing it: the duration, the dates (counted again each time) and the document leave everything where it is.
    await record(page);
    await page.locator('[data-testid="resubmit-form"] select[name="durationType"]').selectOption('half_day_am');
    await page.waitForTimeout(1_200);
    await page.locator('[data-testid="resubmit-form"] select[name="durationType"]').selectOption('full_day');
    await page.waitForTimeout(1_200);
    await page.locator('[data-testid="resubmit-form"] input[name="startDate"]').fill(TODAY);
    await page.waitForTimeout(1_200);
    await page.getByTestId('resubmit-document').getByRole('button', { name: 'Remove' }).click();
    await page.getByTestId('resubmit-document').getByRole('button', { name: 'Put back' }).click();
    const changing = places(await recorded(page));
    checks[`${size} changing`] = changing;
    // The End Date box is another, greyed-out box in the same place for a half day, so it has no name while it is one.
    expect(moved(changing), `${size}: no field moves while the form is changed`).toEqual([]);

    // Keyboard: the focus stays inside the form, and Escape gives it back to the button that opened it.
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.querySelector('[data-testid="resubmit-form"]')!.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await page.getByTestId('resubmit-form').waitFor({ state: 'detached' });
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe('resubmit-leave');
    await page.context().close();
  }

  // An archived leave type: nothing is chosen for the person, and the form says why.
  const small = await as(f.nurul, SIZES.phone);
  await panel(small, ofStudy);
  await record(small);
  await small.getByTestId('resubmit-leave').click();
  await small.getByTestId('resubmit-form').waitFor();
  await small.waitForTimeout(1_500);
  expect(moved(await recorded(small))).toEqual([]);
  expect(await small.locator('[data-testid="resubmit-form"] input[name="leaveTypeId"]').inputValue()).toBe('');
  expect(await small.getByTestId('resubmit-form').innerText()).toContain('Fictional Study Leave is no longer used. Choose another leave type.');
  await shot(small, 'phone-3-archived-type');
  await small.context().close();

  // A refusal, then one that is sent.
  const page = await as(f.nurul, SIZES.desktop);
  await panel(page, original);
  await page.getByTestId('resubmit-leave').click();
  await page.getByTestId('resubmit-form').waitFor();
  await page.locator('[data-testid="resubmit-form"] input[name="startDate"]').fill(TODAY);
  await page.waitForTimeout(1_200);
  await owner.db.update(s.leaveType).set({ minAdvanceDays: 90 }).where(eq(s.leaveType.id, annual));
  await record(page);
  await page.getByRole('button', { name: 'Resubmit for approval' }).click();
  await page.getByTestId('resubmit-refusal').waitFor();
  await page.waitForTimeout(500);
  const refused = places(await recorded(page));
  await shot(page, 'desktop-3-refused');
  checks.refused = refused;
  expect(moved(refused), 'the message takes its room above the buttons; no field and no button moves').toEqual([]);
  expect(await page.locator('[data-testid="resubmit-form"] input[name="startDate"]').inputValue()).toBe(TODAY);
  await owner.db.update(s.leaveType).set({ minAdvanceDays: null }).where(eq(s.leaveType.id, annual));
  await page.getByRole('button', { name: 'Resubmit for approval' }).dblclick();
  await page.getByTestId('resubmit-form').waitFor({ state: 'detached' });
  await page.getByTestId('resubmitted-as').waitFor();
  const made = await owner.db.select({ id: s.leaveRequest.id, status: s.leaveRequest.status, start: s.leaveRequest.startDate }).from(s.leaveRequest).where(eq(s.leaveRequest.resubmittedFromId, original));
  expect(made).toEqual([{ id: expect.any(String), status: 'pending', start: TODAY }]);
  expect(await page.getByTestId('resubmitted-as').innerText()).toBe(`Resubmitted as ${requestRefOf(made[0]!.id)} · Pending. This application stays here, unchanged.`);
  expect(await page.getByTestId('resubmit-leave').count()).toBe(0);
  await shot(page, 'desktop-4-resubmitted');
  await page.getByTestId('resubmitted-as').getByRole('link').click();
  await page.waitForURL((url) => url.searchParams.get('request') === made[0]!.id);
  await page.getByRole('dialog').getByRole('link', { name: requestRefOf(original) }).waitFor();
  await shot(page, 'desktop-5-new-application');
  await page.context().close();

  // The manager who decides it, and who may open the earlier one.
  const approver = await as(f.manager, SIZES.desktop);
  expect((await approver.goto(`${origin}/approvals`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
  const line = approver.locator(`[data-resubmission-of="${requestRefOf(original)}"]`);
  await line.first().waitFor();
  expect(await line.first().innerText()).toBe(`Resubmission of ${requestRefOf(original)}\nRejected ${formatDmy(TODAY)}\n${REASON}`);
  await line.first().scrollIntoViewIfNeeded();
  await shot(approver, 'desktop-6-approver');
  await approver.context().close();
  await preview.stop();
  writeFileSync(join(evidence, 'c507f512-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
