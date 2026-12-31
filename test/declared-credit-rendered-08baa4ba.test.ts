/**
 * Board 08baa4ba — Add Replacement Credit in the running application, with the server setting off, on and off again
 * (AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS; it takes a restart, so the preview is restarted).
 *
 * The journey: off, HR gets the form with start and end times. On, HR gets the form with Credited Days and adds three dates, one
 * worked a full day, one with a clock-in only and one without attendance; sees them in the list and in their details; and the
 * employee reads "Entered by HR" on the Replacement Leave card, as HR does on that card in Request on Behalf. Off again, the first
 * form is back and those credits read as before.
 *
 * Each time a form is left open while the setting changes, as in a customer's browser: its save is refused with a sentence that says
 * to open the page again, and nothing is written. Fictional people; the dates are counted from the HR day.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { chromium, type Browser, type Page, type WebSocketRoute } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { checkIn, checkOut } from '../core/attendance';
import { setRestDay } from '../core/roster';
import { setToilPolicy } from '../core/toil';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import en from '../messages/en.json';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { hire, toilInput, worked } from './helpers/follow-rl-credit';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const SETTING = 'AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS';
const found = process.env[SETTING];
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  if (found === undefined) delete process.env[SETTING];
  else process.env[SETTING] = found;
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '08baa4ba rendered cleanup failed');
}, 30_000);

const words = en.admin.leaveCredit;
const card = en.leave.breakdown.replacement;
const ADD = '/admin/leave-config/leave-credit/new';
const LIST = '/admin/leave-config/leave-credit';
/** What HR enters: a day worked 08:00 to 17:00, one with a clock-in only, and one without attendance. */
const [FULL, NO_CLOCK_OUT, NONE] = [worked(1), worked(2), worked(3)];
/** Entered on the form that is left open, and never added. */
const LATER = worked(4);
const ENTERED = [[FULL, '1.5'], [NO_CLOCK_OUT, '0.5'], [NONE, '1']] as const;

