/**
 * Board a32e894e revision 4 — RENDERED in a real browser against the real pages (Turbopack preview, test database, a
 * fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (uploaded as the focused evidence artifact).
 *
 *   · The list: the switch, its word and the three buttons have one size and one left edge on every row, active and
 *     inactive, with and without the "Reaches nobody" warning, in all six languages, in the three themes, light and dark;
 *     no word is cut off; on a phone the same holds with no sideways scrolling.
 *   · A press on a row opens that leave type's screen; a press on the switch or a button never does.
 *   · The switch asks once, moves without the row or a button moving, and is stored; Delete removes an unused leave type;
 *     one with records says why; the focus comes back to the control.
 *   · The screen: the same header, buttons and steps, at the same place, on all four steps, with the name as the heading.
 *   · An older `#type-` address opens the same leave type; Back and the back link ask before unsaved changes are lost.
 */
import { afterAll, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { eq } from 'drizzle-orm';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const CATALOGUES = { en, ms, ta, th, vi, zh };
const LIST = '/admin/leave-config/types';
const words = en.admin.leaveTypeList;

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'a32e894e rendered cleanup failed');
}, 30000);

type Box = { x: number; y: number; w: number; h: number };
type RowBoxes = {
  id: string;
  active: boolean;
  row: Box;
  track: Box;
  word: Box;
  switchBox: Box;
  buttons: Box[];
  /** A word wider than its button is cut off. */
  cut: string[];
};
/** Where every row's switch and buttons are, relative to the row. */
const measure = (page: Page): Promise<RowBoxes[]> =>
  page.evaluate(() => {
    const box = (el: Element, from?: DOMRect) => {
      const r = el.getBoundingClientRect();
      const round = (n: number) => Math.round(n * 10) / 10;
      return { x: round(r.x - (from?.x ?? 0)), y: round(r.y - (from?.y ?? 0)), w: round(r.width), h: round(r.height) };
    };
    return [...document.querySelectorAll('[data-testid="leave-type-actions"]')].map((actions) => {
      const row = actions.closest('[id^="leave-type-"]')!;
      const at = row.getBoundingClientRect();
      const input = row.querySelector<HTMLInputElement>('input[role="switch"]')!;
      const label = input.closest('label')!;
      const buttons = [...actions.children].filter((el) => el.matches('a,button'));
      return {
        id: row.id.slice('leave-type-'.length),
        active: input.checked,
        row: box(row),
        track: box(label.querySelector('[data-switch-track]')!, at),
        word: box(label.querySelector('[data-testid="leave-type-status-word"]')!, at),
        switchBox: box(label, at),
        buttons: buttons.map((b) => box(b, at)),
        cut: buttons.filter((b) => {
          const words = document.createRange();
          words.selectNodeContents(b);
          return words.getBoundingClientRect().width > b.clientWidth - 4;
        }).map((b) => b.textContent ?? ''),
      };
    });
  });
/** The preview is a development server: an answer may take some seconds. */
const soon = { timeout: 30000 };
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

/** The claims of point 3 (and of COMMON's "forms hold still") for one drawing of the list. */
function expectAligned(rows: RowBoxes[], where: string) {
  expect(rows.length, where).toBeGreaterThan(3);
  expect(new Set(rows.map((r) => r.active)), `${where}: active and inactive rows are both drawn`).toEqual(new Set([true, false]));
  for (const row of rows) {
    expect(row.buttons, `${where} ${row.id}`).toHaveLength(3);
    expect(row.cut, `${where}: a word is cut off`).toEqual([]);
    expect(spread(row.buttons.map((b) => b.w)), `${where} ${row.id}: three equal widths`).toBeLessThanOrEqual(0.5);
    expect(spread(row.buttons.map((b) => b.h)), `${where} ${row.id}: three equal heights`).toBeLessThanOrEqual(0.5);
    expect(spread(row.buttons.map((b) => b.y)), `${where} ${row.id}: one line`).toBeLessThanOrEqual(0.5);
    expect(row.buttons[0].w, `${where} ${row.id}`).toBeGreaterThan(60);
  }
  for (const [name, pick] of [
    ['switch', (r: RowBoxes) => r.track], ['status word', (r: RowBoxes) => r.word], ['switch and word', (r: RowBoxes) => r.switchBox],
    ['Edit', (r: RowBoxes) => r.buttons[0]], ['Duplicate', (r: RowBoxes) => r.buttons[1]], ['Delete', (r: RowBoxes) => r.buttons[2]],
  ] as const) {
    expect(spread(rows.map((r) => pick(r).x)), `${where}: ${name} has one left edge`).toBeLessThanOrEqual(0.5);
    expect(spread(rows.map((r) => pick(r).w)), `${where}: ${name} has one width`).toBeLessThanOrEqual(0.5);
    expect(spread(rows.map((r) => pick(r).h)), `${where}: ${name} has one height`).toBeLessThanOrEqual(0.5);
  }
}

