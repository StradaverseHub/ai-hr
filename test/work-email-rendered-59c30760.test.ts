/**
 * Board 59c30760: the Auto Email Address Generator RENDERED in a real browser against the real pages (Turbopack preview, test
 * database, a fictional HR administrator). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR (the focused evidence artifact).
 *
 *   · The whole journey by hand: switch it on, make a template, create an employee on the full page and in the pop-up with the
 *     address filled in, press Generate Email on the draft and on the record, and save.
 *   · NOTHING MOVES: the switch, a row's status, the template form and each Work email field are measured before and after each
 *     press, choice and message, at desktop and at phone width.
 *   · Six languages at both widths without sideways scrolling, the themes in light and dark.
 * All names and addresses are invented.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { createConfig } from '../core/employee-id-config';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import type { EmployeeDraftData } from '../lib/employee-draft-schema';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

const CATALOGUES = { en, ms, ta, th, vi, zh };
const LIST = '/admin/settings/work-email';
const M = en.workEmailSettings, E = en.people.workEmail, W = en.people.wizard;
const HARBOUR = 'Fictional Harbour Logistics', LANTERN = 'Fictional Lantern Trading';
const DESKTOP = { width: 1440, height: 1000 }, PHONE = { width: 375, height: 812 };
const LONG = 'Fictional rule with a name long enough to take more than one line on a telephone and in the list';
const text = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, key: string) => values[key]);

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
/** What was on screen when an expectation failed. */
let onFailure: (() => Promise<unknown>) | undefined;
afterEach(async ({ task }) => { if (task.result?.state === 'fail') await onFailure?.().catch(() => undefined); });
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '59c30760 rendered cleanup failed');
}, 30000);

/** The preview is a development server: an answer may take some seconds. */
const soon = { timeout: 30000 };
type Places = Record<string, [number, number, number, number]>;
/** Where every control, label, heading, line, button and table cell inside `selector` is, relative to its own top left corner.
 *  Measured with everything scrolled to its start: on a telephone the page, the pop-up and the table scroll inside their own
 *  frame, and a press may scroll them. */
const places = (page: Page, selector: string): Promise<Places> =>
  page.evaluate((within) => {
    const root = document.querySelector(within)!;
    const scrolled = [root, ...root.querySelectorAll('*')].filter((el) => el.scrollTop !== 0 || el.scrollLeft !== 0).map((el) => ({ el, top: el.scrollTop, left: el.scrollLeft }));
    for (const { el } of scrolled) el.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    const from = root.getBoundingClientRect();
    const out: Record<string, [number, number, number, number]> = {};
    const seen: Record<string, number> = {};
    for (const el of root.querySelectorAll('input:not([type="hidden"]), select, textarea, button, a, h1, h2, h3, p, label, th, td, [data-work-email], [data-work-email-companies]')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue;
      // A line whose words change is named by what it is, a button by every word it can show: only their boxes are compared.
      const own = el.hasAttribute('data-work-email-line') ? 'line' : el.hasAttribute('data-work-email-example') ? 'example' : el.getAttribute('role') === 'alert' ? 'refusal' : null;
      const name = el.tagName + '|' + (own ?? el.getAttribute('data-personnel-field') ?? el.getAttribute('name') ?? (el.matches('h1, h2, h3, a, button, label') ? (el.textContent ?? '').slice(0, 40) : ''));
      seen[name] = (seen[name] ?? 0) + 1;
      out[`${name}#${seen[name]}`] = [r.x - from.x, r.y - from.y, r.width, r.height].map((n) => Math.round(n)) as [number, number, number, number];
    }
    for (const { el, top, left } of scrolled) el.scrollTo({ top, left, behavior: 'instant' });
    return out;
  }, selector);
/** Every named part that is there both times is at the same place with the same size. */
function expectStill(before: Places, after: Places, where: string, atLeast: number) {
  const shared = Object.keys(before).filter((key) => key in after);
  expect(shared.length, `${where}: parts compared`).toBeGreaterThanOrEqual(atLeast);
  const moved = shared.filter((key) => before[key].some((n, i) => Math.abs(n - after[key][i]) > 1)).map((key) => `${key}: ${before[key]} -> ${after[key]}`);
  expect(moved, `${where}: moved: ${moved.join(' | ')}`).toEqual([]);
}

