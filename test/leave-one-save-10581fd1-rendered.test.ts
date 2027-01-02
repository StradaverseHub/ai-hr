/**
 * Board 10581fd1 (part 2) — ONE SAVE FOR ALL THE STEPS OF A LEAVE TYPE, on the real pages in a real browser (Turbopack preview, test
 * database, two fictional HR administrators). Pictures and measures go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *   · Annual Leave with every step opened and a table open for editing has as many cards as the Save accepts, and not one more;
 *   · 45febbb2: a table changed in its drawer is saved there by that same Save: one request with that one card, and the drawer closes; a
 *     reload keeps the drawer of the address open;
 *   · a setting changed on each of the four steps is saved by one Save: one request, all of it in the database, and afterwards every step
 *     starts from what is saved;
 *   · Back and Forward go through the steps, and none of them asks or loses anything; reload and closing ask in the browser's words;
 *   · a card the server refuses on one step: nothing of any step is saved, that step opens, everything typed is still there;
 *   · two administrators: the same section is refused, also after another step was read meanwhile; different sections are both saved;
 *   · the reminder's Save: refused, HR stays; saved, HR is where the link leads;
 *   · without a connection nothing is lost, and the same Save goes through once it is back;
 *   · a Save that is stored and whose answer is lost: the page says that it cannot know, and does not blame somebody else afterwards;
 *   · the switch of carry forward to the tables asks HR to save first, then its own question;
 *   · Entitlement Tables without a leave type: Edit opens the table in the drawer of its leave type's step, and a new one starts with its
 *     leave type and opens there too;
 *   · No Balance chosen with unsaved settings it does not use: they are named, and not saved;
 *   · the old addresses of the steps, with their place on the page, open the step on the one address;
 *   · the links of Generate Entitlement (470dbc9d) open the right step at the section, the table or the employee they name;
 *   · how long the steps take to open and how much memory they hold with sixteen tables, one step and all four.
 *
 * What is written, card by card: test/leave-one-save-10581fd1-db.test.ts. Nothing moves: test/leave-one-save-10581fd1.browser.test.tsx.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, eq, gt, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { LEAVE_TABLES_HREF, employeeCoverageHref, employeeEntitlementHref, entitlementTableHref, leaveConfigTabHref, leaveTypeSectionHref } from '../lib/leave-configuration-tabs';
import { LEAVE_TYPE_TAB_MAX_CARDS } from '../lib/leave-type-card-fields';
import en from '../messages/en.json';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { measureLeaveSteps } from './helpers/leave-step-measure';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '10581fd1 one Save rendered cleanup failed');
}, 30_000);

const TYPES = '/admin/leave-config/types';
const VIEWS = ['type', 'policy', 'application', 'tables'] as const;
type View = (typeof VIEWS)[number];
const ITEM = { type: 'leaveTypes', policy: 'leavePolicy', application: 'leaveApplicationRules', tables: 'entitlementTables' } as const;
const NAMES = Object.fromEntries(VIEWS.map((view) => [view, en.admin.leaveConfigMap.item[ITEM[view]]])) as Record<View, string>;
const addressOf = (view: View, id: string, more = '') => `${TYPES}?${view === 'type' ? '' : `view=${view}&`}leaveType=${id}${more}`;
const BAR = en.admin.leaveConfigTypes.saveBar;
const LEAVE = en.admin.leave;
const soon = { timeout: 60_000 };

it('one Save for all the steps, on the real pages', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-10581fd1-one-save-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const hr = adminCtx(b);
  const person = async (fullName: string, primaryEmail: string) =>
    (await hireEmployee(hr, { person: { fullName, primaryEmail }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' })).personId;
  const second = await createAppUser(b.tenantId, await person('Fictional Second Reviewer', 'one-save-second@fixture.invalid'), 'hr_admin');
  await owner.db.update(s.appUser).set({ personId: await person('Fictional First Reviewer', 'one-save-first@fixture.invalid') }).where(eq(s.appUser.id, b.adminUserId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, b.tenantId));

  const annual = b.annualLeaveTypeId;
  await owner.db.update(s.leaveType).set({ yearCycleOverride: 'c2c', accrualMethod: 'grant_on_hire_prorated', allowNegativeBalance: false, minAdvanceDays: 3 }).where(eq(s.leaveType.id, annual));
  const study = (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'FIC_STUDY', name: 'Fictional Study Leave', paid: true, counting: 'working_days', yearCycleOverride: 'c2c' }).returning({ id: s.leaveType.id }))[0]!.id;
  const tables: string[] = [];
  for (let n = 1; n <= 16; n++) {
    tables.push((await createEntitlementTemplate(hr, { leaveTypeId: annual, name: `Fictional Table ${String(n).padStart(2, '0')}`, serviceBands: Array.from({ length: 5 }, (_, i) => ({ fromYears: i * 2, toYears: i === 4 ? null : i * 2 + 2, days: 10 + n + i })), validFrom: '2024-01-01' })).lineageId);
  }
  const [standard, clerk] = tables as [string, string];
  const typeRow = async (id = annual) => (await owner.db.select().from(s.leaveType).where(eq(s.leaveType.id, id)))[0]!;
  const version = async (lineageId: string) => (await owner.db.select().from(s.entitlementTemplate).where(eq(s.entitlementTemplate.lineageId, lineageId)));
  const everything = async (id = annual) => JSON.stringify([await typeRow(id), await owner.db.select().from(s.entitlementTemplate).where(eq(s.entitlementTemplate.leaveTypeId, id)).orderBy(s.entitlementTemplate.id)]);
  const lastEvent = async () => Number((await owner.db.execute<{ n: string }>(sql`select coalesce(max(sequence), 0)::text as n from public.domain_event`))[0]!.n);
  const eventsSince = async (at: number) => (await owner.db.select({ type: s.domainEvent.eventType }).from(s.domainEvent).where(and(eq(s.domainEvent.tenantId, b.tenantId), gt(s.domainEvent.sequence, at))).orderBy(s.domainEvent.sequence))
    .map((e) => e.type).filter((name) => /^(leave-type|entitlement-template)\./.test(name));

  const origin = 'http://127.0.0.1:3187';
  preview = new OwnedVisualPreview(origin, join(evidence, '10581fd1-one-save-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const errors: string[] = [], checks: Record<string, unknown> = {};
  let offline = false;
  /** One administrator with a window of their own. */
  const reviewer = async (userId: string) => {
    const context = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (e) => {
      // Without a connection the line about the recalculation, which is not part of this, keeps asking how far it is and says so.
      if (offline && String(e) === 'TypeError: Failed to fetch' && /LeaveCohortJobPanel/.test(e.stack ?? '')) return;
      errors.push(`${String(e)} ${e.stack ?? ''}`.slice(0, 600));
    });
    return { context, page, ...pageOf(page) };
  };
  await preview.start();

  /** What a test does and reads on one page. */
  function pageOf(page: Page) {
    const steps = page.getByTestId('step-progress');
    const saveBar = page.getByTestId('tab-save-bar');
    const save = saveBar.getByRole('button', { name: LEAVE.save, exact: true });
    const says = () => page.getByTestId('tab-save-says').innerText();
    const step = (view: View) => page.locator(`[data-leave-step="${view}"]`);
    const question = page.getByRole('alertdialog');
    const answer = async (words: string) => { await question.getByRole('button', { name: words, exact: true }).click(); };
    const current = () => steps.locator('li[data-state="current"]').getAttribute('data-step');
    /** The step is on the screen, and React has taken it over: a press or a word before that would be lost. */
    const shown = async (view: View) => {
      await expect.poll(current, { ...soon, message: view }).toBe(ITEM[view]);
      // The drawer of a table belongs to its step and stands outside the step's box, so there can be two.
      await step(view).filter({ visible: true }).first().waitFor();
      await page.waitForLoadState('networkidle');
      await page.waitForFunction((wanted) => {
        const controls = [...document.querySelectorAll(`[data-leave-step="${wanted}"] :is(button, input:not([type="hidden"]), select, textarea)`)];
        return controls.length > 0 && controls.every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber')));
      }, view);
    };
    return {
      steps, saveBar, save, says, step, question, answer, current, shown,
      address: () => { const url = new URL(page.url()); return url.pathname + url.search; },
      open: async (path: string, view: View) => {
        expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
        await shown(view);
      },
      go: async (view: View) => { await steps.locator(`li[data-step="${ITEM[view]}"] a`).click(); await shown(view); },
      marks: () => steps.locator('li').evaluateAll((els) => els.flatMap((el) => { const dot = el.querySelector('[data-step-mark]'); return dot ? [`${el.getAttribute('data-step')} ${dot.getAttribute('data-step-mark')}`] : []; })),
      name: step('type').locator('input[name="name"]:not([type="hidden"])').first(),
      negative: step('policy').locator('[data-testid="policy-negative-balance"] input[type="checkbox"]'),
      floor: step('policy').locator('input[name="maxNegativeBalance"]:not([type="hidden"])'),
      notice: step('application').locator('input[name="minAdvanceDays"]'),
      backdating: step('application').locator('input[name="backdatingLimitDays"]'),
      defaultTable: page.getByTestId('default-table-select'),
      drawer: page.getByTestId('entitlement-table-drawer'),
      tableName: page.getByTestId('entitlement-table-form').locator('input[name="name"]'),
      /** The drawer has slid in, so what is in it can be pressed. */
      table: async () => { await page.getByTestId('entitlement-table-form').locator('input[name="name"]').waitFor(); await page.waitForTimeout(600); },
      saved: async () => { await saveBar.getByText(BAR.saved, { exact: true }).waitFor(); await page.waitForLoadState('networkidle'); },
      picture: async (name: string) => { await page.waitForTimeout(250); await page.screenshot({ path: join(evidence, `10581fd1-one-save-${name}.png`) }); },
    };
  }
  const a = await reviewer(b.adminUserId);
  const { page } = a;
  /** The Saves the browser sent: a server action is a POST to the page's own address. */
  const posts: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && new URL(request.url()).pathname === TYPES) posts.push(request.postData() ?? ''); });
  const closing: string[] = [];
  page.on('dialog', (dialog) => { closing.push(dialog.type()); void dialog.accept(); });

  // ── Every step opened, a table open for editing ──────────────────────────────────────────────────────────────────
  await a.open(addressOf('type', annual), 'type');
  // A step that is opened while something is unsaved asks this address whether HR is still signed in, and gives it ten seconds. The
  // development server compiles it at the first request, which can take longer.
  await a.context.request.post(`${origin}/login/api/activity`, { data: {}, timeout: 180_000 });
  for (const view of ['policy', 'application'] as const) await a.go(view);
  await a.go('tables');
  await page.locator(`a[href*="editTemplate=${clerk}"]`).first().click();
  await a.table();
  await a.shown('tables');
  const cards = Object.fromEntries(await Promise.all(VIEWS.map(async (view) => [view, await a.step(view).locator('[data-tab-card]').count()] as const)));
  checks.cards = cards;
  expect(cards).toEqual({ type: 3, policy: 7, application: 11, tables: 3 });
  expect(Object.values(cards).reduce((sum, n) => sum + n, 0)).toBe(LEAVE_TYPE_TAB_MAX_CARDS);

  // ── A table changed in its drawer ────────────────────────────────────────────────────────────────────────────────
  const beforeTable = await lastEvent();
  posts.length = 0;
  await a.tableName.fill('Fictional Clerk Table');
  await expect.poll(a.marks, soon).toEqual([`${ITEM.tables} unsaved`]);
  await page.getByTestId('entitlement-drawer-save').dblclick();
  await a.drawer.waitFor({ state: 'detached' });
  await a.saved();
  expect(posts.filter((body) => body.includes('Fictional Clerk Table')).length, 'a double click, one Save').toBe(1);
  expect((await version(clerk)).map((v) => v.name)).toEqual(['Fictional Clerk Table']);
  expect([await eventsSince(beforeTable), await a.marks(), a.address()], 'the table alone').toEqual([['entitlement-template.updated'], [], addressOf('tables', annual)]);

  // ── Changed on each step, saved once ─────────────────────────────────────────────────────────────────────────────
  await a.defaultTable.selectOption(standard);
  await a.go('application');
  await a.notice.fill('7');
  await a.go('policy');
  await a.negative.check();
  await a.floor.fill('5');
  await a.go('type');
  await a.name.fill('Fictional Annual Leave');
  await expect.poll(a.says, soon).toBe(BAR.notSaved.replace('{steps}', VIEWS.map((view) => NAMES[view]).join(', ')));
  expect(await a.marks()).toEqual(VIEWS.map((view) => `${ITEM[view]} unsaved`));
  await a.picture('changed');
  // Back and Forward go through the steps, and nothing asks or is lost.
  await page.goBack();
  await a.shown('policy');
  await page.goBack();
  await a.shown('application');
  expect([await a.question.count(), await a.notice.inputValue(), await a.floor.inputValue(), closing]).toEqual([0, '7', '5.00', []]);
  await page.goForward();
  await a.shown('policy');
  const before = await everything(), at = await lastEvent();
  expect(await everything(), 'nothing is saved by moving').toBe(before);
  posts.length = 0;
  await a.save.dblclick();
  await a.answer(LEAVE.saveConfirmConfirm);
  await a.saved();
  expect(posts.length, 'a double click, four steps, one request').toBe(1);
  expect(await typeRow()).toMatchObject({ name: 'Fictional Annual Leave', allowNegativeBalance: true, maxNegativeBalance: '5.00', minAdvanceDays: 7, defaultEntitlementTemplateLineageId: standard });
  expect((await eventsSince(at)).sort()).toEqual(['leave-type.default-entitlement-table.set', 'leave-type.updated', 'leave-type.updated', 'leave-type.updated']);
  expect([await a.marks(), await a.save.isDisabled(), a.address()]).toEqual([[], true, addressOf('policy', annual)]);
  await a.go('tables');
  expect([await a.defaultTable.inputValue(), await a.marks()]).toEqual([standard, []]);
  await a.picture('saved-tables');
  await page.locator(`a[href*="editTemplate=${clerk}"]`).first().click();
  await a.table();
  expect([await a.tableName.inputValue(), a.address()], 'the table opens as it is saved').toEqual(['Fictional Clerk Table', addressOf('tables', annual, `&editTemplate=${clerk}`)]);
  expect(closing, 'nothing is unsaved, so nothing asks').toEqual([]);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await a.shown('tables');
  await a.table();
  expect([await a.tableName.inputValue(), closing], 'a reload opens the same step with the same table').toEqual(['Fictional Clerk Table', []]);

  // ── Refused on one step ──────────────────────────────────────────────────────────────────────────────────────────
  await a.open(addressOf('policy', annual), 'policy');
  await a.floor.fill('8');
  await a.go('application');
  const minimum = a.step('application').locator('input[name="minDaysPerApplication"]'), longest = a.step('application').locator('input[name="maxConsecutiveDays"]');
  await minimum.fill('5');
  await page.getByTestId('limit-consecutive').locator('input[type="radio"][value="limited"]').check();
  await longest.fill('2');
  await a.go('type');
  await a.name.fill('Fictional Third Name');
  const untouched = await everything(), then = await lastEvent();
  await a.save.click();
  await a.answer(LEAVE.saveConfirmConfirm);
  await a.shown('application');
  expect(await a.saveBar.getByRole('alert').innerText()).toBe(BAR.failed.replace('{steps}', NAMES.application));
  expect(await a.marks()).toEqual(['leaveTypes unsaved', 'leavePolicy unsaved', 'leaveApplicationRules failed']);
  await page.locator('form[data-card-problem="true"] [role="alert"]').first().waitFor();
  await a.picture('refused');
  expect([await everything(), await eventsSince(then)], 'nothing of the other steps is saved').toEqual([untouched, []]);
  expect([await a.name.inputValue(), await a.floor.inputValue(), Number(await minimum.inputValue()), Number(await longest.inputValue())], 'and everything typed is still there').toEqual(['Fictional Third Name', '8.00', 5, 2]);

  // ── The reminder ─────────────────────────────────────────────────────────────────────────────────────────────────
  const title = LEAVE.workspaceSaveFirstTitle.replace('{name}', 'Fictional Annual Leave');
  await page.getByTestId('leave-settings-back').click();
  await a.question.waitFor();
  expect(await a.question.innerText()).toContain(title);
  expect(await a.question.innerText()).toContain(LEAVE.workspaceSaveFirstDescription.replace('{steps}', [NAMES.type, NAMES.policy, NAMES.application].join(', ')));
  await a.picture('reminder');
  await a.answer(LEAVE.save);
  await a.question.getByText(LEAVE.saveConfirmTitle).waitFor();
  await a.answer(LEAVE.saveConfirmConfirm);
  await a.saveBar.getByRole('alert').waitFor();
  await page.waitForTimeout(500);
  expect([a.address().startsWith(TYPES), await a.current(), await everything()], 'refused: HR stays, and nothing is saved').toEqual([true, ITEM.application, untouched]);
  await longest.fill('9');
  await page.getByTestId('leave-settings-back').click();
  await a.answer(LEAVE.save);
  await a.question.getByText(LEAVE.saveConfirmTitle).waitFor();
  await a.answer(LEAVE.saveConfirmConfirm);
  await expect.poll(a.address, soon).toBe(LEAVE_SETTINGS_HREF);
  expect(await typeRow()).toMatchObject({ name: 'Fictional Third Name', maxNegativeBalance: '8.00', minDaysPerApplication: '5.00', maxConsecutiveDays: '9.00' });
  expect(closing, 'and the browser did not ask as well').toEqual([]);

  // ── Two administrators ───────────────────────────────────────────────────────────────────────────────────────────
  const z = await reviewer(second);
  await a.open(addressOf('application', annual), 'application');
  await a.notice.fill('10');
  await z.open(addressOf('application', annual), 'application');
  await z.notice.fill('12');
  await z.save.click();
  await z.saved();
  // The step that is read now brings a newer page; the section HR is working on stays what it was drawn with.
  await a.go('tables');
  await a.save.click();
  await a.shown('application');
  await page.locator('form[data-card-problem="true"]').getByText(BAR.changedMeanwhile).waitFor();
  expect([(await typeRow()).minAdvanceDays, await a.notice.inputValue()], 'refused; the other one\'s stays, and so does what HR typed').toEqual([12, '10']);
  await a.picture('changed-meanwhile');
  await a.saveBar.getByRole('button', { name: LEAVE.discardChanges, exact: true }).click();
  await a.answer(LEAVE.discardChanges);
  await expect.poll(() => a.notice.inputValue(), soon).toBe('12');
  // Different sections are both saved, and each page then shows the other's.
  await a.go('policy');
  await a.floor.fill('6');
  await z.notice.fill('4');
  await z.save.click();
  await z.saved();
  await a.save.click();
  await a.saved();
  expect(await typeRow()).toMatchObject({ maxNegativeBalance: '6.00', minAdvanceDays: 4 });
  await a.go('application');
  await expect.poll(() => a.notice.inputValue(), soon).toBe('4');
  await z.context.close();

  // ── Without a connection ─────────────────────────────────────────────────────────────────────────────────────────
  await a.notice.fill('5');
  offline = true;
  await a.context.setOffline(true);
  await a.save.click();
  await a.saveBar.getByText(BAR.saveOffline, { exact: true }).waitFor();
  expect([await a.notice.inputValue(), (await typeRow()).minAdvanceDays]).toEqual(['5', 4]);
  await a.picture('offline');
  await a.context.setOffline(false);
  offline = false;
  await a.save.click();
  await a.saved();
  expect((await typeRow()).minAdvanceDays).toBe(5);

  // ── A Save that is stored, and its answer lost on the way ────────────────────────────────────────────────────────
  const SAVE = '**/admin/leave-config/types**';
  await a.notice.fill('7');
  await page.route(SAVE, async (route) => {
    const request = route.request();
    if (request.method() !== 'POST' || !request.postData()?.includes('minAdvanceDays')) return route.fallback();
    await route.fetch({ timeout: 90_000 });
    await route.abort();
  });
  await a.save.click();
  await a.saveBar.getByText(BAR.saveNoAnswer, { exact: true }).waitFor();
  expect([await a.notice.inputValue(), (await typeRow()).minAdvanceDays], 'it is stored, and the page says that it cannot know').toEqual(['7', 7]);
  await page.unroute(SAVE);
  await a.save.click();
  await page.locator('form[data-card-problem="true"]').getByText(BAR.changedPerhapsByYou).waitFor();
  await a.picture('answer-lost');
  await a.saveBar.getByRole('button', { name: LEAVE.discardChanges, exact: true }).click();
  await a.answer(LEAVE.discardChanges);
  await expect.poll(a.marks, soon).toEqual([]);
  await expect.poll(() => a.notice.inputValue(), soon).toBe('7');

  // ── Closing and reloading ask in the browser's words ─────────────────────────────────────────────────────────────
  await a.notice.fill('6');
  await expect.poll(() => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), { ...soon, message: 'the page knows of the change' }).toBe(true);
  closing.length = 0;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await a.shown('application');
  expect([closing, await a.notice.inputValue()]).toEqual([['beforeunload'], '7']);

  // ── The switch of carry forward keeps its own question, after what is unsaved ────────────────────────────────────
  await a.open(addressOf('tables', annual, '&carryCompare=1'), 'tables');
  const carrySwitch = page.getByTestId('table-carry-confirm');
  await a.go('application');
  await a.notice.fill('8');
  await a.go('tables');
  await carrySwitch.click();
  expect(await a.question.innerText()).toContain(BAR.saveFirst.title);
  await a.answer(LEAVE.save);
  await a.saved();
  expect([(await typeRow()).minAdvanceDays, (await typeRow()).carryByTableFromYear], 'saved first; the switch waits to be pressed again').toEqual([8, null]);
  await carrySwitch.click();
  await a.question.getByText(en.admin.entitlementTemplates.tableCarryConfirmTitle).waitFor();
  await a.answer(en.components.confirmSubmit.confirm);
  await expect.poll(async () => (await typeRow()).carryByTableFromYear, soon).toBeGreaterThan(2026);
  await a.shown('tables');
  expect(a.address(), 'it comes back to its step').toContain(`view=tables&leaveType=${annual}`);

  // ── Entitlement Tables without a leave type ──────────────────────────────────────────────────────────────────────
  const ALL = '/admin/leave-config/entitlement-tables';
  const visit = async () => {
    expect((await preview!.goto(page, ALL, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), ALL).toBe(200);
    await page.getByTestId('entitlement-table-choose-type').waitFor();
    await page.waitForLoadState('networkidle');
  };
  await visit();
  expect([await a.saveBar.count(), await page.getByTestId('entitlement-table-form').count()], 'no Save and no form where there are no steps').toEqual([0, 0]);
  await page.locator(`a[href*="editTemplate=${clerk}"]`).first().click();
  await a.shown('tables');
  await a.table();
  expect(a.address(), 'Edit opens the table on its own step').toBe(addressOf('tables', annual, `&editTemplate=${clerk}`));
  await a.tableName.fill('Fictional Clerk Table Two');
  await page.getByTestId('entitlement-drawer-save').click();
  await a.drawer.waitFor({ state: 'detached' });
  await a.saved();
  expect((await version(clerk)).map((v) => v.name)).toEqual(['Fictional Clerk Table Two']);
  await visit();
  const choose = page.getByTestId('entitlement-table-choose-type');
  await choose.locator('select').selectOption(annual);
  await choose.getByRole('button').click();
  await a.shown('tables');
  await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams), soon).toEqual({ view: 'tables', leaveType: annual, newTable: '1' });
  await page.getByTestId('entitlement-table-create').waitFor();

  // ── No Balance ───────────────────────────────────────────────────────────────────────────────────────────────────
  await a.open(addressOf('policy', study), 'policy');
  await a.negative.check();
  await a.floor.fill('4');
  await a.go('application');
  await a.notice.fill('2');
  await a.go('type');
  await page.getByRole('radio', { name: en.admin.leaveConfigTypes.entitlementType.none }).click();
  await page.getByTestId('no-balance-not-saved').waitFor();
  expect(await page.getByTestId('no-balance-not-saved').getByRole('listitem').allInnerTexts()).toEqual([`${NAMES.policy}: ${LEAVE.negativeBalanceSectionTitle}`]);
  await a.picture('no-balance');
  await a.answer(en.admin.leaveConfigTypes.entitlementType.confirmButton);
  expect(await a.marks()).toEqual(['leaveTypes unsaved', 'leaveApplicationRules unsaved']);
  await a.save.click();
  await a.answer(LEAVE.saveConfirmConfirm);
  await a.saved();
  expect(await typeRow(study)).toMatchObject({ entitlementType: 'none', allowNegativeBalance: false, maxNegativeBalance: null, minAdvanceDays: 2 });
  await expect.poll(() => a.steps.locator('li').count(), { ...soon, message: 'without Entitlement Table' }).toBe(3);
  expect(await a.marks()).toEqual([]);

  // ── The old addresses, and a place on the page ───────────────────────────────────────────────────────────────────
  for (const [old, view, now] of [
    [`/admin/leave-config/policy?leaveType=${annual}`, 'policy', addressOf('policy', annual)],
    [`/admin/leave-config/entitlement-tables?leaveType=${annual}&editTemplate=${clerk}`, 'tables', addressOf('tables', annual, `&editTemplate=${clerk}`)],
  ] as const) {
    await a.open(old, view);
    await expect.poll(a.address, { ...soon, message: old }).toBe(now);
  }
  /** The top of a place is inside the part of its step that scrolls. */
  const arrives = (view: View, id: string) => expect.poll(() => page.evaluate(([step, at]) => {
    const [place, body] = [document.getElementById(at)?.getBoundingClientRect(), document.querySelector(`[data-leave-step="${step}"]`)!.getBoundingClientRect()];
    return place !== undefined && place.height > 0 && place.top >= body.top - 1 && place.top < body.bottom;
  }, [view, id] as const), { ...soon, message: `the link arrives at ${id}` }).toBe(true);
  // 45febbb2 — the list of employees stood under the tables: a saved link to it opens its drawer now.
  const coverage = page.getByRole('dialog', { name: en.admin.entitlementCoverage.title });
  await a.open(`/admin/leave-config/entitlement-tables?leaveType=${annual}#employee-coverage`, 'tables');
  await coverage.getByTestId('coverage-row').first().waitFor();
  await expect.poll(a.address, soon).toBe(addressOf('tables', annual, '&coverage=1'));

  // ── The links of Generate Entitlement ────────────────────────────────────────────────────────────────────────────
  const last = tables.at(-1)!, asked = closing.length;
  const [someone] = await owner.db.select({ id: s.employment.id }).from(s.employment).innerJoin(s.appUser, eq(s.appUser.personId, s.employment.personId)).where(eq(s.appUser.id, second));
  await a.open(leaveTypeSectionHref(annual, 'earning'), 'policy');
  await arrives('policy', `section-earning-${annual}`);
  await a.open(leaveConfigTabHref(LEAVE_TABLES_HREF, annual), 'tables');
  await page.getByTestId('entitlement-table-list').waitFor();
  expect(await page.getByRole('dialog').count()).toBe(0);
  await a.open(entitlementTableHref(annual, last), 'tables');
  await arrives('tables', `table-${last}`);
  await a.open(employeeEntitlementHref(someone!.id, { leaveTypeId: annual }), 'tables');
  await page.getByRole('dialog', { name: 'Fictional Second Reviewer' }).getByTestId('coverage-drawer-result').waitFor();
  await a.open(employeeCoverageHref(annual, { status: 'uncovered' }), 'tables');
  await expect.poll(() => coverage.getByTestId('coverage-panel').getAttribute('aria-busy'), soon).toBe('false');
  expect(new URL(page.url()).searchParams.get('status')).toBe('uncovered');
  expect(await coverage.getByTestId('coverage-row').getByText(en.admin.entitlementCoverage.status.uncovered).count(), 'only employees without a table').toBe(await coverage.getByTestId('coverage-row').count());
  expect(closing.length, 'nothing was unsaved, so nothing asked').toBe(asked);

  // ── Time and memory with sixteen tables ──────────────────────────────────────────────────────────────────────────
  const measured = await measureLeaveSteps(page, VIEWS.map((view) => ({ item: ITEM[view], href: addressOf(view, annual) })), (href) => preview!.goto(page, href, { waitUntil: 'domcontentloaded', timeout: 180_000 }));
  checks.measured = measured;
  console.info('LEAVE_ONE_SAVE_MEASURED ' + JSON.stringify(measured));
  expect(measured.after.heapMb, 'all steps open are no burden to a browser').toBeLessThan(400);

  writeFileSync(join(evidence, '10581fd1-one-save-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  expect(errors, 'no error in the browser').toEqual([]);
  await a.context.close();
  await preview.stop();
}, 900_000);
