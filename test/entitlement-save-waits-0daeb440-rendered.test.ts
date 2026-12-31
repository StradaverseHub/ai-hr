/**
 * Board 0daeb440 — THE REPORTED JOURNEY RENDERED in a real browser on the real page, against the real services (Turbopack
 * preview, test database, a fictional company of 61 employees). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · A new entitlement table is saved and its employees are chosen at once, while the recalculation its creation started is some
 *    of the way through and the leave settings are held: the panel says so in the words HR approved, with the figures of the
 *    recalculation, keeps the choice, and is saved by pressing Save Selection again.
 *  · A save that waits its turn is saved when the step in front of it is done. The page then says how many employees are in the
 *    table and that balances are being worked out again.
 *  · While it saves both buttons are grey and nothing in the panel can be changed. The panel HOLDS STILL through waiting, the
 *    refusal and the figures read again, and the whole message can be read, at 1280 and at 390 wide in the three looks.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { lockLeaveDependenciesTx } from '../core/leave-dependency-lock';
import { leaveRecalcJobHandler } from '../core/leave-follow-up-worker';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { moved, placesSeen, watchPlaces } from './helpers/holds-still';
import { holdLock, savesWaiting } from './helpers/leave-settings-turn';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.entitlementSelection;
const PANEL = '[data-testid="entitlement-selection-panel"]';
/** Every block, filter, figure and button of the panel. */
const PARTS = [`${PANEL} [data-block]`, `${PANEL} [data-block="mode"] label`, `${PANEL} [data-block="filters"] button[aria-labelledby]`, `${PANEL} [data-block="figures"] button`,
  '[data-testid="entitlement-selection-off"]', '[data-testid="entitlement-selection-save"]', ':has(+ [data-testid="entitlement-selection-save"])'].join(', ');
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '0daeb440 rendered cleanup failed');
}, 30_000);
const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);

