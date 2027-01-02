/**
 * Board d5444f97 — RENDERED in a real browser against the real pages (Turbopack preview, test database, fictional HR
 * administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (uploaded as the focused evidence artifact).
 *
 *   · "Leavers this period" on a draft payroll: with nothing chosen it says "Not set" and links to Leave Policy of the
 *     leave type that is Annual Leave (coded AL here, with the seeded ANNUAL archived);
 *   · Leave Policy there: Leave Encashment alone is saved (2bea4d8e), and the payroll goes on to say "Not set" beside the
 *     leaver below zero;
 *   · the two choices of "When an employee resigns" and the one of Negative Balance are made with the
 *     keyboard from a long list, saved with the tab's one Save, and are still there after a reload. The step bar has four steps, and the
 *     address of the Payroll Impact step that is gone opens Leave Policy at Unpaid Leave;
 *   · back on the payroll: Leave Encashment for days left, Overtaken Leave below zero, "None needed" at zero, with the days
 *     and amounts as they were;
 *   · both at the width of a phone, with nothing over the edge of the page;
 *   · a leave type marked as unpaid has its pay item and no resignation section, and shows no pay item for a negative balance until
 *     it allows one; a No Balance leave type has Unpaid Leave alone, ticked and locked.
 *
 * THE PICTURES for the reviewer are `d5444f97-picture-*`: both screens on a desktop and at 375 pixels, in English and Tamil.
 * Select test/security-center-sidebar.dom.test.tsx in the same run: the runner installs the fonts for Tamil with it. Without them its
 *   width is not judged (test/helpers/script-fonts.ts).
 */
import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Locator } from 'playwright';
import { eq } from 'drizzle-orm';
import type { SessionContext } from '../db/client';
import { setCompensation } from '../core/comp';
import { decideResignation, submitResignation } from '../core/offboarding';
import { hireEmployee } from '../core/org';
import { createBatch } from '../core/payroll';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { canDraw } from './helpers/script-fonts';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'd5444f97 rendered cleanup failed');
}, 30000);

const T = en.admin.leaveConfigTypes.payrollItems;
const P = en.payroll.batch;

