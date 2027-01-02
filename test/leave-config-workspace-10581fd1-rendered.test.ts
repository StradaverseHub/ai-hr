/**
 * Board 10581fd1 — THE LEAVE CONFIGURATION WORKSPACE RENDERED in a real browser against the real pages (Turbopack preview, test
 * database, a fictional HR administrator). Pictures and measures go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *   · Back to Leave Settings, Discard Changes, Save, the steps and the part with the cards stand at the same place on all four
 *     steps, at 1920, 1440, 1280, 1024, 768 and 375 pixels, in English and Tamil; nothing slides sideways. Part 2: the steps are one
 *     screen, and each is measured from its own address, and again as the bar opens it.
 *   · In Monolith, whose left menu cannot be narrowed, the same at 768 pixels in Tamil.
 *   · The three buttons stand on one row at every one of those widths, on a phone in the three looks.
 *   · How wide the cards are, beside the room a page has with the menu open and its usual margins, as these pages had.
 *   · By mouse and by keyboard, the steps in the bar go through every step, first to last and back, and Back to Leave Settings opens
 *     Leave Settings from each of them; Replacement Leave and a No Balance leave type have three.
 *   · With an unsaved change on any step, Entitlement Table too, Back to Leave Settings asks first, as the way back to the list, the
 *     left menu and the browser's Back do; Stay keeps the change. Another step asks nothing and keeps it.
 *   · 45febbb2: an entitlement table, and a new one that is not created yet, is open in a drawer over the step. The bar and the steps stand
 *     where they were behind it, on a phone and in Monolith too. Closing it with something typed asks once, in words of its own, and so
 *     does a way off the leave type; and with an unsaved default table no table is opened: HR is asked to save that first.
 *   · A change, a save that the server refuses and one that it accepts move neither the buttons, the steps nor a field of the card.
 *   · Discard Changes shows what is saved, and nothing older on the way, also when it is pressed before the page after a Save is there,
 *     and when that page was lost: HR stays, and presses it again.
 *   · The left menu is icons on these pages and open on the others; each remembers its own choice.
 *   · An address that asked for a copy of the leave type opens the list with that question.
 *
 * The frame in the three themes and a refused card brought into view: test/leave-config-workspace-10581fd1.browser.test.tsx. The one Save itself:
 * test/leave-one-save-10581fd1-rendered.test.ts. The round AI
 * button: test/assistant-launcher.dom.test.tsx (this test organisation has no AI provider, so no page draws it here). The focused
 * workflow installs the pinned Noto fonts only beside test/security-center-sidebar.dom.test.tsx: select this file together with
 * it, or the widths of Tamil are recorded but not judged (test/helpers/script-fonts.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Dialog, type Locator, type Page, type Route } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { LEAVE_CONFIGURATION_RAIL_COOKIE } from '../lib/leave-configuration-tabs';
import { storedDurationsFor } from '../lib/leave-durations';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '10581fd1 rendered cleanup failed');
}, 30_000);

const TYPES = '/admin/leave-config/types';
const ELSEWHERE = '/admin/leave-config/adjustments';
/** Every step (d5444f97: Payroll Impact is none any more). */
const STEPS = ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables'] as const;
type Step = (typeof STEPS)[number];
const addressOf = (step: Step, id: string) => ({
  leaveTypes: `${TYPES}?leaveType=${id}`,
  leavePolicy: `${TYPES}?view=policy&leaveType=${id}`,
  leaveApplicationRules: `${TYPES}?view=application&leaveType=${id}`,
  entitlementTables: `${TYPES}?view=tables&leaveType=${id}`,
})[step];
const SIZES = [[1920, 1080], [1440, 900], [1280, 900], [1024, 768], [768, 1024], [375, 812]] as const;
const soon = { timeout: 60_000 };

/** Where the parts of the frame stand in the window, to half a pixel, and how far anything slides sideways. */
const frame = (page: Page) => page.evaluate(() => {
  const box = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2); };
  // A step that was opened before stays on the page, hidden.
  const the = (id: string) => document.querySelector(`main [data-testid="${id}"]:not([hidden])`)!;
  const main = document.querySelector('main')!, root = document.documentElement;
  const cards = the('leave-type-scroll-body'), body = box(cards);
  return {
    name: box(document.querySelector('main h1')!),
    buttons: [...the('tab-save-bar').querySelectorAll('a,button')].map(box),
    bar: box(the('tab-save-bar')),
    says: box(the('tab-save-says')),
    stepBar: box(the('step-progress')),
    steps: [...the('step-progress').querySelectorAll('li')].map(box),
    // On a phone the cards are as long as they are and the page scrolls.
    body: window.innerWidth < 640 ? body.slice(0, 3) : body,
    sideways: Math.max(0, cards.scrollWidth - cards.clientWidth, main.scrollWidth - main.clientWidth, root.scrollWidth - root.clientWidth),
  };
});
/** How far apart the middles of the bar's three buttons stand: on one row, next to nothing. */
const offOneRow = ({ buttons }: { buttons: number[][] }) => {
  const middles = buttons.map((b) => b[1]! + b[3]! / 2);
  return Math.max(...middles) - Math.min(...middles);
};
const heights = ({ buttons }: { buttons: number[][] }) => [...new Set(buttons.map((b) => b[3]!))];
/** What makes the page slide: the smallest part without which it does not, found by hiding one part after another. */
const whatSlides = (page: Page) => page.evaluate(() => {
  const wide = (el: Element) => el.scrollWidth - el.clientWidth;
  const outer = [document.querySelector('main [data-testid="leave-type-scroll-body"]:not([hidden])')!, document.querySelector('main')!, document.documentElement].find((el) => wide(el) > 0);
  if (!outer) return null;
  const by = wide(outer), path: string[] = [];
  let part: Element = outer;
  for (;;) {
    const next = [...part.children].find((el) => {
      if (!(el instanceof HTMLElement || el instanceof SVGElement)) return false;
      const was = el.getAttribute('style');
      el.style.setProperty('display', 'none', 'important');
      const holds = wide(outer) <= 0;
      if (was === null) el.removeAttribute('style'); else el.setAttribute('style', was);
      return holds;
    });
    if (!next) break;
    part = next;
    const r = part.getBoundingClientRect();
    path.push(`${part.tagName.toLowerCase()} ${part.getAttribute('data-testid') ?? ''} "${part.getAttribute('class')?.slice(0, 90) ?? ''}" ${[r.left, r.right].map(Math.round).join('-')}`);
  }
  return { of: outer.getAttribute('data-testid') ?? outer.tagName.toLowerCase(), by, edge: Math.round(outer.getBoundingClientRect().left + outer.clientLeft + outer.clientWidth), path: path.slice(-5), text: part === outer ? null : part.textContent?.slice(0, 80) };
});
/** Every field of the card that holds `name`, and how far the page is scrolled. */
const fieldsOf = (page: Page, name: string) => page.evaluate((field) => {
  const body = document.querySelector('[data-testid="leave-type-scroll-body"]:not([hidden])')!;
  const form = body.querySelector(`form [name="${field}"]:not([type="hidden"])`)!.closest('form')!;
  const boxes = [...form.querySelectorAll<HTMLElement>('input:not([type="hidden"]),select,textarea,[role="combobox"],[role="switch"]')].map((el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2);
  });
  return { boxes, scrolled: [body.scrollTop, document.querySelector('main')!.scrollTop] };
}, name);