it('a table is created and its employees saved at once: the panel waits, says what is going on, keeps the choice and holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-0daeb440-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Sixty employees, every third one of grade G4, and the administrator. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const year = Number(todayInKualaLumpur().slice(0, 4));
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Turn Reviewer', primaryEmail: 'turn-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 3}-01-01` });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const grades = (await owner.db.insert(s.jobGrade).values(['G3', 'G4', 'G5'].map((name, i) => ({ tenantId: b.tenantId, code: `ST${i}`, name: `Fictional ${name}` }))).returning({ id: s.jobGrade.id })).map((g) => g.id);
  const people = await owner.db.insert(s.person).values(Array.from({ length: 60 }, (_, n) => ({ tenantId: b.tenantId, fullName: `Fictional Person ${String(n).padStart(2, '0')}`, primaryEmail: `turn-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = await owner.db.insert(s.employment)
    .values(people.map((p, n) => ({ tenantId: b.tenantId, personId: p.id, companyId: b.companyId, employeeCode: `FX-${String(n).padStart(3, '0')}`, hiredOn: `${year - 1 - (n % 6)}-02-01`, gradeId: grades[n % 3] })))
    .returning({ id: s.employment.id });
  await owner.db.insert(s.assignment).values(employments.map((e) => ({ tenantId: b.tenantId, employmentId: e.id, departmentId: b.deptA, positionId: b.positionId, employmentType: 'full_time' as const, validFrom: `${year - 10}-02-01` })));
  const start = `${year - 1}-01-01`;
  const type = await leaveTypeWith(b, 'Turn Leave', [{ name: 'Senior Management', validFrom: start, rules: [{ name: 'Senior Management', criteria: { gradeIds: [grades[0]] }, validFrom: start }] }]);
  const stored = async (name: string) =>
    Array.from(await owner.db.execute<{ criteria: Record<string, unknown> }>(sql`select r.criteria from entitlement_eligibility_rule r join entitlement_template t on t.lineage_id = r.template_lineage_id
      where t.leave_type_id = ${type.id}::uuid and t.name = ${name} and r.valid_to is null`)).map((r) => r.criteria.gradeIds);
  const inUse = () => holdLock(adminCtx(b), (tx) => lockLeaveDependenciesTx(tx, b.tenantId, [admin.employmentId]), 30_000);

  const origin = 'http://127.0.0.1:3189';
  const browserErrors: string[] = [];
  const checks: Record<string, unknown> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, '0daeb440-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const look = (theme: string) => context.addCookies([{ name: UI_THEME_COOKIE, value: theme, url: origin }]);
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
  await look('atelier');
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
  await preview.start();

  const shot = (name: string) => page.screenshot({ path: join(evidence, `0daeb440-${name}.png`) });
  const dialog = page.getByRole('dialog');
  const save = page.getByTestId('entitlement-selection-save');
  const cancel = dialog.getByRole('button', { name: words.cancel, exact: true });
  const message = page.getByTestId('entitlement-selection-message');
  const block = (name: string) => dialog.locator(`[data-block="${name}"]`);
  const chosen = async () => Number(await page.getByTestId('selection-figure-chosen').locator('span').first().innerText());
  const answered = async () => {
    await soon(() => block('list').getAttribute('aria-busy')).toBe('false');
    await soon(() => page.getByTestId('entitlement-selection-off').innerText()).not.toBe(words.panel.off.checking);
  };
  const atRest = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
  const ready = async (selector: string) => {
    await page.waitForFunction((at) => { const el = document.querySelector(at); return !!el && Object.keys(el).some((key) => key.startsWith('__reactFiber')); }, selector);
  };
  const opened = async () => {
    await page.locator(PANEL).waitFor();
    await ready('[data-testid="entitlement-selection-save"]');
    await answered();
    await atRest();
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  const grade = async (...names: string[]) => {
    const trigger = block('filters').getByRole('button', { name: 'Job Grade', exact: true });
    await trigger.click();
    for (const name of names) await block('filters').getByRole('checkbox', { name, exact: true }).click();
    await page.keyboard.press('Escape');
    await soon(() => trigger.getAttribute('aria-expanded')).toBe('false');
    await answered();
  };
  const confirm = page.getByTestId('entitlement-selection-confirm');
  /** Presses Save Selection, and Save again on the step that says who moves, when somebody does. */
  const press = async (moves: boolean) => {
    await save.click();
    if (moves) await confirm.click();
  };
  /** Saves while the settings are held past the bound: what the panel says, and that nothing of it moved. */
  const refusedWhileHeld = async (name: string, moves: boolean) => {
    const [area, pressed, other] = moves
      ? [page.getByTestId('entitlement-selection-confirm-step'), confirm, dialog.getByRole('button', { name: words.panel.confirm.back, exact: true })]
      : [page.locator(PANEL), save, cancel];
    const held = await inUse();
    let said: string;
    try {
      await save.scrollIntoViewIfNeeded();
      await watchPlaces(page, PARTS);
      await press(moves);
      await soon(() => area.getAttribute('inert')).not.toBeNull();
      expect([await pressed.isDisabled(), await other.isDisabled()], `${name}: both buttons are grey while it saves`).toEqual([true, true]);
      expect(await pressed.innerText()).toContain('Saving');
      await soon(() => savesWaiting(b.tenantId)).toBe(1);
      await shot(`${name}-saving`);
      await message.getByRole('alert').waitFor();
      await answered();
      said = (await message.innerText()).trim();
      const seen = await placesSeen(page);
      expect(Object.keys(seen).length, 'non-vacuous: the parts of the panel were watched').toBeGreaterThan(20);
      checks[`${name}: moved`] = moved(seen);
      expect(await page.getByTestId('entitlement-selection-off').innerText(), 'beside the button, wherever the panel is scrolled to').toBe('Not saved yet.');
      checks[`${name}: hidden part of the message, in px`] = await message.evaluate((el) => Math.max(0, el.scrollHeight - el.clientHeight));
      expect([await save.isDisabled(), await cancel.isDisabled(), await page.locator(PANEL).getAttribute('inert')], `${name}: it can be saved again`).toEqual([false, false, null]);
      await message.scrollIntoViewIfNeeded();
      await shot(`${name}-not-saved`);
    } finally {
      await held.release();
    }
    return said;
  };

  // ── The table is created without employees (1472380d), and its panel is opened by its address. ──
  expect((await page.goto(`${origin}/admin/leave-config/entitlement-tables?leaveType=${type.id}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
  await ready('[data-testid="add-entitlement-table"]');
  await page.getByTestId('add-entitlement-table').click();
  await page.getByTestId('entitlement-table-create').locator('input[name="name"]').fill('Office Staff');
  await page.getByLabel(`Tier 1: ${en.admin.entitlementTemplates.entitledDays}`, { exact: true }).fill('14');
  await page.getByTestId('entitlement-create-review').click();
  await page.getByTestId('entitlement-create-confirm').click();
  const created = page.getByTestId('entitlement-table-created');
  await created.waitFor();
  const lineage = (await created.getByRole('link').getAttribute('href'))!.replace('#table-', '');
  await page.goto(`${origin}/admin/leave-config/entitlement-tables?leaveType=${type.id}&editTemplate=${lineage}#select-${lineage}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await opened();
  expect(await dialog.innerText()).toContain('Select Eligible Employees: Office Staff');

  // ── The recalculation it started is some of the way through. ──
  const job = async () => Array.from(await owner.db.execute<{ state: string; done: number; total: number }>(sql`select state, steps_done as done, steps_total as total from bulk_job where tenant_id = ${b.tenantId}::uuid and kind = 'leave_recalc' order by created_at limit 1`))[0];
  for (let i = 0; i < 50 && !((await job())?.done > 0); i++) await runBulkJobTick(owner.client, { handlers: [leaveRecalcJobHandler] });
  const running = await job();
  expect([running.state, running.done > 0, running.done < running.total]).toEqual(['running', true, true]);
  await grade('Fictional G4');
  expect(await chosen()).toBe(20);
  const figures = `Leave balances are being worked out from an earlier change (${running.done} of ${running.total} employees done).`;
  expect(await refusedWhileHeld('01-laptop', true)).toBe(`Not saved yet. ${figures} Your 20 employees are still chosen here. Press Save Selection again in about a minute.`);
  expect(await chosen(), 'the choice is still there').toBe(20);
  expect(await stored('Office Staff')).toEqual([]);

  // ── Pressed again, it waits its turn and is saved. ──
  const step = await inUse();
  await press(true);
  await soon(() => savesWaiting(b.tenantId)).toBe(1);
  await step.release();
  await dialog.waitFor({ state: 'detached' });
  expect(await stored('Office Staff')).toEqual([[grades[1]]]);
  const green = page.locator('[data-testid^="selection-saved-"]');
  await green.waitFor();
  expect((await green.innerText()).split('\n').filter(Boolean)).toEqual(['Saved. 20 employees are in Office Staff.', 'Leave balances are being worked out again. You can leave this page.']);
  // The page is drawn again with the new figures, and the confirmation stays.
  await soon(() => page.getByTestId('entitlement-form-eligibility').innerText(), { timeout: 60_000 }).toContain('G4');
  expect(await green.count()).toBe(1);
  await green.scrollIntoViewIfNeeded();
  await shot('02-saved');

  // ── Every look, a laptop and a phone. ──
  const office = Array.from(await owner.db.execute<{ id: string }>(sql`select lineage_id as id from entitlement_template where leave_type_id = ${type.id}::uuid and name = 'Office Staff'`))[0].id;
  for (const theme of UI_THEMES) {
    await look(theme);
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      if (theme === 'atelier' && width === 1280) continue;
      await page.setViewportSize({ width, height });
      await page.goto('about:blank');
      await page.goto(`${origin}/admin/leave-config/entitlement-tables?leaveType=${type.id}&editTemplate=${office}#select-${office}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
      await opened();
      expect(await page.evaluate(() => document.documentElement.getAttribute('data-ui-theme'))).toBe(theme);
      expect(await refusedWhileHeld(`03-${theme}-${width}`, false)).toBe(`Not saved yet. ${figures} Your 20 employees are still chosen here. Press Save Selection again in about a minute.`);
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), 'the panel fits').toBeLessThanOrEqual(0);
    }
  }
  await save.click();
  await dialog.waitFor({ state: 'detached' });
  await green.waitFor();
  await green.scrollIntoViewIfNeeded();
  expect(await green.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.left >= 0, r.right <= window.innerWidth]; }), 'the confirmation fits a phone').toEqual([true, true]);
  await shot('04-saved-phone');
  await context.close();

  writeFileSync(join(evidence, '0daeb440-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  expect(Object.keys(checks)).toHaveLength(12);
  expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((key) => [key, key.endsWith('px') ? 0 : []])));
  expect(browserErrors).toEqual([]);
}, 900_000);
