/**
 * Board 4a310717 — SELECT ELIGIBLE EMPLOYEES RENDERED in a real browser on the real page, against the real services (Turbopack
 * preview, test database, a fictional company of 61 employees). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · By group at 1280: the figures of the saved group; a grade another table has is a conflict and Save is off; a change that
 *    moves employees is confirmed first, stored, and leaves the group's hire date limit where it was.
 *  · By name: starts from the group; "Tick all matching" passes over the other table's employees, who are grey; stored as ticked.
 *  · Somebody changes the other table meanwhile: the save is refused, the tick stays, and the next save goes through.
 *  · On a phone of 390 the panel fits.
 *  · THE PANEL HOLDS STILL through all of it: every block, filter and button of it stands where it stood, to half a pixel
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
import en from '../messages/en.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { leaveTypeWith } from './helpers/entitlement-coverage-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.admin.entitlementSelection;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '4a310717 rendered cleanup failed');
}, 30_000);

const soon = <T,>(read: () => T | Promise<T>, options = { timeout: 30_000 }) => expect.poll(read, options);
/** What stands in the panel, in its order there: a name to report it by, and left, top, width, height. */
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
  const panel = page.getByTestId('entitlement-selection-panel');
  const save = page.getByTestId('entitlement-selection-save');
  const block = (name: string) => dialog.locator(`[data-block="${name}"]`);
  const figure = (name: string) => page.getByTestId(`selection-figure-${name}`).locator('span').first();
  const figures = async () => Object.fromEntries(await Promise.all(['chosen', 'inOther', 'joining', 'leaving', 'noTable'].map(async (name) => [name, Number(await figure(name).innerText())])));
  const off = () => page.getByTestId('entitlement-selection-off').innerText();
  const answered = async () => {
    await soon(() => block('list').getAttribute('aria-busy')).toBe('false');
    await soon(off).not.toBe(words.panel.off.checking);
  };
  const open = async () => {
    // From another address, so the page is loaded with the hash it is opened by.
    await page.goto('about:blank');
    expect((await page.goto(`${origin}/admin/leave-config/entitlement-tables?leaveType=${type.id}&editTemplate=${office}#select-${office}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await panel.waitFor();
    await answered();
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
    expect(await dialog.innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
  };
  const places = (): Promise<Places> =>
    dialog.evaluate((root) =>
      [...root.querySelectorAll('[data-block], [data-block="mode"] label, [data-block="filters"] button[aria-labelledby], [data-block="figures"] button, [data-block="list-heading"] > *, [data-testid="entitlement-selection-off"], [data-testid="entitlement-selection-save"]')]
        .filter((e) => e.getClientRects().length > 0)
        .map((e) => {
          const r = e.getBoundingClientRect();
          return { name: e.getAttribute('data-block') ?? e.getAttribute('data-testid') ?? e.textContent?.slice(0, 30) ?? '', at: [r.left, r.top, r.width, r.height] };
        }),
    );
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
  await shot('01-by-group');
  await still('1280, a grade another table has', () => toggle(gradeLabel, 'Fictional G7'));
  expect(await figures()).toMatchObject({ chosen: 40, inOther: 10 });
  expect([await off(), await save.isDisabled()]).toEqual(['Save is off: 10 employees would be in two tables.', true]);
  await still('1280, the names behind the figure', () => page.getByTestId('selection-figure-inOther').click());
  expect(await block('list').locator('tbody tr').count()).toBe(10);
  await shot('02-in-another-table');
  await still('1280, back to the group', () => page.getByTestId('selection-figure-inOther').click());
  await still('1280, a search', () => block('list-heading').locator('input').fill('person 0'));
  await still('1280, no search', () => block('list-heading').locator('input').fill(''));
  await still('1280, two other grades', () => toggle(gradeLabel, 'Fictional G7', 'Fictional G3', 'Fictional G8'));
  expect(await figures()).toEqual({ chosen: 30, inOther: 0, joining: 10, leaving: 10, noTable: 21 });

  await save.click();
  const confirm = page.getByTestId('entitlement-selection-confirm-step');
  await confirm.waitFor();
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
  expect(new URL(page.url()).hash).toBe('');
  await soon(() => page.getByTestId(`select-employees-${office}`).count(), { timeout: 60_000 }).toBeGreaterThan(0);

  // ── By name. ──
  await open();
  expect(await figures()).toEqual({ chosen: 30, inOther: 0, joining: 0, leaving: 0, noTable: 21 });
  await still('1280, by name', () => block('mode').getByRole('radio').nth(1).click());
  expect(await figures()).toEqual({ chosen: 30, inOther: 0, joining: 0, leaving: 0, noTable: 21 });
  // The list starts with the group's filters, so "all matching" would be the group again.
  await still('1280, the list of everybody', () => toggle(gradeLabel, 'Fictional G4', 'Fictional G5', 'Fictional G8'));
  expect(await figures(), 'filters choose nobody by name').toMatchObject({ chosen: 30, joining: 0 });
  await still('1280, tick all matching', () => block('list-heading').getByRole('button', { name: words.panel.tickAll, exact: true }).click());
  expect(await figures()).toEqual({ chosen: 51, inOther: 0, joining: 21, leaving: 0, noTable: 0 });
  const grey = block('list').locator('tr[data-taken]');
  expect(await grey.count()).toBeGreaterThan(5);
  expect(await grey.first().innerText()).toContain('Senior Management');
  expect(await grey.first().getByRole('checkbox').isDisabled()).toBe(true);
  const first = block('list').getByRole('checkbox', { name: 'Include Fictional Person 00', exact: true });
  await still('1280, one unticked', () => first.click());
  expect(await figures()).toMatchObject({ chosen: 50, joining: 20, noTable: 1 });
  await shot('04-by-name');
  await save.click();
  await page.getByTestId('entitlement-selection-confirm').click();
  await dialog.waitFor({ state: 'detached' });
  const expected = employments.filter((_, n) => n % 6 !== 4 && n !== 0).map((e) => e.id);
  const reviewer = Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where person_id = ${admin.personId}::uuid`))[0].id;
  const named = await stored();
  expect([named.mode, [...named.members].sort()]).toEqual(['named', [...expected, reviewer].sort()]);

  // ── The other table changes while HR chooses. ──
  await open();
  await block('list').getByRole('checkbox', { name: 'Include Fictional Person 01', exact: true }).click();
  await answered();
  await owner.client`update entitlement_eligibility_rule set criteria = criteria || '{"hiredFrom":"1991-01-01"}'::jsonb where template_lineage_id = ${type.tables['Senior Management']}::uuid`;
  await save.click();
  await page.getByTestId('entitlement-selection-confirm').click();
  await soon(() => page.getByTestId('entitlement-selection-message').innerText()).toBe('Not saved. The entitlement tables of Fictional Panel Leave were changed while this panel was open. The figures above are up to date again. Check them, then save.');
  await answered();
  expect(await block('list').getByRole('checkbox', { name: 'Include Fictional Person 01', exact: true }).isChecked()).toBe(false);
  expect((await stored()).members).toHaveLength(50);
  await shot('05-changed-meanwhile');
  await save.click();
  await page.getByTestId('entitlement-selection-confirm').click();
  await dialog.waitFor({ state: 'detached' });
  expect((await stored()).members).toHaveLength(49);

  // ── A phone. ──
  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  expect(await dialog.evaluate((root) => [...root.querySelectorAll('[data-block], [data-block] *')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.outerHTML.slice(0, 100)))).toEqual([]);
  await shot('06-phone');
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
