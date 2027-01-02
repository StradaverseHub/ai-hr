/**
 * Board ea12f4c1 — ENTITLEMENT TYPE RENDERED in a real browser against the real pages (Turbopack preview, test database, a
 * fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *   · Choosing moves nothing: every heading, line, field and button of Basic Information stands at the same place before the
 *     choice, while the server is asked, after the question about days held, and after going back (English and Tamil, at 1280,
 *     768 and 375).
 *   · The steps change after Save, not while choosing: four before, three after, numbered again, with Next following.
 *   · Created, edited and opened again, both types keep their steps; the address of the hidden tab opens Basic Information.
 *   · Leave Policy of a No Balance type (d5444f97): Unpaid Leave alone, HR's own choice. Entitlement Table: the saved conditions, to read,
 *     with a table and without one.
 *   · By keyboard alone: choose, confirm, save.
 *   · In all six languages at 1280, 768 and 390 no word is missing and nothing slides sideways or is cut off.
 *
 * The focused workflow installs the pinned Noto fonts only beside test/security-center-sidebar.dom.test.tsx: select this file
 * together with it, or the widths of Tamil, Thai and Chinese are recorded but not judged (test/helpers/script-fonts.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

const CATALOGUES = { en, ms, ta, th, vi, zh };
type Locale = keyof typeof CATALOGUES;
let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'ea12f4c1 rendered cleanup failed');
}, 30_000);

const TYPES = '/admin/leave-config/types';
const FOUR = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables'];
const THREE = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules'];
const soon = { timeout: 60_000 };

/** Where every visible part of the page stands in the window. What says that something is not saved yet (the words of the save bar,
 *  the dot beside the heading) comes and goes by design, so it is left out; the bar's box and buttons are not. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!;
  const unsaved = '[data-testid="tab-save-bar"] [aria-live], [data-testid="tab-save-bar"] [aria-live] *, [data-testid^="step-marker-unsaved"]';
  const parts = [...main.querySelectorAll<HTMLElement>('h1,h2,h3,p,legend,fieldset,label,input:not([type="hidden"]),select,button,a,li,nav,section,form,[data-testid]')].filter((el) => !el.matches(unsaved));
  return parts.flatMap((el, i) => {
    const r = el.getBoundingClientRect(), own = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim();
    // The dot stands inside its heading, after the words, so a heading is measured without its right edge.
    const box = [r.x, r.y, ...(/^H[1-3]$/.test(el.tagName) ? [] : [r.width]), r.height].map(Math.round);
    return r.width && r.height ? [`${i} ${el.tagName} ${el.dataset.testid ?? el.getAttribute('name') ?? own.slice(0, 24)}: ${box.join(' ')}`] : [];
  });
});
/** How far anything slides sideways, and which of the parts this item adds has words wider than itself. */
const cutOff = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement;
  const parts = [...main.querySelectorAll<HTMLElement>('[data-testid="entitlement-type"] label, [data-testid="entitlement-type"] label > span, [data-testid="entitlement-type-refused"], [data-testid="saved-conditions"], [data-testid="saved-conditions-line"], [data-testid="unpaid-help"], [data-testid="employee-access-note"], [data-testid="step-progress"] li')];
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth), parts: parts.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.dataset.testid ?? el.dataset.step ?? (el.textContent ?? '').trim().slice(0, 40)) };
});

