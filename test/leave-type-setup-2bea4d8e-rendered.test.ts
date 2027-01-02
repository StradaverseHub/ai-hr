/**
 * Board 2bea4d8e — "+ ADD LEAVE" AND THE LEAVE CYCLE, in a real browser against the real pages (preview server, test database, a
 * fictional HR administrator), with the keyboard alone:
 *  1. + Add Leave at 1280 and 390 wide in every look of the app, light and dark, at 768 and 375 too, and in Tamil and Vietnamese, which
 *     have the longest words: Save without the choice says so under the cards, puts the focus on them and creates nothing, and not one
 *     part moves;
 *  2. without a Code the browser goes there first; a Code that is taken is refused with everything still typed; then the leave type is
 *     created as chosen, and Application Rules shows the choice;
 *  3. Leave Policy: Maternity and Paternity Leave may choose Event / Lifetime Quota and read what the law gives; Annual Leave, and
 *     Replacement Leave that follows its credit, read why they may not: the keyboard reaches the line, and Enter on it changes nothing.
 *     Nothing of the card moves when the choice is saved, and "No limit" is not cut in its field. The list of the earning methods, whose
 *     greyed lines give no reason, still passes over them.
 * What is drawn is checked softly, so one run shows every finding and takes every picture. What is stored and refused is
 * test/leave-event-maternity-2bea4d8e-db.test.ts and test/leave-type-add-2bea4d8e-db.test.ts. Screenshots go to
 * AIHR_FOCUSED_EVIDENCE_DIR. Select test/security-center-sidebar.dom.test.tsx in the same run: the runner installs the fonts for Tamil
 * with it, and without them no width of it is judged.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { leaveTypeScreenHref } from '../lib/leave-configuration-tabs';
import { DEFAULT_UI_THEME, UI_THEME_COOKIE, UI_THEMES, type UiTheme } from '../lib/ui-theme';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import vi from '../messages/vi.json';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { placesSeen, watchPlaces, type Places } from './helpers/holds-still';
import { contrasts } from './helpers/leave-calendar-rendered';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '2bea4d8e rendered cleanup failed');
}, 30_000);

const LIST = '/admin/leave-config/types';
const SIZES = { 1280: { width: 1280, height: 900 }, 768: { width: 768, height: 1024 }, 390: { width: 390, height: 844 }, 375: { width: 375, height: 812 } } as const;
const WORDS = { en, ta, vi } as const;
type Look = { size: keyof typeof SIZES; locale: keyof typeof WORDS; shade: 'light' | 'dark'; theme: UiTheme };
const look = (size: Look['size'], locale: Look['locale'], shade: Look['shade'], theme: UiTheme = DEFAULT_UI_THEME): Look => ({ size, locale, shade, theme });
const DESKTOP = look(1280, 'en', 'light'), PHONE = look(390, 'en', 'light');
const LOOKS: Look[] = [
  DESKTOP, PHONE, look(1280, 'en', 'dark'), look(390, 'en', 'dark'), look(768, 'en', 'light'), look(375, 'en', 'light'),
  look(1280, 'ta', 'light'), look(768, 'ta', 'light'), look(390, 'ta', 'light'), look(375, 'ta', 'dark'),
  look(1280, 'vi', 'light'), look(768, 'vi', 'light'), look(375, 'vi', 'light'), look(1280, 'vi', 'light', 'monolith'),
  ...UI_THEMES.filter((theme) => theme !== DEFAULT_UI_THEME).flatMap((theme) => ([1280, 390] as const).flatMap((size) => [look(size, 'en', 'light', theme), look(size, 'en', 'dark', theme)])),
];
/** A phone stacks what stands side by side on a wider screen. */
const narrow = (l: Look) => l.size < 640;
const nameOf = (l: Look) => `${l.size}-${l.locale}-${l.shade}${l.theme === DEFAULT_UI_THEME ? '' : `-${l.theme}`}`;

