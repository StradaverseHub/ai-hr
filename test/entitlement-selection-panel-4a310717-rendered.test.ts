/**
 * Boards 4a310717, 45febbb2 — EMPLOYEE SELECTION IN THE DRAWER OF A TABLE, RENDERED in a real browser on the real page, against the real
 * services (Turbopack preview, test database, a fictional company of 61 employees). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · By group at 1280: no name before Preview Employees; the figures of the saved group; a grade another table has is a conflict, which
 *    the Save refuses; a change that moves employees is confirmed first, in the same drawer, stored, and leaves the group's hire date
 *    limit where it was.
 *  · HR unticks one of the group: stored as taken out of it, and the group stays the group.
 *  · By name: starts from the group without the one taken out; "Select All" passes over the other table's employees, who are grey;
 *    stored as ticked.
 *  · Somebody changes the other table meanwhile: the save is refused, the tick stays, and the next save goes through.
 *  · On a phone of 390 the drawer fits.
 *  · THE DRAWER HOLDS STILL through all of it: every block, filter and button stands where it stood, to half a pixel
 *    (every language and every message: test/entitlement-selection-panel-4a310717.browser.test.tsx).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '4a310717 rendered cleanup failed');
}, 30_000);

const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);
/** What stands in Employee Selection, in its order there: a name to report it by, and left, top, width, height. */
type Places = { name: string; at: number[] }[];
const moved = (before: Places, after: Places) => before.flatMap((x, i) => (after[i]?.at.every((n, side) => Math.abs(n - x.at[side]) <= 0.5) ? [] : [`${x.name}: ${x.at} -> ${after[i]?.at ?? 'gone'}`]));

