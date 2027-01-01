/**
 * Board dea9ee30: THE AUTOMATIC ENTITLEMENT SCHEDULER ON THE REAL PAGE, in a real browser (Turbopack preview, test database, a
 * fictional HR administrator), in the frame of a leave type's screen (10581fd1). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *   · 80f9d462: it stands on Leave Policy. HR turns it on, reads that it stays off without an employee group, ticks both, takes a tick
 *     of Allow proration off and saves with the button at the top; the rows that are stored, and what the section says after it.
 *     Nothing moves or scrolls meanwhile;
 *   · the states of the approved picture at 1440 and 375 pixels, in English and Tamil: nothing slides sideways.
 *
 * Six languages, three widths and three engines are in test/dea9ee30-automatic-scheduler.browser.test.tsx. The focused workflow
 * installs the pinned Noto fonts only beside test/security-center-sidebar.dom.test.tsx: select this file together with it, or the
 * widths of Tamil are recorded but not judged (test/helpers/script-fonts.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import { slotOn } from '../lib/leave-schedule';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'dea9ee30 rendered cleanup failed');
}, 30_000);

const RAW = { en, ta } as const;
type Locale = keyof typeof RAW;
const SIZES = [[1440, 900], [375, 812]] as const;
const soon = { timeout: 60_000 };

/** Every button of the bar, step, field, label and sentence of the page as it stands in the window, and how far it is scrolled. What
 *  the bar says and the open list are left out. */
const places = (page: Page) => page.evaluate(() => ({
  scrolled: [document.querySelector('main')!.scrollTop, document.querySelector('[data-testid="leave-type-scroll-body"]')!.scrollTop],
  at: [...document.querySelectorAll('main :is(h1, legend, label, p, input:not([type="hidden"]), button, a)')]
    .filter((el) => !el.closest('.sr-only, [data-testid="tab-save-says"], [role="listbox"]') && !el.parentElement?.closest('div.absolute'))
    .map((el) => { const r = el.getBoundingClientRect(); return [el.tagName, ...[r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2)].join(' '); }),
}));
const sideways = (page: Page) => page.evaluate(() => [document.documentElement, document.querySelector('main')!, document.querySelector('[data-testid="leave-type-scroll-body"]')!].map((el) => el.scrollWidth - el.clientWidth));