it('one list, one screen per leave type, and controls that stay where they are', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-a32e894e-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const subject = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Leave Reviewer', primaryEmail: 'leave-list-reviewer@fixture.invalid' },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const annual = b.annualLeaveTypeId;
  const inactiveSince = new Date('2026-01-01T00:00:00Z');
  const add = async (code: string, name: string, values: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'calendar_days', ...values }).returning({ id: s.leaveType.id }))[0].id;
  // Two tables in force and nothing that says who gets which: they reach nobody, so the row carries the warning.
  const nobody = await add('FICT_LONG', 'Fictional Long Service Leave with a name long enough to take two lines on a phone');
  for (const table of ['A', 'B']) {
    const lineageId = randomUUID();
    await owner.db.insert(s.entitlementTemplate).values({
      id: lineageId, lineageId, tenantId: b.tenantId, leaveTypeId: nobody, name: `Fictional Long Service Table ${table}`,
      serviceBands: [{ fromYears: 0, toYears: null, days: 5 }], validFrom: '2026-01-01',
    });
  }
  const study = await add('FICT_STUDY', 'Fictional Study Leave');
  const old = await add('FICT_OLD', 'Fictional Old Leave', { archivedAt: inactiveSince });
  await add('FICT_PAST', 'Fictional Past Leave', { archivedAt: inactiveSince });
  // One with a past record, so Delete has a reason to refuse it.
  const used = await add('FICT_USED', 'Fictional Used Leave', { archivedAt: inactiveSince });
  await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: used, entryType: 'adjustment', days: '1.00', effectiveOn: '2026-01-05', reason: 'fictional' });

  const origin = 'http://127.0.0.1:3192';
  preview = new OwnedVisualPreview(origin, join(evidence, 'a32e894e-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await cookie(LOCALE_COOKIE, 'en');
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const checks: Record<string, unknown> = {};
  const open = async (path: string) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    // A streamed part first lies in a hidden box at the end of the page and is then moved into its place: read before that,
    // the page still says Loading, or holds the same element twice.
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { ...soon, message: `${path} has arrived` }).toBe(0);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const openList = async () => { await open(LIST); await page.getByTestId('leave-type-actions').first().waitFor(); };
  /** The page answers presses only once the browser part has started; the search box is part of it. */
  const ready = async () => {
    const search = page.getByTestId('leave-type-search');
    await expect.poll(async () => {
      await search.fill('no such leave');
      return page.getByTestId('leave-type-list-empty').count();
    }, { timeout: 60000 }).toBe(1);
    await search.fill('');
    await page.getByTestId('leave-type-actions').first().waitFor();
  };
  const path = () => { const url = new URL(page.url()); return url.pathname + url.search; };

  // ── The list, in every language, theme and light or dark ──────────────────────────────────────────────────────────
  for (const locale of locales) {
    await cookie(LOCALE_COOKIE, locale);
    await openList();
    const rows = await measure(page);
    expectAligned(rows, locale);
    const c = CATALOGUES[locale];
    expect(await page.locator('main h1').innerText()).toBe(c.nav.leaveEntitlements);
    expect(await page.locator('main').innerText()).toContain(c.admin.leaveTypeList.subtitle);
    expect(await page.getByTestId('leave-type-reaches-nobody').count(), `${locale}: the warning is drawn beside a switch`).toBeGreaterThan(0);
    await page.screenshot({ path: join(evidence, `a32e894e-list-${locale}.png`), fullPage: true });
    checks[`list-${locale}`] = rows[0].buttons.map((x) => x.w);
  }
  await cookie(LOCALE_COOKIE, 'en');
  for (const theme of UI_THEMES) {
    await cookie(UI_THEME_COOKIE, theme);
    await openList();
    for (const dark of [false, true]) {
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark);
      const where = `${theme} ${dark ? 'dark' : 'light'}`;
      expectAligned(await measure(page), where);
      // The switch reads as on or off by the side its dot is on, not by colour alone.
      const dots = await page.evaluate(() => [...document.querySelectorAll('[data-switch-track]')].map((el) => ({
        on: (el.previousElementSibling as HTMLInputElement).checked,
        moved: getComputedStyle(el, '::after').translate !== 'none' && getComputedStyle(el, '::after').translate !== '0px',
      })));
      expect(dots.length, where).toBeGreaterThan(3);
      for (const dot of dots) expect(dot.moved, `${where}: the dot is on the right when active`).toBe(dot.on);
      const [plain, red] = await page.evaluate(() => {
        const actions = document.querySelector('[data-testid="leave-type-actions"]')!;
        return [actions.children[0], actions.children[2]].map((el) => getComputedStyle(el).color);
      });
      expect(red, `${where}: Delete is the one in red`).not.toBe(plain);
      await page.screenshot({ path: join(evidence, `a32e894e-list-${theme}-${dark ? 'dark' : 'light'}.png`), fullPage: true });
    }
  }
  await context.clearCookies({ name: UI_THEME_COOKIE });

  // ── The order, and what a press does ──────────────────────────────────────────────────────────────────────────────
  await openList();
  await ready();
  const names = await page.locator('[data-testid^="leave-type-open-"]').allInnerTexts();
  const states = (await measure(page)).map((r) => r.active);
  const firstInactive = states.indexOf(false);
  expect(states.slice(firstInactive).every((x) => !x), 'inactive ones after the active ones').toBe(true);
  for (const part of [names.slice(0, firstInactive), names.slice(firstInactive)]) {
    expect(part).toEqual([...part].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' })));
  }

  // Keyboard order of one row: the name, the switch, Edit, Duplicate, Delete.
  await page.getByTestId(`leave-type-open-${study}`).focus();
  const visited: string[] = [];
  for (let i = 0; i < 5; i++) {
    visited.push(await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? ''));
    await page.keyboard.press('Tab');
  }
  expect(visited).toEqual(['open', 'status', 'edit', 'duplicate', 'delete'].map((x) => `leave-type-${x}-${study}`));

  // The switch: one question, Cancel changes nothing, the focus comes back; then Make inactive, stored, nothing moved.
  const before = await measure(page);
  const statusSwitch = page.getByTestId(`leave-type-status-${study}`);
  const press = () => page.locator(`#leave-type-${study} label[data-switch="status"]`).click();
  await press();
  await page.getByRole('heading', { name: words.inactiveTitle.replace('{name}', 'Fictional Study Leave') }).waitFor();
  await page.screenshot({ path: join(evidence, 'a32e894e-make-inactive.png') });
  await page.getByRole('button', { name: en.admin.leave.cancel, exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), soon).toBe(`leave-type-status-${study}`);
  expect(await statusSwitch.isChecked()).toBe(true);
  await press();
  await page.getByRole('button', { name: words.makeInactive, exact: true }).click();
  await expect.poll(() => statusSwitch.isChecked(), soon).toBe(false);
  await expect.poll(async () => (await owner.db.select().from(s.leaveType).where(eq(s.leaveType.id, study)))[0].archivedAt, soon).not.toBeNull();
  await page.waitForTimeout(2000);
  const after = await measure(page);
  expect(after.map((r) => ({ ...r, active: true })), 'no row, switch or button moved').toEqual(before.map((r) => ({ ...r, active: true })));
  expect(path(), 'the list stays').toBe(LIST);

  // Delete: a leave type with a record says why, in one short reason; an unused one goes after one question.
  await page.getByTestId(`leave-type-delete-${used}`).click();
  await page.getByRole('heading', { name: words.blockedTitle.replace('{name}', 'Fictional Used Leave') }).waitFor();
  expect(await page.getByRole('alertdialog').or(page.getByRole('dialog')).innerText()).toContain(words.reason.recordsInactive);
  await page.screenshot({ path: join(evidence, 'a32e894e-delete-refused.png') });
  await page.getByRole('button', { name: words.close, exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid')), soon).toBe(`leave-type-delete-${used}`);
  await page.getByTestId(`leave-type-delete-${old}`).click();
  const question = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await question.waitFor();
  expect(await question.innerText()).toContain('Fictional Old Leave');
  await page.screenshot({ path: join(evidence, 'a32e894e-delete-question.png') });
  await question.getByRole('button', { name: en.admin.leave.delete, exact: true }).click();
  await page.getByTestId(`leave-type-open-${old}`).waitFor({ state: 'detached' });
  expect(await owner.db.select().from(s.leaveType).where(eq(s.leaveType.id, old))).toEqual([]);
  expect(path(), 'the list stays').toBe(LIST);

  // Duplicate asks for a name and a code over the list; it opens nothing by itself.
  await page.getByTestId(`leave-type-duplicate-${study}`).click();
  await page.getByTestId('leave-type-duplicate-dialog').waitFor();
  expect(path()).toBe(LIST);
  await page.keyboard.press('Escape');
  await page.getByTestId('leave-type-duplicate-dialog').waitFor({ state: 'detached' });

  // A press on the row, away from the name and the controls, opens the leave type.
  const cell = (await page.locator(`#leave-type-${annual}`).locator('td,[role="cell"]').first().boundingBox())!;
  await page.mouse.click(cell.x + cell.width - 12, cell.y + cell.height / 2);
  await page.getByTestId('leave-type-header').waitFor();
  expect(path()).toBe(`${LIST}?leaveType=${annual}`);

  // ── One leave type's screen: the same header on all four steps ─────────────────────────────────────────────────────
  const [{ name }] = await owner.db.select({ name: s.leaveType.name }).from(s.leaveType).where(eq(s.leaveType.id, annual));
  const headerBoxes: Record<string, unknown> = {};
  const tabs = page.getByTestId('step-progress');
  const tabHrefs = await tabs.locator('li').evaluateAll((items) => items.map((li) => li.querySelector('a')?.getAttribute('href') ?? null));
  // d5444f97 — four: Payroll Impact is gone.
  expect(tabHrefs).toHaveLength(4);
  expect(tabHrefs.filter((href) => href === null), 'the current step is no link').toHaveLength(1);
  for (const href of tabHrefs) {
    if (href) { expect(href).toContain(`leaveType=${annual}`); await open(href); }
    await page.getByTestId('leave-type-header').waitFor();
    const at = href ?? `${LIST}?leaveType=${annual}`;
    expect(await page.locator('main h1').allInnerTexts(), at).toEqual([name]);
    // Leave Policy has a switch of its own, its scheduler's (dea9ee30); the one that sets the status is on the list alone.
    expect(await page.locator('main [data-switch="status"], main [data-testid^="leave-type-status-"]').count(), at).toBe(0);
    headerBoxes[at] = await page.evaluate(() => {
      const box = (el: Element) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n)); };
      const header = document.querySelector('[data-testid="leave-type-header"]')!;
      return {
        back: box(header.querySelector('[data-testid="leave-type-back"]')!),
        title: box(header.querySelector('h1')!),
        buttons: [...document.querySelectorAll('[data-testid="tab-save-bar"] :is(a, button)')].map(box),
        tabs: box(document.querySelector('[data-testid="step-progress"]')!),
        body: box(document.querySelector('[data-testid="leave-type-scroll-body"]')!).slice(0, 3),
      };
    });
    await page.screenshot({ path: join(evidence, `a32e894e-screen-${Object.keys(headerBoxes).length}.png`), fullPage: true });
  }
  const drawnHeaders = Object.values(headerBoxes);
  expect(drawnHeaders).toHaveLength(4);
  for (const box of drawnHeaders) expect(box, 'nothing above the form moves from step to step').toEqual(drawnHeaders[0]);
  // 10581fd1 — Previous Step, Next Step, Discard Changes, Save; the controls of the leave type are on the list alone.
  expect((drawnHeaders[0] as { buttons: unknown[] }).buttons).toHaveLength(4);
  checks.header = headerBoxes;

  // 10581fd1 — all four steps scroll below the header, the buttons and the steps, Entitlement Table too: the page itself does not.
  await page.setViewportSize({ width: 1440, height: 620 });
  for (const href of tabHrefs) {
    const at = href ?? `${LIST}?leaveType=${annual}`;
    await open(at);
    const fixed = () => page.evaluate(() => ['leave-type-header', 'tab-save-bar', 'step-progress'].map((id) => {
      const r = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((n) => Math.round(n));
    }));
    const before = await fixed();
    const room = await page.evaluate(() => {
      const main = document.querySelector('main')!, body = document.querySelector('[data-testid="leave-type-scroll-body"]')!;
      main.scrollTop = 200;
      body.scrollTop = 60;
      return { page: main.scrollTop, form: body.scrollTop, long: body.scrollHeight > body.clientHeight + 60 };
    });
    expect(room.page, `${at}: the page itself stays`).toBe(0);
    if (room.long) expect(room.form, `${at}: the form scrolls`).toBe(60);
    if (/entitlement-tables|leave-config\/policy|view=application/.test(at)) expect(room.long, `${at} is long enough to scroll`).toBe(true);
    expect(await fixed(), at).toEqual(before);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });

  // An older address, with the leave type after `#`, opens the same screen.
  await open(`${LIST}#type-${annual}`);
  await page.getByTestId('leave-type-header').waitFor();
  expect(path()).toBe(`${LIST}?leaveType=${annual}`);
  // One that names no leave type any more is the list, with a line that says so.
  await open(`${LIST}?leaveType=${old}`);
  await expect.poll(() => page.locator('main').innerText(), soon).toContain(words.notFound);

  // ── Unsaved changes: the browser's Back and the back link both ask first ──────────────────────────────────────────
  await openList();
  await ready();
  await page.getByTestId(`leave-type-open-${annual}`).click();
  await page.getByTestId('leave-type-header').waitFor();
  const nameBox = page.locator('main input[name="name"]').first();
  await expect.poll(async () => {
    await nameBox.fill('Fictional');
    await nameBox.fill('Fictional Changed Name');
    return page.evaluate(() => JSON.stringify(window.history.state ?? {}).includes('__aihrLeaveTypeUnsaved'));
  }, { timeout: 60000 }).toBe(true);
  const stay = page.getByRole('button', { name: en.admin.leave.workspaceLeaveUnsavedStay, exact: true });
  const leave = page.getByRole('button', { name: en.admin.leave.workspaceLeaveUnsavedLeave, exact: true });
  await page.evaluate(() => window.history.back());
  await stay.click();
  expect(await nameBox.inputValue(), 'Stay keeps the change').toBe('Fictional Changed Name');
  expect(path()).toBe(`${LIST}?leaveType=${annual}`);
  await page.getByTestId('leave-type-back').click();
  await stay.click();
  expect(await nameBox.inputValue()).toBe('Fictional Changed Name');
  await page.evaluate(() => window.history.back());
  await leave.click();
  await page.getByTestId('leave-type-search').waitFor();
  expect(path()).toBe(LIST);
  expect((await owner.db.select({ name: s.leaveType.name }).from(s.leaveType).where(eq(s.leaveType.id, annual)))[0].name).toBe(name);

  // ── A phone ───────────────────────────────────────────────────────────────────────────────────────────────────────
  await page.setViewportSize({ width: 375, height: 812 });
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  for (const locale of locales) {
    await cookie(LOCALE_COOKIE, locale);
    await openList();
    expectAligned(await measure(page), `phone ${locale}`);
    expect(await sideways(), `phone ${locale}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(evidence, `a32e894e-phone-list-${locale}.png`), fullPage: true });
  }
  await cookie(LOCALE_COOKIE, 'en');
  await open(`${LIST}?leaveType=${nobody}`);
  await page.getByTestId('leave-type-header').waitFor();
  expect(await sideways(), 'phone: the screen has no sideways scrolling').toBeLessThanOrEqual(0);
  await page.screenshot({ path: join(evidence, 'a32e894e-phone-screen.png'), fullPage: true });

  // ── No leave type at all: one line, and + Add Leave is still there ────────────────────────────────────────────────
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openList();
  await ready();
  await page.getByTestId('leave-type-status-filter').selectOption('active');
  await page.getByTestId('leave-type-search').fill('no such leave');
  expect(await page.getByTestId('leave-type-list-empty').innerText()).toBe(en.admin.leave.workspaceSearchNoMatch);
  expect(await page.getByTestId('leave-type-add').isVisible()).toBe(true);

  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, 'a32e894e-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