it('the switch, the templates, a new employee, the draft and the record: the journey works and nothing moves', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-59c30760-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const admin = adminCtx(b);
  await owner.db.update(s.company).set({ legalName: HARBOUR }).where(eq(s.company.id, b.companyId));
  const [lantern] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: LANTERN }).returning({ id: s.company.id });
  for (const [companyId, prefix] of [[b.companyId, 'WEA'], [lantern.id, 'WEB']]) await createConfig(admin, { companyId, prefix, startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  const hire = (fullName: string, primaryEmail: string, employeeCode: string) => hireEmployee(admin, { person: { fullName, primaryEmail }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', employeeCode });
  const reviewer = await hire('Fictional Email Reviewer', 'email-reviewer@example.net', 'REV001');
  await owner.db.update(s.appUser).set({ personId: reviewer.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const existing = await hire('Tan Mei Ling', 'meiling@example.net', 'REV002');
  const [harbourRule] = await owner.db.insert(s.workEmailTemplate).values({ tenantId: b.tenantId, name: 'Fictional Harbour rule', allCompanies: false, usernameRule: 'first_initial_last', whenTaken: 'number', domain: 'harbour.example.com', active: true }).returning({ id: s.workEmailTemplate.id });
  await owner.db.insert(s.workEmailTemplateCompany).values({ templateId: harbourRule.id, tenantId: b.tenantId, companyId: b.companyId, active: true });
  await owner.db.insert(s.workEmailTemplate).values({ tenantId: b.tenantId, name: LONG, allCompanies: true, usernameRule: 'first_initial_last', whenTaken: 'random_username', domain: 'a-long-fictional-name-for-a-group.example.org', active: false });

  const origin = 'http://127.0.0.1:3194';
  preview = new OwnedVisualPreview(origin, join(evidence, '59c30760-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: DESKTOP });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await cookie(LOCALE_COOKIE, 'en');
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  onFailure = () => page.screenshot({ path: join(evidence, '59c30760-when-it-failed.png') });
  /** The app scrolls inside its frame, so a whole page is pictured in a window tall enough to hold it. */
  const shot = async (name: string, whole = true) => {
    const size = page.viewportSize()!;
    if (whole) { await page.setViewportSize({ width: size.width, height: 2000 }); await page.waitForTimeout(300); }
    await page.screenshot({ path: join(evidence, `59c30760-${name}.png`) });
    if (whole) await page.setViewportSize(size);
  };
  const open = async (path: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    // A streamed part first lies in a hidden box at the end of the page: read before it is moved, the page still says Loading.
    await expect.poll(() => page.locator('div[hidden][id^="S:"]').count(), { ...soon, message: `${path} has arrived` }).toBe(0);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
  };
  /** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
  const sideways = () => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));
  /** A press may come before the browser part has started: press again until the page shows it. */
  const until = async (press: () => Promise<unknown>, shown: () => Promise<boolean>, message: string) => {
    await expect.poll(async () => { if (await shown()) return true; await press(); await page.waitForTimeout(500); return shown(); }, { timeout: 90000, interval: 1000, message }).toBe(true);
  };
  /** Both widths in six languages; a width is judged only where this machine can draw the letters. */
  const inEveryLanguage = async (path: string, name: string, look: (locale: (typeof locales)[number], width: number) => Promise<void>) => {
    for (const locale of locales) {
      await cookie(LOCALE_COOKIE, locale);
      for (const viewport of [DESKTOP, PHONE]) {
        await page.setViewportSize(viewport);
        await open(path);
        await look(locale, viewport.width);
        if (canDraw(locale)) expect(await sideways(), `${name}, ${locale} at ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
        await shot(`${name}-${locale}-${viewport.width}`);
      }
    }
    await cookie(LOCALE_COOKIE, 'en');
    await page.setViewportSize(DESKTOP);
  };

  // ── The switch: off to begin with, and it stays where it is ───────────────────────────────────────────────────────
  await open(LIST);
  const control = page.getByRole('switch', { name: M.title });
  const switchBoxes = () => page.evaluate(() => ['[role="switch"]', '[data-switch-track]', '#work-email-switch', '#work-email-switch-hint'].map((q) => {
    const r = document.querySelector(q)!.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n));
  }));
  expect(await control.getAttribute('aria-checked')).toBe('false');
  await shot('switch-off');
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    const off = await switchBoxes();
    await until(() => control.click(), async () => (await control.getAttribute('aria-checked')) === 'true', 'the switch answers');
    expect(await switchBoxes(), `${viewport.width}: on`).toEqual(off);
    await page.getByText(M.turnedOn).first().waitFor();
    if (viewport === PHONE) {
      await control.click();
      await page.getByText(M.turnedOff).first().waitFor();
      expect(await switchBoxes(), 'off again').toEqual(off);
    }
  }
  await expect.poll(async () => (await owner.db.select().from(s.workEmailSetting))[0]?.enabled, soon).toBe(true);

  // ── The list and the form: six languages, the themes, and a row that changes without moving ───────────────────────
  await inEveryLanguage(`${LIST}?edit=${harbourRule.id}`, 'settings', async (locale, width) => {
    const main = await page.locator('main').innerText(), words = CATALOGUES[locale].workEmailSettings;
    for (const word of [words.title, words.listTitle, words.editTitle, words.name, words.usernameCondition, words.defaultDomain]) expect(main).toContain(word);
    // The hint of the search box is read whole; Chrome keeps about 14 px at the end of the box for the cross that empties it.
    if (canDraw(locale)) expect(await page.locator('[data-work-email-templates] input[type="search"]').evaluate((el: HTMLInputElement) => {
      const css = getComputedStyle(el), hint = document.createElement('span');
      hint.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${css.font};letter-spacing:${css.letterSpacing}`;
      hint.textContent = el.placeholder;
      document.body.append(hint);
      const needed = hint.getBoundingClientRect().width;
      hint.remove();
      return el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - needed;
    }), `${locale} at ${width}: room for the words in the search box`).toBeGreaterThanOrEqual(14);
    expect(await page.locator('[data-work-email-template]').count()).toBe(2);
    expect(await page.locator('[data-work-email-example] strong').allInnerTexts()).toEqual(['lwei@harbour.example.com', 'lwei1@harbour.example.com']);
  });
  for (const theme of UI_THEMES) {
    await cookie(UI_THEME_COOKIE, theme);
    await open(`${LIST}?edit=${harbourRule.id}`);
    for (const dark of [false, true]) {
      await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark);
      await shot(`settings-${theme}-${dark ? 'dark' : 'light'}`);
    }
  }
  await context.clearCookies({ name: UI_THEME_COOKIE });
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await open(LIST);
    // Active or inactive, 11 of the 13 buttons, links and fields are the same ones (Activate becomes Deactivate, Delete goes),
    // and so are the 21 cells: a column that changes its width moves every cell after it.
    const card = () => places(page, '[data-work-email-templates]'), before = await card();
    const press = (word: string) => page.getByRole('button', { name: `${word}: ${LONG}`, exact: true });
    await until(() => press(M.activate).click(), async () => (await press(M.deactivate).count()) === 1, 'activated');
    expectStill(before, await card(), `${viewport.width}: one activated`, 30);
    await press(M.deactivate).click();
    await press(M.activate).waitFor();
    expectStill(before, await card(), `${viewport.width}: inactive again`, 30);
  }
  await page.setViewportSize(DESKTOP);
  await until(() => page.getByRole('button', { name: `${M.delete}: ${LONG}`, exact: true }).click(), async () => (await page.getByRole('alertdialog').count()) === 1, 'Delete asks');
  await shot('delete-question', false);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')), soon).toBe(`${M.delete}: ${LONG}`);

  // ── The template form: nothing moves while it is filled in, and saving comes back to the list ─────────────────────
  const formAt = () => places(page, '[data-work-email-template-form]');
  const templateName = page.locator('input[name="templateName"]'), domain = page.locator('input[name="domain"]'), assignment = page.locator('select[name="assignment"]');
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(LIST);
    await until(() => page.getByRole('link', { name: M.create, exact: true }).click(), async () => (await templateName.count()) === 1, 'the form opens under the list');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('name')), soon).toBe('templateName');
    const start = await formAt(), still = async (what: string) => expectStill(start, await formAt(), `${viewport.width}: ${what}`, 10);
    const save = page.getByRole('button', { name: M.save, exact: true });
    await save.click();
    await page.getByText(M.problem.name_required).waitFor();
    await still('a missing name');
    await templateName.fill('Fictional rendered rule');
    await save.click();
    await page.getByText(M.problem.domain_invalid).waitFor();
    await still('a missing domain');
    await domain.fill('lantern.example.com');
    for (const kind of ['one', 'many', 'all', 'one']) { await assignment.selectOption(kind); await still(`the choice of companies: ${kind}`); }
    await save.click();
    await page.getByText(M.problem.companies_required).waitFor();
    await still('no company chosen');
    for (const taken of ['random_number', 'random_username', 'number']) { await page.locator('select[name="whenTaken"]').selectOption(taken); await still(taken); }
    // The longest example: a rule with both names and a long domain.
    await page.locator('label', { hasText: M.usernameCondition }).locator('button[aria-haspopup="listbox"]').click();
    await page.getByRole('option', { name: M.rule.first_last, exact: true }).click();
    await still('another rule');
    await domain.fill('a-long-fictional-name-for-a-group.example.org');
    await expect.poll(() => page.locator('[data-work-email-example] strong').first().innerText(), soon).toBe('lawwei@a-long-fictional-name-for-a-group.example.org');
    await still('a long domain');
    await shot(`form-long-${viewport.width}`);
    await domain.fill('lantern.example.com');
    await page.locator('select[name="companyId"]').selectOption({ label: HARBOUR });
    await save.click();
    await still('while it saves');
    await page.getByText(text(M.conflictCompany, { company: HARBOUR, template: 'Fictional Harbour rule' })).waitFor();
    await still('refused by the server');
    await shot(`form-refused-${viewport.width}`);
  }
  await page.locator('select[name="status"]').selectOption('inactive');
  await page.getByRole('button', { name: M.save, exact: true }).click();
  await expect.poll(() => new URL(page.url()).search, soon).toBe('');
  await page.getByText('Fictional rendered rule', { exact: true }).waitFor();
  await shot('list-after-save');
  expect((await owner.db.select().from(s.workEmailTemplate).where(eq(s.workEmailTemplate.name, 'Fictional rendered rule')))[0]).toMatchObject({ allCompanies: false, domain: 'lantern.example.com', active: false });

  // ── Create New Employee: on the full page and in the pop-up ───────────────────────────────────────────────────────
  const field = (id: string) => page.locator(`[data-personnel-field="${id}"]`);
  const company = field('employment.organisation_assignment.companyname'), fullName = field('profile.personal_details.fullname'), email = field('profile.contact_and_permanent_address.primaryemail');
  const line = page.locator('[data-work-email-line]'), generate = page.getByRole('button', { name: E.generate, exact: true });
  /** The next Employee ID is shown once the form knows the company. */
  const chooseHarbour = () => until(() => company.selectOption({ label: HARBOUR }), async () => (await page.locator('[data-auto-employee-id]').count()) === 1, 'the form answers');
  const fromHarbour = text(E.fromTemplate, { template: 'Fictional Harbour rule' });
  await inEveryLanguage('/admin/personnel/new', 'create', async (locale, width) => {
    const words = CATALOGUES[locale].people.workEmail;
    expect((await line.innerText()).trim()).toBe(words.start);
    if (canDraw(locale)) expect((await email.boundingBox())!.width, `${locale} at ${width}: room for an address`).toBeGreaterThanOrEqual(250);
    await chooseHarbour();
    await fullName.fill('Law Yi Wei');
    await expect.poll(() => email.inputValue(), soon).toBe('lwei@harbour.example.com');
  });
  /** The form from a company with a template and a name to every message, back and forth. */
  const fillIn = async (within: string, where: string, expected: string) => {
    await chooseHarbour();
    const at = () => places(page, within), start = await at();
    const still = async (what: string) => expectStill(start, await at(), `${where}: ${what}`, 8);
    await fullName.fill('Law Yi Wei');
    await expect.poll(() => email.inputValue(), soon).toBe(expected);
    await still('filled in');
    await company.selectOption({ label: LANTERN });
    await expect.poll(() => email.inputValue(), soon).toBe('');
    expect(await generate.isVisible(), 'no template covers this company').toBe(false);
    await still('a company without a template');
    await company.selectOption({ label: HARBOUR });
    await expect.poll(() => email.inputValue(), soon).toBe(expected);
    await still('and back');
    await fullName.fill('Prince');
    await expect.poll(() => line.innerText(), soon).toBe(E.needsTwoNames);
    await still('one name only');
    await shot(`${where}-one-name`, false);
    await email.fill('typed@example.net');
    await fullName.fill('Law Yi Wei');
    await page.waitForTimeout(1500);
    expect(await email.inputValue(), 'an address HR typed stays').toBe('typed@example.net');
    await generate.click();
    await expect.poll(() => email.inputValue(), soon).toBe(expected);
    await still('the button pressed');
  };
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open('/admin/personnel/new');
    await fillIn('main', `page-${viewport.width}`, 'lwei@harbour.example.com');
    expect(await line.innerText()).toBe(fromHarbour);
    await shot(`create-page-filled-${viewport.width}`);
  }
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('draft'), soon).toBeTruthy();
  const draftId = new URL(page.url()).searchParams.get('draft')!;

  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open('/admin/personnel');
    const dialog = page.getByRole('dialog');
    await until(() => page.locator('[data-tour="people-hire"]').click(), async () => (await dialog.count()) === 1, 'the pop-up opens');
    await fillIn('[role="dialog"]', `popup-${viewport.width}`, 'lwei1@harbour.example.com');
    expect(await line.innerText()).toBe(text(E.fromTemplateTaken, { template: 'Fictional Harbour rule', taken: 'lwei@harbour.example.com' }));
    expect(await sideways(), `pop-up ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await shot(`popup-filled-${viewport.width}`, false);
  }
  // An address typed by hand that an employee has, in other capitals: the box and the line say so, and nothing is created.
  const beforeTyped = await places(page, '[role="dialog"]');
  await email.fill('MeiLing@example.net');
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await expect.poll(() => line.innerText(), soon).toBe(E.taken);
  expect([await email.inputValue(), await email.getAttribute('aria-invalid')]).toEqual(['MeiLing@example.net', 'true']);
  expectStill(beforeTyped, await places(page, '[role="dialog"]'), 'a typed address somebody has', 8);
  await shot('popup-typed-taken', false);
  await generate.click();
  await expect.poll(() => email.inputValue(), soon).toBe('lwei1@harbour.example.com');
  // Somebody takes the address while the form is open: nothing is created, the next free one is on the form.
  await owner.db.insert(s.person).values({ tenantId: b.tenantId, fullName: 'Fictional Quicker Hire', primaryEmail: 'LWei1@harbour.example.com' });
  const beforeRefusal = await places(page, '[role="dialog"]');
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await expect.poll(() => email.inputValue(), soon).toBe('lwei2@harbour.example.com');
  expect(await line.innerText()).toBe(text(E.replaced, { email: 'lwei1@harbour.example.com', button: W.createDraft }));
  expectStill(beforeRefusal, await places(page, '[role="dialog"]'), 'taken in the meantime', 8);
  await shot('popup-taken-meanwhile', false);
  await page.getByRole('button', { name: W.createDraft, exact: true }).click();
  await page.locator('[data-issued-employee-id]').waitFor();
  const drafts = await owner.db.select().from(s.employeeDraft).where(eq(s.employeeDraft.label, 'Law Yi Wei'));
  expect(drafts.map(({ data }) => (data as EmployeeDraftData).profile?.primaryEmail).sort()).toEqual(['lwei2@harbour.example.com', 'lwei@harbour.example.com']);

  // ── The draft: the address changes only when the button is pressed ────────────────────────────────────────────────
  const row = '[data-work-email]';
  /** Beside the box where there is room; on a telephone under it, so that the whole address can be read. */
  const besideOrUnder = async (input: Locator, where: string, phone: boolean) => {
    const [box, button, under] = await Promise.all([input, generate, line].map((part) => part.boundingBox()));
    if (phone) expect(button!.y, `${where}: the button is under the box`).toBeGreaterThanOrEqual(box!.y + box!.height);
    else {
      expect(button!.y, `${where}: the button is beside the box`).toBeLessThan(box!.y + box!.height);
      expect(button!.x, where).toBeGreaterThanOrEqual(box!.x + box!.width);
    }
    expect(under!.y, `${where}: one line under both`).toBeGreaterThanOrEqual(button!.y + button!.height - 1);
    expect(await input.evaluate((el: HTMLInputElement) => el.scrollWidth - el.clientWidth), `${where}: the whole address can be read`).toBeLessThanOrEqual(0);
  };
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(`/admin/personnel/new?draft=${draftId}`);
    await email.scrollIntoViewIfNeeded();
    await besideOrUnder(email, `draft ${viewport.width}`, viewport === PHONE);
    const start = await places(page, row);
    expect(await line.innerText()).toBe(E.onlyWhenPressed);
    await fullName.fill('Ahmad bin Ali');
    await page.waitForTimeout(1500);
    expect(await email.inputValue()).toBe('lwei@harbour.example.com');
    await until(() => generate.click(), async () => (await email.inputValue()) === 'aali@harbour.example.com', 'Generate Email answers');
    expectStill(start, await places(page, row), `draft ${viewport.width}: generated`, 4);
    expect(await sideways(), `draft ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await shot(`draft-generated-${viewport.width}`);
  }
  await page.getByRole('button', { name: W.saveDraft, exact: true }).click();
  await expect.poll(async () => ((await owner.db.select().from(s.employeeDraft).where(eq(s.employeeDraft.id, draftId)))[0].data as EmployeeDraftData).profile?.primaryEmail, soon).toBe('aali@harbour.example.com');

  // ── The record of an existing employee ────────────────────────────────────────────────────────────────────────────
  const cardAt = () => places(page, '#section-contact-address form');
  const address = page.locator('#section-contact-address input[name="primaryEmail"]');
  for (const viewport of [PHONE, DESKTOP]) {
    await page.setViewportSize(viewport);
    await open(`/admin/personnel/${existing.employmentId}`);
    await address.scrollIntoViewIfNeeded();
    expect([await address.inputValue(), await line.innerText()]).toEqual(['meiling@example.net', E.onlyWhenPressed]);
    await besideOrUnder(address, `record ${viewport.width}`, viewport === PHONE);
    const start = await cardAt();
    await until(() => generate.click(), async () => (await address.inputValue()) === 'tling@harbour.example.com', 'Generate Email answers');
    expectStill(start, await cardAt(), `record ${viewport.width}: generated`, 8);
    expect(await sideways(), `record ${viewport.width}: no sideways scrolling`).toBeLessThanOrEqual(0);
    await shot(`record-generated-${viewport.width}`, false);
    expect((await owner.db.select().from(s.person).where(eq(s.person.id, existing.personId)))[0].primaryEmail, 'nothing is saved yet').toBe('meiling@example.net');
  }
  await page.locator('[data-tab-save-scope]', { has: page.locator('#section-contact-address') }).locator('[data-tab-save-bar]').getByRole('button', { name: en.components.tabSave.saveChanges, exact: true }).click();
  await expect.poll(async () => (await owner.db.select().from(s.person).where(eq(s.person.id, existing.personId)))[0].primaryEmail, soon).toBe('tling@harbour.example.com');
  const events = await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.aggregateId, existing.personId), eq(s.domainEvent.eventType, 'person.updated')));
  expect(events.map((event) => event.payload)).toContainEqual(expect.objectContaining({ workEmailTemplateId: harbourRule.id }));

  onFailure = undefined;
  await page.close();
  await context.close();
  await preview.stop();
  writeFileSync(join(evidence, '59c30760-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true }, null, 2));
}, 900_000);