const MESSAGE = '[data-testid="leave-type-add-message"] [role="alert"]', CARDS = '[data-testid="leave-type-add-counting"]';
/** Every part of the window, the message's own room among them. The words of a button may change; where it stands may not. */
const WINDOW_PARTS = ['', ' h2', ' input', ' select', ' label', ' legend', ' button', ' [data-testid="leave-type-add-message"]'].map((part) => `[role="dialog"]${part}`).join(', ');
const CYCLE = '[data-testid="step1-leave-cycle"]';
const CYCLE_PARTS = [CYCLE, `${CYCLE} [role="combobox"]`, `${CYCLE} input[type="number"]`, '[data-testid="event-quota-legal"]', '[data-testid="event-quota-fields"]', '[data-testid="tab-save-bar"] button', '[data-testid="policy-unpaid-leave"]'].join(', ');
/** The parts that stood in more than one place, by their number on the page: a button that says "Saving…" is still the same button. */
const shifted = (seen: Places) => {
  const places = new Map<string, Set<string>>();
  for (const [name, lines] of Object.entries(seen)) {
    const number = name.split(' ')[0]!;
    for (const line of lines) places.set(number, (places.get(number) ?? new Set()).add(line));
  }
  expect(places.size, 'parts that were watched').toBeGreaterThan(4);
  return Object.entries(seen).filter(([name]) => places.get(name.split(' ')[0]!)!.size > 1);
};