it('Entitlement Type: holds still while choosing, changes the steps after Save, and fits in every language', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-ea12f4c1-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const hr = adminCtx(b);
  const subject = await hireEmployee(hr, {
    person: { fullName: 'Fictional Leave Reviewer', primaryEmail: 'entitlement-type-reviewer@fixture.invalid' },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const add = async (code: string, name: string, values: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'working_days', yearCycleOverride: 'c2c', ...values }).returning({ id: s.leaveType.id }))[0]!.id;
  const CONDITIONS = { eligibility: { gender: ['female'], maritalStatus: ['married'] } as never };
  // Balance-Based, with a table and one employee who holds days; one with conditions and a table, one with conditions and no table.
  const study = await add('FIC_STUDY', 'Fictional Study Leave');
  await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: study, entryType: 'adjustment', days: '4.00', effectiveOn: '2026-01-05', reason: 'fictional' });
  const maternity = await add('MATERNITY', 'Fictional Maternity Leave', { role: 'maternity', ...CONDITIONS });
  for (const leaveTypeId of [study, maternity]) await createEntitlementTemplate(hr, { leaveTypeId, name: 'Fictional Standard Table', serviceBands: [{ fromYears: 0, toYears: null, days: 9 }], validFrom: '2024-01-01' });
  const noTable = await add('FIC_CARE', 'Fictional Care Leave', CONDITIONS);
  // No Balance: open to everybody, and one that kept conditions.
  const unpaid = await add('FIC_UNPAID', 'Fictional Unpaid Leave', { entitlementType: 'none', paid: false });
  const volunteer = await add('FIC_VOLUNTEER', 'Fictional Volunteer Leave', { entitlementType: 'none', paid: false, ...CONDITIONS });

  const origin = 'http://127.0.0.1:3188';
  preview = new OwnedVisualPreview(origin, join(evidence, 'ea12f4c1-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await cookie(LOCALE_COOKIE, 'en');
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));

  const address = () => { const url = new URL(page.url()); return url.pathname + url.search; };
  const steps = () => page.getByTestId('step-progress').locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-step')));
  const arrived = async (path: string, part: string) => {
    await page.getByTestId(part).filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    // A streamed part first lies in a hidden box at the end of the page; read before it is moved, an element is there twice.
    await expect.poll(() => page.getByTestId(part).count(), { ...soon, message: path }).toBe(1);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|admin\.leaveConfigTypes\./);
  };
  const open = async (path: string, part = 'step-progress') => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    await arrived(path, part);
  };
  const basic = (id: string) => open(`${TYPES}?leaveType=${id}`, 'entitlement-type');
  const radio = (which: 'balance' | 'none') => page.locator(`[data-testid="entitlement-type"] input[type="radio"][value="${which}"]`);
  const field = (name: string) => page.locator(`[data-testid="entitlement-type"] input[type="hidden"][name="${name}"]`).inputValue();
  const dialog = page.getByRole('alertdialog');
  const press = async (name: string) => { await dialog.getByRole('button', { name, exact: true }).click(); await dialog.waitFor({ state: 'detached' }); };
  const bar = page.getByTestId('tab-save-bar');
  const saveButton = (locale: Locale) => bar.getByRole('button', { name: CATALOGUES[locale].admin.leave.save, exact: true });
  const stored = async (id: string) => (await owner.db.select({ type: s.leaveType.entitlementType, paid: s.leaveType.paid }).from(s.leaveType).where(eq(s.leaveType.id, id)))[0]!;
  const card = (which: 'balance' | 'none') => page.locator('[data-testid="entitlement-type"] label').nth(which === 'none' ? 1 : 0);
  /** Chooses, again until the page answers: it does only once its browser part has started. */
  const choose = (which: 'balance' | 'none') => expect.poll(async () => {
    await card(which).click();
    await page.waitForTimeout(150);
    const now = await field('entitlementType');
    if (now !== which) await card(which === 'none' ? 'balance' : 'none').click();
    return now;
  }, soon).toBe(which);
  /** The page to its end: it scrolls inside, so the window is made tall for the picture. */
  const picture = async (name: string, height = 1500, steps = false) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height });
    if (steps) await page.getByTestId('step-progress').evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(evidence, `ea12f4c1-${name}.png`) });
    await page.setViewportSize(size);
    await page.waitForTimeout(200);
  };

  // ── Choosing holds still; the steps follow the save ────────────────────────────────────────────────────────────────
  for (const locale of ['en', 'ta'] as const) {
    const words = CATALOGUES[locale].admin.leaveConfigTypes, leave = CATALOGUES[locale].admin.leave;
    await cookie(LOCALE_COOKIE, locale);
    for (const [width, height] of [[1280, 900], [768, 1024], [375, 812]] as const) {
      const where = `${locale} ${width}`;
      await owner.db.update(s.leaveType).set({ entitlementType: 'balance', paid: true }).where(eq(s.leaveType.id, study));
      await page.setViewportSize({ width, height });
      await basic(study);
      await choose('none');
      await dialog.waitFor();
      await picture(`question-${width}-${locale}`, height);
      await press(CATALOGUES[locale].components.confirmSubmit.cancel);
      expect(await field('entitlementType'), `${where}: Cancel puts the choice back`).toBe('balance');

      await page.getByTestId('entitlement-type').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const before = await places(page);
      expect(before.length, where).toBeGreaterThan(20);
      for (const part of ['step-progress', 'entitlement-type', 'step1-visual', 'tab-save-bar', 'leave-settings-back']) expect(before.some((line) => line.includes(part)), `${where}: ${part} is measured`).toBe(true);
      expect(await steps(), where).toEqual(FOUR);
      // The server takes its time: the choice is marked at once and nothing waits or moves.
      await page.route((url) => url.pathname === TYPES, async (route) => {
        if (route.request().method() === 'POST') await new Promise((done) => { setTimeout(done, 1500); });
        await route.continue();
      });
      await card('none').click();
      expect(await radio('none').isChecked(), where).toBe(true);
      expect(await places(page), `${where}: while the server is asked`).toEqual(before);
      await dialog.waitFor();
      await page.unrouteAll({ behavior: 'wait' });
      await press(words.entitlementType.confirmButton);
      expect([await field('entitlementType'), await field('noBalanceEmployees')], where).toEqual(['none', '1']);
      expect(await places(page), `${where}: No Balance chosen, not saved`).toEqual(before);
      expect(await steps(), `${where}: the steps wait for the save`).toEqual(FOUR);
      await card('balance').click();
      expect(await places(page), `${where}: back to Balance-Based`).toEqual(before);
      expect(await stored(study), `${where}: nothing is saved by choosing`).toEqual({ type: 'balance', paid: true });

      await card('none').click();
      await dialog.waitFor();
      await press(words.entitlementType.confirmButton);
      // After the last measurement: a picture is taken at another height, which scrolls the page back to its top.
      await picture(`before-save-${width}-${locale}`, 1500, true);
      await saveButton(locale).click();
      await dialog.waitFor();
      // d5444f97 revision 5: Allow Unpaid Leave is not ticked, so it stays paid, and HR reads that before it is saved.
      expect(await dialog.innerText(), where).toContain(words.entitlementType.result.none.notTicked.replace('{name}', 'Fictional Study Leave'));
      await press(leave.saveConfirmConfirm);
      await expect.poll(() => stored(study), soon).toEqual({ type: 'none', paid: true });
      await bar.getByText(words.saveBar.saved, { exact: true }).waitFor();
      await expect.poll(steps, { ...soon, message: `${where}: after Save` }).toEqual(THREE);
      expect(await page.locator('[data-testid="step-progress"] li[data-step="leavePolicy"] a').getAttribute('href'), `${where}: Leave Policy still opens (d5444f97)`).toBe(`${TYPES}?view=policy&leaveType=${study}`);
      expect(address(), `${where}: the page stays`).toBe(`${TYPES}?leaveType=${study}`);
      expect(await radio('none').isChecked(), where).toBe(true);
      await picture(`after-save-${width}-${locale}`, 1500, true);
      checks[`choose ${where}`] = { parts: before.length };
    }
  }
  await cookie(LOCALE_COOKIE, 'en');
  await page.setViewportSize({ width: 1280, height: 900 });

  // ── Created, edited, opened again ─────────────────────────────────────────────────────────────────────────────────
  await open(TYPES, 'leave-type-add');
  await expect.poll(async () => { if (!(await page.getByRole('dialog').count())) await page.getByTestId('leave-type-add').click(); await page.waitForTimeout(300); return page.getByRole('dialog').count(); }, soon).toBe(1);
  await page.getByRole('dialog').locator('input[name="code"]').fill('FIC_NEW');
  await page.getByRole('dialog').locator('input[name="name"]').fill('Fictional New Leave');
  // 2bea4d8e: how leave days are counted is asked, and nothing is chosen beforehand.
  await page.getByRole('dialog').locator('input[name="counting"][value="calendar_days"]').check();
  await page.getByRole('dialog').getByRole('button', { name: en.admin.leave.save, exact: true }).click();
  await page.waitForURL((url) => url.pathname === TYPES && url.searchParams.has('leaveType'), { timeout: 90_000 });
  await arrived('a new leave type', 'entitlement-type');
  const created = new URL(page.url()).searchParams.get('leaveType')!;
  expect([await radio('balance').isChecked(), await steps()], 'a new leave type starts Balance-Based').toEqual([true, FOUR]);
  // By keyboard alone: from the name to the choice, an arrow, and back up to Save, which stands above the form (10581fd1). Nobody holds days, so nothing is asked but the save.
  await page.locator('[data-testid="leave-type-scroll-body"] input[name="name"]').first().focus();
  const tabTo = async (test: () => Promise<boolean>, what: string, most: number, key = 'Tab') => {
    for (let i = 0; i < most; i++) { await page.keyboard.press(key); if (await test()) return; }
    throw new Error(`${what} is not reached by Tab`);
  };
  await tabTo(() => radio('balance').evaluate((el) => el === document.activeElement), 'Entitlement Type', 6);
  await expect.poll(async () => { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(200); if (await field('entitlementType') === 'none') return 'none'; await page.keyboard.press('ArrowUp'); return 'balance'; }, soon).toBe('none');
  expect(await radio('none').evaluate((el) => el === document.activeElement), 'the chosen one has the focus').toBe(true);
  await tabTo(() => saveButton('en').evaluate((el) => el === document.activeElement), 'Save', 20, 'Shift+Tab');
  await page.keyboard.press('Enter');
  await dialog.waitFor();
  await tabTo(() => dialog.getByRole('button', { name: en.admin.leave.saveConfirmConfirm, exact: true }).evaluate((el) => el === document.activeElement), 'Save changes', 4);
  await page.keyboard.press('Enter');
  await expect.poll(steps, soon).toEqual(THREE);
  expect(await stored(created)).toEqual({ type: 'none', paid: true });
  // Opened again from the list, it is still No Balance; changed back, its four steps return and it stays paid.
  await open(TYPES, 'leave-type-add');
  await page.getByTestId(`leave-type-open-${created}`).click();
  await page.waitForURL((url) => url.searchParams.get('leaveType') === created);
  await arrived('opened again', 'entitlement-type');
  expect([await radio('none').isChecked(), await steps()]).toEqual([true, THREE]);
  await choose('balance');
  await saveButton('en').click();
  await dialog.waitFor();
  await press(en.admin.leave.saveConfirmConfirm);
  await expect.poll(steps, soon).toEqual(FOUR);
  expect(await stored(created)).toEqual({ type: 'balance', paid: true });

  // ── The addresses of the hidden tab ──────────────────────────────────────────────────────────────────────────
  for (const old of [`/admin/leave-config/policy?leaveType=${unpaid}&openStep=tables`, `/admin/leave-config/entitlement-tables?leaveType=${unpaid}`]) {
    await open(old, 'entitlement-type');
    await expect.poll(address, { ...soon, message: old }).toBe(`${TYPES}?leaveType=${unpaid}`);
    expect(await steps(), old).toEqual(THREE);
  }
  for (const [id, shown] of [[unpaid, THREE], [maternity, FOUR]] as const) {
    // The removed section's own address opens Basic Information, where it stood.
    await open(`${TYPES}?leaveType=${id}&openStep=eligibility`, 'entitlement-type');
    expect(await steps()).toEqual(shown);
    expect(await page.locator('main').innerText()).not.toMatch(/who is eligible/i);
  }
  for (const path of ['/admin/leave-config/policy', '/admin/leave-config/entitlement-tables']) {
    // 10581fd1 — both are steps of the one screen, which these older addresses open.
    await open(`${path}?leaveType=${maternity}`);
    await expect.poll(address, { ...soon, message: 'a Balance-Based type keeps both' }).toBe(`${TYPES}?view=${path.endsWith('policy') ? 'policy' : 'tables'}&leaveType=${maternity}`);
    await expect.poll(steps, soon).toEqual(FOUR);
  }

  // ── Every screen of this item, in every language and width ────────────────────────────────────────────────────────
  const SCREENS: [string, string, string[], (locale: Locale) => string[]][] = [
    ['balance', `${TYPES}?leaveType=${maternity}`, FOUR, (l) => [CATALOGUES[l].admin.leaveConfigTypes.entitlementType.refused.statutory, CATALOGUES[l].admin.leaveConfigTypes.employeeAccessNote]],
    ['none', `${TYPES}?leaveType=${unpaid}`, THREE, (l) => [CATALOGUES[l].admin.leaveConfigTypes.entitlementType.none, CATALOGUES[l].admin.leaveConfigTypes.employeeAccessNoteNone]],
    ['none-conditions', `${TYPES}?leaveType=${volunteer}`, THREE, (l) => [CATALOGUES[l].admin.leaveConfigTypes.employeeAccessNoteConditions, CATALOGUES[l].admin.entitlementTemplates.inheritedTitle]],
    ['policy-unpaid', `${TYPES}?view=policy&leaveType=${unpaid}`, THREE, (l) => [CATALOGUES[l].admin.leaveConfigTypes.payrollItems.unpaidHelp.none]],
    ['conditions', `${TYPES}?view=tables&leaveType=${maternity}`, FOUR, (l) => [CATALOGUES[l].admin.entitlementTemplates.inheritedTitle, CATALOGUES[l].admin.entitlementTemplates.inheritedReadOnly]],
    ['conditions-no-table', `${TYPES}?view=tables&leaveType=${noTable}`, FOUR, (l) => [CATALOGUES[l].admin.entitlementTemplates.inheritedTitle, CATALOGUES[l].admin.entitlementTemplates.inheritedReadOnly]],
  ];
  const fits: Record<string, unknown> = {};
  for (const locale of locales as readonly Locale[]) {
    await cookie(LOCALE_COOKIE, locale);
    const judged = ['en', 'ms', 'vi'].includes(locale) || canDraw(locale);
    for (const [name, path, shown, says] of SCREENS) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(path);
      expect(await steps(), `${locale} ${name}`).toEqual(shown);
      const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
      for (const words of says(locale)) expect(text, `${locale} ${name}`).toContain(words.replace(/\s+/g, ' '));
      for (const [width, height] of [[1280, 900], [768, 1024], [390, 844], [375, 812]] as const) {
        const where = `${locale} ${width} ${name}`, pictured = (locale === 'en' || locale === 'ta') && width !== 390;
        if (width === 375 && !pictured) continue;
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(250);
        const cut = await cutOff(page);
        fits[where] = judged ? cut : { ...cut, judged };
        if (judged) expect.soft(cut, where).toEqual({ page: 0, main: 0, parts: [] });
        if (pictured) await picture(`${name}-${width}-${locale}`);
      }
    }
  }
  await cookie(LOCALE_COOKIE, 'en');
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(`${TYPES}?view=policy&leaveType=${unpaid}`);
  const box = page.getByTestId('policy-unpaid-leave').getByRole('checkbox', { name: en.admin.leaveConfigTypes.payrollItems.unpaidAllowLabel, exact: true });
  expect([await box.isChecked(), await box.isDisabled()], 'ticked, and HR decides').toEqual([true, false]);
  // The conditions stand above the tables, and there is nothing in them to change.
  await open(`${TYPES}?view=tables&leaveType=${maternity}`);
  const conditions = page.getByTestId('saved-conditions');
  expect((await conditions.innerText()).replace(/\s+/g, ' ')).toContain('Gender: Female · Marital status: Married');
  expect(await conditions.locator('button, input, select, a').count()).toBe(0);

  writeFileSync(join(evidence, 'ea12f4c1-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, fits, errors }, null, 2));
  expect(errors, 'no error in the browser').toEqual([]);
  await page.close();
  await context.close();
  await preview.stop();
}, 900_000);