it('one frame on every step: the buttons, the steps and the fields stay where they are', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-10581fd1-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  // Replacement Leave leaves its Entitlement Table step out only where Replacement Credit is in use.
  await setModule(b.tenantId, 'toil', 'active');
  const hr = adminCtx(b);
  const subject = await hireEmployee(hr, {
    person: { fullName: 'Fictional Leave Reviewer', primaryEmail: 'leave-workspace-reviewer@fixture.invalid' },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  await owner.db.update(s.appUser).set({ personId: subject.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const add = async (code: string, name: string, values: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code, name, paid: true, counting: 'working_days', yearCycleOverride: 'c2c', ...values }).returning({ id: s.leaveType.id }))[0]!.id;
  const study = await add('FIC_STUDY', 'Fictional Study Leave');
  const replacement = await add('REPLACEMENT', 'Replacement Leave', { role: 'replacement' });
  const unpaid = await add('FIC_UNPAID', 'Fictional Unpaid Leave', { entitlementType: 'none', paid: false });
  await createEntitlementTemplate(hr, { leaveTypeId: study, name: 'Fictional Standard Table', serviceBands: [{ fromYears: 0, toYears: null, days: 9 }], validFrom: '2024-01-01' });
  const limits = async () => (await owner.db.select({ min: s.leaveType.minDaysPerApplication, max: s.leaveType.maxConsecutiveDays }).from(s.leaveType).where(eq(s.leaveType.id, study)))[0]!;
  const nothingStored = await limits();
  expect(nothingStored).toEqual({ min: null, max: null });

  const origin = 'http://127.0.0.1:3186';
  preview = new OwnedVisualPreview(origin, join(evidence, '10581fd1-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
  await cookie('dev_user', b.adminUserId);
  await cookie(LOCALE_COOKIE, 'en');
  await preview.start();
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  const checks: Record<string, unknown> = {}, errors: string[] = [], endless = new Set<string>();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));

  const address = () => { const url = new URL(page.url()); return url.pathname + url.search; };
  const settled = async () => {
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // What ends by itself has ended. What never ends, or follows the scroll and not the clock, is written down instead.
    const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => {
      const effect = a.effect as KeyframeEffect | null, target = effect?.target ?? null;
      const ends = a.timeline instanceof DocumentTimeline && effect?.getComputedTiming().iterations !== Infinity;
      return { ends, what: [(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty, target?.tagName.toLowerCase(), target?.getAttribute('data-testid') ?? target?.className?.toString().slice(0, 80), effect?.pseudoElement].filter(Boolean).join(' ') };
    }));
    await expect.poll(async () => (await running()).filter((a) => a.ends).map((a) => a.what), soon).toEqual([]);
    for (const { what } of await running()) endless.add(`${new URL(page.url()).pathname}: ${what}`);
  };
  const arrived = async (part: string, what: string) => {
    await page.getByTestId(part).filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    // A streamed part first lies in a hidden box at the end of the page; read before it is moved, an element is there twice.
    await expect.poll(() => page.locator(`[data-testid="${part}"]:not([hidden])`).count(), { ...soon, message: what }).toBe(1);
    // Drawn by the server, a control does nothing until React has taken it over: a press or a typed word would be lost.
    await page.waitForFunction(() => {
      const controls = [...document.querySelectorAll('main :is(button, input:not([type="hidden"]), select, textarea, a[href])')];
      return controls.length > 0 && controls.every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber')));
    });
    expect(await page.locator('main').innerText(), what).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|admin\.leaveConfig/);
    await settled();
  };
  const open = async (path: string, part?: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    if (part) await arrived(part, path);
    else { await page.waitForLoadState('networkidle'); await settled(); }
  };
  const openStep = async (step: Step, id: string = study) => {
    await open(addressOf(step, id), 'leave-type-scroll-body');
    expect(await current(), step).toBe(step);
  };
  const stepBar = page.getByTestId('step-progress');
  const current = () => stepBar.locator('li[data-state="current"]').getAttribute('data-step');
  const back = page.getByTestId('leave-settings-back');
  const saveBar = page.getByTestId('tab-save-bar');
  const save = saveBar.getByRole('button', { name: en.admin.leave.save, exact: true });
  const discard = saveBar.getByRole('button', { name: en.admin.leave.discardChanges, exact: true });
  /** Starts to note every number the field of Application Rules shows, whichever element draws it. */
  const shownBy = async (field: string) => {
    await page.evaluate((name) => {
      const seen: number[] = [];
      (window as unknown as { aihrShown: number[] }).aihrShown = seen;
      const look = () => {
        const now = document.querySelector<HTMLInputElement>(`[data-leave-step="application"] input[name="${name}"]`)?.value;
        if (now !== undefined && Number(now) !== seen.at(-1)) seen.push(Number(now));
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true });
      const everyFrame = () => { look(); requestAnimationFrame(everyFrame); };
      everyFrame();
    }, field);
    return () => page.evaluate(() => (window as unknown as { aihrShown: number[] }).aihrShown);
  };
  /** By how much the window itself could be scrolled by a program (its frame has no scroll bar), and what stands below its edge. */
  const belowTheWindow = () => page.evaluate(() => {
    const root = document.documentElement, by = root.scrollHeight - root.clientHeight;
    const out = by <= 0 ? [] : [...document.body.querySelectorAll('*')].filter((el) => !el.closest('main, aside, header') && el.getBoundingClientRect().bottom + window.scrollY > root.clientHeight)
      .map((el) => `${el.tagName.toLowerCase()} ${el.id} ${el.getAttribute('class')?.slice(0, 60) ?? ''} ${Math.round(el.getBoundingClientRect().bottom + window.scrollY)}`).slice(0, 8);
    return { by, out };
  });
  /** The product opens dark; the pictures are light, as the approved ones, but for those that say so. */
  const shade = (dark: boolean) => page.evaluate((on) => {
    document.documentElement.classList.toggle('dark', on);
    document.documentElement.style.colorScheme = on ? 'dark' : 'light';
  }, dark);
  const picture = async (name: string, dark = false) => {
    await shade(dark);
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(evidence, `10581fd1-${name}.png`) });
  };

  // ── The same place on every step ─────────────────────────────────────────────────────────────────────────────────
  const cards: Record<string, number> = {};
  for (const locale of ['en', 'ta'] as const) {
    await cookie(LOCALE_COOKIE, locale);
    const judged = locale === 'en' || canDraw(locale);
    const first: Partial<Record<number, unknown>> = {};
    for (const step of STEPS) {
      await page.setViewportSize({ width: 1280, height: 900 });
      await openStep(step);
      expect(await page.getByTestId('tab-save-says').innerText(), `${locale} ${step}`).toBe('');
      for (const [width, height] of SIZES) {
        const where = `${locale} ${width} ${step}`;
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(200);
        await settled();
        const { sideways, ...places } = await frame(page);
        expect([places.buttons.length, places.steps.length], where).toEqual([3, STEPS.length]);
        checks[where] = { ...places, sideways, judged };
        expect.soft(await belowTheWindow(), `${where}: nothing below the window's edge`).toEqual({ by: 0, out: [] });
        first[width] ??= places;
        if (judged) {
          expect.soft(sideways, `${where}: nothing slides sideways`).toBe(0);
          expect.soft(offOneRow(places), `${where}: the three buttons on one row`).toBeLessThanOrEqual(1);
          expect.soft(heights(places), `${where}: as high as each other`).toHaveLength(1);
          expect.soft(places, `${where}: the same place as on the first step`).toEqual(first[width]);
        }
        if (locale === 'en' && step === 'leaveTypes') cards[width] = await page.locator('[data-testid="leave-type-scroll-body"]:not([hidden]) [data-ui-card]').first().evaluate((el) => el.getBoundingClientRect().width);
        if (width === 1280 || (width === 375 && locale === 'en') || step === 'leaveTypes') await picture(`${step}-${width}-${locale}`);
        if (width === 1280 && locale === 'en') {
          await picture(`${step}-${width}-${locale}-dark`, true);
          expect((await frame(page)).buttons, `${where}, dark`).toEqual(places.buttons);
        }
      }
    }
  }
  await cookie(LOCALE_COOKIE, 'en');

  // The room a page has with the menu open and its usual margins, as a leave type's screen had it before.
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(ELSEWHERE);
  const widths: Record<string, { before: number; now: number; gain: number }> = {};
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);
    await settled();
    const before = await page.locator('main').evaluate((el) => { const c = getComputedStyle(el); return el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight); });
    widths[width] = { before, now: cards[width]!, gain: cards[width]! - before };
    // On a phone the menu is not beside the page and the margins are the same.
    if (width >= 640) expect.soft(widths[width]!.gain, `${width}: the cards are wider`).toBeGreaterThan(150);
    else expect.soft(widths[width]!.gain, `${width}: the cards are not narrower`).toBeGreaterThanOrEqual(-15);
  }
  checks.widths = widths;
  console.info('LEAVE_CONFIG_WORKSPACE_WIDTHS ' + JSON.stringify(widths));
  await page.setViewportSize({ width: 1280, height: 900 });

  // ── Monolith: the menu stays open, so its narrowest wide screen has the least room, and Tamil the longest words ─────
  await cookie(UI_THEME_COOKIE, 'monolith');
  await cookie(LOCALE_COOKIE, 'ta');
  await page.setViewportSize({ width: 768, height: 1024 });
  let monolith: unknown = null;
  for (const step of STEPS) {
    await openStep(step);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-ui-theme'))).toBe('monolith');
    const { sideways, ...places } = await frame(page);
    const slides = sideways ? await whatSlides(page) : null;
    checks[`monolith ta 768 ${step}`] = { ...places, sideways, slides, judged: canDraw('ta') };
    await picture(`${step}-768-ta-monolith`);
    if (!canDraw('ta')) continue;
    monolith ??= places;
    expect.soft({ sideways, slides }, `Monolith, ${step}: nothing slides sideways`).toEqual({ sideways: 0, slides: null });
    expect.soft(places, `Monolith, ${step}: the same place as on the first step`).toEqual(monolith);
    if (step !== 'entitlementTables') continue;
    // In a new table the employees in words stand on a row of their own, and the carry forward in words is not squeezed beside its button:
    // on a phone it stands under it.
    await open(`${addressOf('entitlementTables', study)}&newTable=1`, 'leave-type-scroll-body');
    const widthOf = (id: string) => page.getByTestId(id).evaluate((el) => Math.round(el.getBoundingClientRect().width));
    for (const [width, height, beside] of [[768, 1024, 0.45], [375, 812, 0.8]] as const) {
      await page.setViewportSize({ width, height });
      await settled();
      const words = { section: await widthOf('entitlement-create-employees'), employees: await widthOf('entitlement-selection-sentence'), carry: await widthOf('entitlement-create-carry-line') };
      checks[`monolith ta ${width}, a new table in words`] = words;
      for (const part of ['employees', 'carry-line'] as const) {
        await page.getByTestId(`entitlement-create-${part}`).evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await picture(`new-table-${part}-${width}-ta-monolith`);
      }
      expect.soft(words.employees / words.section, `${width} ${JSON.stringify(words)}`).toBeGreaterThan(0.8);
      expect.soft(words.carry / words.section, `${width} ${JSON.stringify(words)}`).toBeGreaterThan(beside);
    }
  }
  // On a phone the three buttons keep to one row in the other two looks as well: Atelier is measured above. What slides is measured
  // in <main>, all that this screen draws: the row above it also holds the switch of user that only development has
  // (components/dev-identity-switcher.tsx), and in Tamil in Monolith that one is wider than a phone.
  await page.setViewportSize({ width: 375, height: 812 });
  const slidesInMain = () => page.evaluate(() => Math.max(...[document.querySelector('main')!, document.querySelector('main [data-testid="leave-type-scroll-body"]:not([hidden])')!].map((el) => el.scrollWidth - el.clientWidth)));
  for (const theme of ['monolith', 'classic'] as const) {
    await cookie(UI_THEME_COOKIE, theme);
    let onPolicy: unknown = null;
    for (const step of ['leavePolicy', 'entitlementTables'] as const) {
      await openStep(step);
      expect(await page.evaluate(() => document.documentElement.getAttribute('data-ui-theme'))).toBe(theme);
      const { sideways: withTheTopRow, ...places } = await frame(page);
      const sideways = await slidesInMain();
      checks[`${theme} ta 375 ${step}`] = { ...places, sideways, withTheTopRow, judged: canDraw('ta') };
      await picture(`${step}-375-ta-${theme}`);
      if (!canDraw('ta')) continue;
      onPolicy ??= places;
      expect.soft(sideways, `${theme}, a phone, ${step}: nothing slides sideways`).toBe(0);
      expect.soft(offOneRow(places), `${theme}, a phone, ${step}: the three buttons on one row`).toBeLessThanOrEqual(1);
      expect.soft(heights(places), `${theme}, a phone, ${step}: as high as each other`).toHaveLength(1);
      expect.soft(places, `${theme}, a phone, ${step}: the same place as on Leave Policy`).toEqual(onPolicy);
    }
  }
  await context.clearCookies({ name: UI_THEME_COOKIE });
  await cookie(LOCALE_COOKIE, 'en');
  await page.setViewportSize({ width: 1280, height: 900 });

  // ── The steps, and Back to Leave Settings from each of them ──────────────────────────────────────────────────────
  const BY = { mouse: (link: Locator) => link.click(), keyboard: async (link: Locator) => { await link.focus(); await page.keyboard.press('Enter'); } };
  const stepLink = (step: Step) => stepBar.locator(`li[data-step="${step}"] a`);
  const leaveSettings = async (what: string) => {
    await expect.poll(address, { ...soon, message: what }).toBe(LEAVE_SETTINGS_HREF);
    await page.getByRole('heading', { level: 1, name: en.leaveSettingsHub.title, exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
  };
  for (const [id, steps, ways] of [
    [study, STEPS, ['mouse', 'keyboard']],
    [replacement, STEPS.filter((x) => x !== 'entitlementTables'), ['mouse']],
    [unpaid, STEPS.filter((x) => x !== 'entitlementTables'), ['keyboard']],
  ] as const) {
    for (const way of ways) {
      await openStep(steps[0]!, id);
      expect(await stepBar.locator('li').evaluateAll((els) => els.map((el) => el.getAttribute('data-step')))).toEqual(steps);
      const start = await frame(page);
      for (const step of [...steps.slice(1), ...steps.slice(0, -1).reverse()]) {
        await BY[way](stepLink(step));
        await expect.poll(current, { ...soon, message: `${way} to ${step}` }).toBe(step);
        await arrived('leave-type-scroll-body', step);
        expect(new URL(page.url()).searchParams.get('leaveType'), step).toBe(id);
        expect(await frame(page), `${way}, ${steps.length} steps, ${step}`).toEqual(start);
      }
      for (const step of steps) {
        await openStep(step, id);
        expect(await saveBar.locator('a, button').first().getAttribute('data-testid'), 'the first in the bar').toBe('leave-settings-back');
        await BY[way](back);
        await leaveSettings(`${way}, ${steps.length} steps, from ${step}`);
      }
    }
  }
  // The name above it still leads to the list of leave types.
  await openStep('leavePolicy');
  await page.getByTestId('leave-type-back').click();
  await expect.poll(address, soon).toBe(TYPES);
  // On a phone the arrow alone is drawn; the name is there for a screen reader.
  await page.setViewportSize({ width: 375, height: 812 });
  await openStep('entitlementTables');
  expect([await discard.isDisabled(), await save.isDisabled()], 'nothing is changed').toEqual([true, true]);
  const named = page.getByRole('link', { name: en.leaveSettingsHub.back, exact: true });
  expect(await named.getAttribute('data-testid')).toBe('leave-settings-back');
  expect(await back.locator('span').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width) > 1))).toEqual([true, false]);
  await named.click();
  await leaveSettings('on a phone');
  await page.setViewportSize({ width: 1280, height: 900 });

  // ── Unsaved changes ──────────────────────────────────────────────────────────────────────────────────────────────
  const body = page.locator('[data-testid="leave-type-scroll-body"]:not([hidden])');
  const minimum = body.locator('input[name="minDaysPerApplication"]');
  const maximum = body.locator('input[name="maxConsecutiveDays"]');
  /** Types until the page answers: it does only once its browser part has started. */
  const type = async (field: Locator, value: string) => {
    await expect.poll(async () => { await field.fill('9'); await field.fill(value); await page.waitForTimeout(100); return save.isEnabled(); }, soon).toBe(true);
    expect(await field.inputValue()).toBe(value);
  };
  const question = page.getByRole('alertdialog');
  const answer = async (words: string) => question.getByRole('button', { name: words, exact: true }).click();
  const asked = async (what: string) => {
    await question.waitFor();
    expect(await question.innerText(), what).toContain(en.admin.leave.workspaceSaveFirstTitle.replace('{name}', 'Fictional Study Leave'));
  };

  // Back to Leave Settings on each step, with something changed that nobody has saved.
  const [standard] = await owner.db.select({ lineageId: s.entitlementTemplate.lineageId }).from(s.entitlementTemplate).where(eq(s.entitlementTemplate.leaveTypeId, study));
  const defaultTable = page.getByTestId('default-table-select');
  const table = page.getByTestId('entitlement-table-form');
  const savedSettings = async () => (await owner.db.select().from(s.leaveType).where(eq(s.leaveType.id, study)))[0]!;
  const savedTables = () => owner.db.select().from(s.entitlementTemplate).where(eq(s.entitlementTemplate.leaveTypeId, study));
  const untouched = { settings: await savedSettings(), tables: await savedTables() };
  const leaveName = body.locator('input[name="name"]:not([type="hidden"])').first();
  const negative = body.locator('[data-testid="policy-negative-balance"] input[type="checkbox"]');
  const editTable = `${addressOf('entitlementTables', study)}&editTemplate=${standard!.lineageId}`;
  /** What HR changes, where, how, and what the page shows then. */
  const CHANGES: [string, string, () => Promise<unknown>, () => Promise<unknown>, unknown][] = [
    ['Basic Information', addressOf('leaveTypes', study), () => leaveName.fill('Fictional Renamed Leave'), () => leaveName.inputValue(), 'Fictional Renamed Leave'],
    ['Leave Policy', addressOf('leavePolicy', study), () => negative.check(), () => negative.isChecked(), true],
    ['Application Rules', addressOf('leaveApplicationRules', study), () => minimum.fill('3'), async () => Number(await minimum.inputValue()), 3],
    ['Entitlement Table, the default table', addressOf('entitlementTables', study), () => defaultTable.selectOption(standard!.lineageId), () => defaultTable.inputValue(), standard!.lineageId],
    ['Entitlement Table, the name of a table', editTable, () => table.locator('input[name="name"]').fill('Fictional Renamed Table'), () => table.locator('input[name="name"]').inputValue(), 'Fictional Renamed Table'],
    ['Entitlement Table, one more range', editTable, () => table.getByRole('button', { name: en.admin.entitlementTemplates.bandAdd, exact: true }).click(), async () => (JSON.parse(await table.locator('input[name="serviceBands"]').inputValue()) as unknown[]).length, 2],
  ];
  const drawer = page.getByRole('dialog');
  for (const [what, path, change, shown, now] of CHANGES) {
    await open(path, 'leave-type-scroll-body');
    // An open table lies over the page with a Save and a way out of its own, which closes the table and not the leave type.
    const inDrawer = path === editTable;
    if (inDrawer) await table.waitFor();
    const before = await frame(page);
    await change();
    expect(await shown(), what).toBe(now);
    await settled();
    expect([await (inDrawer ? page.getByTestId('entitlement-drawer-save') : save).isEnabled(), await page.getByTestId('tab-save-says').innerText()], what).toEqual([true, en.admin.leaveConfigTypes.saveBar.notSaved.replace('{steps}', what.split(',')[0]!)]);
    const out = async () => {
      if (!inDrawer) { await back.click(); await asked(what); return; }
      await page.getByTestId('entitlement-drawer-cancel').click();
      await question.waitFor();
      expect(await question.innerText(), what).toContain(en.admin.leave.workspaceCloseTableTitle);
    };
    await out();
    if (what.endsWith('default table') || what.endsWith('name of a table')) await picture(inDrawer ? 'unsaved-question-open-table' : 'unsaved-question-entitlement-table');
    await answer(en.admin.leave.workspaceLeaveUnsavedStay);
    await question.waitFor({ state: 'detached' });
    expect([address(), await shown()], `${what}: Stay keeps the page and the change`).toEqual([path, now]);
    expect(await frame(page), `${what}: nothing on the bar moved`).toEqual(before);
    await out();
    expect(await question.innerText(), what).toContain(inDrawer ? en.admin.leave.workspaceCloseTableDescription : en.admin.leave.workspaceSaveFirstDescription.replace('{steps}', what.split(',')[0]!));
    await answer(inDrawer ? en.admin.leave.workspaceCloseTableLeave : en.admin.leave.workspaceLeaveUnsavedLeave);
    if (!inDrawer) { await leaveSettings(what); continue; }
    await drawer.waitFor({ state: 'detached' });
    expect([address(), await page.getByTestId('tab-save-says').innerText()], `${what}: closed, and nothing is unsaved`).toEqual([addressOf('entitlementTables', study), '']);
    await back.click();
    await leaveSettings(what);
  }
  expect({ settings: await savedSettings(), tables: await savedTables() }, 'leaving saves nothing').toEqual(untouched);
  // A number of employees on Entitlement Table opens them over the step, and another step keeps this one: nothing is lost, so nothing is
  // asked. Its one table reaches everybody, so no line says that somebody is without one.
  await open(addressOf('entitlementTables', study), 'leave-type-scroll-body');
  await defaultTable.selectOption(standard!.lineageId);
  expect(await page.getByTestId('coverage-line').count()).toBe(0);
  await page.getByTestId(`entitlement-table-employees-${standard!.lineageId}`).click();
  await drawer.getByTestId('coverage-row').first().waitFor();
  expect([address(), await question.count(), await defaultTable.inputValue()]).toEqual([`${addressOf('entitlementTables', study)}&coverage=1&table=${standard!.lineageId}`, 0, standard!.lineageId]);
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'detached' });
  await stepLink('leavePolicy').click();
  await expect.poll(current, soon).toBe('leavePolicy');
  await arrived('leave-type-scroll-body', 'a step, from Entitlement Table');
  expect(await page.getByTestId('tab-save-says').innerText()).toBe(en.admin.leaveConfigTypes.saveBar.notSaved.replace('{steps}', en.admin.leaveConfigMap.item.entitlementTables));
  await stepLink('entitlementTables').click();
  await expect.poll(current, soon).toBe('entitlementTables');
  expect([await question.count(), await defaultTable.inputValue(), address()], 'kept').toEqual([0, standard!.lineageId, addressOf('entitlementTables', study)]);
  // Put back to what is saved: nothing is asked any more.
  await defaultTable.selectOption('');
  await back.click();
  await leaveSettings('nothing is changed any more');

  // A new table that is not created yet: closing it asks once, and so does leaving, without Save, which does not create it.
  const newTable = page.getByTestId('entitlement-table-create');
  const newName = newTable.locator('input[name="name"]');
  const native: string[] = [];
  const onNative = (d: Dialog) => {
    native.push(`${d.type()}: ${d.message()}`);
    void d.dismiss();
  };
  page.on('dialog', onNative);
  const tablesStep = addressOf('entitlementTables', study);
  /** Where the frame stands with the page scrolled to its top: on a phone the page itself scrolls to a field that is typed in. */
  const frameAtTop = async () => {
    await page.evaluate(() => { for (const el of [document.scrollingElement!, document.querySelector('main')!, document.querySelector('[data-testid="leave-type-scroll-body"]:not([hidden])')!]) el.scrollTop = 0; });
    await settled();
    const { sideways: _, ...places } = await frame(page);
    return places;
  };
  const buttonsOf = () => question.getByRole('button').allInnerTexts();
  const addTable = page.getByTestId('add-entitlement-table');
  const goBack = () => page.evaluate(() => window.history.back());
  const slidesInDrawer = () => page.locator('[data-drawer-body]').evaluate((el) => el.scrollWidth - el.clientWidth);
  for (const [theme, locale, width, height] of [['atelier', 'en', 1280, 900], ['monolith', 'ta', 1280, 900], ['atelier', 'en', 375, 812], ['monolith', 'ta', 375, 812]] as const) {
    const where = `a new table, ${theme} ${locale} ${width}`;
    const words = (locale === 'en' ? en : ta).admin.leave;
    await cookie(UI_THEME_COOKIE, theme);
    await cookie(LOCALE_COOKIE, locale);
    await page.setViewportSize({ width, height });
    await openStep('entitlementTables');
    const before = await frameAtTop();
    await addTable.click();
    await newName.fill('Fictional New Table');
    await newTable.getByTestId('entitlement-tier-add').click();
    await newTable.getByTestId('entitlement-tier-2').waitFor();
    await settled();
    await picture(`new-table-${theme}-${locale}-${width}`);
    const places = await frameAtTop(), sideways = await slidesInDrawer();
    checks[where] = { ...places, sideways, judged: locale === 'en' || canDraw(locale) };
    expect(places, `${where}: the bar and the steps stand where they were`).toEqual(before);
    expect([await page.getByTestId('tab-save-says').innerText(), await saveBar.getByRole('button', { name: words.save, exact: true, includeHidden: true }).isDisabled()], `${where}: the Save at the top is not for it`).toEqual(['', true]);
    if (locale === 'en' || canDraw(locale)) {
      expect.soft(sideways, `${where}: nothing slides sideways`).toBe(0);
      expect.soft(offOneRow(places), `${where}: the three buttons on one row`).toBeLessThanOrEqual(1);
    }
    // Cancel closes the drawer, Back does too where the button opened it, and Back leaves the leave type where its own address did.
    const ways = [
      ['Cancel', () => page.getByTestId('entitlement-create-cancel').click(), words.workspaceDropDraftDescription, words.workspaceDropDraftLeave],
      ['Back', goBack, words.workspaceDropDraftDescription, words.workspaceDropDraftLeave],
      ['Back from its own address', goBack, words.workspaceLeaveDraftDescription, words.workspaceLeaveUnsavedLeave],
    ] as const;
    for (const [n, [way, out, says, drop]] of ways.entries()) {
      if (n === 1) await addTable.click();
      if (n === 2) await open(`${tablesStep}&newTable=1`, 'leave-type-scroll-body');
      await newName.fill('Fictional New Table');
      await settled();
      await out();
      await question.waitFor();
      expect(await question.innerText(), `${where}, ${way}`).toContain(says);
      expect(await buttonsOf(), `${where}, ${way}: no Save, which would not create it`).toEqual([words.workspaceLeaveUnsavedStay, drop]);
      await answer(words.workspaceLeaveUnsavedStay);
      await question.waitFor({ state: 'detached' });
      expect([address(), await newName.inputValue()], `${where}, ${way}: staying keeps the page and the draft`).toEqual([`${tablesStep}&newTable=1`, 'Fictional New Table']);
      await out();
      await answer(drop);
      await expect.poll(address, { ...soon, message: `${where}, ${way}` }).toBe(tablesStep);
      await drawer.waitFor({ state: 'detached' });
      await page.waitForLoadState('networkidle');
      expect([native.splice(0), await question.count()], `${where}, ${way}: asked once, then gone`).toEqual([[], 0]);
    }
  }
  await context.clearCookies({ name: UI_THEME_COOKIE });
  await cookie(LOCALE_COOKIE, 'en');
  await page.setViewportSize({ width: 1280, height: 900 });
  // With an unsaved default table neither a table nor a new one is opened: HR is asked, once, to save that first. So two things are never
  // unsaved behind one another, and the way out has one question as always.
  const first = en.admin.leaveConfigTypes.saveBar.saveFirst, steps = en.admin.leaveConfigMap.item.entitlementTables;
  await openStep('entitlementTables');
  await defaultTable.selectOption(standard!.lineageId);
  await settled();
  for (const [what, way] of [['a new table', addTable], ['a table', page.locator(`a[data-opens-table="${standard!.lineageId}"]`).first()]] as const) {
    await way.click();
    await question.waitFor();
    for (const text of [first.title, first.description.replace('{steps}', steps)]) expect(await question.innerText(), what).toContain(text);
    await answer(en.common.cancel);
    await question.waitFor({ state: 'detached' });
    expect([address(), await drawer.count(), await defaultTable.inputValue()], `${what}: not opened, and nothing lost`).toEqual([tablesStep, 0, standard!.lineageId]);
  }
  await back.click();
  await asked('the default table');
  await answer(en.admin.leave.workspaceLeaveUnsavedLeave);
  await leaveSettings('the default table');
  expect([native.splice(0), await question.count()], 'asked once, then gone').toEqual([[], 0]);
  page.off('dialog', onNative);
  expect({ settings: await savedSettings(), tables: await savedTables() }, 'nothing of it is saved').toEqual(untouched);

  // Every way out of a step.
  await openStep('leaveApplicationRules');
  // acf8325b — a maximum is asked for once it is Limited.
  const consecutive = page.getByTestId('limit-consecutive');
  await expect.poll(async () => { await consecutive.locator('input[type="radio"][value="limited"]').check(); return maximum.isVisible(); }, soon).toBe(true);
  await type(maximum, '7');
  const here = address();
  const WAYS: [string, () => Promise<unknown>][] = [
    ['Back to Leave Settings', () => back.click()],
    ['Back to Leave Settings by keyboard', () => BY.keyboard(back)],
    ['the way back to the list', () => page.getByTestId('leave-type-back').click()],
    ['the left menu', () => page.locator('[data-app-sidebar] a[href="/"]').first().click()],
  ];
  for (const [way, go] of WAYS) {
    await go();
    await asked(way);
    if (way === 'Back to Leave Settings') await picture('unsaved-question');
    await answer(en.admin.leave.workspaceLeaveUnsavedStay);
    await question.waitFor({ state: 'detached' });
    // A number field writes its two decimals once HR leaves it.
    expect([address(), Number(await maximum.inputValue())], `${way}: Stay keeps the page and the change`).toEqual([here, 7]);
  }
  for (const go of [() => stepLink('entitlementTables').click(), () => BY.keyboard(stepLink('leaveApplicationRules'))]) {
    await go();
    await settled();
    expect(await question.count(), 'a step asks nothing').toBe(0);
  }
  expect([await current(), Number(await maximum.inputValue())]).toEqual(['leaveApplicationRules', 7]);
  await page.getByTestId('leave-type-back').click();
  await question.waitFor();
  await answer(en.admin.leave.workspaceLeaveUnsavedLeave);
  await expect.poll(address, soon).toBe(TYPES);
  // The browser's Back: from step to step it asks nothing, and out of the leave type it asks.
  // The address changes before the list answers to a click: until React has taken it over, a link opens a document of its own, which is
  // the case of test/leave-type-back-10581fd1-rendered.test.ts.
  const fromTheList = page.getByTestId(`leave-type-open-${study}`);
  await expect.poll(() => fromTheList.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber'))), soon).toBe(true);
  await fromTheList.click();
  await arrived('leave-type-scroll-body', 'opened from the list');
  await stepLink('leaveApplicationRules').click();
  await expect.poll(current, soon).toBe('leaveApplicationRules');
  await expect.poll(async () => { await consecutive.locator('input[type="radio"][value="limited"]').check(); return maximum.isVisible(); }, soon).toBe(true);
  await type(maximum, '7');
  await goBack();
  await expect.poll(current, soon).toBe('leaveTypes');
  expect(await question.count(), 'Back to another step asks nothing').toBe(0);
  await goBack();
  await asked('Back');
  await answer(en.admin.leave.workspaceLeaveUnsavedStay);
  await question.waitFor({ state: 'detached' });
  expect([address(), await current()]).toEqual([addressOf('leaveTypes', study), 'leaveTypes']);
  await stepLink('leaveApplicationRules').click();
  await expect.poll(current, soon).toBe('leaveApplicationRules');
  expect(Number(await maximum.inputValue()), 'Stay keeps the change').toBe(7);
  await stepLink('leaveTypes').click();
  await expect.poll(current, soon).toBe('leaveTypes');
  await page.getByTestId('leave-type-back').click();
  await answer(en.admin.leave.workspaceLeaveUnsavedLeave);
  await expect.poll(address, soon).toBe(TYPES);
  expect(await limits(), 'leaving saves nothing').toEqual(nothingStored);

  // ── A change, a refusal and a save hold still ────────────────────────────────────────────────────────────────────
  // The page itself scrolls on a phone; that case is measured in the browser test.
  // a57a182b — "Replace approved Annual Leave on the same dates" made the card a few pixels higher than a 768 x 1024 screen shows at once,
  // where the page then scrolls. What is measured here is that nothing moves when there is nothing to scroll, so the window is higher.
  for (const [width, height] of [[1280, 900], [768, 1120]] as const) {
    // With the durations its minimum stands for: a leave type that kept other ones says so in the card until its next save.
    // acf8325b — both limits are set already, so what belongs to them is shown and only their figures change here.
    await owner.db.update(s.leaveType).set({ minDaysPerApplication: '1.00', durations: storedDurationsFor(1), maxConsecutiveDays: '4.00', maxConsecutiveUnit: 'calendar_days' }).where(eq(s.leaveType.id, study));
    const stored = await limits();
    await page.setViewportSize({ width, height });
    await openStep('leaveApplicationRules');
    // The whole card with the room of a message under it is on the screen, so a refusal has nothing to bring into view.
    const card = maximum.locator('xpath=ancestor::form');
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await settled();
    const [top, bottom, from, to] = await card.evaluate((el) => {
      const own = el.getBoundingClientRect(), body = el.closest('[data-testid="leave-type-scroll-body"]')!.getBoundingClientRect();
      return [own.top, own.bottom, body.top, body.bottom];
    });
    expect([top! >= from!, bottom! + 32 <= to!], `${width}: the card fits (${top} to ${bottom} in ${from} to ${to})`).toEqual([true, true]);
    const places = async () => { await settled(); return { ...await frame(page), fields: await fieldsOf(page, 'maxConsecutiveDays') }; };
    const before = await places();
    expect(before.fields.boxes.length, 'the fields of the card are measured').toBeGreaterThan(3);
    // A longest application shorter than the shortest one: the server refuses it.
    await type(minimum, '5');
    await type(maximum, '2');
    expect(await places(), `${width}: changed`).toEqual(before);
    await save.click();
    const refusal = page.locator('form[data-card-problem="true"] [role="alert"]').first();
    await refusal.waitFor();
    expect(await saveBar.getByRole('alert').innerText()).toBe(en.admin.leaveConfigTypes.saveBar.failed.replace('{steps}', en.admin.leaveConfigMap.item.leaveApplicationRules));
    expect(await places(), `${width}: refused`).toEqual(before);
    expect([Number(await minimum.inputValue()), Number(await maximum.inputValue())], 'what HR entered is still there').toEqual([5, 2]);
    expect(await limits()).toEqual(stored);
    await picture(`refused-${width}`);

    await type(maximum, '7');
    await save.click();
    await saveBar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    expect(await places(), `${width}: saved`).toEqual(before);
    const now = await limits();
    expect([Number(now.min), Number(now.max)]).toEqual([5, 7]);
    await picture(`saved-${width}`);

    // Discard Changes shows what is saved again, at the same place, and nothing older on the way.
    await type(maximum, '12');
    const shown = await shownBy('maxConsecutiveDays');
    await discard.click();
    await question.waitFor();
    await answer(en.admin.leave.discardChanges);
    await question.waitFor({ state: 'detached' });
    await expect.poll(async () => Number(await maximum.inputValue()), soon).toBe(7);
    expect(await places(), `${width}: discarded`).toEqual(before);
    expect(await shown(), `${width}: what the field showed`).toEqual([12, 7]);
    expect([await discard.isDisabled(), await save.isDisabled()]).toEqual([true, true]);

    // A refused card that is out of view is brought back, and only the part with the cards scrolls for it.
    const held = await frame(page);
    const above = () => card.evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest('[data-testid="leave-type-scroll-body"]')!.getBoundingClientRect().top));
    await type(maximum, '2');
    await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    expect(await above(), `${width}: the card is out of view`).toBeLessThan(-50);
    await save.click();
    await refusal.waitFor();
    await expect.poll(above, { ...soon, message: `${width}: the refused card is in view again` }).toBeGreaterThan(-50);
    await settled();
    expect(await frame(page), `${width}: and nothing above it moved`).toEqual(held);
    expect(await page.evaluate(() => [window.scrollY, document.body.scrollTop, document.querySelector('main')!.scrollTop])).toEqual([0, 0, 0]);
    await discard.click();
    await question.waitFor();
    await answer(en.admin.leave.discardChanges);
    await question.waitFor({ state: 'detached' });
    await expect.poll(async () => Number(await maximum.inputValue()), soon).toBe(7);
  }

  // Pressed before the page after a Save is there: the question waits for it, as it is, with its button busy.
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const readAgain = (url: URL) => url.pathname === TYPES && url.searchParams.has('_rsc');
  await page.route(readAgain, async (route) => { await held; await route.continue().catch(() => {}); });
  await type(maximum, '9');
  await save.click();
  await saveBar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  await type(maximum, '12');
  const shownMeanwhile = await shownBy('maxConsecutiveDays');
  await discard.click();
  await question.waitFor();
  const look = () => question.evaluate((el) => [el.textContent, ...[el, ...el.querySelectorAll('button')].map((part) => { const { x, y, width, height } = part.getBoundingClientRect(); return [x, y, width, height]; })]);
  const asking = await look();
  const confirm = question.getByRole('button', { name: en.admin.leave.discardChanges, exact: true });
  await confirm.click();
  await expect.poll(() => confirm.getAttribute('aria-busy'), soon).toBe('true');
  await page.waitForTimeout(1_500);
  expect(await look(), 'the question holds still while it waits').toEqual(asking);
  expect([await confirm.getAttribute('aria-disabled'), await confirm.evaluate((el) => el === document.activeElement), await question.getByRole('button', { name: en.admin.leaveConfigTypes.saveBar.discardConfirmKeep, exact: true }).isEnabled()]).toEqual(['true', true, true]);
  await picture('discard-waits');
  release();
  await question.waitFor({ state: 'detached' });
  await page.unroute(readAgain);
  await expect.poll(async () => Number(await maximum.inputValue()), soon).toBe(9);
  await page.waitForLoadState('networkidle');
  expect([await shownMeanwhile(), Number((await limits()).max), await discard.isDisabled()], 'never the 7 from before the Save').toEqual([[12, 9], 9, true]);

  // The page after the Save and the one Discard asks for are both lost on the way. The router then opens the address anew, and the browser
  // asks, as something is unsaved. HR stays: the question is no dead end, and Discard works once the connection is back.
  const browserAsks: string[] = [];
  const stay = (d: Dialog) => {
    browserAsks.push(d.type());
    void d.dismiss();
  };
  page.on('dialog', stay);
  let lose = () => {};
  const until = new Promise<void>((done) => { lose = done; });
  const lost = async (route: Route) => { await until; await route.abort('connectionfailed').catch(() => {}); };
  await page.route(readAgain, lost);
  await type(maximum, '8');
  await save.click();
  await saveBar.getByText(en.admin.leaveConfigTypes.saveBar.saved, { exact: true }).waitFor();
  await type(maximum, '12');
  const shownAfterLoss = await shownBy('maxConsecutiveDays');
  await discard.click();
  await answer(en.admin.leave.discardChanges);
  await expect.poll(() => confirm.getAttribute('aria-busy'), soon).toBe('true');
  lose();
  await expect.poll(() => browserAsks, soon).toEqual(['beforeunload']);
  await answer(en.admin.leaveConfigTypes.saveBar.discardConfirmKeep);
  await question.waitFor({ state: 'detached' });
  expect([Number(await maximum.inputValue()), await discard.isEnabled()], 'Keep editing: what was typed is still there').toEqual([12, true]);
  await page.unroute(readAgain, lost);
  await discard.click();
  await answer(en.admin.leave.discardChanges);
  await question.waitFor({ state: 'detached' });
  await expect.poll(async () => Number(await maximum.inputValue()), soon).toBe(8);
  await page.waitForLoadState('networkidle');
  expect([await shownAfterLoss(), Number((await limits()).max), browserAsks], 'never the 9 from before the Save').toEqual([[12, 8], 8, ['beforeunload']]);
  page.off('dialog', stay);

  // ── The left menu ────────────────────────────────────────────────────────────────────────────────────────────────
  await page.setViewportSize({ width: 1280, height: 900 });
  const menuWidth = async () => { await settled(); return page.locator('aside[data-app-sidebar]').evaluate((el) => Math.round(el.getBoundingClientRect().width)); };
  const menuOn = async (path: string) => { await open(path); return menuWidth(); };
  const pressMenu = async () => {
    const was = await menuWidth();
    await expect.poll(async () => { if (await menuWidth() === was) await page.locator('[data-atelier-collapse]').click(); await page.waitForTimeout(400); return await menuWidth() !== was; }, soon).toBe(true);
  };
  const LEAVE_CONFIGURATION = [TYPES, ...STEPS.map((step) => addressOf(step, study))];
  const icons = await menuOn(TYPES), wide = await menuOn(ELSEWHERE);
  expect(wide - icons, 'icons only here, open elsewhere').toBeGreaterThan(150);
  for (const path of LEAVE_CONFIGURATION) expect(await menuOn(path), path).toBe(icons);
  await pressMenu();
  expect(await menuOn(addressOf('leavePolicy', study)), 'opened here, it is open on its other pages').toBe(wide);
  expect(await menuOn(ELSEWHERE), 'and as it was elsewhere').toBe(wide);
  await pressMenu();
  expect(await menuOn('/admin/leave-config/settings'), 'closed elsewhere, it is closed on the other pages').toBe(icons);
  expect(await menuOn(TYPES), 'closed elsewhere, it is still open here').toBe(wide);
  const chosen = Object.fromEntries((await context.cookies()).filter((c) => ['rail_collapsed', LEAVE_CONFIGURATION_RAIL_COOKIE].includes(c.name)).map((c) => [c.name, c.value]));
  expect(chosen).toEqual({ rail_collapsed: '1', [LEAVE_CONFIGURATION_RAIL_COOKIE]: '0' });
  checks.menu = { icons, wide };

  // ── An older address that asked for a copy ───────────────────────────────────────────────────────────────────────
  await open(`${TYPES}?leaveType=${study}&duplicate=${study}`, 'leave-type-duplicate-dialog');
  expect(await page.getByTestId(`leave-type-open-${study}`).count(), 'the question stands over the list').toBe(1);
  expect(await page.getByTestId('leave-type-scroll-body').count()).toBe(0);
  await picture('duplicate');

  console.info('LEAVE_CONFIG_WORKSPACE_ENDLESS ' + JSON.stringify([...endless]));
  writeFileSync(join(evidence, '10581fd1-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors, endless: [...endless] }, null, 2));
  expect(errors, 'no error in the browser').toEqual([]);
  await page.close();
  await context.close();
  await preview.stop();
}, 900_000);
