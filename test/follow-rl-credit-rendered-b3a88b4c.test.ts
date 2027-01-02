/**
 * Board b3a88b4c — "Follow RL Credit" RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional organisation). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 * The journey: HR opens Replacement Leave's Leave Policy while a table still gives days (the box is greyed out and names it);
 * ends the table; ticks the box, reads the numbers, cancels, ticks again, confirms and saves; reads whom each company selects
 * on Employee Assignment; and three employees open My Leave: one selected with a credit waiting (0.00), one not selected who
 * holds a credit (1.00), one not selected who holds nothing (no card).
 *
 * The page holds still: the place and size of everything on the tab is read before and after the box is ticked, and must be
 * the same to half a pixel. On a phone no page slides sideways.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { checkIn, checkOut } from '../core/attendance';
import { createEntitlementTemplate, retireEntitlementTemplate } from '../core/entitlement-template';
import { submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { closeAll, migrateTestDb, owner } from './harness';
import { TODAY, balanceOf, buildWorld, credit, hire, stored, worked, type Who } from './helpers/follow-rl-credit';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.followReplacementCredit;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'b3a88b4c rendered cleanup failed');
}, 30_000);

type Rects = Record<string, number[]>;
/** Where everything HR can see or press on the tab is, once the page has drawn and no animation runs. */
async function positions(page: Page): Promise<Rects> {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  return page.evaluate(() => {
    const out: Record<string, number[]> = {};
    const seen: Record<string, number> = {};
    for (const el of document.querySelectorAll<HTMLElement>('main :is([data-testid], input:not([type="hidden"]), select, button, h2, h3, h4)')) {
      // The one Save's own line ("Not saved yet") and the dots on the steps are what this press is about.
      if (el.closest('[data-testid="tab-save-bar"]') || el.dataset.testid?.startsWith('step-marker')) continue;
      // 80f9d462: the scheduler says at once that it cannot run beside Replacement Credit. Its two sentences keep their room and are
      // named only while they are said; everything around them is measured.
      if (['automatic-scheduler-first-run', 'automatic-scheduler-blocked'].includes(el.dataset.testid ?? '')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      // By its own words: a heading also carries the small "unsaved changes" mark for its card.
      const own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('');
      const base = el.dataset.testid ?? `${el.tagName.toLowerCase()}:${el.getAttribute('name') ?? (own || el.textContent || '').slice(0, 40)}`;
      seen[base] = (seen[base] ?? 0) + 1;
      // A heading's own box also holds that mark, so for a heading it is where it stands that counts.
      out[`${base}#${seen[base]}`] = /^H\d$/.test(el.tagName) ? [r.left, r.top] : [r.left, r.top, r.width, r.height];
    }
    return out;
  });
}
const moved = (before: Rects, after: Rects) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !before[key] || !after[key] || before[key].some((v, i) => Math.abs(v - after[key][i]) > 0.5));

