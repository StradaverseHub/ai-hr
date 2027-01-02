/**
 * Boards 1472380d, 45febbb2 — AN ENTITLEMENT TABLE CREATED IN ONE DRAWER, RENDERED in a real browser on the real page, against the real
 * services (Turbopack preview, test database, a fictional company). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR. The numbers are those of
 * the approved picture: 28 employees match, 5 of them are also in All Staff.
 *
 *  · HR types the table with a second tier that starts too early and chooses the employees: the drawer says the fault under the tier,
 *    how many are selected, the overlap, and why the table cannot be created yet. NOTHING IS SAVED by any of it. In
 *    Malay and Tamil the same, up to the review.
 *  · HR corrects the tier, chooses the table the five follow and reviews. Somebody else changes the employees in between, so Create
 *    is refused: nothing is written, everything typed is still there, and the drawer shows the new figures.
 *  · HR settles the overlap again, reviews and creates. The table, its employees and the five taken out of All Staff are there
 *    together, the drawer closes and the page says so, no table is labelled, and the resolver gives those 28 employees the new table's
 *    days and nobody else others.
 *  · THE DRAWER HOLDS STILL through the figures, the notice and the faults, to half a pixel, at 1280 and at 390.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant } from '../db/client';
import * as s from '../db/schema';
import { LOCALE_COOKIE, type Locale } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.entitlementSelection.create;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '1472380d creation rendered cleanup failed');
}, 30_000);

const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);
type Places = { name: string; at: number[] }[];
const moved = (before: Places, after: Places) => before.flatMap((x, i) => (after[i]?.name === x.name && after[i].at.every((n, side) => Math.abs(n - x.at[side]) <= 0.5) ? [] : [`${x.name}: ${x.at} -> ${after[i]?.name} ${after[i]?.at ?? 'gone'}`]));

it('creates a table with its employees and the overlap settled, all at once, in a drawer that holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-1472380d-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── One company: 262 full-time employees in All Staff, 5 of them of grade JG1, and 23 part-time ones of that grade. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const today = todayInKualaLumpur();
  const start = `${Number(today.slice(0, 4)) - 1}-01-01`;
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Creation Reviewer', primaryEmail: 'creation-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: start });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [office] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Office' }).returning({ id: s.company.id });
  const [department] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: office.id, name: 'Fictional Services' }).returning({ id: s.department.id });
  const [position] = await owner.db.insert(s.position).values({ tenantId: b.tenantId, companyId: office.id, title: 'Fictional Officer' }).returning({ id: s.position.id });
  const [jg1, jg4] = await owner.db.insert(s.jobGrade).values(['JG1', 'JG4'].map((name) => ({ tenantId: b.tenantId, code: name, name }))).returning({ id: s.jobGrade.id });
  const people = await owner.db.insert(s.person).values(Array.from({ length: 285 }, (_, n) => ({ tenantId: b.tenantId, fullName: `Fictional Person ${String(n).padStart(3, '0')}`, primaryEmail: `create-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = (await owner.db
    .insert(s.employment)
    .values(people.map((p, n) => ({ tenantId: b.tenantId, personId: p.id, companyId: office.id, employeeCode: `FX-${String(n + 1).padStart(4, '0')}`, hiredOn: `${2012 + (n % 10)}-03-01`, gradeId: n < 5 || n >= 262 ? jg1.id : jg4.id })))
    .returning({ id: s.employment.id })).map((e) => e.id);
  await owner.db.insert(s.assignment).values(employments.map((employmentId, n) => ({ tenantId: b.tenantId, employmentId, departmentId: department.id, positionId: position.id, employmentType: (n < 262 ? 'full_time' : 'part_time') as 'full_time' | 'part_time', validFrom: '2012-01-01' })));
  const [JG1, STAFF] = ['Standard Annual Leave, JG1', 'Standard Annual Leave, All Staff'];
  const type = await leaveTypeWith(b, 'Annual Leave', [
    { name: STAFF, validFrom: start, bands: [{ fromYears: 0, toYears: null, days: 14 }], rules: [{ name: STAFF, criteria: { companyIds: [office.id], employmentTypes: ['full_time'] }, validFrom: start }] },
  ]);
  await owner.client`update leave_type set carry_forward_enabled = true, carry_forward_max = 5, carry_forward_expiry_mode = 'months', carry_forward_expiry_months = 3 where id = ${type.id}::uuid`;
  /** Every employee's table, by the reader Generate Entitlement uses. */
  const resolved = () =>
    withTenant(adminCtx(b), async (tx) => {
      const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: employments, leaveTypeIds: [type.id], asOf: today });
      return employments.map((id) => { const w = resolver.winnerFor(id, type.id); return [w?.templateName ?? null, w?.alsoMatched.length ?? 0] as const; });
    });
  const stored = async () => (await owner.db.execute<{ tables: number; rules: number; out: number }>(sql`select
    (select count(*)::int from entitlement_template where leave_type_id = ${type.id}::uuid) as tables,
    (select count(*)::int from entitlement_eligibility_rule where tenant_id = ${b.tenantId}::uuid) as rules,
    (select count(*)::int from entitlement_eligibility_exclusion where tenant_id = ${b.tenantId}::uuid) as out`))[0];
  const nothingNew = { tables: 1, rules: 1, out: 0 };
  expect(await stored()).toEqual(nothingNew);

  const origin = 'http://127.0.0.1:3191';
  const browserErrors: string[] = [];
  const checks: Record<string, string[]> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, '1472380d-create-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  // High enough for the whole drawer in one picture.
  const context = await browser.newContext({ viewport: { width: 1280, height: 1700 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }]);
  const speak = (locale: Locale) => context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
  await speak('en');
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
  // Leaving a page with something typed asks first; the journey leaves on purpose.
  page.on('dialog', (d) => void d.accept());
  await preview.start();

  const shot = (name: string) => page.screenshot({ path: join(evidence, `1472380d-create-${name}.png`) });
  const form = page.getByTestId('entitlement-table-create');
  const dialog = page.getByRole('dialog');
  const at = (id: string) => page.getByTestId(id);
  const tier = (n: number) => at(`entitlement-tier-${n}`).locator('input');
  const selected = async () => (await at('entitlement-selection-selected').innerText()).trim();
  const notice = () => at('entitlement-create-notice').innerText();
  const atRest = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity));
  /** A read has been asked for and answered. */
  const settledIn = async (box: ReturnType<typeof page.locator>) => {
    await page.waitForTimeout(400);
    await soon(() => box.getAttribute('aria-busy')).toBe('false');
  };
  /** The same for the figures of the form: how many are selected, and what the new table means for the others. */
  const counted = async (checking = en.admin.entitlementSelection.panel.off.checking) => {
    await page.waitForTimeout(400);
    await soon(async () => [(await at('entitlement-selection-selected').getAttribute('class'))!.includes('opacity-50'), (await at('entitlement-create-off').innerText()).includes(checking)]).toEqual([false, false]);
  };
  const load = async () => {
    await page.goto('about:blank');
    expect((await page.goto(`${origin}/admin/leave-config/types?view=tables&leaveType=${type.id}&newTable=1`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // The drawer is opened by the browser, so its controls work once it is there.
    await form.waitFor();
    await atRest();
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  /** Every part of the form with the place it has on the page, however far the page is scrolled. */
  const places = (): Promise<Places> =>
    form.evaluate((root) => {
      const zero = root.getBoundingClientRect();
      return [root, ...root.querySelectorAll('section, [data-block], [data-testid], input, button')]
        .filter((e) => e === root || (!e.parentElement!.closest('[data-block="notice"]') && !e.closest('[hidden]')))
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { name: e.getAttribute('data-testid') ?? e.getAttribute('aria-label') ?? e.getAttribute('data-block') ?? e.tagName, at: [r.left - zero.left, r.top - zero.top, r.width, r.height] };
        });
    });
  const still = async (what: string, act: () => Promise<unknown>) => {
    const was = await places();
    expect(was.length, `${what}: something was measured`).toBeGreaterThan(25);
    await act();
    await atRest();
    checks[what] = moved(was, await places());
  };
  const outside = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"] *:not(.sr-only)')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.outerHTML.slice(0, 100)));
  /** Name, three tiers of which the second starts at `second`, and the employees by company and grade. */
  const fill = async (second: string) => {
    await form.locator('input[name="name"]').fill(JG1);
    await tier(1).nth(2).fill('8');
    await tier(1).nth(1).fill('2');
    await at('entitlement-tier-add').click();
    await tier(2).nth(1).fill('5');
    await tier(2).nth(2).fill('12');
    await at('entitlement-tier-add').click();
    await tier(3).nth(2).fill('16');
    await tier(2).nth(0).fill(second);
  };
  const choose = async (checking?: string) => {
    const filters = form.locator('[data-block="filters"]');
    for (const [nth, name] of [[0, 'Fictional Office'], [1, 'JG1']] as const) {
      const trigger = filters.getByRole('button').nth(nth);
      await trigger.click();
      await page.getByRole('checkbox', { name, exact: true }).click();
      await page.keyboard.press('Escape');
      await soon(() => trigger.getAttribute('aria-expanded')).toBe('false');
    }
    await counted(checking);
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  const off = () => at('entitlement-create-off').innerText();
  const settle = async (employees: number) => {
    await at('entitlement-create-resolve').click();
    await at('entitlement-overlap-panel').waitFor();
    expect(await dialog.count(), 'in the same drawer').toBe(1);
    await settledIn(dialog.locator('[data-block="list"]'));
    expect(await dialog.getByRole('radio', { checked: true }).count(), 'nothing is chosen for HR').toBe(0);
    await dialog.getByRole('radio', { name: new RegExp(`^${JG1}`) }).click();
    await settledIn(dialog.locator('[data-block="list"]'));
    await at('entitlement-overlap-all').click();
    await soon(() => at('entitlement-overlap-selected').innerText()).toMatch(new RegExp(`(^|\\D)${employees}(\\D|$)`));
    await soon(() => at('entitlement-overlap-follow').isEnabled()).toBe(true);
  };
  const followed = async (checking?: string) => {
    await at('entitlement-overlap-follow').click();
    await at('entitlement-overlap-panel').waitFor({ state: 'detached' });
    await counted(checking);
  };
  const review = async () => {
    await soon(() => at('entitlement-create-review').isEnabled()).toBe(true);
    await at('entitlement-create-review').click();
    await at('entitlement-create-review-step').waitFor();
    expect(await dialog.count(), 'in the same drawer').toBe(1);
    await soon(() => at('entitlement-create-confirm').isEnabled()).toBe(true);
  };

  // ── In Malay and in Tamil, the longest texts: the form as in the approved picture, and the review, also on a phone. ──
  for (const [locale, messages] of [['ms', ms], ['ta', ta]] as const) {
    await speak(locale);
    await load();
    await fill('1');
    const { checking } = messages.admin.entitlementSelection.panel.off;
    await choose(checking);
    expect([await selected(), await notice()]).toEqual([expect.stringMatching(/(^|\D)28(\D|$)/), expect.stringMatching(/(^|\D)5(\D|$)/)]);
    expect(await at('entitlement-tier-problem-2').innerText()).toBe(messages.admin.entitlementSelection.create.tierProblem.overlap.replace('{years}', '2'));
    expect(await form.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
    await shot(`01-form-1280-${locale}`);
    await page.setViewportSize({ width: 390, height: 2200 });
    await atRest();
    expect(await outside()).toEqual([]);
    await at('entitlement-create-notice').scrollIntoViewIfNeeded();
    await shot(`01-form-390-${locale}`);
    await page.setViewportSize({ width: 1280, height: 1700 });
    await atRest();
    await tier(2).nth(0).fill('2');
    await settle(5);
    await followed(checking);
    await review();
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
    await page.setViewportSize({ width: 390, height: 1100 });
    await atRest();
    expect(await outside()).toEqual([]);
    await shot(`01-review-390-${locale}`);
    await page.setViewportSize({ width: 1280, height: 1700 });
    expect(await stored(), 'nothing is saved while HR types').toEqual(nothingNew);
  }

  // ── In English, measured at every step. ──
  await speak('en');
  await load();
  await fill('2');
  await still('1280, a tier that starts too early', () => tier(2).nth(0).fill('1'));
  expect(await at('entitlement-tier-problem-2').innerText()).toBe('Starts before the tier above ends. Enter 2.');
  await still('1280, the figures and the overlap', () => choose());
  expect(await selected()).toBe('28 employees selected');
  expect(await at('entitlement-selection-sentence').innerText()).toMatch(/^Everyone whose [\s\S]*Fictional Office[\s\S]* JG1\.\s+New joiners who match are added automatically\.$/);
  expect((await notice()).replace(/\s+/g, ' ')).toBe(`5 employees are already in ${STAFF}. Before you create the table, you choose which one they follow. View and resolve`);
  expect(await off()).toBe('Create is off: correct tier 2 and choose a table for 5 employees.');
  expect(await at('entitlement-create-review').isDisabled()).toBe(true);
  expect(await at('entitlement-create-carry-line').innerText()).toMatch(/^Same as the leave type: up to 5 days, /);
  await shot('03-form-1280-en');
  await page.setViewportSize({ width: 1280, height: 900 });
  await atRest();
  await shot('03-form-1280x900-en');
  await page.setViewportSize({ width: 768, height: 1024 });
  await atRest();
  expect(await outside()).toEqual([]);
  await shot('03-form-768-en');
  await page.setViewportSize({ width: 390, height: 2000 });
  await atRest();
  expect(await outside()).toEqual([]);
  await at('entitlement-create-notice').scrollIntoViewIfNeeded();
  await shot('04-form-390-en');
  await still('390, put right', () => tier(2).nth(0).fill('2'));
  await still('390, too early again', () => tier(2).nth(0).fill('1'));
  await page.setViewportSize({ width: 1280, height: 1700 });
  await atRest();
  await still('1280, put right', () => tier(2).nth(0).fill('2'));
  expect(await off()).toBe('Create is off: choose a table for 5 employees.');

  // ── The five follow the new table; then the review. ──
  await still('1280, the overlap settled', async () => {
    await settle(5);
    await shot('05-overlap-1280-en');
    await followed();
  });
  expect(await selected()).toBe('28 employees selected');
  expect(await notice()).toMatch(/^5 employees follow this table\.\s+Choose again$/);
  expect(await off()).toBe('');
  await review();
  const said = (await at('entitlement-create-review-step').innerText()).replace(/\s+/g, ' ');
  expect(said).toContain('28 employees will be in this table.');
  expect(said).toContain('5 employees follow this table.');
  expect(said).toContain(`${STAFF} 262 257`);
  expect(said).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  await page.setViewportSize({ width: 1280, height: 900 });
  await atRest();
  await shot('06-review-1280-en');
  await page.setViewportSize({ width: 390, height: 844 });
  await atRest();
  expect(await outside()).toEqual([]);
  await shot('07-review-390-en');
  await page.setViewportSize({ width: 1280, height: 1700 });
  await atRest();
  expect(await stored(), 'nothing is written before Create Table').toEqual(nothingNew);

  // ── Another employee got the grade meanwhile: refused, nothing written, nothing typed is lost. ──
  await owner.db.update(s.employment).set({ gradeId: jg1.id }).where(eq(s.employment.id, employments[5]));
  await at('entitlement-create-confirm').click();
  await at('entitlement-create-review-step').waitFor({ state: 'detached' });
  await soon(off).toContain(words.refused.stale);
  await counted();
  expect(await stored()).toEqual(nothingNew);
  expect(await form.locator('input[name="name"]').inputValue()).toBe(JG1);
  expect(await Promise.all([1, 2, 3].map((n) => tier(n).evaluateAll((boxes) => boxes.map((x) => (x as HTMLInputElement).value))))).toEqual([['0', '2', '8.00'], ['2', '5', '12.00'], ['5', '', '16.00']]);
  await soon(selected).toBe('29 employees selected');
  expect(await notice()).toContain('6 employees are already in');
  expect(await notice()).toContain('The employees or the date changed, so choose again which table they follow.');
  await shot('08-refused-1280-en');
  await owner.db.update(s.employment).set({ gradeId: jg4.id }).where(eq(s.employment.id, employments[5]));

  // ── Chosen again, reviewed, created. ──
  await settle(5);
  await followed();
  await review();
  await at('entitlement-create-confirm').click();
  await dialog.waitFor({ state: 'detached' });
  await at('entitlement-table-created').waitFor();
  expect([...new URL(page.url()).searchParams.keys()].sort()).toEqual(['leaveType', 'view']);
  expect(await at('entitlement-table-created').innerText()).toContain(`${JG1} is created with 28 employees.`);
  expect(await stored(), 'the table, its selection and the five taken out, together').toEqual({ tables: 2, rules: 2, out: 5 });
  const [made] = await owner.db.execute<{ bands: unknown; from: string; criteria: unknown }>(sql`select t.service_bands as bands, t.valid_from::text as "from", r.criteria from entitlement_template t
    join entitlement_eligibility_rule r on r.template_lineage_id = t.lineage_id where t.leave_type_id = ${type.id}::uuid and t.name = ${JG1}`);
  expect(made).toEqual({
    bands: [{ fromYears: 0, toYears: 2, days: 8 }, { fromYears: 2, toYears: 5, days: 12 }, { fromYears: 5, toYears: null, days: 16 }],
    from: today,
    criteria: { companyIds: [office.id], gradeIds: [jg1.id] },
  });
  const now = await resolved();
  expect(now.map(([table]) => table)).toEqual(employments.map((_, n) => (n < 5 || n >= 262 ? JG1 : STAFF)));
  expect(now.every(([, also]) => also === 0), 'nobody is in two').toBe(true);

  // ── The finished table in the list, and a blank form for the next one. ──
  const list = at('entitlement-table-list');
  await list.getByText(JG1, { exact: true }).first().waitFor();
  expect(await at('entitlement-overlap-mark').count()).toBe(0);
  await soon(async () => (await list.innerText()).includes('except 5 employees'), { timeout: 60_000 }).toBe(true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await at('entitlement-table-created').scrollIntoViewIfNeeded();
  await shot('09-created-1280-en');
  await list.scrollIntoViewIfNeeded();
  await shot('10-list-1280-en');
  await page.setViewportSize({ width: 390, height: 844 });
  await atRest();
  await at('entitlement-table-created').scrollIntoViewIfNeeded();
  await shot('11-created-390-en');
  await list.getByText(JG1, { exact: true }).first().scrollIntoViewIfNeeded();
  await shot('12-list-390-en');
  await page.locator('a[data-opens-table="new"]').first().click();
  await form.waitFor();
  expect([await form.locator('input[name="name"]').inputValue(), await tier(2).count()]).toEqual(['', 0]);
  await context.close();

  writeFileSync(join(evidence, '1472380d-create-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((k) => [k, []])));
  expect(browserErrors).toEqual([]);
}, 900_000);