it('chooses by group and by name, confirms who moves, stores it, and holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-4a310717-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Ten employees of each of five grades, ten without one, and the administrator, who has none either. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const year = Number(todayInKualaLumpur().slice(0, 4));
  const admin = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Panel Reviewer', primaryEmail: 'panel-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 3}-01-01` });
  await owner.db.update(s.appUser).set({ personId: admin.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const grades = await owner.db.insert(s.jobGrade).values(['G3', 'G4', 'G5', 'G7', 'G8'].map((name, i) => ({ tenantId: b.tenantId, code: `SP${i}`, name: `Fictional ${name}` }))).returning({ id: s.jobGrade.id, name: s.jobGrade.name });
  const grade = (name: string) => grades.find((g) => g.name === `Fictional ${name}`)!.id;
  const people = await owner.db.insert(s.person).values(Array.from({ length: 60 }, (_, n) => ({ tenantId: b.tenantId, fullName: `Fictional Person ${String(n).padStart(2, '0')}`, primaryEmail: `panel-${n}@fixture.invalid` }))).returning({ id: s.person.id });
  const employments = await owner.db
    .insert(s.employment)
    .values(people.map((p, n) => ({ tenantId: b.tenantId, personId: p.id, companyId: b.companyId, employeeCode: `FX-${String(n).padStart(3, '0')}`, hiredOn: `${year - 1 - (n % 6)}-02-01`, gradeId: [null, ...grades.map((g) => g.id)][n % 6] })))
    .returning({ id: s.employment.id });
  await owner.db.insert(s.assignment).values(employments.map((e, n) => ({ tenantId: b.tenantId, employmentId: e.id, departmentId: b.deptA, positionId: b.positionId, employmentType: (n % 2 ? 'full_time' : 'part_time') as 'full_time' | 'part_time', validFrom: `${year - 10}-02-01` })));
  const start = `${year - 1}-01-01`;
  const type = await leaveTypeWith(b, 'Panel Leave', [
    { name: 'Office Staff', validFrom: start, rules: [{ name: 'Office Staff', criteria: { gradeIds: [grade('G3'), grade('G4'), grade('G5')], hiredFrom: '1990-01-01' }, validFrom: start }] },
    { name: 'Senior Management', validFrom: start, rules: [{ name: 'Senior Management', criteria: { gradeIds: [grade('G7')] }, validFrom: start }] },
  ]);
  const office = type.tables['Office Staff'];
  const stored = async () => {
    const [rule] = Array.from(await owner.db.execute<{ mode: string; criteria: Record<string, unknown>; members: string[] }>(sql`select r.selection_mode as mode, r.criteria,
      array(select m.employment_id::text from entitlement_eligibility_member m where m.rule_id = r.id) as members
      from entitlement_eligibility_rule r where r.template_lineage_id = ${office}::uuid and r.valid_to is null`));
    return rule;
  };
  const takenOut = async () => Array.from(await owner.db.execute<{ id: string }>(sql`select x.employment_id::text as id from entitlement_eligibility_exclusion x
    join entitlement_eligibility_rule r on r.id = x.rule_id where r.template_lineage_id = ${office}::uuid and r.valid_to is null`)).map((x) => x.id);

  const origin = 'http://127.0.0.1:3189';
  const browserErrors: string[] = [];
  const checks: Record<string, string[]> = {};
  preview = new OwnedVisualPreview(origin, join(evidence, '4a310717-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
  await preview.start();

  const shot = (name: string) => page.screenshot({ path: join(evidence, `4a310717-${name}.png`) });
  const dialog = page.getByRole('dialog');
  const save = page.getByTestId('entitlement-drawer-save');
  const message = () => page.getByTestId('entitlement-selection-message').innerText();
  /** What the Save said on the card. */
  const refusal = page.locator('[data-tab-card="selection"] > [role="alert"]');
  const block = (name: string) => dialog.locator(`[data-block="${name}"]`);
  const figure = (name: string) => page.getByTestId(`selection-figure-${name}`).locator('span').first();
  const figures = async () => Object.fromEntries(await Promise.all(['chosen', 'inOther', 'joining', 'leaving', 'noTable'].map(async (name) => [name, Number(await figure(name).innerText())])));
  const answered = async () => {
    await page.waitForTimeout(400);
    await soon(() => block('figures').locator('[aria-busy]').getAttribute('aria-busy')).toBe('false');
    await soon(() => block('list').getAttribute('aria-busy')).toBe('false');
  };
  /** By the old link to this table's employees, which opens the drawer, and then the names. */
  const open = async () => {
    // From another address, so the page is loaded with the hash it is opened by.
    await page.goto('about:blank');
    expect((await page.goto(`${origin}/admin/leave-config/types?view=tables&leaveType=${type.id}#select-${office}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.getByTestId('entitlement-selection-choice').waitFor();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
    await soon(() => page.getByTestId('entitlement-selection-selected').innerText()).toMatch(/\d/);
    expect(await dialog.innerText(), 'no name before the preview').not.toContain('Fictional Person');
    await page.getByTestId('entitlement-selection-preview').click();
    await answered();
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  /** The list ends where its rows end, so its height is its own. */
  const places = (): Promise<Places> =>
    dialog.evaluate((root) => {
      root.querySelector('[data-drawer-body]')!.scrollTop = 0;
      return [...root.querySelectorAll('[data-block], [data-block="mode"] label, [data-block="filters"] button[aria-labelledby], [data-block="selected"] > *, [data-block="figures"] button, [data-block="list-heading"] > *, [data-testid="entitlement-drawer-says"], [data-testid="entitlement-drawer-save"]')]
        .filter((e) => e.getClientRects().length > 0)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { name: e.getAttribute('data-block') ?? e.getAttribute('data-testid') ?? e.textContent?.slice(0, 30) ?? '', at: [r.left, r.top, r.width, e.getAttribute('data-block') === 'list' ? 0 : r.height] };
        });
    });
  /** Saved, with the question before it answered. */
  const saveIt = async () => {
    await save.click();
    await page.getByTestId('entitlement-selection-confirm').click();
    await dialog.waitFor({ state: 'detached' });
  };
  /** Does something, waits for the answer, and notes what stands elsewhere afterwards. */
  const still = async (what: string, act: () => Promise<unknown>) => {
    const before = await places();
    expect(before.length, `${what}: something was measured`).toBeGreaterThan(20);
    await act();
    await answered();
    checks[what] = moved(before, await places());
  };
  const toggle = async (filter: string, ...names: string[]) => {
    const trigger = block('filters').getByRole('button', { name: filter, exact: true });
    await trigger.click();
    for (const name of names) await block('filters').getByRole('checkbox', { name, exact: true }).click();
    await page.keyboard.press('Escape');
    await soon(() => trigger.getAttribute('aria-expanded')).toBe('false');
  };
  const gradeLabel = await (async () => {
    await open();
    return (await block('filters').locator('span[id]').allInnerTexts()).find((x) => /grade/i.test(x))!;
  })();

  // ── By group. ──
  expect(await figures()).toEqual({ chosen: 30, inOther: 0, joining: 0, leaving: 0, noTable: 21 });
  expect(await page.getByTestId('entitlement-selection-kept').innerText()).toContain('01-Jan-1990');
  const toSelection = () => page.getByTestId('entitlement-form-employees').scrollIntoViewIfNeeded();
  await toSelection();
  await shot('01-by-group');
  await still('1280, a grade another table has', () => toggle(gradeLabel, 'Fictional G7'));
  expect(await figures()).toMatchObject({ chosen: 40, inOther: 10 });
  expect(await message()).toContain('10 employees are already in Senior Management.');
  await still('1280, the names behind the figure', () => page.getByTestId('selection-figure-inOther').click());
  expect(await block('list').locator('tbody tr').count()).toBe(10);
  await shot('02-in-another-table');
  await save.click();
  await soon(() => refusal.innerText()).toBe('Not saved: 10 employees would be in two tables. Take them out of one of the tables, then save.');
  await shot('02-refused-in-two-tables');
  await page.getByTestId('selection-figure-inOther').click();
  await answered();
  await still('1280, a search', () => block('list-heading').locator('input').fill('person 0'));
  await still('1280, no search', () => block('list-heading').locator('input').fill(''));
  await still('1280, two other grades', () => toggle(gradeLabel, 'Fictional G7', 'Fictional G3', 'Fictional G8'));
  expect(await figures()).toEqual({ chosen: 30, inOther: 0, joining: 10, leaving: 10, noTable: 21 });

  await save.click();
  const confirm = page.getByTestId('entitlement-selection-confirm-step');
  await confirm.waitFor();
  expect(await dialog.count(), 'in the same drawer').toBe(1);
  expect(await confirm.locator('tbody tr').allInnerTexts()).toEqual([
    expect.stringMatching(/^Office Staff\s+30\s+30\s+10 join, 10 leave$/),
    expect.stringMatching(/^Senior Management\s+10\s+10\s+No change$/),
    expect.stringMatching(/^No table\s+21\s+21\s+10 more, 10 fewer$/),
  ]);
  expect(await page.getByTestId('entitlement-selection-losing').innerText()).toContain('10 employees will have no entitlement table');
  expect(await dialog.innerText(), 'the kept limit is said again before it is saved').toContain('Also limited by Hired on or after: 01-Jan-1990');
  await shot('03-confirm');
  expect((await stored()).criteria, 'nothing is stored yet').toMatchObject({ gradeIds: [grade('G3'), grade('G4'), grade('G5')] });
  await page.getByTestId('entitlement-selection-confirm').click();
  await dialog.waitFor({ state: 'detached' });
  const group = await stored();
  expect([group.mode, [...(group.criteria.gradeIds as string[])].sort(), group.criteria.hiredFrom]).toEqual(['criteria', [grade('G4'), grade('G5'), grade('G8')].sort(), '1990-01-01']);
  expect([new URL(page.url()).hash, new URL(page.url()).searchParams.get('editTemplate')]).toEqual(['', null]);
  expect(await page.getByTestId('entitlement-selection-saved').innerText()).toContain('Saved. 30 employees are in Office Staff.');
  await shot('03-saved');

  // ── One of the group is taken out of it. Person 02 has Fictional G4. ──
  await open();
  const person = (n: string) => block('list').getByRole('checkbox', { name: `Include Fictional Person ${n}`, exact: true });
  await still('1280, one of the group unticked', () => person('02').click());
  expect(await figures()).toEqual({ chosen: 29, inOther: 0, joining: 0, leaving: 1, noTable: 22 });
  expect(await page.getByTestId('entitlement-selection-except').innerText()).toContain('Except 1 employee taken out by HR.');
  await shot('03-taken-out');
  await saveIt();
  expect([(await stored()).mode, await takenOut()]).toEqual(['criteria', [employments[2]!.id]]);

  // ── By name. ──
  await open();
  expect(await figures()).toEqual({ chosen: 29, inOther: 0, joining: 0, leaving: 0, noTable: 22 });
  await still('1280, by name', () => block('mode').getByRole('radio').nth(1).click());
  expect(await figures()).toEqual({ chosen: 29, inOther: 0, joining: 0, leaving: 0, noTable: 22 });
  // The list starts with the group's filters, so "all matching" would be the group again.
  await still('1280, the list of everybody', () => toggle(gradeLabel, 'Fictional G4', 'Fictional G5', 'Fictional G8'));
  expect(await figures(), 'filters choose nobody by name').toMatchObject({ chosen: 29, joining: 0 });
  await still('1280, Select All', () => page.getByTestId('entitlement-selection-select-all').click());
  expect(await figures()).toEqual({ chosen: 51, inOther: 0, joining: 22, leaving: 0, noTable: 0 });
  const grey = block('list').locator('tr[data-taken]');
  expect(await grey.count()).toBeGreaterThan(5);
  expect(await grey.first().innerText()).toContain('Senior Management');
  expect(await grey.first().getByRole('checkbox').isDisabled()).toBe(true);
  await still('1280, one unticked', () => person('00').click());
  expect(await figures()).toMatchObject({ chosen: 50, joining: 21, noTable: 1 });
  await toSelection();
  await shot('04-by-name');
  await saveIt();
  const expected = employments.filter((_, n) => n % 6 !== 4 && n !== 0).map((e) => e.id);
  const reviewer = Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where person_id = ${admin.personId}::uuid`))[0].id;
  const named = await stored();
  expect([named.mode, [...named.members].sort()]).toEqual(['named', [...expected, reviewer].sort()]);

  // ── The other table changes while HR chooses. ──
  await open();
  await person('01').click();
  await answered();
  await owner.client`update entitlement_eligibility_rule set criteria = criteria || '{"hiredFrom":"1991-01-01"}'::jsonb where template_lineage_id = ${type.tables['Senior Management']}::uuid`;
  await save.click();
  await page.getByTestId('entitlement-selection-confirm').click();
  await soon(() => refusal.innerText()).toBe('The entitlement tables of Fictional Panel Leave were changed while you were choosing. The figures here are up to date again. Check them, then save.');
  await answered();
  expect(await person('01').isChecked()).toBe(false);
  expect((await stored()).members).toHaveLength(50);
  await shot('05-changed-meanwhile');
  await saveIt();
  expect((await stored()).members).toHaveLength(49);

  // ── A phone. ──
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  expect(await dialog.evaluate((root) => [...root.querySelectorAll('*:not(.sr-only)')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.outerHTML.slice(0, 100)))).toEqual([]);
  await shot('06-phone');
  await toSelection();
  await shot('06-phone-selection');
  await still('390, by group', () => block('mode').getByRole('radio').nth(0).click());
  await still('390, a grade another table has', () => toggle(gradeLabel, 'Fictional G7'));
  await shot('07-phone-conflict');
  await block('list').scrollIntoViewIfNeeded();
  // The name of a table is not cut inside a word: "Management" fits its column.
  expect(await block('list').evaluate((root) => {
    const probe = (cell: Element) => {
      const width = cell.clientWidth - parseFloat(getComputedStyle(cell).paddingLeft) - parseFloat(getComputedStyle(cell).paddingRight);
      const word = document.createElement('span');
      word.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
      cell.append(word);
      const cut = (cell.textContent ?? '').split(/\s+/).filter((w) => ((word.textContent = w), word.getBoundingClientRect().width > width + 0.5));
      word.remove();
      return cut;
    };
    const tables = [...root.querySelectorAll('td:nth-last-child(-n+2)')];
    return tables.length > 0 ? tables.flatMap(probe) : ['no row was read'];
  })).toEqual([]);
  await shot('08-phone-list');
  await context.close();

  writeFileSync(join(evidence, '4a310717-checks.json'), JSON.stringify({ checks, browserErrors }, null, 2));
  expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((k) => [k, []])));
  expect(browserErrors).toEqual([]);
}, 900_000);