it('HR enters the days once the setting lists the customer, and a form left open across the change is refused', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-08baa4ba-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const ctx = await entitledCtx(b);
  await setToilPolicy(ctx, toilInput(b.companyId));
  const at = { companyId: b.companyId, departmentId: b.deptA };
  const [hana, chong] = [await hire(ctx, 'hana', at), await hire(ctx, 'chong', at)];
  await owner.db.update(s.appUser).set({ personId: hana.personId }).where(eq(s.appUser.id, b.adminUserId));
  const employeeUser = await createAppUser(b.tenantId, chong.personId, 'employee');
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() });
  for (const shiftDate of [FULL, NO_CLOCK_OUT, NONE, LATER]) await setRestDay(ctx, { employmentId: chong.employmentId, shiftDate });
  for (const date of [FULL, NO_CLOCK_OUT]) await checkIn(ctx, { employmentId: chong.employmentId, date, time: '08:00:00' });
  await checkOut(ctx, { employmentId: chong.employmentId, date: FULL, time: '17:00:00' });
  const credits = async () =>
    (await owner.db.select().from(s.toilAccrual).orderBy(asc(s.toilAccrual.workedDate))).map((c) => [c.employmentId, c.workedDate, Number(c.daysCredited)]);

  const origin = 'http://127.0.0.1:3200';
  preview = new OwnedVisualPreview(origin, join(evidence, '08baa4ba-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const pageErrors: string[] = [];
  const session = async (userId: string) => {
    const context = await browser!.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    return context;
  };
  /** The connection the development server has with each open page, once that server has answered on it. */
  const connections = new Map<Page, WebSocketRoute>();
  const [hr, employee] = [await session(b.adminUserId), await session(employeeUser)];
  /** Opens a page of the application and waits until `control` answers to a press. */
  const open = async (context: typeof hr, path: string, control: string): Promise<Page> => {
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (error) => pageErrors.push(`${path}: ${String(error).slice(0, 400)}`));
    page.on('close', () => connections.delete(page));
    // The development server tells an open page when it was restarted, and the page then loads itself again. An installed server tells it
    // nothing, so neither does this: the page does not learn that its connection closed, and from the restarted server it gets the data
    // messages only. It needs those: in development, and only there, a part of every answer to a save comes this way.
    await page.routeWebSocket(/\/_next\//, (socket) => {
      const restarted = connections.has(page);
      const server = socket.connectToServer();
      server.onClose(() => {});
      server.onMessage((message) => {
        connections.set(page, socket);
        if (!restarted || typeof message !== 'string') socket.send(message);
      });
    });
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded' }))?.status(), path).toBe(200);
    await page.waitForFunction((selector) => {
      const element = document.querySelector(selector);
      return element !== null && Object.keys(element).some((key) => key.startsWith('__reactFiber'));
    }, control);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
    return page;
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `08baa4ba-${name}.png`), fullPage: true });
  const switchTo = async (on: boolean) => {
    await preview!.stop();
    if (on) process.env[SETTING] = b.tenantId;
    else delete process.env[SETTING];
    await preview!.start();
    for (const [page, before] of [...connections]) {
      await before.close();
      await expect.poll(() => connections.get(page) !== before, { timeout: 60_000 }).toBe(true);
    }
  };
  /** Opens Add Replacement Credit for Chong. Which of the two forms it is, is what HR sees on it. */
  const openForm = async () => {
    const page = await open(hr, ADD, '[data-testid="leave-credit-employee-picker"] button');
    await page.getByTestId('leave-credit-employee-picker').getByRole('button').first().click();
    // The picker's own list: the development user switcher in the header names the same people.
    await page.locator('li[role="option"]').filter({ hasText: 'Chong Fictional' }).click();
    await page.locator('[data-testid="leave-credit-date"]:enabled').first().waitFor();
    await page.locator('textarea[name="reason"]').fill('Fictional stock take');
    const [days, times] = await Promise.all([page.getByTestId('leave-credit-days').count(), page.getByTestId('leave-credit-claim-start').count()]);
    return { page, asks: { days, times } };
  };
  const enterDays = async (page: Page, row: number, date: string, days: string) => {
    if (row > 0) await page.getByTestId('leave-credit-add-row').click();
    await page.getByTestId('leave-credit-date').nth(row).fill(date);
    await page.getByTestId('leave-credit-days').nth(row).fill(days);
    await expect.poll(() => page.getByTestId('leave-credit-row-notes').nth(row).getAttribute('data-attendance'), { timeout: 60_000 }).toBe('known');
  };
  const submit = async (page: Page) => {
    await page.locator('[data-testid="leave-credit-submit"]:enabled').waitFor();
    await page.getByTestId('leave-credit-submit').click();
  };
  /** The save of a form that was open while the setting changed. */
  const refusedAsChanged = async (page: Page, date: string, name: string) => {
    await submit(page);
    await page.getByTestId('leave-credit-refused').waitFor();
    expect((await page.getByTestId('leave-credit-refused').innerText()).trim()).toBe(`${words.page.notAdded} ${words.page.formChanged}`);
    expect(await page.getByTestId('leave-credit-date').first().inputValue(), 'what HR entered is still there').toBe(date);
    await shot(page, name);
  };
  /** Every credit HR sees, by its date: the row of the list and what its Details say. */
  const listed = async (name: string) => {
    const page = await open(hr, LIST, '[data-testid="replacement-credit-details"]');
    const rows = page.locator('[data-testid="earned-leave-credits"] tbody tr');
    const out: Record<string, { row: string; details: string }> = {};
    await shot(page, `${name}-list`);
    for (const [date] of ENTERED) {
      const row = rows.filter({ hasText: formatDmy(date) });
      expect(await row.count(), date).toBe(1);
      await row.getByTestId('replacement-credit-details').click();
      const panel = page.getByTestId('replacement-credit-details-panel');
      await panel.waitFor();
      out[date] = { row: await row.innerText(), details: await panel.innerText() };
      if (date === NONE) await shot(page, `${name}-details`);
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
    }
    expect(await rows.count()).toBe(ENTERED.length);
    await page.close();
    return out;
  };
  /** The table behind the employee's Replacement Leave card: on their own Leave Request, or on HR's Request on Behalf for them. */
  const ownCard = async (name: string, context = employee, path = '/leave') => {
    const cards = ':is([data-testid="leave-ring-card"], [data-testid="leave-type-card"])';
    const page = await open(context, path, `${cards} button`);
    await page.locator(cards).filter({ hasText: 'Replacement Leave' }).getByRole('button', { name: /Replacement Leave/ }).click();
    const panel = page.getByRole('dialog');
    await panel.getByText(card.creditsHeading).waitFor();
    const text = { available: await panel.innerText(), rows: await panel.locator('tbody tr').allInnerTexts() };
    await shot(page, name);
    await page.close();
    return text;
  };

  // ── Off: the form with times. ──
  await switchTo(false);
  const timed = await openForm();
  expect(timed.asks).toEqual({ days: 0, times: 1 });
  await timed.page.getByTestId('leave-credit-date').fill(FULL);
  await timed.page.locator('[data-testid="leave-credit-claim-start"]:enabled').fill('08:00');
  await timed.page.getByTestId('leave-credit-claim-end').fill('17:00');
  await timed.page.locator('[data-testid="leave-credit-submit"]:enabled').waitFor();
  await shot(timed.page, '01-off-form');

  // ── On: that form is refused, and the page has the form with days. ──
  await switchTo(true);
  await refusedAsChanged(timed.page, FULL, '02-times-form-refused');
  expect(await credits()).toEqual([]);
  await timed.page.close();

  const { page, asks } = await openForm();
  expect(asks).toEqual({ days: 1, times: 0 });
  for (const [row, [date, days]] of ENTERED.entries()) await enterDays(page, row, date, days);
  const textOf = (id: string, row: number) => page.getByTestId(id).nth(row).innerText();
  expect(await textOf('leave-credit-attendance-start', 0)).toContain('08:00');
  expect(await textOf('leave-credit-row-notes', 1)).toContain(words.declared.noClockOut);
  expect(await textOf('leave-credit-row-notes', 2)).toContain(words.declared.noRecords);
  await shot(page, '03-on-form');
  await submit(page);
  await page.waitForURL((url) => url.pathname === LIST && Number(url.searchParams.get('granted')) === 3);
  await page.getByTestId('earned-leave-credits').waitFor();
  await shot(page, '04-added');
  await page.close();
  const added = ENTERED.map(([date, days]) => [chong.employmentId, date, Number(days)]).sort(([, a], [, c]) => String(a).localeCompare(String(c)));
  expect(await credits()).toEqual(added);

  // ── The list, the details, and the employee's own card. ──
  const seen = await listed('05-on');
  for (const [date, days] of ENTERED) {
    expect(seen[date].row).toContain(Number(days).toFixed(2));
    expect(seen[date].details).toContain(words.details.ruleEntered);
    expect(seen[date].details, 'no hours are claimed').not.toContain(words.details.countedHours);
  }
  const own = await ownCard('06-employee-card');
  expect(own.rows).toHaveLength(ENTERED.length);
  for (const row of own.rows) expect(row.replace(/\s+/g, ' ')).toContain(`${card.unitDay} ${card.enteredByHr}`);
  for (const [, days] of ENTERED) expect(own.rows.filter((row) => row.includes(Number(days).toFixed(2))).length, days).toBeGreaterThan(0);
  expect(own.available).toContain('3.00');
  const onBehalf = `/leave/on-behalf/request?employee=${chong.employmentId}`;
  expect(await ownCard('06-on-behalf-card', hr, onBehalf), 'Request on Behalf says the same').toEqual(own);

  // ── Off again: a form with days is refused, the page has the times again, and the credits read as they did. ──
  const declared = await openForm();
  await enterDays(declared.page, 0, LATER, '1');
  await switchTo(false);
  await refusedAsChanged(declared.page, LATER, '07-days-form-refused');
  expect(await credits()).toEqual(added);
  await declared.page.close();
  const again = await openForm();
  expect(again.asks).toEqual({ days: 0, times: 1 });
  await again.page.close();
  expect(await listed('08-off')).toEqual(seen);
  expect(await ownCard('09-employee-card-off')).toEqual(own);
  expect(await ownCard('09-on-behalf-card-off', hr, onBehalf)).toEqual(own);
  expect(pageErrors).toEqual([]);
}, 1_200_000);