it('HR ties Replacement Leave to Replacement Credit while the page holds still, and My Leave follows', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-b3a88b4c-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  const w = await buildWorld();
  // The administrator is an employee of the company that does not use Replacement Credit.
  const [office] = await owner.db.select({ id: s.department.id }).from(s.department).where(eq(s.department.companyId, w.companies.none));
  const hana = await hire(w.ctx, 'hana', { companyId: w.companies.none, departmentId: office.id }, { grantLeaveTypes: [] });
  await owner.db.update(s.appUser).set({ personId: hana.personId }).where(eq(s.appUser.id, w.b.adminUserId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() });
  const table = await createEntitlementTemplate(w.ctx, { leaveTypeId: w.rl, name: 'Fictional RL Table', serviceBands: [{ fromYears: 0, toYears: null, days: 5 }], validFrom: `${Number(TODAY.slice(0, 4)) - 1}-01-01` });
  // Cho is not selected and holds one credit; Ada is selected and waits for one.
  await credit(w, 'cho');
  const day = worked(3);
  await setRestDay(w.ctx, { employmentId: w.id.ada, shiftDate: day });
  await checkIn(w.ctx, { employmentId: w.id.ada, date: day, time: '08:00:00' });
  await checkOut(w.ctx, { employmentId: w.id.ada, date: day, time: '17:00:00' });
  await submitReplacementLeaveRequest(w.self.ada, { employmentId: w.id.ada, unit: 'day', lines: [{ workedDate: day, days: 1 }], today: TODAY });

  const origin = 'http://127.0.0.1:3191';
  const browserErrors: string[] = [];
  const checks: Record<string, unknown> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, 'b3a88b4c-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const session = async (userId: string, viewport = { width: 1440, height: 1100 }) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
    return { context, page };
  };
  await preview.start();
  const { context, page } = await session(w.b.adminUserId);
  const shot = (name: string, target: Page = page) => target.screenshot({ path: join(evidence, `b3a88b4c-${name}.png`), fullPage: true });
  const open = async (target: Page, path: string) => {
    expect((await target.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await target.waitForLoadState('networkidle');
    expect(await target.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  const policy = `/admin/leave-config/types?view=policy&leaveType=${w.rl}`;
  const box = page.getByTestId('follow-rl-credit-box');

  // ── A table still gives days: the box is greyed out, the table is named, and its link opens it. ──
  await open(page, policy);
  expect(await box.isDisabled()).toBe(true);
  expect(await page.getByTestId('follow-rl-credit-blocked').innerText()).toContain('Fictional RL Table');
  // 4a310717 — the table is on the Entitlement Table step, where the link below leads; Leave Policy draws none.
  expect(await page.getByTestId('policy-tables').count()).toBe(0);
  await shot('01-table-in-the-way');
  await page.getByTestId('follow-rl-credit-blocked').getByRole('link').click();
  await page.waitForURL((url) => url.searchParams.get('view') === 'tables');
  await page.getByTestId('entitlement-table-list').getByText('Fictional RL Table').first().waitFor();
  await retireEntitlementTemplate(w.ctx, { lineageId: table.lineageId, validTo: TODAY });

  // ── No table: the box is free, the settings of days are gone, the cycle is there; the application rules are the next tab. ──
  await open(page, policy);
  expect([await box.isEnabled(), await box.isChecked()]).toEqual([true, false]);
  expect(await page.getByTestId('follow-rl-credit-use').innerText()).toContain('Used by 2 of 3 companies.');
  const gone = ['policy-earning', 'step1-carry-forward', 'policy-tables', 'policy-negative-balance', 'policy-balance-source'];
  for (const id of gone) expect(await page.getByTestId(id).count(), id).toBe(0);
  const rules = ['step1-application-limits', 'step1-minimum-notice', 'step1-duration-calculation', 'step1-backdated-leave', 'step1-application-fields'];
  expect(await page.getByTestId('step1-leave-cycle').count()).toBe(1);
  for (const id of rules) expect(await page.getByTestId(id).count(), id).toBe(0);
  await shot('02-not-ticked');
  const application = `/admin/leave-config/types?view=application&leaveType=${w.rl}`;
  await open(page, application);
  for (const id of rules) expect(await page.getByTestId(id).count(), id).toBe(1);
  expect(await box.count()).toBe(0);
  await shot('02-application-rules');
  await open(page, policy);

  // ── Tick, read, cancel; tick, confirm. Nothing on the tab moves. ──
  const before = await positions(page);
  expect(Object.keys(before).length).toBeGreaterThan(10);
  const dialog = page.getByRole('alertdialog');
  await box.click();
  await dialog.waitFor();
  const asked = await dialog.innerText();
  expect(asked).toContain('1 employee is eligible, in 1 company.');
  expect(asked).toContain('1 more holds days or has an application, and keeps Replacement Leave.');
  expect(asked).toContain('4 employees will no longer see Replacement Leave. They hold no days.');
  expect(asked).toContain('0 employees hold days that did not come from a credit. Any such days stay.');
  await shot('03-confirmation');
  await dialog.getByRole('button', { name: en.components.confirmSubmit.cancel, exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  expect(await box.isChecked()).toBe(false);
  checks['moved after Cancel'] = moved(before, await positions(page));
  await box.click();
  await dialog.getByRole('button', { name: words.label, exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  expect(await box.isChecked()).toBe(true);
  checks['moved after the box was ticked'] = moved(before, await positions(page));
  expect((await stored(w.rl)).followReplacementCredit, 'nothing is stored before Save').toBe(false);
  const bar = page.getByTestId('tab-save-bar');
  await bar.getByRole('button', { name: en.admin.leave.save, exact: true }).click();
  await expect.poll(async () => (await stored(w.rl)).followReplacementCredit, { timeout: 60_000 }).toBe(true);
  await page.waitForLoadState('networkidle');
  await expect.poll(() => box.isChecked()).toBe(true);
  for (const id of gone) expect(await page.getByTestId(id).count(), id).toBe(0);
  await shot('04-ticked');

  // ── Entitlement Table says the saved conditions rest (ea12f4c1: they are read there) and shows the companies' own choice, for reading (ef42c78b). ──
  const { eligibility } = await stored(w.rl);
  await owner.db.update(s.leaveType).set({ eligibility: { gender: ['female'] } as never }).where(eq(s.leaveType.id, w.rl));
  await open(page, `/admin/leave-config/types?view=tables&leaveType=${w.rl}`);
  expect(await page.getByTestId('saved-conditions').innerText()).toContain(words.conditionsNotUsed);
  await shot('05-conditions-rest');
  await owner.db.update(s.leaveType).set({ eligibility }).where(eq(s.leaveType.id, w.rl));
  // An Employee Assignment link opens it too.
  await open(page, `/admin/leave-config/assignment?leaveType=${w.rl}`);
  await page.getByTestId('tables-from-replacement-credit').waitFor();
  const at = new URL(page.url());
  expect([at.pathname, at.searchParams.get('view'), at.searchParams.get('leaveType')]).toEqual(['/admin/leave-config/types', 'tables', w.rl]);
  const assignment = page.getByTestId('replacement-credit-assignment');
  const row = (company: string) => page.getByTestId(`replacement-credit-company-${company}`);
  expect(await row(w.companies.asks).innerText()).toContain('1 of 3');
  expect(await row(w.companies.quiet).innerText()).toContain(words.assignment.requestsOff);
  expect(await row(w.companies.none).innerText()).toContain(words.assignment.nothing);
  expect(await assignment.locator('input, select, textarea').count()).toBe(0);
  for (const gone of ['coverage-line', 'add-entitlement-table', 'employee-coverage', 'entitlement-table-form', 'entitlement-table-create'])
    expect(await page.getByTestId(gone).count(), 'no question about tables on this step').toBe(0);
  await shot('06-entitlement-table');
  await row(w.companies.asks).getByRole('button').click();
  await page.getByRole('dialog').getByText('Ada Fictional').waitFor();
  expect(await page.getByRole('dialog').innerText()).not.toMatch(/Ben|Cho/);
  await shot('07-view-list');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  // ── My Leave. ──
  const cards: Record<string, { card: string | null; text: string }> = {};
  for (const who of ['ada', 'ben', 'cho'] as Who[]) {
    const own = await session(w.self[who].userId!);
    await open(own.page, '/leave');
    const card = own.page.locator(':is([data-testid="leave-ring-card"], [data-testid="leave-type-card"])').filter({ hasText: 'Replacement Leave' });
    cards[who] = { card: (await card.count()) ? await card.first().innerText() : null, text: await own.page.locator('main').innerText() };
    await shot(`09-my-leave-${who}`, own.page);
    await own.context.close();
  }
  checks['My Leave cards'] = Object.fromEntries(Object.entries(cards).map(([who, c]) => [who, c.card]));
  expect(cards.ben.card, 'not selected and holds nothing').toBeNull();
  expect(cards.ben.text.length).toBeGreaterThan(50);
  for (const who of ['ada', 'cho']) expect(cards[who].card, who).toContain(en.leave.myLeave.fromCredits);
  expect(cards.ada.card).toContain('0.00');
  // The app's own plural rule prints two decimals as "1.00 days" (dayPluralCategory).
  expect(cards.ada.card).toContain('The 1.00 days waiting for approval are not counted yet');
  for (const who of ['ada', 'cho']) expect(cards[who].card, 'nothing is missing: its days come from credits').not.toMatch(/entitlement table|No entitlement/i);
  expect(cards.cho.card).toContain('1.00');
  expect(cards.cho.card).not.toContain('waiting for approval');
  expect([await balanceOf(w.id.ada, w.rl), await balanceOf(w.id.cho, w.rl)]).toEqual([0, 1]);

  // ── A phone: no page slides sideways. ──
  const phone = await session(w.b.adminUserId, { width: 375, height: 812 });
  for (const [name, path] of [['policy', policy], ['application', application], ['tables', `/admin/leave-config/types?view=tables&leaveType=${w.rl}`]] as const) {
    await open(phone.page, path);
    checks[`phone ${name}: page width`] = await phone.page.evaluate(() => document.documentElement.scrollWidth);
    await shot(`10-phone-${name}`, phone.page);
  }
  await phone.context.close();
  await context.close();
  writeFileSync(join(evidence, 'b3a88b4c-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  expect(checks['moved after Cancel']).toEqual([]);
  expect(checks['moved after the box was ticked']).toEqual([]);
  for (const name of ['policy', 'application', 'tables']) expect(checks[`phone ${name}: page width`], name).toBeLessThanOrEqual(375);
  expect(browserErrors).toEqual([]);
}, 900_000);
