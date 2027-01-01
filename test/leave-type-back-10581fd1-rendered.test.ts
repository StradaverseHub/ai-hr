/**
 * Board 10581fd1 — THE BROWSER'S BACK FROM A LEAVE TYPE THAT IS A DOCUMENT OF ITS OWN, on the real pages with Next's router (Turbopack
 * preview, test database, a fictional HR administrator), in Chrome:
 *
 *   · opened by a click on a list that is still loading, in a browser that asks nothing itself: no question to the step before, then
 *     ours; Stay keeps the step and the value, Leave shows the list in one press;
 *   · opened by a link on another site, reloaded on its second step: the same, also when the router draws the page again while HR is
 *     being brought back, and when Back is pressed twice; Save in the question saves and goes on;
 *   · saved by the bar: the next Back leaves in one press, without a question;
 *   · the list is the first page of the document and takes four seconds after Leave: HR is not asked again, the list gets no second
 *     entry, and one press goes on from it.
 *
 * The same in three engines, with a small page in place of the real one: test/leave-type-back-10581fd1.browser.test.tsx.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '10581fd1 rendered cleanup failed');
}, 30_000);

const TYPES = '/admin/leave-config/types';
const ELSEWHERE = 'http://elsewhere.test/';
const LEAVE = en.admin.leave;
const soon = { timeout: 60_000 };

it('Back from a leave type that is a document of its own asks as it does everywhere else', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-10581fd1-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const subject = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Leave Reviewer', primaryEmail: 'leave-back-reviewer@fixture.invalid' },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const study = (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'FIC_STUDY', name: 'Fictional Study Leave', paid: true, counting: 'working_days', yearCycleOverride: 'c2c' }).returning({ id: s.leaveType.id }))[0]!.id;
  const storedNotice = async () => (await owner.db.select({ notice: s.leaveType.minAdvanceDays }).from(s.leaveType).where(eq(s.leaveType.id, study)))[0]!.notice;
  const untouched = await storedNotice();

  const origin = 'http://127.0.0.1:3188';
  const TYPE = `${TYPES}?leaveType=${study}`;
  preview = new OwnedVisualPreview(origin, join(evidence, '10581fd1-back-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();

  /** A browser of its own. `silent`: it has no question of its own before a page is left, as Safari on an iPhone. */
  const someone = async ({ silent }: { silent: boolean }) => {
    const context = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([['dev_user', b.adminUserId], [LOCALE_COOKIE, 'en']].map(([name, value]) => ({ name: name!, value: value!, url: origin })));
    if (silent) await context.addInitScript(() => window.addEventListener('beforeunload', (event) => event.stopImmediatePropagation(), true));
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    /** The questions the browser asked in its own words; answered with Stay. */
    const native: string[] = [];
    page.on('dialog', (dialog) => { native.push(dialog.type()); void dialog.dismiss().catch(() => {}); });
    await page.route(`${ELSEWHERE}**`, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Fictional</title><a href="${origin}${TYPE}">Study leave</a>` }));
    const address = () => page.url().replace(origin, '');
    const body = page.getByTestId('leave-type-scroll-body').filter({ visible: true });
    const question = page.getByRole('alertdialog');
    const notice = body.locator('input[name="minAdvanceDays"]');
    const bar = page.getByTestId('tab-save-bar');
    const current = () => page.getByTestId('step-progress').locator('li[data-state="current"]').getAttribute('data-step');
    /** The leave type is drawn and React has taken its steps over, so a press or a typed word is not lost. */
    const ready = async () => {
      await body.first().waitFor();
      await page.waitForFunction(() => {
        const controls = [...document.querySelectorAll('main :is(button, input:not([type="hidden"]), select, textarea, a[href])')];
        return controls.length > 0 && controls.every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber')));
      });
    };
    return {
      page, native, address, question, notice, bar, current, ready,
      /** Whether the document HR is in was opened with the leave type's address, and not by the router. */
      ownDocument: () => page.evaluate(() => new URL((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).name).search.includes('leaveType=')),
      back: () => page.evaluate(() => window.history.back()),
      answer: (words: string) => question.getByRole('button', { name: words, exact: true }).click(),
      rules: async () => {
        await page.getByTestId('step-progress').locator('li[data-step="leaveApplicationRules"] a').click();
        await expect.poll(current, soon).toBe('leaveApplicationRules');
        await notice.waitFor();
      },
      change: async (value: string) => {
        await notice.fill(value);
        await expect.poll(() => bar.getByRole('button', { name: LEAVE.save, exact: true }).isEnabled(), soon).toBe(true);
      },
      /** Our question is there, once, and HR is where they were. */
      asked: async (step: string) => {
        await question.waitFor();
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(300);
        expect(await question.allInnerTexts()).toEqual([expect.stringContaining(LEAVE.workspaceSaveFirstTitle.replace('{name}', 'Fictional Study Leave'))]);
        expect([address(), await current(), native]).toEqual([TYPE, step, []]);
      },
    };
  };

  // ── A click on the list before React has taken it over ───────────────────────────────────────────────────────────
  const a = await someone({ silent: true });
  // Opened once before, so that the development server has compiled both.
  await preview.goto(a.page, TYPE, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await a.ready();
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  // Only the scripts: without its styles the page would not be shown at all.
  await a.page.route('**/_next/static/**', async (route) => {
    if (route.request().resourceType() === 'script') await held;
    await route.continue().catch(() => {});
  });
  await a.page.goto(origin + TYPES, { waitUntil: 'commit', timeout: 180_000 });
  const link = a.page.getByTestId(`leave-type-open-${study}`);
  await link.waitFor();
  expect(await link.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__react'))), 'the list does not answer yet').toBe(false);
  await link.click({ noWaitAfter: true });
  await expect.poll(a.address, soon).toBe(TYPE);
  release();
  await a.ready();
  await a.page.unroute('**/_next/static/**');
  expect(await a.ownDocument(), 'the browser opened a new document').toBe(true);
  await a.rules();
  await a.change('7');
  await a.back();
  await expect.poll(a.current, soon).toBe('leaveTypes');
  await a.page.waitForTimeout(500);
  expect([await a.question.count(), a.address()], 'Back to the step before asks nothing').toEqual([0, TYPE]);
  await a.back();
  await a.asked('leaveTypes');
  await a.answer(LEAVE.workspaceLeaveUnsavedStay);
  await a.question.waitFor({ state: 'detached' });
  await a.rules();
  expect(Number(await a.notice.inputValue()), 'Stay keeps the change').toBe(7);
  await a.back();
  await expect.poll(a.current, soon).toBe('leaveTypes');
  await a.back();
  await a.asked('leaveTypes');
  await a.answer(LEAVE.workspaceLeaveUnsavedLeave);
  await expect.poll(a.address, { ...soon, message: 'one press, and the list is there' }).toBe(TYPES);
  await a.page.getByTestId('leave-type-search').waitFor();
  expect([await storedNotice(), a.native], 'nothing is saved by leaving').toEqual([untouched, []]);
  await a.page.context().close();

  // ── A link on another site, a reload, and the router in between ──────────────────────────────────────────────────
  const z = await someone({ silent: false });
  await z.page.goto(ELSEWHERE);
  await z.page.getByRole('link').click();
  await z.ready();
  await z.rules();
  await z.page.reload({ waitUntil: 'domcontentloaded' });
  await z.ready();
  await expect.poll(z.current, soon).toBe('leaveApplicationRules');
  await z.change('6');
  await z.back();
  await expect.poll(z.current, soon).toBe('leaveTypes');
  await z.page.waitForTimeout(500);
  expect([await z.question.count(), z.address()]).toEqual([0, TYPE]);
  for (const between of [0, 1, 3]) {
    await z.page.evaluate((ms) => {
      // Heard of with the guard (lib/back-gate.ts), which keeps the event from every listener after it.
      const gates = (window as unknown as Record<symbol, Set<() => void>>)[Symbol.for('aihr.backGates')]!;
      const refresh = () => {
        gates.delete(refresh);
        setTimeout(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh(), ms);
      };
      gates.add(refresh);
      window.history.back();
    }, between);
    await z.asked('leaveTypes');
    await z.back();
    await z.asked('leaveTypes');
    await z.answer(LEAVE.workspaceLeaveUnsavedStay);
    await z.question.waitFor({ state: 'detached' });
  }
  await z.back();
  await z.asked('leaveTypes');
  await z.answer(LEAVE.save);
  await expect.poll(z.address, { ...soon, message: 'saved, and gone in one press' }).toBe(ELSEWHERE);
  expect([await storedNotice(), z.native]).toEqual([6, []]);

  // ── Saved by the bar: nothing is left to ask about, and nothing to press twice ───────────────────────────────────
  await z.page.getByRole('link').click();
  await z.ready();
  await z.rules();
  await z.change('5');
  await z.bar.getByRole('button', { name: LEAVE.save, exact: true }).click();
  await expect.poll(storedNotice, soon).toBe(5);
  await expect.poll(() => z.bar.getByRole('button', { name: LEAVE.save, exact: true }).isDisabled(), soon).toBe(true);
  await z.page.waitForLoadState('networkidle');
  await z.back();
  await expect.poll(z.current, soon).toBe('leaveTypes');
  await z.back();
  await expect.poll(z.address, soon).toBe(ELSEWHERE);
  expect(z.native).toEqual([]);
  await z.page.context().close();

  // ── The list is the first page of the document, and takes its time after Leave ───────────────────────────────────
  const w = await someone({ silent: false });
  const history = () => w.page.evaluate(() => {
    const api = (window as unknown as { navigation: { entries: () => { url: string }[]; currentEntry: { index: number } } }).navigation;
    return { length: window.history.length, entries: api.entries().map((entry) => entry.url.replace(location.origin, '')), index: api.currentEntry.index };
  });
  let asksForTheList = 0;
  const slowList = (url: URL) => url.pathname === TYPES && url.searchParams.has('_rsc') && !url.searchParams.has('leaveType');
  await w.page.goto(ELSEWHERE);
  await w.page.goto(origin + TYPES, { waitUntil: 'domcontentloaded' });
  const fromTheList = w.page.getByTestId(`leave-type-open-${study}`);
  await expect.poll(() => fromTheList.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber'))), soon).toBe(true);
  await fromTheList.click();
  await w.ready();
  expect(await w.ownDocument(), 'opened by the router').toBe(false);
  await w.rules();
  await w.change('8');
  // What the router kept of the list is dropped, as after any redrawing of the whole page: it has to ask the server.
  await w.page.evaluate(() => (window as unknown as { next: { router: { refresh: () => void } } }).next.router.refresh());
  await w.page.waitForLoadState('networkidle');
  expect(Number(await w.notice.inputValue())).toBe(8);
  await w.back();
  await expect.poll(w.current, soon).toBe('leaveTypes');
  await w.back();
  await w.asked('leaveTypes');
  const before = await history();
  await w.page.route(slowList, async (route) => {
    asksForTheList++;
    await new Promise((done) => setTimeout(done, 4_000));
    await route.continue().catch(() => {});
  });
  await w.answer(LEAVE.workspaceLeaveUnsavedLeave);
  await expect.poll(w.address, soon).toBe(TYPES);
  await w.page.waitForTimeout(2_000);
  const meanwhile = { ...(await history()), leaveTypeStillThere: await w.bar.isVisible(), asked: await w.question.count() };
  await w.page.getByTestId('leave-type-search').waitFor();
  await w.page.waitForLoadState('networkidle');
  console.info('LEAVE_TYPE_BACK_SLOW_LIST ' + JSON.stringify({ asksForTheList, before, meanwhile, after: await history() }));
  expect(asksForTheList, 'the router asked the server for the list').toBeGreaterThan(0);
  expect(meanwhile).toEqual({ length: before.length, entries: before.entries, index: 0, leaveTypeStillThere: true, asked: 0 });
  expect([await history(), before.entries[0]]).toEqual([{ length: before.length, entries: before.entries, index: 0 }, TYPES]);
  await w.back();
  await expect.poll(w.address, { ...soon, message: 'one press, and HR is where they came from' }).toBe(ELSEWHERE);
  expect([w.native, await storedNotice()]).toEqual([[], 5]);
}, 900_000);