it('HR adds a leave type and sets leave given per event, with the keyboard, and the page holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-2bea4d8e-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const reviewer = await hireEmployee(adminCtx(b), { person: { fullName: 'Fictional Leave Officer', primaryEmail: 'leave-setup@fixture.invalid' }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01' });
  await owner.db.update(s.appUser).set({ personId: reviewer.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  await owner.db.update(s.leaveType).set({ yearCycleOverride: 'c2c' }).where(eq(s.leaveType.id, b.annualLeaveTypeId));
  const type = async (values: Omit<typeof s.leaveType.$inferInsert, 'tenantId'>) => (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, paid: true, counting: 'calendar_days', yearCycleOverride: 'c2c', ...values }).returning({ id: s.leaveType.id }))[0]!.id;
  const maternity = await type({ code: 'MATERNITY', name: 'Maternity Leave', role: 'maternity' });
  const paternity = await type({ code: 'PATERNITY', name: 'Paternity Leave', role: 'paternity' });
  // Replacement Leave follows its credit only where the organisation has Replacement Credit.
  await setModule(b.tenantId, 'toil', 'active');
  const replacement = await type({ code: 'REPLACEMENT', name: 'Replacement Leave', role: 'replacement', followReplacementCredit: true });
  const codes = async () => (await owner.db.select({ code: s.leaveType.code }).from(s.leaveType).where(eq(s.leaveType.tenantId, b.tenantId))).map((row) => row.code).sort();
  const before = await codes();

  const origin = 'http://127.0.0.1:3223';
  preview = new OwnedVisualPreview(origin, join(evidence, '2bea4d8e-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '2bea4d8e-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  const as = async (l: Look) => {
    const context = await browser!.newContext({ viewport: SIZES[l.size] });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: l.locale, url: origin }, { name: UI_THEME_COOKIE, value: l.theme, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript((shade) => { try { localStorage.setItem('theme', shade); } catch { /* blank page */ } }, l.shade);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    page.on('console', (message) => { if (/hydrat|did(?:n't| not) match/i.test(message.text())) errors.push(message.text().slice(0, 400)); });
    return page;
  };
  /** Open, and answering: React has taken over the one part that is asked for. */
  const open = async (page: Page, path: string, part: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    await page.waitForLoadState('load');
    await page.waitForFunction((selector) => {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && Object.keys(found[0]!).some((key) => key.startsWith('__reactFiber'));
    }, part);
    await page.evaluate(() => document.fonts.ready);
    expect.soft(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|admin\.leave|\[\[/);
  };
  const shot = async (page: Page, name: string) => {
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('nextjs-portal').forEach((el) => { el.style.display = 'none'; }));
    await page.screenshot({ path: join(evidence, `2bea4d8e-${name}.png`), animations: 'disabled' });
  };
  const focused = (page: Page, selector: string) => page.evaluate((wanted) => document.activeElement === document.querySelector(wanted), selector);
  const sideways = (page: Page) => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
  const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); }));
  /** Presses Tab until the part has the focus, as a person without a mouse does. */
  const tabTo = async (page: Page, selector: string) => {
    for (let presses = 0; presses < 12; presses++) {
      if (await focused(page, selector)) return;
      await page.keyboard.press('Tab');
    }
    expect(await focused(page, selector), `Tab reaches ${selector}`).toBe(true);
  };

  // ── 1. + Add Leave, without the choice. ──
  const addWindow = async (page: Page) => {
    await open(page, LIST, '[data-testid="leave-type-add"]');
    await page.getByTestId('leave-type-add').focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    return dialog;
  };
  const control = { code: '[role="dialog"] input[name="code"]', name: '[role="dialog"] input[name="name"]', status: '[role="dialog"] select[name="active"]', calendar: `${CARDS} input[value="calendar_days"]`, working: `${CARDS} input[value="working_days"]`, save: '[role="dialog"] button[type="submit"]' } as const;
  const held = async (page: Page) => Promise.all([control.code, control.name, control.status].map((selector) => page.locator(selector).inputValue()));
  const said = async (page: Page) => plain(await page.locator(MESSAGE).innerText());
  for (const l of LOOKS) {
    const name = nameOf(l), W = WORDS[l.locale].admin.leave, page = await as(l), dialog = await addWindow(page);
    expect.soft(await page.locator(`${CARDS} input`).evaluateAll((els) => els.map((el) => (el as HTMLInputElement).checked)), `${name}: nothing is chosen`).toEqual([false, false]);
    await tabTo(page, control.code);
    await page.keyboard.type('study');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Fictional Study Leave');
    await shot(page, `1-add-${name}-opened`);
    // Where the window is higher than the screen it scrolls to what has the focus. That is not a part that moves, so there the places
    // inside the window are compared, before and after.
    const inside = () => dialog.evaluate((el, parts) => [...document.querySelectorAll<HTMLElement>(parts)].map((part) => {
      const r = part.getBoundingClientRect(), from = el.getBoundingClientRect();
      return [r.left + r.width / 2 - from.left, r.top + r.height / 2 - from.top + (part === el ? 0 : el.scrollTop), part.offsetWidth, part.offsetHeight].map(Math.round).join(' ');
    }), WINDOW_PARTS);
    const scrolls = await dialog.evaluate((el) => el.scrollHeight > el.clientHeight), stood = await inside();
    await watchPlaces(page, WINDOW_PARTS);
    await settle(page);
    await tabTo(page, control.save);
    await page.keyboard.press('Enter');
    await expect.poll(() => said(page), { message: name }).toBe(W.countingRequired);
    await settle(page);
    const seen = shifted(await placesSeen(page)), places = scrolls ? [] : seen;
    expect.soft(await inside(), `${name}: every part stands where it stood`).toEqual(stood);
    checks[`add ${name}`] = {
      scrolls, places, held: await held(page),
      contrast: { message: await contrasts(page, MESSAGE, 'text'), title: await contrasts(page, `${CARDS} legend`, 'text'), examples: await contrasts(page, `${CARDS} label span span`, 'text') },
    };
    save();
    expect.soft(places, `${name}: nothing moves when the message comes`).toEqual([]);
    expect.soft(await focused(page, control.calendar), `${name}: the focus is on the choices`).toBe(true);
    expect.soft(await held(page), name).toEqual(['study', 'Fictional Study Leave', 'active']);
    const read = (checks[`add ${name}`] as { contrast: Record<string, number[]> }).contrast;
    for (const [part, figures] of Object.entries(read)) expect.soft(Math.min(...figures), `${name}: the contrast of ${part}`).toBeGreaterThanOrEqual(4.5);
    if (canDraw(l.locale)) {
      expect.soft(await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return [el.scrollWidth - el.clientWidth, Math.max(0, Math.round(-r.left)), Math.max(0, Math.round(r.right - innerWidth))]; }), `${name}: the window fits and does not slide sideways`).toEqual([0, 0, 0]);
      expect.soft(await page.locator(`${MESSAGE}, ${CARDS} label span`).evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline').map((el) => el.textContent)), `${name}: no words are cut off`).toEqual([]);
      // The message needs no more than the room that was kept for it.
      expect.soft(await page.getByTestId('leave-type-add-message').evaluate((el) => el.querySelector('[role="alert"]')!.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 0.5), `${name}: the message stands in its room`).toBe(true);
    }
    await shot(page, `1-add-${name}-message`);
    await page.context().close();
  }
  expect(await codes(), 'nothing was created').toEqual(before);

  // ── 2. The Code first, a Code that is taken, and the leave type as chosen. ──
  const page = await as(DESKTOP);
  await addWindow(page);
  await tabTo(page, control.save);
  await page.keyboard.press('Enter');
  await expect.poll(() => focused(page, control.code), { message: 'the browser asks for the Code first' }).toBe(true);
  expect.soft(await said(page), 'and the window says what else is missing').toBe(en.admin.leave.countingRequired);
  await page.keyboard.type('annual');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Fictional Study Leave');
  await tabTo(page, control.calendar);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => page.locator(control.working).isChecked()).toBe(true);
  expect.soft(await said(page), 'the choice takes the message away').toBe('');
  await shot(page, '2-add-chosen');
  await watchPlaces(page, WINDOW_PARTS);
  await settle(page);
  await tabTo(page, control.save);
  await page.keyboard.press('Enter');
  await expect.poll(() => said(page), { timeout: 60_000 }).toContain('ANNUAL');
  await expect.poll(() => focused(page, control.save), { message: 'the focus is back on Save' }).toBe(true);
  const refused = shifted(await placesSeen(page));
  checks['a Code that is taken'] = { said: await said(page), places: refused };
  save();
  expect.soft(refused, 'nothing moves while it saves and when it is refused').toEqual([]);
  expect.soft([...await held(page), await page.locator(control.working).isChecked()], 'everything is still there').toEqual(['annual', 'Fictional Study Leave', 'active', true]);
  await shot(page, '2-add-refused');
  expect(await codes(), 'nothing was created').toEqual(before);
  await page.locator(control.code).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('study');
  await page.keyboard.press('Enter');
  await page.waitForURL((url) => url.searchParams.has('leaveType'), { timeout: 120_000 });
  const [study] = await owner.db.select({ id: s.leaveType.id, code: s.leaveType.code, counting: s.leaveType.counting, paid: s.leaveType.paid }).from(s.leaveType).where(and(eq(s.leaveType.tenantId, b.tenantId), eq(s.leaveType.name, 'Fictional Study Leave')));
  expect(study).toMatchObject({ code: 'STUDY', counting: 'working_days', paid: true });
  expect(new URL(page.url()).searchParams.get('leaveType'), 'the new leave type is open').toBe(study!.id);
  for (const l of [DESKTOP, PHONE]) {
    await page.setViewportSize(SIZES[l.size]);
    await open(page, leaveTypeScreenHref(study!.id, 'application'), '[data-testid="step1-duration-calculation"]');
    expect.soft(await page.getByTestId('step1-duration-calculation').locator('select[name="countingValue"]').inputValue()).toBe('working_days');
    await page.getByTestId('step1-duration-calculation').scrollIntoViewIfNeeded();
    await shot(page, `2-application-rules-${l.size}`);
  }
  await page.context().close();

  // ── 3. Leave Policy: who may choose Event / Lifetime Quota, and who reads why not. ──
  const cycle = `${CYCLE} [role="combobox"]`, event = `${CYCLE} [role="option"][data-value="event"]`;
  const openList = async (at: Page, id: string) => {
    await open(at, leaveTypeScreenHref(id, 'policy'), CYCLE);
    await at.locator(cycle).focus();
    await at.keyboard.press('Enter');
    await at.locator(event).waitFor();
    await at.keyboard.press('End');
    await settle(at);
  };
  /** Whether the list is what is drawn at its top, middle and end: not cut off, and not under the save bar. The page may first bring it into view. */
  const listDrawn = async (at: Page) => {
    const look = () => at.locator(`${CYCLE} [role="listbox"]`).evaluate((list) => {
      const r = list.getBoundingClientRect();
      return [r.top + 4, r.top + r.height / 2, r.bottom - 4].map((y) => list.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    });
    let drawn = await look();
    for (let tries = 0; tries < 20 && drawn.includes(false); tries++) { await at.waitForTimeout(150); drawn = await look(); }
    return drawn;
  };
  /** The words of each hint and the room of its field, in pixels. A hint that is cut does not show in scrollWidth. */
  const hintRoom = (at: Page) => at.locator('[data-testid="event-quota-fields"] input[placeholder]').evaluateAll((els) => els.map((el) => {
    const field = el as HTMLInputElement, style = getComputedStyle(field), words = document.createElement('span');
    words.textContent = field.placeholder;
    Object.assign(words.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight, letterSpacing: style.letterSpacing, textTransform: style.textTransform });
    document.body.append(words);
    const width = words.getBoundingClientRect().width;
    words.remove();
    // From the outer width: the clientWidth of a text field leaves the padding out here. 16: the arrows of a number field keep their room
    // while they are not drawn.
    const sides = [style.borderLeftWidth, style.borderRightWidth, style.paddingLeft, style.paddingRight].reduce((sum, side) => sum + parseFloat(side), 0);
    return { words: Math.ceil(width), room: Math.floor(field.getBoundingClientRect().width - sides - 16) };
  }));
  const optionSays = (at: Page) => at.locator(`${event} [data-option-description]`).innerText().then(plain);
  for (const l of LOOKS) {
    const name = nameOf(l), S = WORDS[l.locale].admin.leave.subStep, at = await as(l);
    for (const [who, id, reason] of [['annual', b.annualLeaveTypeId, S.yearTypeEventNotAnnual], ['replacement', replacement, S.yearTypeEventNotCredit]] as const) {
      if (who === 'replacement' && l !== DESKTOP && l !== PHONE) continue;
      await openList(at, id);
      expect.soft(await listDrawn(at), `${name}: the list of ${who} is drawn whole`).toEqual([true, true, true]);
      const contrast = [...await contrasts(at, `${event} [data-option-label]`, 'text'), ...await contrasts(at, `${event} [data-option-description]`, 'text')];
      checks[`${who} ${name}`] = { says: await optionSays(at), contrast };
      save();
      expect.soft([await at.locator(event).getAttribute('aria-disabled'), await optionSays(at)], `${name}: ${who} says why`).toEqual(['true', plain(reason)]);
      expect.soft(Math.min(...contrast), `${name}: the reason can be read`).toBeGreaterThanOrEqual(4.5);
      await shot(at, `3-${who}-${name}`);
      // The line is the one the keyboard is on, the focus is still on the field, and Enter leaves everything as it was.
      const now = () => at.locator(CYCLE).evaluate((card) => {
        const field = card.querySelector('[role="combobox"]')!, on = field.getAttribute('aria-activedescendant');
        return [on ? document.getElementById(on)?.getAttribute('data-value') : null, document.activeElement === field, field.textContent, card.querySelector<HTMLInputElement>('input[name="yearCycleValue"]')!.value, card.querySelectorAll('[role="listbox"]').length, card.querySelectorAll('[data-testid="event-quota-fields"]').length];
      });
      const reached = await now();
      expect.soft(reached, `${name}: ${who}, the keyboard is on the greyed line`).toEqual(['event', true, S.yearTypeC2c, 'c2c', 1, 0]);
      await at.keyboard.press('Enter');
      await settle(at);
      expect.soft(await now(), `${name}: ${who}, Enter on it chooses nothing`).toEqual(reached);
      await at.keyboard.press('Escape');
    }
    await openList(at, maternity);
    expect.soft(await listDrawn(at), `${name}: the list of Maternity Leave is drawn whole`).toEqual([true, true, true]);
    expect.soft([await at.locator(event).getAttribute('aria-disabled'), await optionSays(at)], name).toEqual([null, plain(S.yearTypeEventOptionHelp)]);
    await shot(at, `3-maternity-${name}-list`);
    await at.keyboard.press('Enter');
    await at.getByTestId('event-quota-legal').waitFor();
    const legal = plain(await at.getByTestId('event-quota-legal').innerText());
    expect.soft(legal, name).toBe(plain(S.eventLegalMaternity.replace('{days}', '98')));
    const lines = await contrasts(at, '[data-testid="event-quota-legal"], [data-testid="event-quota-earlier-days"]', 'text');
    expect.soft(Math.min(...lines), `${name}: the lines under the figures can be read`).toBeGreaterThanOrEqual(4.5);
    // Figures beside each other stand on one line, also when a caption takes two; where the page is wide all three do.
    const tops = await at.locator('[data-testid="event-quota-fields"] input').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    const noLimit = await hintRoom(at);
    checks[`maternity ${name}`] = { legal, lines, tops, noLimit, sideways: await sideways(at) };
    save();
    if (canDraw(l.locale)) {
      expect.soft(await sideways(at), `${name}: the page does not slide sideways`).toBeLessThanOrEqual(0);
      if (narrow(l)) expect.soft(new Set(tops).size, `${name}: each figure has a line of its own`).toBe(3);
      else if (l.theme === DEFAULT_UI_THEME) expect.soft(new Set(tops).size, `${name}: the three figures stand on one line`).toBe(1);
      expect.soft(tops.filter((top) => tops.some((other) => other !== top && Math.abs(other - top) < 40)), `${name}: figures beside each other stand on one line`).toEqual([]);
      expect.soft(noLimit.length, name).toBe(2);
      expect.soft(noLimit.filter((hint) => hint.words > hint.room), `${name}: "No limit" has room in its field`).toEqual([]);
    }
    await at.getByTestId('event-quota-fields').scrollIntoViewIfNeeded();
    await shot(at, `3-maternity-${name}-chosen`);
    await at.context().close();
  }

  // An inactive Replacement Leave shows no Follow RL Credit box. It follows its credit all the same, and the list says so.
  await owner.db.update(s.leaveType).set({ archivedAt: new Date() }).where(eq(s.leaveType.id, replacement));
  const inactive = await as(DESKTOP);
  await openList(inactive, replacement);
  expect.soft([await inactive.locator(event).getAttribute('aria-disabled'), await optionSays(inactive)], 'inactive Replacement Leave says why').toEqual(['true', plain(en.admin.leave.subStep.yearTypeEventNotCredit)]);
  await shot(inactive, '3-replacement-inactive');
  await inactive.context().close();

  // Paternity Leave, chosen, filled in and saved with the keyboard.
  const hr = await as(DESKTOP), sub = en.admin.leave.subStep;
  await openList(hr, paternity);
  await hr.keyboard.press('Enter');
  await hr.getByTestId('event-quota-legal').waitFor();
  expect.soft(plain(await hr.getByTestId('event-quota-legal').innerText())).toBe('The Employment Act gives 7 days for each paternity, up to 5 times.');
  await tabTo(hr, 'input[name="eventDaysPerEvent"]');
  await hr.keyboard.type('7');
  await hr.keyboard.press('Tab');
  await hr.keyboard.type('5');
  const bar = hr.getByTestId('tab-save-bar'), saveAll = bar.getByRole('button', { name: en.admin.leave.save, exact: true });
  await saveAll.focus();
  await hr.evaluate(() => document.querySelector('main')!.scrollTo({ top: 0 }));
  await settle(hr);
  await shot(hr, '3-paternity-filled-in');
  await watchPlaces(hr, CYCLE_PARTS);
  await settle(hr);
  await hr.keyboard.press('Enter');
  await bar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  // What is stored now has reached the page: the days given earlier are said no more, and their place is kept.
  await expect.poll(() => hr.getByTestId('event-quota-earlier-days').evaluate((el) => getComputedStyle(el).visibility), { timeout: 60_000 }).toBe('hidden');
  await settle(hr);
  const saved = shifted(await placesSeen(hr));
  checks['Paternity Leave saved'] = { places: saved };
  save();
  expect.soft(saved, 'nothing moves while it saves and afterwards').toEqual([]);
  await shot(hr, '3-paternity-saved');
  const [stored] = await owner.db.select({ cycle: s.leaveType.yearCycleOverride, days: s.leaveType.eventDaysPerEvent, most: s.leaveType.eventMaxEvents, total: s.leaveType.eventMaxTotalDays }).from(s.leaveType).where(eq(s.leaveType.id, paternity));
  expect(stored).toEqual({ cycle: 'event', days: '7.00', most: 5, total: null });
  await open(hr, leaveTypeScreenHref(paternity, 'policy'), CYCLE);
  expect(plain(await hr.locator(cycle).innerText()), 'after a reload').toBe(sub.yearTypeEvent);
  expect(await hr.locator('[data-testid="event-quota-fields"] input').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual(['7', '5', '']);
  expect(await hr.getByTestId('event-quota-earlier-days').count(), 'the line belongs to the change').toBe(0);

  // The earning methods of the same page: on a quota for each event two of them are greyed out, and the list gives no reason. The keyboard
  // passes over them, as it always did.
  const method = '[data-testid="earning-method-field"] [role="combobox"]';
  await hr.locator(method).focus();
  await hr.keyboard.press('Enter');
  const rows = hr.locator('[data-testid="earning-method-field"] [role="option"]');
  await rows.first().waitFor();
  const offered = await rows.evaluateAll((els) => els.map((el) => ({ value: el.getAttribute('data-value'), greyed: el.getAttribute('aria-disabled') === 'true' })));
  const greyed = offered.filter((row) => row.greyed).map((row) => row.value), free = offered.filter((row) => !row.greyed).map((row) => row.value);
  expect(greyed).toEqual(['monthly', 'daily']);
  // Home, twice down, once up, End: the lines the keyboard stands on are the ones that can be chosen, in their order.
  const visited: (string | null | undefined)[] = [], expected: (string | null)[] = [];
  let place = 0;
  for (const [key, step] of [['Home', -free.length], ['ArrowDown', 1], ['ArrowDown', 1], ['ArrowUp', -1], ['End', free.length]] as const) {
    place = Math.min(free.length - 1, Math.max(0, place + step));
    expected.push(free[place]!);
    await hr.keyboard.press(key);
    await settle(hr);
    visited.push(await hr.locator(method).evaluate((field) => document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.getAttribute('data-value')));
  }
  checks['earning methods'] = { offered, visited, contrast: await contrasts(hr, '[data-testid="earning-method-field"] [aria-disabled="true"] [data-option-description]', 'text') };
  save();
  expect.soft(visited, 'the greyed methods are passed over').toEqual(expected);
  await shot(hr, '3-earning-methods-greyed');
  const [untouched] = await owner.db.select({ cycle: s.leaveType.yearCycleOverride, days: s.leaveType.eventDaysPerEvent }).from(s.leaveType).where(eq(s.leaveType.id, maternity));
  expect(untouched, 'Maternity Leave was only looked at').toEqual({ cycle: 'c2c', days: null });
  await hr.context().close();

  expect(errors, 'no page threw, and each was drawn once').toEqual([]);
  await preview.stop();
}, 900_000);
