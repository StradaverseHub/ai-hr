/**
 * Board 46df174c — HR DECIDES ON LEAVE › HR › APPLICATION HISTORY, in a real browser against the real page (Turbopack preview, test
 * database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · Ticking moves nothing, at 1280 and at 390 wide in all three looks, and sends nothing to the server.
 *  · A selection: the window, the results with the reason in words, the numbers in the boxes and the list. One decision reads the page
 *    once and the badges of the menu once. The filters stay.
 *  · A rejection needs a reason. Somebody else's decision in the meantime is refused, not repeated on the next level.
 *  · View Details: one request, its dates, and the cancellation of approved leave; why somebody may not decide their own leave.
 *  · Forty-five go out in parts of twenty and are counted. The page is closed halfway: the browser asks, the server finishes the part it
 *    has, and the rest stays undecided. Opened again, the rest is decided. The same with Back, which does not wait for the selection.
 *  · By keyboard alone. The names a screen reader gets. Tamil at 1280 with the extra column. Addresses from before.
 *
 * The rules are test/leave-application-history-46df174c-db.test.ts, the filters and the list in six languages the two older rendered tests.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, asc, eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { decideLeave } from '../core/leave';
import { LOCALE_COOKIE } from '../i18n/config';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { MON, addDays, outsideApproverFixture } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '46df174c history rendered cleanup failed');
}, 30_000);

const PATH = '/leave/application-status', T = en.leaveApplicationStatus.decide;
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
/** Where every element of the page stands, from the top of what scrolls. The number of the bar has a box that is counted; the figure
 *  inside it may be one digit or two. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY;
  return [...main.querySelectorAll('*')].filter((el) => !el.closest('[data-testid="application-selection-count"] *')).map((el) => { const r = el.getBoundingClientRect(); return `${el.tagName} ${(el as HTMLElement).dataset?.testid ?? ''} ${el.getClientRects().length === 0 ? 'not drawn' : [r.left, r.top + scrolled, r.width, r.height].map((n) => n.toFixed(1)).join(' ')}`; });
});
const moved = (before: string[], now: string[]) => before.length === now.length ? now.flatMap((place, i) => (place === before[i] ? [] : [`${before[i]} -> ${place}`])).slice(0, 8) : [`${before.length} elements, now ${now.length}`];

it('HR ticks, decides and reads what became of each request', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-46df174c-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture(), tenantId = f.b.tenantId;
  const hr = await f.hire('Hana Group HR', 'hr_admin'), siti = await f.hire('Siti Contoh'), ravi = await f.hire('Ravi Contoh'), mei = await f.hire('Mei Ling Contoh'), dewi = await f.hire('Dewi Example');
  const long = await f.hire('Muhammad Hafizuddin bin Abdul Rahman');
  for (const who of [siti, ravi, mei, dewi, long, hr]) await f.line(who, f.manager);
  await owner.db.update(s.leaveType).set({ allowNegativeBalance: false }).where(eq(s.leaveType.id, f.b.annualLeaveTypeId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, tenantId));
  for (const [n, who] of [f.nurul, f.manager, f.daniel, hr, siti, ravi, mei, dewi, long].entries()) await owner.db.update(s.employment).set({ employeeCode: `FIC-${100 + n}` }).where(eq(s.employment.id, who.employmentId));

  // ── Fourteen that wait, one of them decided date by date, and approved leave of Dewi waiting to be cancelled. ──
  await f.levels(['direct_manager', 'hr_admin']);
  const nurul = [await f.apply(f.nurul, 0), await f.apply(f.nurul, 1)], his = [await f.apply(long, 0), await f.apply(long, 1)], theirs = [await f.apply(ravi, 0), await f.apply(ravi, 1), await f.apply(ravi, 2)];
  await decideLeave(f.manager.ctx, { leaveRequestId: nurul[1]!, decision: 'approved' });
  const leaving = await f.apply(dewi, 0);
  await decideLeave(f.manager.ctx, { leaveRequestId: leaving, decision: 'approved' });
  await decideLeave(f.hr, { leaveRequestId: leaving, decision: 'approved' });
  const cancellation = await f.cancel(dewi, leaving, [addDays(MON, 1)]);
  const mine = await f.apply(hr, 0), filed = await f.apply(dewi, 1);
  await owner.db.update(s.leaveRequest).set({ submittedByUserId: hr.ctx.userId, submittedByEmploymentId: hr.employmentId }).where(eq(s.leaveRequest.id, filed));
  await f.levels(['hr_admin']);
  const poor = await f.apply(siti, 0), plenty = [await f.apply(long, 2), await f.apply(mei, 0), await f.apply(mei, 1)];
  await owner.db.insert(s.leaveLedger).values({ tenantId, employmentId: siti.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-19.00', effectiveOn: MON });
  await f.dateByDate(true);
  await f.levels(['direct_manager']);
  const byDate = await f.apply(mei, 2);

  const origin = 'http://127.0.0.1:3184';
  preview = new OwnedVisualPreview(origin, join(evidence, '46df174c-history-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, wrong: string[] = [], errors: string[] = [], sent: string[] = [];
  const save = () => writeFileSync(join(evidence, '46df174c-history-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, wrong, checks, errors }, null, 2));
  const as = async (viewport: { width: number; height: number }, more: { locale?: string; look?: string } = {}) => {
    const context = await browser!.newContext({ viewport });
    const cookie = (name: string, value: string) => ({ name, value, url: origin });
    await context.addCookies([cookie('dev_user', hr.ctx.userId!), cookie(LOCALE_COOKIE, more.locale ?? 'en'), cookie(UI_THEME_COOKIE, more.look ?? 'atelier'), cookie('rail_collapsed', '0')]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch { /* blank page */ } });
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    // What goes to the server, but for the development server's own files.
    page.on('request', (r) => { const url = new URL(r.url()); if (url.origin === origin && !url.pathname.startsWith('/_next') && !url.pathname.startsWith('/__next')) sent.push(`${r.method()} ${url.pathname}${r.headers()['next-action'] ? ' action' : ''}${r.headers().rsc ? ' page' : ''}`); });
    return page;
  };
  const shot = async (page: Page, name: string) => {
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('nextjs-portal').forEach((el) => { el.style.display = 'none'; }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(evidence, `46df174c-history-${name}.png`) });
  };
  const open = async (page: Page, query = '') => {
    expect((await page.goto(origin + PATH + query, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.waitForLoadState('load');
    await soon(() => page.locator('div[hidden][id^="S:"]').count()).toBe(0);
    await page.waitForFunction(() => { const button = document.querySelector('[data-testid="application-status-filters"]'); return !!button && Object.keys(button).some((key) => key.startsWith('__reactFiber')); });
    await page.waitForLoadState('networkidle');
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveApplicationStatus\.|\[\[/);
  };
  const at = (page: Page) => new URL(page.url()).search;
  const total = (page: Page, box: string) => page.getByTestId(`application-status-total-${box}`).locator('span').first();
  const totals = async (page: Page) => Promise.all(['pending', 'approved', 'rejected', 'cancelled'].map(async (box) => Number(await total(page, box).innerText())));
  const row = (page: Page, id: string) => page.locator('main tbody tr', { has: page.locator(`[data-testid="application-status-view"][href*="${id}"]`) });
  const box = (page: Page, id: string) => row(page, id).getByRole('checkbox');
  const approve = (page: Page) => page.getByRole('button', { name: 'Approve Selected', exact: true }), reject = (page: Page) => page.getByRole('button', { name: 'Reject Selected', exact: true });
  const count = (page: Page) => page.getByTestId('application-selection-count').evaluate((el) => [...el.querySelectorAll('span')].filter((one) => one.children.length === 0 && one.getAttribute('aria-hidden') !== 'true').map((one) => one.textContent).join(''));
  const dialog = (page: Page) => page.getByTestId('application-selection-window');
  const results = (page: Page) => page.getByTestId('application-decision-results');
  const lines = (page: Page) => results(page).getByRole('listitem').evaluateAll((all) => all.map((li) => [li.getAttribute('data-result'), (li as HTMLElement).innerText.replace(/\s+/g, ' ').trim()]));
  const focused = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement; return el.getAttribute('aria-label') ?? el.textContent!.replace(/\s+/g, ' ').trim(); });
  /** What a decision sent: the decision itself, then one read of the page and one of the badges. */
  const once = async (page: Page, what: string) => {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    const seen = sent.splice(0);
    checks[`${what} sent`] = seen;
    expect(seen.filter((r) => r === `GET ${PATH} page`), `${what}: the page is read once`).toHaveLength(1);
    expect(seen.filter((r) => r.endsWith(' action')), `${what}: the decision, and the badges`).toHaveLength(2);
  };

  // ── 1. Ticking moves nothing and sends nothing, in three looks at both widths. ──
  for (const look of UI_THEMES) for (const [size, viewport] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    const page = await as(viewport, { look });
    await open(page);
    expect([await totals(page), await count(page), await approve(page).isDisabled(), await reject(page).isDisabled()]).toEqual([[14, 1, 0, 0], '0 selected', true, true]);
    const before = await places(page);
    sent.length = 0;
    await box(page, nurul[0]!).check();
    await box(page, his[0]!).check();
    await page.mouse.move(0, 0);
    const two = moved(before, await places(page));
    expect([await count(page), await approve(page).isDisabled()]).toEqual(['2 selected', false]);
    await shot(page, `${look}-${size}-two-ticked`);
    await page.getByRole('checkbox', { name: 'Select all on this page' }).locator('visible=true').first().check();
    const all = moved(before, await places(page));
    // Not her own, not the one she applied for, not the one decided date by date.
    expect(await count(page)).toBe('11 selected');
    await page.waitForTimeout(400);
    checks[`${look} ${size} moved`] = { two, all, sent: [...sent] };
    save();
    wrong.push(...[...two, ...all].map((what) => `${look} ${size}: ${what}`));
    expect(sent, `${look} ${size}: ticking asks the server nothing`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${look} ${size}: nothing slides`).toBe(0);
    if (look === 'atelier') {
      expect(await row(page, mine).getByTestId('application-status-why').innerText()).toBe(T.barred.own);
      expect(await row(page, filed).getByTestId('application-status-why').innerText()).toBe(T.barred.filed);
      expect(await row(page, byDate).getByTestId('application-status-why').innerText()).toBe(T.barred.byDate);
      for (const id of [mine, filed, byDate]) expect(await box(page, id).isDisabled()).toBe(true);
      await page.setViewportSize({ width: viewport.width, height: 2600 });
      await shot(page, `${look}-${size}-all-ticked-whole`);
    }
    await page.context().close();
  }

  // ── 2. The words around it: the name of the screen, in the menu too, and nothing about "view only". ──
  const page = await as({ width: 1280, height: 900 });
  await open(page);
  expect([await page.locator('main h1').innerText(), (await page.locator('main').innerText()).includes('View only')]).toEqual(['Application History', false]);
  expect(await page.locator('main thead th').count()).toBe(10);

  // ── 3. The ticks end with another box, another filter and another page of the same list. ──
  await box(page, nurul[0]!).check();
  await page.getByTestId('application-status-total-approved').click();
  await soon(() => at(page)).toBe('?status=approved');
  await soon(() => page.getByTestId('application-selection-bar').count()).toBe(0);
  expect([await page.locator('main tbody tr').count(), await page.locator('main tbody').getByRole('checkbox').count()]).toEqual([1, 0]);
  await page.getByTestId('application-status-total-pending').click();
  await soon(() => at(page)).toBe('');
  await soon(() => count(page)).toBe('0 selected');

  // ── 4. A selection, under a filter: one level, one approval, one refusal. ──
  const query = `?type=${f.b.annualLeaveTypeId}`;
  await open(page, query);
  await box(page, his[0]!).check();
  await box(page, nurul[1]!).check();
  await box(page, poor).check();
  await approve(page).click();
  await dialog(page).waitFor();
  const asked = await dialog(page).innerText();
  for (const want of ['Approve 3 requests?', 'Nurul Aina', 'Muhammad Hafizuddin bin Abdul Rahman', 'Siti Contoh', '1 of these waits for its Direct Superior. It is recorded that HR decided for that person.', T.eachChecked]) expect(asked).toContain(want);
  await shot(page, '1280-approve-window');
  sent.length = 0;
  await dialog(page).getByRole('button', { name: 'Approve', exact: true }).click();
  await results(page).waitFor();
  await soon(() => focused(page)).toBe('Decision Results');
  expect((await lines(page)).sort()).toEqual([
    ['approved', 'Nurul Aina · Annual Leave Approved'], ['failed', `Siti Contoh · Annual Leave ${T.errors.balance} Not decided`], ['pending', 'Muhammad Hafizuddin bin Abdul Rahman · Annual Leave Next approver: HR'],
  ]);
  await soon(() => totals(page)).toEqual([13, 2, 0, 0]);
  await once(page, 'a selection');
  expect([at(page), await count(page), await row(page, nurul[1]!).count(), await row(page, his[0]!).innerText()]).toEqual([query, '0 selected', 0, expect.stringContaining('1 of 2 approved')]);
  await shot(page, '1280-results');
  await results(page).getByRole('button', { name: 'Close', exact: true }).click();
  expect(await results(page).count()).toBe(0);

  // ── 5. A rejection, and somebody who was quicker. ──
  await box(page, theirs[0]!).check();
  await box(page, theirs[1]!).check();
  await reject(page).click();
  await dialog(page).waitFor();
  await dialog(page).getByRole('button', { name: 'Reject', exact: true }).click();
  const reason = dialog(page).getByRole('textbox', { name: /Reason for rejection/ });
  expect([await reason.evaluate((el) => el === document.activeElement), await reason.getAttribute('aria-invalid'), (await dialog(page).innerText()).includes(en.leaveOnBehalf.errors.rejectReason)]).toEqual([true, 'true', true]);
  await reason.fill('Stock count that week');
  await shot(page, '1280-reject-window');
  await decideLeave(f.manager.ctx, { leaveRequestId: theirs[1]!, decision: 'approved' });
  await dialog(page).getByRole('button', { name: 'Reject', exact: true }).click();
  await results(page).waitFor();
  const said = await lines(page);
  expect(said.map(([status]) => status)).toEqual(['rejected', 'failed']);
  expect(said[1]![1]).toContain(en.leaveOnBehalf.errors.stale);
  await soon(() => totals(page)).toEqual([12, 2, 1, 0]);
  expect(await owner.db.select({ status: s.leaveApprovalStep.status }).from(s.leaveApprovalStep).where(eq(s.leaveApprovalStep.leaveRequestId, theirs[1]!)).orderBy(asc(s.leaveApprovalStep.stepIndex))).toEqual([{ status: 'approved' }, { status: 'pending' }]);

  // ── 6. View Details: one request. ──
  const panel = page.getByRole('dialog'), decision = page.getByTestId('application-status-decide');
  const details = async (id: string) => { await row(page, id).getByTestId('application-status-view').click(); await decision.waitFor(); await page.waitForTimeout(500); };
  await details(theirs[2]!);
  expect(await decision.innerText()).toContain('Waiting for: Direct Superior. It is recorded that HR decided for that approver.');
  await shot(page, '1280-details');
  sent.length = 0;
  await decision.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByText(T.said.level).waitFor();
  await panel.waitFor({ state: 'detached' });
  await once(page, 'one level in View Details');
  await soon(() => row(page, theirs[2]!).innerText()).toContain('1 of 2 approved');
  expect(at(page)).toBe(query);
  await details(theirs[2]!);
  await decision.getByRole('button', { name: 'Reject', exact: true }).click();
  await decision.getByRole('textbox').fill('Stock count that week');
  await shot(page, '1280-details-reject');
  await decision.getByRole('button', { name: 'Reject', exact: true }).click();
  await panel.waitFor({ state: 'detached' });
  await soon(() => totals(page)).toEqual([11, 2, 2, 0]);
  expect(await f.status(theirs[2]!)).toBe('rejected');
  // Her own: why, and no button.
  await details(mine);
  expect([(await decision.innerText()).trim(), await decision.getByRole('button').count()]).toEqual([T.panel.own, 0]);
  await shot(page, '1280-details-own');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  // Date by date.
  await details(byDate);
  await decision.getByRole('button').first().click();
  const dates = page.getByRole('dialog').last();
  await dates.getByRole('button', { name: /Submit/ }).waitFor();
  await shot(page, '1280-details-dates');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });
  // The cancellation of approved leave.
  await open(page, '?cancelling=1');
  await details(leaving);
  expect(await decision.getByRole('button').evaluateAll((all) => all.map((one) => one.textContent!.trim()))).toEqual(['Approve Cancellation', 'Reject Cancellation']);
  await shot(page, '1280-details-cancellation');
  await decision.getByRole('button', { name: 'Reject Cancellation', exact: true }).click();
  await page.getByText(T.said.cancellationRejected).waitFor();
  await panel.waitFor({ state: 'detached' });
  expect(await owner.db.select({ status: s.leaveCancellationRequest.status }).from(s.leaveCancellationRequest).where(eq(s.leaveCancellationRequest.id, cancellation))).toEqual([{ status: 'rejected' }]);
  expect(await f.status(leaving)).toBe('approved');
  save();

  // ── 7. By keyboard alone. ──
  await open(page);
  await box(page, plenty[0]!).focus();
  expect(await focused(page)).toMatch(/^Select: Muhammad Hafizuddin bin Abdul Rahman, Annual Leave, \d{2}-[A-Z][a-z]{2}-\d{4} to /);
  await page.keyboard.press('Space');
  expect(await count(page)).toBe('1 selected');
  await approve(page).focus();
  await page.keyboard.press('Enter');
  await dialog(page).waitFor();
  expect(await dialog(page).evaluate((el) => el.contains(document.activeElement)), 'the focus is in the window').toBe(true);
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({ state: 'detached' });
  await soon(() => focused(page)).toBe('Approve Selected');
  await page.keyboard.press('Enter');
  await dialog(page).waitFor();
  const passed: string[] = [];
  for (let i = 0; i < 6 && passed.at(-1) !== 'Approve'; i++) { passed.push(await focused(page)); if (passed.at(-1) !== 'Approve') await page.keyboard.press('Tab'); }
  checks['keyboard in the window'] = passed;
  await page.keyboard.press('Enter');
  await soon(() => focused(page)).toBe('Decision Results');
  expect(await lines(page)).toEqual([['approved', 'Muhammad Hafizuddin bin Abdul Rahman · Annual Leave Approved']]);
  await page.context().close();

  // ── 8. A phone, and Tamil with the extra column. ──
  const phone = await as({ width: 390, height: 844 });
  await open(phone);
  await box(phone, plenty[1]!).check();
  await approve(phone).click();
  await dialog(phone).waitFor();
  await shot(phone, '390-approve-window');
  await dialog(phone).getByRole('button', { name: 'Approve', exact: true }).click();
  await results(phone).waitFor();
  await shot(phone, '390-results');
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await phone.context().close();
  const tamil = await as({ width: 1280, height: 900 }, { locale: 'ta' });
  await open(tamil);
  await box(tamil, plenty[2]!).check();
  await shot(tamil, '1280-ta');
  checks['ta slides by'] = await tamil.locator('main table').evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth);
  if (canDraw('ta')) expect(checks['ta slides by']).toBe(0);
  // ── 9. Addresses from before the four statuses, and the ones other screens link to. ──
  await tamil.context().close();
  const old = await as({ width: 1280, height: 900 });
  for (const [address, box_] of [['?status=not_started', 'pending'], ['?status=in_progress', 'pending'], ['?status=all', 'pending'], ['?status=cancellation', 'approved'], [`?q=FIC-100&company=${f.b.companyId}`, 'pending']] as const) {
    await open(old, address);
    expect(await old.getByTestId(`application-status-total-${box_}`).getAttribute('aria-current'), address).toBe('true');
    expect(await old.getByTestId('application-selection-bar').count(), address).toBe(box_ === 'pending' ? 1 : 0);
  }
  await old.context().close();

  // ── 10. Forty-five go out in parts. The page is left while the second part is being decided. ──
  await f.dateByDate(false);
  /** Somebody with 45 requests of two levels, oldest first. */
  const busy = async (name: string, code: string) => {
    const who = await f.hire(name);
    await f.line(who, f.manager);
    await owner.db.update(s.employment).set({ employeeCode: code }).where(eq(s.employment.id, who.employmentId));
    const ids = (await owner.db.insert(s.leaveRequest).values(Array.from({ length: 45 }, (_, n) => ({ tenantId, employmentId: who.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: addDays(MON, n), endDate: addDays(MON, n),
      days: '1', status: 'pending' as const, reason: 'Fictional', createdAt: new Date(Date.UTC(2026, 9, 1, 0, n)) }))).returning({ id: s.leaveRequest.id })).map(({ id }) => id);
    await owner.db.insert(s.leaveApprovalStep).values(ids.flatMap((id) => ['direct_manager', 'hr_admin'].map((approverKind, stepIndex) => ({ tenantId, leaveRequestId: id, subjectEmploymentId: who.employmentId, stepIndex, approverKind, status: 'pending' as const }))));
    /** For which of them the superior's level is closed, in their order. */
    const first = async () => {
      const closed = new Set((await owner.db.select({ id: s.leaveApprovalStep.leaveRequestId }).from(s.leaveApprovalStep).where(and(eq(s.leaveApprovalStep.subjectEmploymentId, who.employmentId), eq(s.leaveApprovalStep.stepIndex, 0), eq(s.leaveApprovalStep.status, 'approved')))).map(({ id }) => id));
      return ids.map((id) => closed.has(id));
    };
    return { ids, query: `?q=${code}&size=50`, first, employmentId: who.employmentId };
  };
  type Busy = Awaited<ReturnType<typeof busy>>;
  const progress = (on: Page) => on.getByTestId('application-selection-progress').evaluate((el) => [...el.querySelectorAll('span')].filter((one) => one.children.length === 0 && one.getAttribute('aria-hidden') !== 'true').map((one) => one.textContent).join(''));
  const askForAll = async (on: Page) => {
    await on.getByRole('checkbox', { name: 'Select all on this page' }).locator('visible=true').first().check();
    expect(await count(on)).toBe('45 selected');
    await approve(on).click();
    await dialog(on).waitFor();
    expect(await progress(on)).toBe('');
  };
  /** Approves, and leaves while the first request of the second part waits for its row: that part is on its way then. */
  const leaveHalfway = async (on: Page, of: Busy, leave: () => Promise<unknown>) => {
    let letGo!: () => void, holding!: () => void;
    const until = new Promise<void>((done) => { letGo = done; }), taken = new Promise<void>((done) => { holding = done; });
    const holder = owner.db.transaction(async (tx) => { await tx.execute(sql`select 1 from leave_request where id=${of.ids[20]!}::uuid for update`); holding(); await until; });
    try {
      await taken;
      await dialog(on).getByRole('button', { name: 'Approve', exact: true }).click();
      await soon(() => progress(on)).toBe('Deciding: 20 of 45');
      await leave();
      expect((await of.first()).filter(Boolean)).toHaveLength(20);
    } finally {
      letGo();
      await holder;
    }
    await soon(async () => (await of.first()).filter(Boolean).length).toBe(40);
    await new Promise((done) => { setTimeout(done, 3_000); });
    expect(await of.first(), 'the part it had is finished, and nothing after it').toEqual(of.ids.map((_, n) => n < 40));
  };
  const farah = await busy('Farah Contoh', 'FIC-145');
  const halfway = await as({ width: 1280, height: 900 }), asks: string[] = [];
  halfway.on('dialog', (one) => { asks.push(one.type()); void one.accept(); });
  await open(halfway, farah.query);
  await askForAll(halfway);
  await shot(halfway, '1280-many-window');
  await leaveHalfway(halfway, farah, async () => {
    await shot(halfway, '1280-many-deciding');
    const gone = halfway.waitForEvent('close');
    await halfway.close({ runBeforeUnload: true });
    await gone;
  });
  expect(asks, 'the browser asks before it closes the page').toEqual(['beforeunload']);
  await halfway.context().close();
  // Back to another page of the application, which opens at once.
  const gita = await busy('Gita Contoh', 'FIC-146');
  const back = await as({ width: 1280, height: 900 });
  await back.goto(`${origin}/leave`, { waitUntil: 'load', timeout: 180_000 });
  await back.waitForLoadState('networkidle');
  await back.evaluate((to) => (window as unknown as { next: { router: { push: (to: string) => void } } }).next.router.push(to), PATH + gita.query);
  await soon(() => back.locator('main tbody tr').count()).toBe(45);
  await askForAll(back);
  await leaveHalfway(back, gita, async () => {
    await back.goBack();
    await soon(() => new URL(back.url()).pathname).toBe('/leave');
    await dialog(back).waitFor({ state: 'detached', timeout: 3_000 });
  });
  await back.context().close();
  // Opened again: what is left is decided, each request where it stands now.
  const again = await as({ width: 1280, height: 900 });
  await open(again, farah.query);
  await askForAll(again);
  sent.length = 0;
  await dialog(again).getByRole('button', { name: 'Approve', exact: true }).click();
  await results(again).waitFor();
  const ends = await results(again).getByRole('listitem').evaluateAll((all) => all.map((li) => li.getAttribute('data-result')));
  expect([ends.length, ends.slice(40), ends.slice(0, 40).filter((end) => end !== 'approved' && end !== 'failed')]).toEqual([45, Array(5).fill('pending'), []]);
  const stored = new Map((await owner.db.select({ id: s.leaveRequest.id, status: s.leaveRequest.status }).from(s.leaveRequest).where(eq(s.leaveRequest.employmentId, farah.employmentId))).map((one) => [one.id, one.status]));
  expect(farah.ids.map((id) => stored.get(id))).toEqual(ends.map((end) => (end === 'approved' ? 'approved' : 'pending')));
  await again.waitForLoadState('networkidle');
  await again.waitForTimeout(500);
  checks['45 sent'] = [...sent];
  checks['45 ended'] = ends;
  // Three parts and the badges; the page once.
  expect([sent.filter((one) => one.endsWith(' action')).length, sent.filter((one) => one === `GET ${PATH} page`).length]).toEqual([4, 1]);
  await shot(again, '1280-many-results');
  await again.context().close();
  save();
  expect(wrong).toEqual([]);
  expect(errors).toEqual([]);
  await preview.stop();
}, 900_000);