it('names the pay items on Annual Leave and shows the one that fits beside each leaver', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-d5444f97-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const hr = adminCtx(b);
  const employee = async (fullName: string) => {
    const e = await hireEmployee(hr, {
      person: { fullName, primaryEmail: `${randomUUID()}@fixture.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01',
    });
    await setCompensation(hr, { employmentId: e.employmentId, basicSalary: 2600, monthlyAllowance: 0, effectiveFrom: '2020-01-01' });
    return e;
  };
  const reviewer = await employee('Fictional Payroll Reviewer');
  await owner.db.update(s.appUser).set({ personId: reviewer.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  // The account recoded its Annual Leave: the seeded ANNUAL is archived, the active one is AL.
  await owner.db.update(s.leaveType).set({ archivedAt: new Date('2026-06-01T00:00:00Z') }).where(eq(s.leaveType.id, b.annualLeaveTypeId));
  const [annual] = await owner.db.insert(s.leaveType)
    .values({ tenantId: b.tenantId, code: 'AL', name: 'Annual Leave', role: 'annual', paid: true, allowNegativeBalance: true, maxNegativeBalance: '5.00' }).returning({ id: s.leaveType.id });
  for (const [name, days] of [['Fictional Plus', '8.00'], ['Fictional Minus', '-2.00'], ['Fictional Level', null]] as const) {
    const e = await employee(name);
    if (days) await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: e.employmentId, leaveTypeId: annual.id, entryType: 'adjustment', days, effectiveOn: '2026-01-01' });
    const userId = await createAppUser(b.tenantId, e.personId, 'employee');
    const self: SessionContext = { tenantId: b.tenantId, userId, roles: ['employee'], personId: e.personId, entitlements: harnessSnapshot(b.tenantId) };
    const { requestId } = await submitResignation(self, { employmentId: e.employmentId, lastWorkingDay: '2026-07-15', today: '2026-07-03' });
    await decideResignation(hr, { requestId, decision: 'accepted' });
  }
  const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07' });
  const item = (code: string, name: string, kind: 'allowance' | 'deduction') => ({ tenantId: b.tenantId, code, name, kind }) as typeof s.payComponent.$inferInsert;
  await owner.db.insert(s.payComponent).values([
    ...Array.from({ length: 60 }, (_, i) => item(`E${100 + i}`, `Fictional earning ${i + 1}`, 'allowance')),
    ...Array.from({ length: 60 }, (_, i) => item(`D${100 + i}`, `Fictional deduction ${i + 1}`, 'deduction')),
    item('LV_ENCASH', 'Leave encashment', 'allowance'), item('OVR_LV', 'Overtaken leave', 'deduction'), item('NEG_LV', 'Negative leave', 'deduction'),
  ]);

  const origin = 'http://127.0.0.1:3190';
  preview = new OwnedVisualPreview(origin, join(evidence, 'd5444f97-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  // React throws the server's page away and draws it again when the two differ. That is a fault of the page, not of the timing.
  const redrawn: string[] = [];
  const note = (text: string) => { if (/hydrat|did(?:n't| not) match/i.test(text)) redrawn.push(text.slice(0, 600)); };
  page.on('console', (message) => note(message.text()));
  page.on('pageerror', (error) => note(String(error)));
  const open = async (path: string) => {
    expect((await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    // The server's HTML is still moved into its place after `load`. Only once React has taken the part over does it stand still.
    const part = path.startsWith('/payroll/') ? 'leavers-table' : 'policy-unpaid-leave';
    await page.waitForFunction((id) => {
      const found = document.querySelectorAll(`[data-testid="${id}"]`);
      return found.length === 1 && Object.keys(found[0]).some((key) => key.startsWith('__reactFiber'));
    }, part);
    expect(redrawn, `${path} is drawn once`).toEqual([]);
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  /** The page scrolls inside its frame, so the part the picture is about is brought into it first. */
  const shot = async (name: string, part: Locator) => {
    await part.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, `d5444f97-${name}.png`) });
  };
  /** Whether the open list is what is drawn at its top, middle and end: not cut off, and not under the save bar. */
  const listDrawn = () => page.getByRole('listbox').evaluate((list) => {
    const r = list.getBoundingClientRect();
    return [r.top + 4, r.top + r.height / 2, r.bottom - 4].map((y) => list.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  });
  /** Each leaver's cells after the code, as read on the page. */
  const leavers = async () => {
    const rows = await page.getByTestId('leavers-table').locator('tbody tr').evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll('td')].slice(1).map((td) => (td as HTMLElement).innerText.replace(/\s+/g, ' ').trim())));
    return Object.fromEntries(rows.map(([name, ...cells]) => [name, cells]));
  };
  /** How far the page itself could be scrolled sideways: the frame's content area is what scrolls, not the document. */
  const sideways = () =>
    page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));

  // Nothing chosen yet.
  const payroll = `/payroll/${batchId}`;
  const policyOf = (id: string) => `/admin/leave-config/types?view=policy&leaveType=${id}`;
  const policy = policyOf(annual.id);
  /** The address as the page shows it, with what it names in it. */
  const address = () => { const at = new URL(page.url()); return [at.pathname, at.searchParams.get('view'), at.searchParams.get('leaveType'), at.searchParams.get('openStep')]; };
  const ON_POLICY = ['/admin/leave-config/types', 'policy', annual.id];
  /** Whether a part of the page is on the screen, once the page has brought it there. */
  const onScreen = (testId: string) => expect.poll(() => page.getByTestId(testId).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.top < window.innerHeight;
  }), { message: `${testId} is on the screen` }).toBe(true);
  await open(payroll);
  const figures = {
    'Fictional Plus': ['15-Jul-2026', '8.00 days', 'RM 100.00', 'RM 800.00'],
    'Fictional Minus': ['15-Jul-2026', '-2.00 days', 'RM 100.00', 'RM 0.00'],
    'Fictional Level': ['15-Jul-2026', '0.00 days', 'RM 100.00', 'RM 0.00'],
  };
  const notSet = `${P.payItemNotSet} ${P.payItemChoose}`;
  expect(await leavers()).toEqual({
    'Fictional Plus': [...figures['Fictional Plus'], notSet], 'Fictional Minus': [...figures['Fictional Minus'], notSet], 'Fictional Level': [...figures['Fictional Level'], P.payItemNoneNeeded],
  });
  await shot('leavers-not-set', page.getByTestId('leavers-table'));
  const link = page.getByTestId('leavers-table').getByRole('link', { name: P.payItemChoose }).first();
  const target = new URL((await link.getAttribute('href'))!, origin);
  expect([target.pathname, target.searchParams.get('view'), target.searchParams.get('leaveType'), target.searchParams.get('openStep')]).toEqual([...ON_POLICY, 'resignation']);
  await open(`${target.pathname}${target.search}`);
  await onScreen('policy-resignation');

  // The step that is gone: its address, as a bookmark has it, opens the settings where they are now.
  await open(`/admin/leave-config/types?view=payroll&leaveType=${annual.id}`);
  expect(address()).toEqual([...ON_POLICY, 'unpaid']);
  await onScreen('policy-unpaid-leave');
  expect(await page.getByTestId('step-progress').locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-step'))))
    .toEqual(['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables']);

  // Leave Policy, with the keyboard.
  await open(policy);
  expect(await page.locator('main').innerText()).not.toMatch(/Send to payroll module|Payroll Impact/);
  const section = page.getByTestId('policy-resignation');
  const negative = page.getByTestId('policy-negative-balance');
  const unpaidLeave = page.getByTestId('policy-unpaid-leave');
  type Use = 'encashment' | 'overtaken' | 'negative' | 'unpaid';
  const fieldOf = (use: Use) => (use === 'negative' ? negative.getByRole('button', { name: T.payItemLabel, exact: true }) : section.getByRole('button', { name: T.use[use], exact: true }));
  expect(await section.locator('button[aria-haspopup="listbox"]').count(), 'the negative one is not a pay item of a resignation').toBe(2);
  const bar = page.getByTestId('tab-save-bar');
  const saveButton = bar.getByRole('button', { name: en.admin.leave.save, exact: true });
  const choose = async (use: Use, code: string, name: string) => {
    const field = fieldOf(use);
    await field.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('listbox').waitFor();
    await expect.poll(listDrawn, { message: `the list of ${use}` }).toEqual([true, true, true]);
    await page.getByRole('combobox', { name: T.search }).fill(code);
    // In the open list: a page also has the choices of its ordinary lists.
    await expect.poll(() => page.getByRole('listbox').getByRole('option').count()).toBe(1);
    await page.keyboard.press('Enter');
    await expect.poll(() => field.innerText()).toBe(`${name} (${code})`);
  };
  const texts = () => Promise.all([section, negative].map((part) => part.locator('button[aria-haspopup="listbox"]').allInnerTexts()));
  // 2bea4d8e — one alone is saved. The other stays empty, and the payroll says so for the leaver it is for.
  await choose('encashment', 'LV_ENCASH', 'Leave encashment');
  await saveButton.click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  expect(await section.getByText(T.chooseFor.replace('{use}', T.use.overtaken), { exact: true }).count(), 'the other is not asked for').toBe(0);
  await shot('leave-policy-one-alone', fieldOf('overtaken'));
  await open(payroll);
  expect(await leavers()).toEqual({
    'Fictional Plus': [...figures['Fictional Plus'], 'Leave encashment (LV_ENCASH)'], 'Fictional Minus': [...figures['Fictional Minus'], notSet], 'Fictional Level': [...figures['Fictional Level'], P.payItemNoneNeeded],
  });
  await shot('leavers-one-alone', page.getByTestId('leavers-table'));
  await open(policy);
  expect(await texts(), 'one alone, after a reload').toEqual([['Leave encashment (LV_ENCASH)', T.choose], [T.choose]]);
  await choose('overtaken', 'OVR_LV', 'Overtaken leave');
  await choose('negative', 'NEG_LV', 'Negative leave');
  await saveButton.click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  await open(policy);
  expect(await texts(), 'kept after a reload').toEqual([['Leave encashment (LV_ENCASH)', 'Overtaken leave (OVR_LV)'], ['Negative leave (NEG_LV)']]);
  await shot('leave-policy', fieldOf('negative'));

  // A small laptop, Tab from field to field: none is reached under the save bar, and each list is drawn whole.
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(policy);
  await fieldOf('encashment').focus();
  for (const use of ['encashment', 'overtaken'] as const) {
    await expect.poll(() => fieldOf(use).evaluate((el) => document.activeElement === el), { message: `Tab reaches ${use}` }).toBe(true);
    const drawn = () => fieldOf(use).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 4, r.bottom - 4].map((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    await expect.poll(drawn, { message: `${use} is not under the save bar` }).toEqual([true, true]);
    await page.keyboard.press('Enter');
    await page.getByRole('listbox').waitFor();
    await expect.poll(listDrawn, { message: `the list of ${use} on a small laptop` }).toEqual([true, true, true]);
    if (use === 'overtaken') await page.screenshot({ path: join(evidence, 'd5444f97-leave-policy-laptop.png') });
    await page.keyboard.press('Escape');
    await page.getByRole('listbox').waitFor({ state: 'detached' });
    await page.keyboard.press('Tab');
  }
  await page.setViewportSize({ width: 1440, height: 1200 });

  // The list again: the names, and every figure as it was.
  await open(payroll);
  const chosen = {
    'Fictional Plus': [...figures['Fictional Plus'], 'Leave encashment (LV_ENCASH)'], 'Fictional Minus': [...figures['Fictional Minus'], 'Overtaken leave (OVR_LV)'],
    'Fictional Level': [...figures['Fictional Level'], P.payItemNoneNeeded],
  };
  expect(await leavers()).toEqual(chosen);
  const table = page.getByTestId('leavers-table');
  await shot('leavers', table);
  // The last column is on the screen at 1440 pixels in every language, some with much longer headings.
  for (const locale of locales) {
    await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
    await open(payroll);
    expect(await page.evaluate(() => document.documentElement.lang), 'the language asked for').toBe(locale);
    expect(await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth), `${locale}: nothing past the edge`).toBeLessThanOrEqual(0);
    await shot(`leavers-${locale}`, table);
  }
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);

  // A phone.
  await page.setViewportSize({ width: 375, height: 812 });
  await open(payroll);
  expect(await leavers()).toEqual(chosen);
  expect(await sideways(), 'the table scrolls inside its card, not the page').toBeLessThanOrEqual(0);
  await shot('leavers-phone', table);
  await open(policy);
  expect(await sideways()).toBeLessThanOrEqual(0);
  await fieldOf('overtaken').click();
  await page.getByRole('listbox').waitFor();
  await expect.poll(listDrawn, { message: 'the last list, on a phone' }).toEqual([true, true, true]);
  const list = await page.getByRole('listbox').boundingBox();
  expect(list!.x).toBeGreaterThanOrEqual(0);
  expect(list!.x + list!.width).toBeLessThanOrEqual(375);
  await page.screenshot({ path: join(evidence, 'd5444f97-leave-policy-phone.png') });

  // The pictures: high enough to show the whole tab and the whole list. On a phone the list is also shown from its far end.
  const picture = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(evidence, `d5444f97-picture-${name}.png`), animations: 'disabled' });
  };
  for (const [width, height] of [[1440, 1300], [375, 2000]] as const) {
    await page.setViewportSize({ width, height });
    for (const locale of ['en', 'ta'] as const) {
      await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
      await open(policy);
      if (canDraw(locale)) expect(await sideways(), `Leave Policy, ${locale} at ${width}`).toBeLessThanOrEqual(0);
      await section.scrollIntoViewIfNeeded();
      await picture(`leave-policy-${width}-${locale}`);
      await open(payroll);
      if (canDraw(locale)) expect(await sideways(), `the leaver list, ${locale} at ${width}`).toBeLessThanOrEqual(0);
      await table.scrollIntoViewIfNeeded();
      await picture(`leavers-${width}-${locale}`);
      if (width < 1440) {
        await table.evaluate((el) => { el.parentElement!.scrollLeft = el.scrollWidth; });
        await picture(`leavers-${width}-${locale}-far-end`);
      }
    }
  }
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);

  // An older unpaid leave type that keeps a balance: its pay item, one line that says it stays unpaid, and no resignation section.
  await page.setViewportSize({ width: 1440, height: 1200 });
  const [upl] = await owner.db.insert(s.payComponent).values(item('UPL', 'Unpaid leave', 'deduction')).returning({ id: s.payComponent.id });
  const [unpaid, none] = await owner.db.insert(s.leaveType).values([
    { tenantId: b.tenantId, code: 'FIC_UNPAID', name: 'Fictional Unpaid Leave', paid: false, unpaidPayItemId: upl.id },
    { tenantId: b.tenantId, code: 'FIC_NONE', name: 'Fictional No Balance Leave', paid: false, allowUnpaidLeave: true, entitlementType: 'none' },
  ]).returning({ id: s.leaveType.id });
  const unpaidItem = page.getByTestId('pay-item-unpaid').locator('button[aria-haspopup="listbox"]');
  const allowUnpaid = unpaidLeave.getByRole('checkbox', { name: T.unpaidAllowLabel, exact: true });
  await open(policyOf(unpaid.id));
  expect(await unpaidItem.innerText()).toBe('Unpaid leave (UPL)');
  expect(await allowUnpaid.isChecked(), 'as stored: no day above the balance').toBe(false);
  expect(await unpaidLeave.innerText()).toContain(T.unpaidHelp.older);
  expect(await section.count(), 'no resignation section here').toBe(0);

  // The settings of a negative balance come with its tick, by the keyboard, and go with it.
  const allowNegative = negative.getByRole('checkbox', { name: en.admin.leave.negativeBalanceHelp, exact: true });
  const settings = [negative.getByRole('spinbutton', { name: en.admin.leave.maxNegativeBalanceLabel, exact: true }), fieldOf('negative')];
  const visible = () => Promise.all(settings.map((setting) => setting.isVisible()));
  expect(await visible(), 'not needed').toEqual([false, false]);
  await allowNegative.focus();
  await page.keyboard.press('Space');
  await expect.poll(visible).toEqual([true, true]);
  await page.keyboard.press('Tab');
  await page.keyboard.type('3');
  await choose('negative', 'NEG_LV', 'Negative leave');
  await picture('unpaid-leave-1440-en');
  await saveButton.click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  await open(policyOf(unpaid.id));
  expect([await settings[0]!.inputValue(), await settings[1]!.innerText()], 'kept after a reload').toEqual(['3.00', 'Negative leave (NEG_LV)']);

  // No Balance: Unpaid Leave alone, ticked, asking for its pay item.
  await open(policyOf(none.id));
  expect(await page.getByTestId('step-progress').locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-step'))))
    .toEqual(['leaveTypes', 'leavePolicy', 'leaveApplicationRules']);
  expect([await allowUnpaid.isChecked(), await allowUnpaid.isDisabled()], 'HR decides').toEqual([true, false]);
  expect(await unpaidLeave.innerText()).toContain(T.unpaidHelp.none);
  expect(await unpaidLeave.innerText()).toContain(T.chooseFor.replace('{use}', T.use.unpaid));
  for (const part of [negative, section, page.getByTestId('policy-earning'), page.getByTestId('step1-leave-cycle')]) expect(await part.count()).toBe(0);
  await picture('no-balance-1440-en');
  for (const locale of ['en', 'ta'] as const) {
    await context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
    await page.setViewportSize({ width: 375, height: 1400 });
    for (const [name, id] of [['unpaid-leave', unpaid.id], ['no-balance', none.id]] as const) {
      await open(policyOf(id));
      if (canDraw(locale)) expect(await sideways(), `${name}, ${locale} at 375`).toBeLessThanOrEqual(0);
      await unpaidLeave.scrollIntoViewIfNeeded();
      await picture(`${name}-375-${locale}`);
    }
  }
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: origin }]);

  // Cleared, by the keyboard: HR reads what the leave will be before it is saved, and it is so after a reload.
  await page.setViewportSize({ width: 1440, height: 1200 });
  await open(policyOf(none.id));
  await allowUnpaid.focus();
  await page.keyboard.press('Space');
  await saveButton.click();
  const words = en.admin.leaveConfigTypes.entitlementType.result.none.notTicked.replace('{name}', 'Fictional No Balance Leave');
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText(words).waitFor();
  await picture('no-balance-paid-question-1440-en');
  await dialog.getByRole('button', { name: en.admin.leave.saveConfirmConfirm, exact: true }).click();
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  await open(policyOf(none.id));
  expect([await allowUnpaid.isChecked(), await fieldOf('unpaid').isVisible()], 'every day is paid now').toEqual([false, false]);
  const [stored] = await owner.db.select({ paid: s.leaveType.paid, allowUnpaidLeave: s.leaveType.allowUnpaidLeave }).from(s.leaveType).where(eq(s.leaveType.id, none.id));
  expect(stored).toEqual({ paid: true, allowUnpaidLeave: false });

  await page.close();
  await context.close();
  await preview.stop();
}, 900_000);