it('the section on Leave Policy: turned on, saved with the button at the top, and shown as approved', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-dea9ee30-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const subject = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Schedule Reviewer', primaryEmail: 'schedule-reviewer@fixture.invalid' },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const add = async (code: string, name: string, values: Partial<typeof s.leaveType.$inferInsert>) =>
    (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'working_days', yearCycleOverride: 'c2c', ...values }).returning({ id: s.leaveType.id }))[0]!.id;
  // 80f9d462: given on 1 January, so both ticks of Allow proration can be used; Monthly Accrual greys them.
  const annual = await add('FIC_ANNUAL', 'Fictional Annual Leave', { role: 'annual', accrualMethod: 'grant_on_hire_prorated' });
  const study = await add('FIC_STUDY', 'Fictional Study Leave', { accrualMethod: 'earned_monthly', accrualDay: 1 });
  const unset = await add('FIC_UNSET', 'Fictional Leave Without Method', { accrualUnconfigured: new Date() });
  const stored = async () => (await owner.db.select().from(s.leaveTypeSchedule).where(eq(s.leaveTypeSchedule.leaveTypeId, annual)))[0];

  const origin = 'http://127.0.0.1:3195';
  preview = new OwnedVisualPreview(origin, join(evidence, 'dea9ee30-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const errors: string[] = [], checks: Record<string, unknown> = {};
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));

  const settled = async () => {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // What ends by itself has ended, and nothing scrolls any more.
    let before = '';
    await expect.poll(async () => {
      const now = JSON.stringify((await places(page)).scrolled) + await page.evaluate(() => document.getAnimations()
        .filter((a) => a.playState === 'running' && a.timeline instanceof DocumentTimeline && a.effect?.getComputedTiming().iterations !== Infinity).length);
      const still = now === before && now.endsWith(']0');
      before = now;
      return still;
    }, soon).toBe(true);
  };
  const card = page.getByTestId('automatic-scheduler');
  const open = async (id: string, locale: Locale, [width, height]: readonly [number, number]) => {
    await cookie(LOCALE_COOKIE, locale);
    await page.setViewportSize({ width, height });
    expect((await preview!.goto(page, leaveTypeScreenHref(id, 'policy'), { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await card.filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => card.count(), soon).toBe(1);
    // The product opens dark; the approved pictures are light.
    await page.evaluate(() => { document.documentElement.classList.remove('dark'); document.documentElement.style.colorScheme = 'light'; });
    await settled();
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|leaveTypeSchedule|leaveTypeProration/);
  };
  /** The section in the page, and on its own in a window that holds all of it. */
  const pictures = async (name: string, width: number, height: number) => {
    await card.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await settled();
    await page.screenshot({ path: join(evidence, `dea9ee30-${name}-page.png`) });
    await page.setViewportSize({ width, height: 2_400 });
    await settled();
    await card.screenshot({ path: join(evidence, `dea9ee30-${name}.png`), animations: 'disabled' });
    await page.setViewportSize({ width, height });
    await settled();
  };
  const T = en.admin.leaveTypeSchedule;
  const bar = page.getByTestId('tab-save-bar');
  const save = bar.getByRole('button', { name: en.admin.leave.save, exact: true });
  const enable = card.getByRole('switch'), time = card.getByLabel(T.time, { exact: true });
  const boxes = card.getByRole('group', { name: T.groups, exact: true }).getByRole('checkbox');
  const ticks = card.getByTestId('allow-proration').getByRole('checkbox');
  /** Pressed until the page answers: it does only once its browser part has started, and then the times can be opened. */
  const turnOn = async () => {
    await expect.poll(async () => { if (!(await enable.isChecked())) await enable.evaluate((el: HTMLInputElement) => el.click()); await page.waitForTimeout(100); return time.isEnabled(); }, soon).toBe(true);
    expect(await enable.isChecked()).toBe(true);
  };

  // ── HR sets it up, at 1440 pixels ────────────────────────────────────────────────────────────────────────────────
  await open(annual, 'en', SIZES[0]);
  expect(await page.getByTestId('automatic-scheduler-state').innerText()).toBe(T.disabled);
  expect([await time.innerText(), await time.isDisabled(), await enable.isChecked()]).toEqual(['12:00 AM', true, false]);
  await pictures('before-1440-en', ...SIZES[0]);
  await boxes.first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await settled();
  const before = await places(page);
  expect(before.at.length, 'non-vacuous').toBeGreaterThan(30);
  const still = async (when: string) => { await settled(); expect(await places(page), when).toEqual(before); expect(await sideways(page), when).toEqual([0, 0, 0]); };
  await turnOn();
  await still('turned on');
  expect(await card.getByRole('status').innerText()).toBe(T.noGroup);
  expect(await save.isDisabled(), 'it would stay off, so there is nothing to save').toBe(true);
  await pictures('no-group-1440-en', ...SIZES[0]);
  await boxes.first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await still('scrolled back');
  await time.click();
  const list = card.getByRole('listbox');
  expect(await list.getByRole('option').count()).toBe(24);
  const room = await list.evaluate((el) => {
    const own = el.parentElement!.getBoundingClientRect(), cards = el.closest('[data-testid="leave-type-scroll-body"]')!.getBoundingClientRect();
    return { own: [own.top, own.bottom], cards: [cards.top, cards.bottom], whole: own.top >= cards.top && own.bottom <= cards.bottom };
  });
  expect(room.whole, JSON.stringify(room)).toBe(true);
  await still('the times are open');
  await page.screenshot({ path: join(evidence, 'dea9ee30-times-1440-en-page.png') });
  await list.getByRole('option', { name: '6:00 AM', exact: true }).click();
  expect(await time.innerText()).toBe('6:00 AM');
  for (const box of await boxes.all()) await box.check();
  await ticks.last().uncheck();
  await still('set');
  await save.click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  expect(await stored()).toMatchObject({ enabled: true, runHour: 6, includeExisting: true, includeNewJoiners: true, savedBy: b.adminUserId });
  // Resignees no longer keep only a part, from today on, for this leave type alone.
  expect(await owner.db.select({ type: s.leaveTypeProrationRule.leaveTypeId, joiners: s.leaveTypeProrationRule.prorateJoiners, leavers: s.leaveTypeProrationRule.prorateLeavers }).from(s.leaveTypeProrationRule).where(eq(s.leaveTypeProrationRule.leaveTypeId, annual)))
    .toContainEqual({ type: annual, joiners: true, leavers: false });
  await expect.poll(() => page.getByTestId('automatic-scheduler-state').innerText(), soon).toBe(T.enabled);
  const status = card.getByTestId('automatic-scheduler-status');
  // Nobody has run it yet. The background process has two hours to look at a schedule that was saved a moment ago.
  expect(await status.locator('dd').allInnerTexts()).toEqual([T.enabled, T.never, expect.stringMatching(/^\d{2}-\w{3}-\d{4}, 6:00 AM$/)]);
  expect((await places(page)).scrolled, 'the page stays where it was').toEqual(before.scrolled);

  // ── The states of the approved picture ───────────────────────────────────────────────────────────────────────────
  // It ran at 12:00 AM today: leave for 6 employees, 1 failed. The background process was heard from a moment ago.
  const today = todayInKualaLumpur(new Date()), slot = slotOn(today, 0).at;
  await owner.db.insert(s.leaveGenerationRun).values({
    tenantId: b.tenantId, leaveYear: Number(today.slice(0, 4)), targetMode: 'criteria', leaveTypeIds: [annual], executionType: 'scheduler', employeeGroup: 'existing', slotAt: slot, startedAt: slot, status: 'partial',
    summary: { v: 1, types: [{ leaveTypeId: annual, added: 6, days: 6, upToDate: 0, notGranted: {}, failed: 1 }], notGranted: {} },
  });
  for (const locale of ['en', 'ta'] as const) {
    const words = RAW[locale].admin.leaveTypeSchedule;
    for (const [width, height] of SIZES) {
      for (const [state, id] of [['on', annual], ['before', study], ['no-method', unset]] as const) {
        await owner.db.update(s.leaveTypeSchedule).set({ checkedAt: new Date() }).where(eq(s.leaveTypeSchedule.leaveTypeId, annual));
        await open(id, locale, [width, height]);
        const where = `${state}-${width}-${locale}`;
        expect(await page.getByTestId('automatic-scheduler-state').textContent(), where).toBe(state === 'on' ? words.enabled : words.disabled);
        if (state === 'on') {
          const rows = await status.locator('dd').allInnerTexts();
          expect([rows[1], rows[2]], where).toEqual([expect.stringMatching(/^\d{2}-\w{3}-\d{4}, 12:00 AM/), expect.stringMatching(/^\d{2}-\w{3}-\d{4}, 6:00 AM$/)]);
        }
        if (state === 'no-method') expect(await page.getByTestId('automatic-scheduler-blocked').innerText(), where).toBe(words.refused.no_method);
        const proration = RAW[locale].admin.leaveTypeProration;
        expect(await page.getByTestId('allow-proration-why').innerText(), where).toBe(state === 'before' ? proration.why.earned : proration.always);
        expect(await ticks.evaluateAll((all: HTMLInputElement[]) => all.map((tick) => [tick.checked, tick.disabled])), where)
          .toEqual(state === 'on' ? [[true, false], [false, false]] : [[true, state === 'before'], [true, state === 'before']]);
        const slides = await sideways(page);
        const spills = await card.evaluate((el) => [...el.querySelectorAll<HTMLElement>('p, dt, dd, button, a, h3, legend, label, span')]
          .filter((x) => !x.closest('.sr-only') && x.clientWidth > 1 && x.scrollWidth - x.clientWidth > 1).map((x) => x.textContent?.slice(0, 60)));
        checks[where] = { slides, spills, judged: canDraw(locale) };
        if (canDraw(locale)) {
          expect.soft(slides, `${where}: nothing slides sideways`).toEqual([0, 0, 0]);
          expect.soft(spills, `${where}: nothing runs out of its box`).toEqual([]);
        }
        await pictures(where, width, height);
      }
    }
  }

  writeFileSync(join(evidence, 'dea9ee30-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  expect(errors, 'no error in the browser').toEqual([]);
  await page.close();
  await context.close();
  await preview.stop();
}, 600_000);
