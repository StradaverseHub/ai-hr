/**
 * Board 85115f2d — Hiring Default Templates RENDERED in a real browser against the real pages (Turbopack preview, test
 * database, a fictional HR administrator). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR (the focused evidence artifact).
 *
 *   · The whole journey by hand: switch it On, create a template, see it in the list, create an employee from the pop-up and
 *     from the full page with it, and find the template's values and the two lines on the draft.
 *   · NOTHING MOVES: the switch, a row's status and actions, the template form and Create New Employee are measured before,
 *     during and after each press or choice, at desktop and at phone width. Only what the plan says appears does appear.
 *   · Six languages, both forms at phone width without sideways scrolling, the themes in light and dark, keyboard order.
 */
import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { eq } from 'drizzle-orm';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { createConfig } from '../core/employee-id-config';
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
const LIST = '/admin/settings/hiring-defaults';
const T = en.hiringDefaults.templates, F = en.hiringDefaults.templateForm, W = en.people.wizard;
const DESKTOP = { width: 1440, height: 1000 }, PHONE = { width: 375, height: 812 };

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '85115f2d rendered cleanup failed');
}, 30000);

/** The preview is a development server: an answer may take some seconds. */
const soon = { timeout: 30000 };
type Places = Record<string, [number, number, number, number]>;
/**
 * Where every control, label, heading and button inside `selector` is, relative to the top of the page content. A table that
 * is wider than a phone scrolls sideways by itself when a button in it is pressed: the place is the one in the table.
 */
const places = (page: Page, selector: string): Promise<Places> =>
  page.evaluate((within) => {
    const root = document.querySelector(within)!;
    const from = root.getBoundingClientRect();
    const out: Record<string, [number, number, number, number]> = {};
    const seen: Record<string, number> = {};
    for (const el of root.querySelectorAll('input:not([type="hidden"]), select, textarea, button, a, h1, h2, h3, label, [role="tab"], p')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      // A paragraph is named by its order: its words are allowed to change, its box is not.
      const name = el.tagName + '|' + (el.getAttribute('data-personnel-field') ?? el.getAttribute('name') ?? el.getAttribute('aria-label') ?? (el.matches('p,select,input') ? '' : (el.textContent ?? '').slice(0, 40)));
      seen[name] = (seen[name] ?? 0) + 1;
      let scrolled = 0;
      for (let box = el.parentElement; box && box !== root.parentElement; box = box.parentElement) scrolled += box.scrollLeft;
      out[`${name}#${seen[name]}`] = [r.x - from.x + scrolled, r.y - from.y, r.width, r.height].map((n) => Math.round(n)) as [number, number, number, number];
    }
    return out;
  }, selector);
/** Every named part that is there both times is at the same place with the same size. */
function expectStill(before: Places, after: Places, where: string, atLeast = 5) {
  const shared = Object.keys(before).filter((key) => key in after);
  expect(shared.length, `${where}: parts compared`).toBeGreaterThanOrEqual(atLeast);
  const moved = shared.filter((key) => before[key].some((n, i) => Math.abs(n - after[key][i]) > 1)).map((key) => `${key}: ${before[key]} -> ${after[key]}`);
  expect(moved, `${where}: moved`).toEqual([]);
}

