/**
 * Board 1472380d — OVERLAPPED TABLES RENDERED in a real browser on the real pages, against the real services (Turbopack preview,
 * test database, a fictional company of 286 employees). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR. The numbers are those of the
 * approved picture: table JG1 has 28 employees, All Staff 262, and 5 are in both.
 *
 *  · The list of every leave type and the leave type's own list carry the label, in words and with a sign; the first opens the
 *    second with the panel. In Tamil the list and the panel say the same.
 *  · HR chooses JG1, ticks the five, reads the numbers and confirms: All Staff goes to 257 and says "except 5 employees", the
 *    label is gone, the page says what was done, and the resolver gives exactly those five the days of JG1 and nobody else others.
 *  · Three more employees get the grade later: the label is back with three, and on a phone of 390 HR settles them for All Staff.
 *  · Select Eligible Employees of All Staff shows who was taken out; putting one back while JG1 has them is refused; once JG1 has
 *    not, it is saved.
 *  · THE PANEL HOLDS STILL through all of it, to half a pixel, and so does the page behind it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant } from '../db/client';
import * as s from '../db/schema';
import { LOCALE_COOKIE, type Locale } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.entitlementSelection.overlap;
const panelWords = en.admin.entitlementSelection.panel;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '1472380d rendered cleanup failed');
}, 30_000);

const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);
type Places = { name: string; at: number[] }[];
const moved = (before: Places, after: Places) =>
  before.flatMap((x) => {
    const now = after.find((y) => y.name === x.name);
    return now?.at.every((n, side) => Math.abs(n - x.at[side]) <= 0.5) ? [] : [`${x.name}: ${x.at} -> ${now?.at ?? 'gone'}`];
  });

it('labels the tables that share employees, moves them in one confirmed step, and lets HR put them back', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-1472380d-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── 262 employees of one company, 5 of them of grade JG1, and 23 of that grade in another; the administrator is in neither. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const today = todayInKualaLumpur();
  const start = `${Number(today.slice(0, 4)) - 1}-01-01`;
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Overlap Reviewer', primaryEmail: 'overlap-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: start });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [staffed, other] = await owner.db.insert(s.company).values(['Fictional Trading Sdn Bhd', 'Fictional Foods Sdn Bhd'].map((legalName) => ({ tenantId: b.tenantId, legalName }))).returning({ id: s.company.id });
  const [jg1, jg4] = await owner.db.insert(s.jobGrade).values(['JG1', 'JG4'].map((name) => ({ tenantId: b.tenantId, code: name, name }))).returning({ id: s.jobGrade.id });
  const FIVE = ['Aisyah Fictional', 'Bala Fictional', 'Chong Fictional', 'Dina Fictional', 'Edwin Fictional'];
  const nameOf = (n: number) => (n < 5 ? FIVE[n] : `Fictional Person ${String(n).padStart(3, '0')}`);
  const people = await owner.db.insert(s.person).values(Array.from({ length: 285 }, (_, n) => ({ tenantId: b.tenantId, fullName: nameOf(n), primaryEmail: `overlap-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = (await owner.db
    .insert(s.employment)
    .values(people.map((p, n) => ({ tenantId: b.tenantId, personId: p.id, companyId: n < 262 ? staffed.id : other.id, employeeCode: `FX-${String(n + 1).padStart(4, '0')}`, hiredOn: `${2012 + (n % 10)}-03-01`, gradeId: n < 5 || n >= 262 ? jg1.id : jg4.id })))
    .returning({ id: s.employment.id })).map((e) => e.id);
  const [JG1, STAFF] = ['Standard Annual Leave, JG1', 'Standard Annual Leave, All Staff'];
  const ranges = (days: number[]) => [{ fromYears: 0, toYears: 2, days: days[0] }, { fromYears: 2, toYears: 5, days: days[1] }, { fromYears: 5, toYears: null, days: days[2] }];
  const type = await leaveTypeWith(b, 'Annual Leave', [
    { name: JG1, validFrom: start, bands: ranges([8, 12, 16]), rules: [{ name: JG1, criteria: { gradeIds: [jg1.id], companyIds: [staffed.id, other.id] }, validFrom: start }] },
    { name: STAFF, validFrom: start, bands: ranges([12, 14, 18]), rules: [{ name: STAFF, criteria: { companyIds: [staffed.id] }, validFrom: start }] },
  ]);
  /** Every employee's table and the selections that match, by the reader Generate Entitlement uses. */
  const resolved = () =>
    withTenant(adminCtx(b), async (tx) => {
      const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: employments, leaveTypeIds: [type.id], asOf: today });
      return employments.map((id) => { const w = resolver.winnerFor(id, type.id); return [w?.templateName ?? null, w?.alsoMatched.length ?? 0] as const; });
    });
  const before = await resolved();
  expect(before.filter(([, also]) => also > 0)).toHaveLength(5);

  const origin = 'http://127.0.0.1:3189';
  const browserErrors: string[] = [];
  const checks: Record<string, string[]> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, '1472380d-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }]);
  const speak = (locale: Locale) => context.addCookies([{ name: LOCALE_COOKIE, value: locale, url: origin }]);
  await speak('en');
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
  await preview.start();

  const shot = (name: string) => page.screenshot({ path: join(evidence, `1472380d-${name}.png`) });
  const typeUrl = `${origin}/admin/leave-config/entitlement-tables?leaveType=${type.id}`;
  const dialog = page.getByRole('dialog');
  const block = (name: string) => dialog.locator(`[data-block="${name}"]`);
  const whole = (name: string) => block(name).evaluate((box) => box.scrollHeight <= box.clientHeight);
  const marks = page.getByTestId('entitlement-overlap-mark');
  const follow = page.getByTestId('entitlement-overlap-follow');
  const atRest = () => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity));
  /** One read of the panel has been asked for and answered. */
  const answered = async () => {
    await page.waitForTimeout(350);
    await soon(() => block('list').getAttribute('aria-busy')).toBe('false');
  };
  const load = async (url: string) => {
    await page.goto('about:blank');
    expect((await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.getByTestId('entitlement-table-list').or(page.getByTestId('show-uncovered-employees')).first().waitFor();
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  /** Presses the label once the page listens, so the panel opens from the page that is there. */
  const openPanel = async () => {
    // What stands before the first answer is the title and the buttons.
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid="entitlement-overlap-mark"]'); return !!el && Object.keys(el).some((k) => k.startsWith('__reactFiber')); });
    await marks.first().click();
    await dialog.waitFor();
    await atRest();
    const first = (await places()).filter((x) => ['H2', 'entitlement-overlap-follow'].includes(x.name));
    expect(first).toHaveLength(2);
    await answered();
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
    return first;
  };
  const places = (): Promise<Places> =>
    dialog.evaluate((root) =>
      [...root.querySelectorAll('[data-block], h2, h3, [data-testid="entitlement-overlap-all"], [data-block="list-heading"] > input, [data-testid="entitlement-overlap-follow"]')].map((e) => {
        const r = e.getBoundingClientRect();
        // A heading's box is as wide as the longest line under it; its words stand where they stood.
        const name = e.getAttribute('data-block') ?? e.getAttribute('data-testid') ?? e.tagName;
        // The line under the list grows with what it says, and takes that from the lower edge of the list.
        return { name, at: name === 'message' ? [r.left, r.width] : [r.left, r.top, /^H\d$/.test(e.tagName) ? 0 : r.width, ...(name === 'list' ? [] : [r.height])] };
      }),
    );
  const still = async (what: string, act: () => Promise<unknown>) => {
    const was = await places();
    expect(was.length, `${what}: something was measured`).toBeGreaterThan(7);
    await act();
    checks[`${what}, at once`] = moved(was, await places());
    await answered();
    checks[what] = moved(was, await places());
  };
  /** A cell of the list: 1 the name, 3 who is eligible, 4 the employees. */
  const cell = async (table: string, column: number) => (await page.getByTestId('entitlement-table-list').locator('tr', { hasText: table }).first().locator('td').nth(column).innerText()).replace(/\s+/g, ' ').trim();
  const counted = async (tables: Record<string, string>) => { for (const [table, n] of Object.entries(tables)) await soon(() => cell(table, 4), { timeout: 60_000 }).toBe(n); };
  const confirmMove = async () => {
    await follow.click();
    await page.getByTestId('entitlement-overlap-confirm-step').waitFor();
  };
  const save = async () => {
    await page.getByTestId('entitlement-overlap-confirm').click();
    await dialog.waitFor({ state: 'detached' });
    await page.getByTestId('entitlement-overlap-done').waitFor();
  };

  // ── Every leave type's tables, then this one's. ──
  await load(`${origin}/admin/leave-config/entitlement-tables`);
  expect(await marks.allInnerTexts()).toEqual(['Overlapped Tables: 5 employees', 'Overlapped Tables: 5 employees']);
  await shot('01-every-leave-type-1280-en');
  await marks.first().click();
  await dialog.waitFor();
  await answered();
  expect(new URL(page.url()).searchParams.get('leaveType'), 'it opens the leave type with the panel').toBe(type.id);
  expect(await dialog.innerText()).toContain('5 employees are in more than one table.');

  await load(typeUrl);
  await counted({ [JG1]: '28', [STAFF]: '257' });
  expect((await marks.allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim())).toEqual([`Overlapped Tables: 5 employees ${words.view}`, 'Overlapped Tables: 5 employees']);
  await page.getByTestId('entitlement-table-list').scrollIntoViewIfNeeded();
  await shot('02-list-1280-en');

  // ── In Tamil. ──
  await speak('ta');
  await load(typeUrl);
  expect(await marks.first().innerText()).toContain('5');
  await page.getByTestId('entitlement-table-list').scrollIntoViewIfNeeded();
  await shot('03-list-1280-ta');
  checks['1280 ta, the first answer'] = moved(await openPanel(), await places());
  expect(await dialog.innerText()).toContain(ta.admin.entitlementSelection.overlap.which);
  await still('1280 ta, a table', () => dialog.getByRole('radio').first().click());
  await still('1280 ta, everybody', () => page.getByTestId('entitlement-overlap-all').click());
  await shot('04-panel-1280-ta');

  // ── The five follow JG1. ──
  await speak('en');
  await load(typeUrl);
  checks['1280, the first answer'] = moved(await openPanel(), await places());
  expect(await dialog.getByRole('radio').count()).toBe(2);
  expect(await dialog.getByRole('radio', { checked: true }).count(), 'nothing is chosen for HR').toBe(0);
  expect(await follow.isDisabled()).toBe(true);
  expect(await block('list').locator('tbody tr').allInnerTexts()).toEqual(FIVE.map((name) => expect.stringContaining(name)));
  expect(await whole('list'), 'five employees fit, so the list needs no scroll').toBe(true);
  expect(await page.getByTestId('entitlement-overlap-below').innerText()).toBe('');
  await still('1280, a table', () => dialog.getByRole('radio', { name: new RegExp(`^${JG1}`) }).click());
  await still('1280, a tick', () => dialog.getByRole('checkbox', { name: `Tick ${FIVE[0]}` }).click());
  expect(await page.getByTestId('entitlement-overlap-selected').innerText()).toBe('1 selected');
  await still('1280, everybody', () => page.getByTestId('entitlement-overlap-all').click());
  expect(await page.getByTestId('entitlement-overlap-selected').innerText()).toBe('5 selected');
  await soon(() => follow.isEnabled()).toBe(true);
  await shot('05-panel-1280-en');
  await confirmMove();
  expect((await page.getByTestId('entitlement-overlap-confirm-step').locator('tbody tr').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim())).toEqual([`${JG1} 28 28`, `${STAFF} 262 257`]);
  await shot('06-confirm-1280-en');
  const excluded = async () => Array.from(await owner.db.execute<{ id: string; table: string }>(sql`select x.employment_id as id, r.template_lineage_id as table from entitlement_eligibility_exclusion x join entitlement_eligibility_rule r on r.id = x.rule_id`));
  expect(await excluded(), 'nothing is written before Confirm').toEqual([]);
  await save();
  expect(await page.getByTestId('entitlement-overlap-done').innerText()).toContain(`Saved. 5 employees now follow ${JG1}.`);
  expect(new Set((await excluded()).map((x) => `${x.id} ${x.table}`))).toEqual(new Set(employments.slice(0, 5).map((id) => `${id} ${type.tables[STAFF]}`)));
  await soon(() => marks.count(), { timeout: 60_000 }).toBe(0);
  await counted({ [JG1]: '28', [STAFF]: '257' });
  expect(await cell(STAFF, 3)).toContain('except 5 employees');
  await shot('07-after-1280-en');
  const after = await resolved();
  expect(after.map(([table]) => table), 'everybody has the table they had').toEqual(before.map(([table]) => table));
  expect(after.every(([, also]) => also === 0), 'and nobody is in two').toBe(true);

  // ── Three more get the grade; on a phone HR keeps them in All Staff. ──
  await owner.db.update(s.employment).set({ gradeId: jg1.id }).where(inArray(s.employment.id, employments.slice(5, 8)));
  await page.setViewportSize({ width: 390, height: 844 });
  await load(typeUrl);
  await soon(() => marks.count()).toBe(2);
  expect(await marks.first().innerText()).toContain('Overlapped Tables: 3 employees');
  await marks.first().scrollIntoViewIfNeeded();
  await shot('08-list-390-en');
  checks['390, the first answer'] = moved(await openPanel(), await places());
  expect(await whole('tables'), 'two tables are read without a scroll of their own').toBe(true);
  await still('390, a table', () => dialog.getByRole('radio', { name: new RegExp(`^${STAFF}`) }).click());
  await still('390, everybody', () => page.getByTestId('entitlement-overlap-all').click());
  expect(await dialog.evaluate((root) => [...root.querySelectorAll('*:not(.sr-only)')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.outerHTML.slice(0, 100)))).toEqual([]);
  await shot('09-panel-390-en');
  await confirmMove();
  await shot('10-confirm-390-en');
  await save();

  // ── A reason that takes several lines, in Tamil on the phone: a list of names would be left with nobody. Read whole, and still. ──
  const byName = await leaveTypeWith(b, 'Named Leave', [
    { name: STAFF, rules: [{ name: STAFF, criteria: { companyIds: [staffed.id] } }] },
    { name: 'Standard Annual Leave, Chosen by Name', rules: [{ name: 'Chosen', criteria: { companyIds: [staffed.id] }, named: employments.slice(5, 8) }] },
  ]);
  await speak('ta');
  await load(`${origin}/admin/leave-config/entitlement-tables?leaveType=${byName.id}`);
  await openPanel();
  await still('390 ta, a table', () => dialog.getByRole('radio', { name: new RegExp(`^${STAFF}`) }).click());
  await still('390 ta, a table that would be left with nobody', () => page.getByTestId('entitlement-overlap-all').click());
  expect(await page.getByTestId('entitlement-overlap-message').innerText()).toContain('Standard Annual Leave, Chosen by Name');
  expect(await follow.isDisabled()).toBe(true);
  checks['390 ta, the reason is read whole'] = await dialog.evaluate((root) => {
    const body = root.querySelector('[data-drawer-body]')!;
    const line = root.querySelector('[data-block="message"]')!;
    return [...(line.scrollHeight > line.clientHeight ? ['it scrolls'] : []), ...(line.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom ? ['it ends below the panel'] : [])];
  });
  await shot('12-reason-390-ta');
  await speak('en');
  await page.setViewportSize({ width: 1280, height: 900 });
  await load(typeUrl);
  await counted({ [JG1]: '28', [STAFF]: '257' });
  expect(await cell(JG1, 3)).toContain('except 3 employees');

  // ── Put back. JG1 has the first one, so that is refused; the grade changes, and it is saved. ──
  const selectPanel = page.getByTestId('entitlement-selection-panel');
  const openSelection = async () => {
    await page.goto('about:blank');
    await page.goto(`${typeUrl}&editTemplate=${type.tables[STAFF]}#select-${type.tables[STAFF]}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
    await selectPanel.waitFor();
    await answered();
    await page.getByTestId('entitlement-selection-except').getByRole('button', { name: panelWords.seeTakenOut }).click();
    await answered();
    await dialog.getByRole('button', { name: `Put ${FIVE[0]} back into this table` }).click();
    await answered();
  };
  await openSelection();
  expect(await page.getByTestId('entitlement-selection-except').innerText()).toContain('Except 4 employees taken out by HR. 1 employee will be put back.');
  await soon(() => page.getByTestId('entitlement-selection-off').innerText()).toBe('Save is off: 1 employee would be in two tables.');
  await shot('11-put-back-1280-en');
  await owner.db.update(s.employment).set({ gradeId: jg4.id }).where(eq(s.employment.id, employments[0]));
  await openSelection();
  await page.getByTestId('entitlement-selection-save').click();
  await page.getByTestId('entitlement-selection-confirm').click();
  await dialog.waitFor({ state: 'detached' });
  await soon(() => cell(STAFF, 3), { timeout: 60_000 }).toContain('except 4 employees');
  expect((await resolved())[0]).toEqual([STAFF, 0]);
  await context.close();

  writeFileSync(join(evidence, '1472380d-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((k) => [k, []])));
  expect(browserErrors).toEqual([]);
}, 900_000);
