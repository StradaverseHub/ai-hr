/**
 * Board a57a182b — APPROVED SICK LEAVE TAKES ITS DATES OUT OF APPROVED ANNUAL LEAVE, in a real browser against the real pages (preview
 * server, test database, fictional people), from the application to the history:
 *  1. Apply for Leave says which approved Annual Leave is replaced, at 1280, 768 and 375 wide, light and dark, in English and Tamil;
 *     no field moves when that box comes, and half a day is refused with the reason.
 *  2. The approver reads the same in Approvals, HR in Application History, and nothing has changed until Approve is pressed.
 *  3. Afterwards the employee's Approval Status, the calendar, HR's Leave History and the setting say what happened.
 * What is drawn is checked softly, so one run shows every finding and takes every picture. What is stored is test/sick-replaces-annual-*-a57a182b-db.test.ts. Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';
import { D, addDays, sickReplacesAnnualFixture, type Person } from './helpers/sick-replaces-annual-fixture';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'a57a182b rendered cleanup failed');
}, 30_000);

const SIZES = { 1440: { width: 1440, height: 900 }, 1280: { width: 1280, height: 900 }, 768: { width: 768, height: 1024 }, 375: { width: 375, height: 812 } } as const;
type Size = keyof typeof SIZES;
const WORDS = { en, ta } as const;
type Look = readonly [size: Size, locale: keyof typeof WORDS, theme: 'light' | 'dark'];
const LOOKS: Look[] = [[1280, 'en', 'light'], [768, 'en', 'light'], [375, 'en', 'dark'], [375, 'ta', 'light'], [1280, 'ta', 'dark']];

it('the employee, the approver and HR read what is replaced before and after the approval', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-a57a182b-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await sickReplacesAnnualFixture(), hr = await f.hire('Fictional HR Officer', 'hr_admin');
  // The pages read the real clock, so the leave lies around today, in one leave year also in the last week of it.
  const TODAY = todayInKualaLumpur(), year = TODAY.slice(0, 4), first = addDays(TODAY, 5).startsWith(year) ? TODAY : addDays(TODAY, -6), day = (n: number) => addDays(first, n);
  const from = Math.round((Date.parse(first) - Date.parse(D(0))) / 86_400_000);
  await owner.db.update(s.leaveType).set({ backdatingLimitDays: 30 }).where(inArray(s.leaveType.id, [f.b.annualLeaveTypeId, f.medical]));
  if (!D(0).startsWith(year)) for (const type of [f.b.annualLeaveTypeId, f.medical]) await f.grant(f.employee, type, 14, `${year}-01-01`);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, f.b.tenantId));
  const annual = await f.annual(from, from + 3, { today: TODAY }), stored = await f.rowsOf();
  const both = `${formatDmy(day(1))} and ${formatDmy(day(2))}`, period = `${formatDmy(day(0))} to ${formatDmy(day(3))}`;

  const origin = 'http://127.0.0.1:3211';
  preview = new OwnedVisualPreview(origin, join(evidence, 'a57a182b-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, 'a57a182b-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  const as = async (who: Person, [size, locale, theme]: Look) => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: who.userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch { /* blank page */ } }, theme);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    return page;
  };
  const open = async (page: Page, path: string, ready: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    await page.locator(ready).filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await page.locator('body').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|annualReplacement\.|\[\[/);
  };
  const shot = async (page: Page, name: string) => {
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('nextjs-portal').forEach((el) => { el.style.display = 'none'; }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(evidence, `a57a182b-${name}.png`) });
  };
  /** `main` scrolls, not the window, so the window is made tall for the picture. */
  const whole = async (page: Page, name: string, height = 1500) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height });
    await shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  };
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
  const said = async (page: Page) => plain(await page.getByTestId('annual-replacement').filter({ visible: true }).first().innerText());
  /** What of the box reaches out of it, or the box out of the window. */
  const runsOver = (page: Page) => page.getByTestId('annual-replacement').filter({ visible: true }).first().evaluate((box) => {
    const edge = box.getBoundingClientRect();
    return [...(edge.right > innerWidth + 0.5 || edge.left < 0 ? [`the box: ${edge.left} to ${edge.right}`] : []), ...[...box.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > edge.right + 0.5).map((el) => el.textContent)];
  });
  /** What makes the page wider than its window: everything that reaches out of it and is not inside a list that scrolls by itself. */
  const sticksOut = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main *')].filter((el) => !el.closest('[data-approvals-table-scroll] > *') && el.getBoundingClientRect().right > innerWidth + 1)
    .map((el) => `${el.tagName.toLowerCase()} to ${Math.round(el.getBoundingClientRect().right)}: ${el.textContent!.trim().slice(0, 60)}`).slice(0, 12));
  /** The list that holds the label "Adjusted": what slides sideways in it, and a label that runs out of its cell or under the next one. */
  const pastItsList = (page: Page) => page.evaluate(() => {
    const label = [...document.querySelectorAll<HTMLElement>('[data-testid="leave-adjusted"]')].find((el) => el.getClientRects().length > 0)!;
    label.scrollIntoView({ block: 'center' });
    const edge = label.getBoundingClientRect();
    const cell = label.closest('td')!.getBoundingClientRect(), box = label.closest('table')!.parentElement!;
    const over = document.elementFromPoint(edge.right - 2, (edge.top + edge.bottom) / 2);
    return [...(box.scrollWidth > box.clientWidth + 1 ? [`the table slides by ${box.scrollWidth - box.clientWidth}`] : []),
      ...(edge.right > cell.right + 0.5 ? [`the label runs ${Math.round(edge.right - cell.right)} px out of its cell`] : []),
      ...(over && label.contains(over) ? [] : ['something lies over the label'])];
  });
  const sideways = (page: Page) => page.evaluate(() => { const main = document.querySelector('main')!; return Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth); });

  // ── 1. The employee applies. ──
  const applied = async (page: Page, query: string) => {
    await open(page, `/leave?applyType=${f.medical}&${query}`, '[data-testid="leave-balance-heading"]');
    const dialog = page.getByRole('dialog');
    await expect.poll(async () => { if (!await dialog.count()) await page.locator('[data-tour="leave-request"]').first().click(); return dialog.count(); }, { timeout: 60_000 }).toBe(1);
    await dialog.locator('[data-testid="leave-total"][aria-busy="false"]').waitFor();
    await dialog.locator('[data-testid="approval-flow"] [aria-live][aria-busy="false"]').waitFor();
    return dialog;
  };
  for (const look of LOOKS) {
    const [size, locale, theme] = look, name = `${size}-${locale}-${theme}`, page = await as(f.employee, look);
    // Opened on two days outside the Annual Leave: no box. Then the dates are changed.
    const dialog = await applied(page, `start=${day(4)}&applyEnd=${day(5)}`);
    expect.soft(await page.getByTestId('annual-replacement').count(), `${name}: nothing to say about another day`).toBe(0);
    const places = () => dialog.evaluate((el) => {
      const top = el.getBoundingClientRect().top - el.scrollTop, inner = [...el.querySelectorAll('*')].find((one) => one.scrollHeight > one.clientHeight + 4 && getComputedStyle(one).overflowY !== 'visible');
      return Object.fromEntries(['input[name="startDate"]', 'input[name="endDate"]', '[name="leaveTypeId"]', '[name="durationType"]', 'input[type="file"]', '[name="reason"]', '[name="employeeRemark"]'].map((selector) => {
        const at = el.querySelector(selector)?.getBoundingClientRect();
        return [selector, at ? [at.left, at.top - top + (inner?.scrollTop ?? 0), at.width, at.height].map(Math.round).join(' ') : 'none'];
      }));
    });
    const before = await places();
    await dialog.locator('input[name="startDate"]').fill(day(1));
    await dialog.locator('input[name="endDate"]').fill(day(2));
    await page.getByTestId('annual-replacement').waitFor();
    await dialog.locator('[data-testid="leave-total"][aria-busy="false"]').waitFor();
    checks[`${name} form`] = { before, after: await places(), runsOver: await runsOver(page), said: await said(page) };
    save();
    expect.soft(await places(), `${name}: no field moves`).toEqual(before);
    expect.soft(await runsOver(page), name).toEqual([]);
    expect.soft(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name}: the form does not slide sideways`).toBe(true);
    if (locale === 'en') expect.soft(await said(page)).toBe(`Replaces approved Annual Leave ${both} are in your approved Annual Leave (${period}). When this Medical Leave is approved, 2 days go back to your Annual Leave. Until then nothing changes.`);
    else expect.soft(await said(page)).toContain(ta.leave.annualReplacement.title);
    await shot(page, `1-form-${name}-top`);
    await page.getByTestId('annual-replacement').scrollIntoViewIfNeeded();
    await whole(page, `1-form-${name}`, size === 1280 ? 1300 : 1700);
    await page.context().close();
  }
  // Half a day on a full day of Annual Leave: said before it is sent, and refused when it is.
  const half = await as(f.employee, [375, 'en', 'light']), halfDialog = await applied(half, `start=${day(1)}&applyDuration=half_day_am`);
  await half.getByTestId('annual-replacement').waitFor();
  const FULL_DAY = `You have a full day of approved Annual Leave on ${formatDmy(day(1))}. Apply for Medical Leave for the full day.`;
  expect.soft(await said(half)).toBe(`Approved Annual Leave on the same dates ${FULL_DAY}`);
  await half.getByTestId('annual-replacement').scrollIntoViewIfNeeded();
  await shot(half, '1-form-375-half-day');
  await halfDialog.getByRole('button', { name: 'Submit request' }).click();
  const refusal = halfDialog.getByRole('alert').filter({ hasText: 'full day' });
  await refusal.waitFor();
  expect.soft(plain(await refusal.innerText())).toContain(FULL_DAY);
  await refusal.scrollIntoViewIfNeeded();
  await shot(half, '1-form-375-half-day-refused');
  await half.context().close();
  expect(await f.rowsOf(), 'nothing was saved').toEqual(stored);

  // The full days, sent from the phone.
  const phone = await as(f.employee, [375, 'en', 'light']), form = await applied(phone, `start=${day(1)}&applyEnd=${day(2)}`);
  await phone.getByTestId('annual-replacement').waitFor();
  await form.getByRole('button', { name: 'Submit request' }).click();
  await form.waitFor({ state: 'detached' });
  await expect.poll(async () => (await f.rowsOf()).requests.length, { timeout: 60_000 }).toBe(2);
  const illness = String((await f.rowsOf()).requests.find((row) => row.id !== annual)!.id);
  expect(await f.rowsOf([f.employee], [illness]), 'the Annual Leave while the application waits').toEqual(stored);
  await phone.context().close();

  // ── 2. The approver, and HR. ──
  await preview.stop();
  await preview.start();
  for (const look of LOOKS) {
    const [size, locale, theme] = look, name = `${size}-${locale}-${theme}`, page = await as(f.manager, look);
    await open(page, '/approvals?category=leave', '[data-testid="annual-replacement"]');
    const cut = await page.locator('main .text-3xl').evaluateAll((numbers) => numbers.map((el) => el.previousElementSibling).filter((label) => label && label.clientHeight > 20).map((label) => label!.textContent));
    if (locale === 'en') expect.soft(cut, `${name}: no word is cut in two`).toEqual([]);
    checks[`${name} approvals`] = { runsOver: await runsOver(page), sideways: await sideways(page), sticksOut: await sticksOut(page), said: await said(page) };
    save();
    expect.soft(await sideways(page), `${name}: the page does not slide sideways`).toBeLessThanOrEqual(1);
    expect.soft(await runsOver(page), `${name}: the box is as wide as what shows of the list`).toEqual([]);
    if (locale === 'en') expect.soft(await said(page)).toBe(`Replaces approved Annual Leave ${both} are in the approved Annual Leave (${period}). If you approve, 2 days go back to the employee's Annual Leave. Until then nothing changes.`);
    await whole(page, `2-approvals-${name}`, 1000);
    await page.context().close();
  }
  for (const look of [[1280, 'en', 'light'], [375, 'ta', 'dark']] as Look[]) {
    const page = await as(hr, look), name = `${look[0]}-${look[1]}-${look[2]}`;
    await open(page, `/leave/application-status?request=${illness}`, '[role="dialog"] [data-testid="annual-replacement"]');
    // The panel slides in from the side.
    await expect.poll(() => runsOver(page), { message: name, timeout: 10_000 }).toEqual([]);
    if (look[1] === 'en') expect.soft(await said(page)).toContain('2 days go back to the employee\'s Annual Leave.');
    await whole(page, `2-hr-panel-${name}`, 1300);
    await page.context().close();
  }
  expect(await f.rowsOf([f.employee], [illness]), 'reading it changes nothing').toEqual(stored);
  const decides = await as(f.manager, [1280, 'en', 'light']);
  await open(decides, '/approvals?category=leave', 'main button[data-action-approval]');
  await decides.locator('main button[data-action-approval]').filter({ visible: true }).first().click();
  await expect.poll(async () => (await f.request(illness)).status, { timeout: 60_000 }).toBe('approved');
  expect((await f.parts(annual)).map(([start, end, days, status]) => [start, end, days, status])).toEqual([[day(0), day(0), 1, 'approved'], [day(1), day(2), 2, 'cancelled'], [day(3), day(3), 1, 'approved']]);
  await decides.context().close();

  // ── 3. What everybody reads afterwards. ──
  await preview.stop();
  await preview.start();
  const replacedPart = String((await f.rowsOf()).requests.find((row) => row.replaced_by_request_id === illness)!.id);
  for (const look of LOOKS) {
    const [size, locale, theme] = look, name = `${size}-${locale}-${theme}`, page = await as(f.employee, look), words = WORDS[locale].leave.annualReplacement;
    await open(page, '/leave/approval-status', '[data-testid="leave-replacement"]');
    const lines = (await page.getByTestId('leave-replacement').allInnerTexts()).map(plain);
    // The line under the status stands free of what follows it, and its link is part of the sentence.
    const crowded = await page.getByTestId('leave-history-row').evaluateAll((rows) => rows.flatMap((row) => {
      const line = row.querySelector('[data-testid="leave-replacement"]')!.getBoundingClientRect(), action = row.querySelector('button')!.getBoundingClientRect();
      const link = row.querySelector('[data-testid="leave-replacement"] a')?.getBoundingClientRect();
      return [...(line.bottom > action.top && line.top < action.bottom && line.right > action.left && line.left < action.right ? [`the line ends at ${line.bottom}, View Details starts at ${action.top}`] : []), ...(link && link.height > 24 ? [`the link is ${link.height} high`] : [])];
    }));
    checks[`${name} approval status`] = { lines, crowded, sideways: await sideways(page) };
    save();
    expect.soft(crowded, name).toEqual([]);
    expect.soft(await sideways(page), name).toBeLessThanOrEqual(1);
    // The Medical Leave, the part that was replaced, and the two parts that stay.
    expect.soft(lines.filter((line) => line.startsWith(words.replacedNote)), name).toHaveLength(1);
    expect.soft(lines.filter((line) => line.startsWith(words.reason_sick_leave_approved)), name).toHaveLength(1);
    expect.soft(await page.getByTestId('leave-adjusted').allInnerTexts(), name).toEqual([words.adjusted, words.adjusted]);
    if (locale === 'en') expect.soft(lines.filter((line) => line === `2 of 4 days replaced on ${formatDmy(TODAY)}`)).toHaveLength(2);
    await whole(page, `3-status-${name}`, size === 1280 ? 1100 : 1900);
    // The link opens the other application here.
    await page.getByTestId('leave-replacement').filter({ hasText: words.replacedNote }).getByRole('link').first().click();
    await page.getByRole('dialog').getByTestId('leave-replacement').waitFor();
    await expect.poll(() => new URL(page.url()).search).toContain(replacedPart);
    expect.soft(plain(await page.getByRole('dialog').innerText())).toContain(words.reason_sick_leave_approved);
    if (locale === 'en') expect.soft(await page.getByRole('dialog').innerText(), 'nobody asked for it to be cancelled').not.toContain('Cancellation approved');
    await page.waitForTimeout(500);
    await shot(page, `3-status-panel-${name}`);
    await page.context().close();
  }
  const calendar = await as(f.employee, [1280, 'en', 'light']);
  await open(calendar, `/leave/calendar?date=${first}`, '[data-testid="leave-calendar-region"]');
  await shot(calendar, '3-calendar-1280');
  await calendar.context().close();

  await preview.stop();
  await preview.start();
  // At 1440 the employee list stays open beside the table (1e25a432), which is then at its narrowest.
  for (const look of [[1280, 'en', 'light'], [1440, 'ta', 'light'], [768, 'en', 'dark'], [375, 'ta', 'light']] as Look[]) {
    const page = await as(hr, look), name = `${look[0]}-${look[1]}-${look[2]}`, words = WORDS[look[1]].leave.annualReplacement;
    await open(page, `/admin/leave-config/leave-management?emp=${f.employee.employmentId}&tab=history&year=${year}`, '[data-testid="leave-adjusted"]');
    // Without a font for the language every letter is a wide box, and the width says nothing.
    const past = await pastItsList(page);
    checks[`${name} HR history`] = { past, drawn: canDraw(look[1]) };
    save();
    if (canDraw(look[1])) expect.soft(past, `${name}: the label "${words.adjusted}" fits in the Status column`).toEqual([]);
    await whole(page, `3-hr-history-${name}`, 1100);
    await open(page, `/admin/leave-config/leave-management?emp=${f.employee.employmentId}&tab=history&year=${year}&open=${annual}`, '[role="dialog"] [data-part="replacement"]');
    expect.soft(plain(await page.getByRole('dialog').innerText())).toContain(words.reason_sick_leave_approved);
    await whole(page, `3-hr-history-panel-${name}`, 1700);
    await page.context().close();
    // Before HR cancels the Medical Leave they read that the Annual Leave does not come back; before they cancel what is left of the Annual Leave, they do not.
    const cancels = await as(hr, look), cancelText = WORDS[look[1]].leaveApplicationStatus.cancel;
    await open(cancels, `/leave/application-status?request=${illness}`, '[role="dialog"] [data-testid="application-status-cancel"]');
    const block = cancels.getByRole('dialog').getByTestId('application-status-cancel');
    expect.soft(plain(await block.innerText())).toContain(cancelText.annualLeave);
    if (look[1] === 'en') expect.soft(plain(await block.innerText())).toContain(`2 days go back to the employee's Medical Leave. The employee is informed. ${cancelText.annualLeave}`);
    await block.scrollIntoViewIfNeeded();
    await whole(cancels, `5-hr-cancel-${name}`, 1500);
    await open(cancels, `/leave/application-status?request=${annual}`, '[role="dialog"] [data-testid="application-status-cancel"]');
    expect.soft(plain(await block.innerText())).not.toContain(cancelText.annualLeave);
    if (look[1] === 'en') expect.soft(plain(await block.innerText())).toContain("1 day goes back to the employee's Annual Leave.");
    await cancels.context().close();
    const setting = await as(hr, look);
    await open(setting, leaveTypeScreenHref(f.medical, 'application'), '[data-testid="replaces-annual-leave"]');
    const tick = setting.getByTestId('replaces-annual-leave').getByRole('checkbox');
    expect.soft(await tick.isChecked()).toBe(true);
    await tick.scrollIntoViewIfNeeded();
    await shot(setting, `4-setting-${name}`);
    await setting.context().close();
  }
  await preview.stop();
  save();
  expect.soft(errors).toEqual([]);
}, 1_200_000);