it('the switch, the templates, Create New Employee and the draft: the journey works and nothing moves', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-85115f2d-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const admin = adminCtx(b);
  const [{ name: companyA }] = await owner.db.select({ name: s.company.legalName }).from(s.company).where(eq(s.company.id, b.companyId));
  const [second] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Company' }).returning({ id: s.company.id });
  for (const [companyId, prefix] of [[b.companyId, 'HDA'], [second.id, 'HDB']]) await createConfig(admin, { companyId, prefix, startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  const [{ name: departmentName }] = await owner.db.select({ name: s.department.name }).from(s.department).where(eq(s.department.id, b.deptA));
  const subject = await hireEmployee(admin, { person: { fullName: 'Fictional Template Reviewer', primaryEmail: 'template-reviewer@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', employeeCode: 'REV001' });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const LONG = 'Fictional template with a name long enough to take more than one line on a telephone';
  await owner.db.insert(s.hiringDefaultTemplate).values([
    { tenantId: b.tenantId, companyId: b.companyId, name: LONG, data: { profile: { gender: 'female' as const } } },
    { tenantId: b.tenantId, companyId: null, name: 'Fictional past intake', data: { employment: { employmentType: 'contract' as const, hiredOn: '2020-01-01' } } },
    // A department that is not there any more: the draft says so instead of filling it in.
    { tenantId: b.tenantId, companyId: b.companyId, name: 'Fictional old choices', data: { profile: { gender: 'male' as const }, employment: { departmentId: '00000000-0000-4000-8000-00000000dead' } } },
  ]);

  const origin = 'http://127.0.0.1:3194';
  preview = new OwnedVisualPreview(origin, join(evidence, '85115f2d-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: DESKTOP });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await cookie(LOCALE_COOKIE, 'en');
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  /** The app scrolls inside its frame, so a whole page is pictured in a window tall enough to hold it. */
  const shot = async (name: string, whole = true) => {
    const size = page.viewportSize()!;
    if (whole) { await page.setViewportSize({ width: size.width, height: 2400 }); await page.waitForTimeout(300); }
    await page.screenshot({ path: join(evidence, `85115f2d-${name}.png`) });
    if (whole) await page.setViewportSize(size);
  };
  const open = async (path: string) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    // A streamed part first lies in a hidden box at the end of the page: read before it is moved, the page still says Loading.
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { ...soon, message: `${path} has arrived` }).toBe(0);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  const path = () => { const url = new URL(page.url()); return url.pathname + url.search; };
  /** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
  const sideways = () => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));
  /** A press may come before the browser part has started: press again until the page shows it. */
  const until = async (press: () => Promise<unknown>, shown: () => Promise<boolean>, message: string) => {
    await expect.poll(async () => { if (await shown()) return true; await press(); await page.waitForTimeout(500); return shown(); }, { timeout: 90000, interval: 1000, message }).toBe(true);
  };

  // ── The switch: Off to begin with, and it stays where it is ───────────────────────────────────────────────────────
  await open(LIST);
  const control = page.getByRole('switch', { name: T.switchTitle });
  const switchBoxes = async () => page.evaluate(() => ['[role="switch"]', '#hiring-template-switch', '#hiring-template-switch-hint'].map((q) => {
    const r = document.querySelector(q)!.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n));
  }));
  expect(await control.getAttribute('aria-checked')).toBe('false');
  expect(await page.locator('[data-hiring-templates]').count(), 'no template list while it is Off').toBe(0);
  await shot('switch-off');
  /** On a phone the button is as big as a finger; the switch in it keeps its shape. */
  const track = () => page.locator('[data-switch-track]').evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    const off = await switchBoxes();
    expect(await track(), `${viewport.width}: the switch is a switch`).toEqual([44, 24]);
    await until(() => control.click(), async () => (await control.getAttribute('aria-checked')) === 'true', 'the switch answers');
    expect(await switchBoxes(), `${viewport.width}: while it is saved`).toEqual(off);
    await page.locator('[data-hiring-templates]').waitFor();
    expect(await switchBoxes(), `${viewport.width}: On`).toEqual(off);
    if (viewport === PHONE) {
      await control.click();
      await page.locator('[data-hiring-templates]').waitFor({ state: 'detached' });
      expect(await switchBoxes(), 'Off again').toEqual(off);
    }
  }

  // ── The list: six languages, the themes, and a row that changes without moving ────────────────────────────────────
  const row = (name: string): Locator => page.locator('[data-hiring-template]', { has: page.getByText(name, { exact: true }) });
  for (const locale of locales) {
    await cookie(LOCALE_COOKIE, locale);
    const c = CATALOGUES[locale];
    for (const viewport of [DESKTOP, PHONE]) {
      await page.setViewportSize(viewport);
      await open(LIST);
      expect(await page.locator('main').innerText()).toContain(c.hiringDefaults.templates.listTitle);
      expect(await page.locator('[data-hiring-template]').count()).toBe(3);
      expect(await sideways(), `${locale} ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
      await shot(`list-${locale}-${viewport.width}`);
    }
  }
  await cookie(LOCALE_COOKIE, 'en');
  await page.setViewportSize(DESKTOP);
  for (const theme of UI_THEMES) {
    await cookie(UI_THEME_COOKIE, theme);
    await open(LIST);
    for (const dark of [false, true]) {
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark);
      await shot(`list-${theme}-${dark ? 'dark' : 'light'}`);
    }
  }
  await context.clearCookies({ name: UI_THEME_COOKIE });
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await open(LIST);
    const card = () => places(page, '[data-hiring-templates]');
    const before = await card();
    const press = (word: string) => page.getByRole('button', { name: `${word}: Fictional past intake`, exact: true });
    await until(() => press(T.deactivate).click(), async () => (await press(T.activate).count()) === 1, 'deactivated');
    expectStill(before, await card(), `${viewport.width}: one deactivated`);
    expect(await row('Fictional past intake').innerText()).toContain(en.hiringDefaults.statusInactive);
    await press(T.activate).click();
    await press(T.deactivate).waitFor();
    expectStill(before, await card(), `${viewport.width}: active again`);
  }
  await page.setViewportSize(DESKTOP);
  await open(LIST);
  const actions = await row('Fictional past intake').locator('a, button').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().bottom)));
  expect([actions.length, new Set(actions).size], 'the four actions are on one line').toEqual([4, 1]);
  const [title, pager] = await page.locator('[data-hiring-templates]').evaluate((card) => [card.querySelector('[data-ui-section-header]')!, card.querySelector('[data-ui-pager]')!].map((el) => el.getBoundingClientRect().top));
  expect(title, 'the title is above the page numbers').toBeLessThan(pager);
  // Keyboard: the actions of one row, in order; Delete asks, Escape goes back to the button.
  await page.getByRole('link', { name: `${T.view}: Fictional past intake` }).focus();
  const visited: string[] = [];
  for (let i = 0; i < 4; i++) { visited.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')); if (i < 3) await page.keyboard.press('Tab'); }
  expect(visited).toEqual([T.view, T.edit, T.deactivate, T.delete].map((word) => `${word}: Fictional past intake`));
  await until(() => page.keyboard.press('Enter'), async () => (await page.getByRole('alertdialog').count()) === 1, 'Delete asks');
  await shot('delete-question', false);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')), soon).toBe(`${T.delete}: Fictional past intake`);

  // ── The template form: six languages, and nothing moves while it is filled in ─────────────────────────────────────
  for (const locale of locales) {
    await cookie(LOCALE_COOKIE, locale);
    await page.setViewportSize(PHONE);
    await open(`${LIST}/templates/new`);
    expect(await page.locator('main').innerText()).toContain(CATALOGUES[locale].hiringDefaults.templateForm.greyNote);
    expect(await sideways(), `form ${locale}: no sideways scrolling on a phone`).toBeLessThanOrEqual(0);
    await shot(`form-${locale}-375`);
  }
  await cookie(LOCALE_COOKIE, 'en');
  const formAt = () => places(page, '[data-hiring-template-form]');
  const name = page.locator('input[name="templateName"]');
  const field = (id: string) => page.locator(`[data-personnel-field="${id}"]`);
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(`${LIST}/templates/new`);
    const start = await formAt();
    const save = page.getByRole('button', { name: en.hiringDefaults.save, exact: true });
    await until(() => save.click(), async () => (await page.getByText(T.problem.name_required).count()) === 1, 'a missing name is said');
    expectStill(start, await formAt(), `${viewport.width}: a missing name`, 20);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('name')), soon).toBe('templateName');
    await name.fill('Fictional rendered clerks');
    expectStill(start, await formAt(), `${viewport.width}: a name typed`, 20);
    await page.locator('select[name="templateFor"]').selectOption({ label: companyA });
    expectStill(start, await formAt(), `${viewport.width}: while the lists are read`, 20);
    await expect.poll(() => page.locator('select[name="templateFor"]').isEnabled(), soon).toBe(true);
    expectStill(start, await formAt(), `${viewport.width}: for one company`, 20);
    await field('profile.personal_details.gender').selectOption('female');
    expectStill(start, await formAt(), `${viewport.width}: a field chosen`, 20);
  }
  await shot('form-profile');
  // The rest of the tabs, by hand: a department and a salary.
  await page.getByRole('tab', { name: W.tabs.job, exact: true }).click();
  await shot('form-job');
  const department = field('employment.organisation_assignment.departmentname');
  await department.waitFor();
  const jobAt = await formAt();
  await pick(page, department, departmentName);
  expectStill(jobAt, await formAt(), 'a department chosen', 20);
  await page.getByRole('tab', { name: W.tabs.bankStatutory, exact: true }).click();
  await shot('form-bank');
  await page.getByRole('tab', { name: W.tabs.payroll, exact: true }).click();
  const salary = field('payroll.basic_salary_and_salary_history.basicsalary');
  await salary.fill('2750');
  await shot('form-payroll');
  await page.getByRole('button', { name: en.hiringDefaults.save, exact: true }).click();
  await expect.poll(path, soon).toBe(LIST);
  await row('Fictional rendered clerks').waitFor();
  await shot('list-after-save');
  const [made] = await owner.db.select().from(s.hiringDefaultTemplate).where(eq(s.hiringDefaultTemplate.name, 'Fictional rendered clerks'));
  expect(made).toMatchObject({ companyId: b.companyId, data: { profile: { gender: 'female' }, employment: { departmentId: b.deptA }, payroll: { basicSalary: '2750' } } });

  // View, then Edit: what was saved is shown, and unsaved changes are asked about.
  await page.getByRole('link', { name: `${T.view}: Fictional rendered clerks` }).click();
  await expect.poll(path, soon).toBe(`${LIST}/templates/${made.id}`);
  await expect.poll(() => field('profile.personal_details.gender').inputValue(), soon).toBe('female');
  expect(await field('profile.personal_details.gender').isDisabled()).toBe(true);
  await shot('view');
  await page.getByRole('link', { name: en.hiringDefaults.edit, exact: true }).click();
  await expect.poll(path, soon).toBe(`${LIST}/templates/${made.id}/edit`);
  await until(() => name.fill('Fictional rendered clerks changed'), async () => (await page.getByText(F.unsaved).count()) === 1, 'the form knows it was changed');
  let asked = '';
  page.once('dialog', (question) => { asked = question.message(); void question.dismiss(); });
  await page.getByRole('link', { name: en.hiringDefaults.cancel, exact: true }).click();
  await expect.poll(() => asked, soon).toBe(F.leaveUnsaved);
  expect(path(), 'staying keeps the page').toBe(`${LIST}/templates/${made.id}/edit`);
  expect(await name.inputValue(), 'and the change').toBe('Fictional rendered clerks changed');
  await name.fill('Fictional rendered clerks');

  // ── Create New Employee, in the pop-up and on the full page ───────────────────────────────────────────────────────
  const template = page.locator('select[name="hiringTemplate"]');
  const company = page.locator('[data-personnel-field="employment.organisation_assignment.companyname"]');
  const hint = page.locator('[data-template-hint]');
  /** From the template box down to the button, with a company chosen: only the template changes. */
  const chooseTemplates = async (within: string, where: string) => {
    const at = () => places(page, within);
    const before = await at();
    for (const label of [LONG, 'Fictional past intake', 'Fictional rendered clerks', W.template.none]) {
      await template.selectOption({ label });
      expectStill(before, await at(), `${where}: ${label}`, 8);
      if (label === 'Fictional past intake') { expect(await hint.innerText()).toContain('01-Jan-2020'); await shot(`create-${where}-passed`, false); }
    }
    expect((await hint.innerText()).trim()).toBe(W.template.hint);
  };
  const fillIn = async (fullName: string) => {
    await field('profile.personal_details.fullname').fill(fullName);
    await field('profile.contact_and_permanent_address.primaryemail').fill(`${fullName.toLowerCase().replaceAll(' ', '.')}@fixture.invalid`);
  };
  for (const locale of locales) {
    await cookie(LOCALE_COOKIE, locale);
    await page.setViewportSize(PHONE);
    await open('/admin/personnel/new');
    expect((await hint.innerText()).trim(), locale).toBe(CATALOGUES[locale].people.wizard.template.chooseCompanyFirst);
    expect(await sideways(), `create ${locale}: no sideways scrolling on a phone`).toBeLessThanOrEqual(0);
    await shot(`create-${locale}-375`);
  }
  await cookie(LOCALE_COOKIE, 'en');
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open('/admin/personnel/new');
    expect(await template.isDisabled(), 'the company comes first').toBe(true);
    await until(() => company.selectOption({ label: companyA }), async () => template.isEnabled(), 'the form answers');
    await chooseTemplates('main', `page-${viewport.width}`);
  }
  await template.selectOption({ label: 'Fictional old choices' });
  await fillIn('Fictional Page Hire');
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await page.locator('[data-filled-from-template]').waitFor();
  expect(await page.locator('[data-filled-from-template]').innerText()).toContain('Fictional old choices');
  const unfilled = page.locator('[data-template-unfilled]');
  expect(await unfilled.locator('li').count()).toBe(1);
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    expect(await sideways(), `draft ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await shot(`draft-unfilled-${viewport.width}`);
  }
  await unfilled.getByRole('button').click();
  await expect.poll(() => department.isVisible(), soon).toBe(true);
  const draftAt = await places(page, '[data-filled-from-template]');
  const belowAt = (await page.getByRole('tab', { name: W.tabs.job, exact: true }).boundingBox())!;
  await pick(page, department, departmentName);
  await expect.poll(() => unfilled.locator('[data-now-filled="true"]').count(), soon).toBe(1);
  expectStill(draftAt, await places(page, '[data-filled-from-template]'), 'the draft: a field filled in', 3);
  expect((await page.getByRole('tab', { name: W.tabs.job, exact: true }).boundingBox())!).toEqual(belowAt);
  await shot('draft-now-filled');

  // The pop-up over the employee list.
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open('/admin/personnel');
    const dialog = page.getByRole('dialog');
    await until(() => page.locator('[data-tour="people-hire"]').click(), async () => (await dialog.count()) === 1, 'the pop-up opens');
    await company.selectOption({ label: companyA });
    await expect.poll(() => template.isEnabled(), soon).toBe(true);
    await chooseTemplates('[role="dialog"]', `popup-${viewport.width}`);
    expect(await sideways(), `pop-up ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
  }
  await template.selectOption({ label: 'Fictional rendered clerks' });
  await fillIn('Fictional Popup Hire');
  await shot('popup', false);
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await page.locator('[data-issued-employee-id]').waitFor();
  await page.getByRole('button', { name: W.created.continue, exact: true }).click();
  await page.locator('[data-filled-from-template]').waitFor();
  expect(await page.locator('[data-template-unfilled]').count(), 'everything was filled in').toBe(0);
  await expect.poll(() => field('profile.personal_details.gender').inputValue(), soon).toBe('female');
  expect(await field('profile.personal_details.fullname').inputValue()).toBe('Fictional Popup Hire');
  await shot('draft-filled');
  const [draft] = await owner.db.select().from(s.employeeDraft).where(eq(s.employeeDraft.label, 'Fictional Popup Hire'));
  expect((await owner.db.select().from(s.employeeDraftHiringTemplate).where(eq(s.employeeDraftHiringTemplate.draftId, draft.id)))[0]).toMatchObject({ hiringTemplateId: made.id, templateName: 'Fictional rendered clerks', unfilled: [] });
  expect(draft).toMatchObject({ data: { profile: { gender: 'female', fullName: 'Fictional Popup Hire' }, employment: { companyId: b.companyId, departmentId: b.deptA }, payroll: { basicSalary: '2750' } } });

  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '85115f2d-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true }, null, 2));
}, 900_000);

/** Choose a row in a plain list or in one with a search box, whichever the number of choices gave. */
async function pick(page: Page, control: Locator, label: string) {
  if ((await control.evaluate((el) => el.tagName)) === 'SELECT') { await control.selectOption({ label }); return; }
  await control.click();
  await page.getByRole('option', { name: label, exact: true }).click();
}
