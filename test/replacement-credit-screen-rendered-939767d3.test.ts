/**
 * 939767d3 — HR > Replacement Credit in a real browser against the real page (preview server, test database, fictional people).
 *
 *  - The figures, the filters and the list, and Audit History over them: at 1280, 1366, 1920, 768, 390 and 375 wide. From 1280 every
 *    column of the list and all 11 of the history are on the screen; on a tablet and a phone the panel fills it.
 *  - NOTHING MOVES. The browser notes on every frame where each part stands while HR filters, turns the page and types dates the
 *    wrong way round, on the page and in the panel, and while the panel opens and closes over the page.
 *  - A total of five figures stands on one line, whole, in every language: on a phone, and where it is longest beside the menu too.
 *  - The panel: every movement, a filter, nothing found, not loaded with Try again; the address never changes; the keyboard is
 *    back on the button and the page where it was.
 *  - Six languages, light and dark. Tamil, Thai and Chinese are judged where the machine can draw them (test/helpers/script-fonts.ts):
 *    select this file together with test/security-center-sidebar.dom.test.tsx, which brings the fonts.
 *
 * What is measured is checked softly, so one run names everything that is wrong. Pictures and measurements go to
 * AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { addDays } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { historyPerson, historyWriter, mixedHistory } from './helpers/replacement-credit-history-fixture';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '939767d3 rendered cleanup failed');
}, 30_000);

const WORDS = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof WORDS;
const SIZES = {
  narrow: { width: 1280, height: 720 }, laptop: { width: 1366, height: 768 }, desktop: { width: 1920, height: 1080 },
  tablet: { width: 768, height: 1024 }, phone: { width: 390, height: 844 }, small: { width: 375, height: 812 },
} as const;
type Size = keyof typeof SIZES;
const isWide = (size: Size) => SIZES[size].width >= 1280;
const ADDRESS = '/admin/leave-config/leave-credit';
const BUTTON = '[data-testid="replacement-credit-audit-history"]', LIST = '[data-testid="earned-leave-credits"]', FORM = '[data-testid="credit-list-filter"]', PANEL = '[role="dialog"]';
const FIELDS = ':is(label, input:not([type="hidden"]), select, [data-date-field], button[type="submit"])';
/** What stands over the list: the buttons, the figures and the filters. */
const OVER_THE_LIST = `main h1, ${BUTTON}, [data-testid="leave-credit-add"], [data-figure], [data-testid="credit-summary-whose"], ${FORM} ${FIELDS}`;
/** Everything of the page that is there whatever the list holds. The rows, and what stands under them, are as long as the list. */
const PAGE_PARTS = `${OVER_THE_LIST}, ${LIST} thead th`;
/** The same of the panel, whose numbered pages stand at its foot. */
const PANEL_PARTS = `${PANEL} h2, ${PANEL} [data-testid="audit-history"] ${FIELDS}, ${PANEL} thead th, ${PANEL} [data-testid="numbered-pager"]`;

type Places = Record<string, string[]>;
/** Notes on every frame where each part stands, wherever the page or the panel is scrolled to: that is the reader's doing. */
const watch = (page: Page, parts: string) => page.evaluate((selector) => {
  const seen = { places: {} as Record<string, string[]>, stop: false }, names = new Map<Element, string>();
  (window as unknown as { seen: typeof seen }).seen = seen;
  const tick = () => {
    if (seen.stop) return;
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      let name = names.get(el);
      if (!name) names.set(el, (name = `${el.tagName.toLowerCase()} ${el.dataset.testid ?? el.dataset.figure ?? (el.id || el.textContent!.trim().slice(0, 24))} #${names.size + 1}`));
      // What sticks to the edge of a scrolled box stands where it is seen.
      let down = 0, across = 0;
      for (let up: HTMLElement | null = el; up && getComputedStyle(up).position !== 'sticky'; up = up.parentElement) { down += up.parentElement?.scrollTop ?? 0; across += up.parentElement?.scrollLeft ?? 0; }
      // A pressed button is drawn slightly smaller for a moment; its middle and its laid-out size do not change.
      const at = el.tagName === 'BUTTON' ? [r.x + r.width / 2, r.y + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.x, r.y, r.width, r.height];
      const now = [at[0]! + across, at[1]! + down, at[2]!, at[3]!].map(Math.round).join(' '), lines = (seen.places[name] ??= []);
      if (lines.at(-1) !== now) lines.push(now);
    }
    requestAnimationFrame(tick);
  };
  tick();
}, parts);
const seen = (page: Page): Promise<Places> => page.evaluate(() => {
  const w = (window as unknown as { seen: { places: Record<string, string[]>; stop: boolean } }).seen;
  w.stop = true;
  return w.places;
});
const settled = async (page: Page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
};
/** How far things are too wide for the screen, and what of the table is off it. */
const fits = (page: Page, table: string) => page.evaluate((selector) => {
  const doc = document.documentElement, main = document.querySelector('main')!, found = document.querySelector<HTMLElement>(selector);
  const box = found?.parentElement, body = document.querySelector('[data-drawer-body]'), wide = (el: Element | null | undefined) => (el ? Math.max(0, el.scrollWidth - el.clientWidth) : 0);
  const edge = Math.min(innerWidth, box?.getBoundingClientRect().right ?? innerWidth) + 1;
  const columns = [...(found?.querySelectorAll('thead th') ?? [])].filter((th) => { const r = th.getBoundingClientRect(); return r.width > 1 && r.right <= edge; }).length;
  const words = document.createRange(), broken: string[] = [], walk = document.createTreeWalker(found ?? main, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) for (const date of node.textContent!.matchAll(/\d{2}-[A-Z][a-z]{2}-\d{4}/g)) {
    words.setStart(node, date.index); words.setEnd(node, date.index + date[0].length);
    if (new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size > 1) broken.push(date[0]);
  }
  return { page: Math.max(0, doc.scrollWidth - innerWidth), main: wide(main), panel: wide(body), table: wide(box), columns, broken: [...new Set(broken)] };
}, table);
/** Each figure as it is drawn: on how many lines, and how much of its card's width is left beside it. */
const figuresDrawn = (page: Page) => page.locator('[data-figure]').evaluateAll((cards) => cards.map((card) => {
  const dd = card.querySelector('dd')!, words = document.createRange();
  words.selectNodeContents(dd);
  let lines = 0, foot = -Infinity;
  for (const r of [...words.getClientRects()].filter((r) => r.width > 0).sort((x, y) => x.top - y.top)) { if (r.top >= foot - 2) lines += 1; foot = Math.max(foot, r.bottom); }
  return { figure: (card as HTMLElement).dataset.figure, says: dd.textContent!, lines, left: Math.floor(dd.getBoundingClientRect().right - words.getBoundingClientRect().right + 0.5) };
}));

it('the figures first, the history in a panel, and nothing moves', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-939767d3-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const h = await mixedHistory(b), w = historyWriter(b, h.types.replacement), today = todayInKualaLumpur();
  // Enough for three pages of the list, with the long names a Malaysian company has, and with every status.
  const NAMES = ['Muhammad Hafizuddin Kamaruddin bin Abdul Rahman', 'Tan Mei Ling', 'Letchumanan a/l Subramaniam', 'Siti Aminah binti Yusof', 'Lim Wei Jie', 'Priya Devi a/p Ramachandran', 'Chong Kar Yan', 'Nurul Izzah'];
  const LONG = await historyPerson(b, b.companyId, `${NAMES[0]} (Regional Stores)`, 'FICTIONAL00012MY');
  for (let i = 0; i < 24; i++) {
    const who = i === 0 ? LONG : await historyPerson(b, b.companyId, `${NAMES[i % NAMES.length]}${i < NAMES.length ? '' : ` ${1 + Math.floor(i / NAMES.length)}`}`, `RC-01${String(i).padStart(2, '0')}`);
    for (let n = 0; n < 5; n++) {
      const worked = addDays(today, -20 - 9 * n - i), on = addDays(worked, 2), away = addDays(worked, 10), kind = (['rest_day', 'holiday', 'off_day', 'workday', 'rest_day'] as const)[n]!;
      const credit = { on, days: 1, actor: h.hrUser }, base = { worked, expires: addDays(worked, 90 + i), kind, credit };
      if (n === 0) await w.lot(who, { ...base, source: 'hr_manual_grant', note: 'Stock take at the Fictional Distribution Centre' });
      if (n === 1) {
        await w.lot(who, { ...base, source: 'employee_request', taken: 0.5, claimReason: 'Launch day' });
        await w.line(who, { on: away, days: -0.5, requestId: await w.leave(who, away, 'Family matter'), actor: h.hrUser });
      }
      if (n === 2) await w.lot(who, { ...base, source: 'hr_manual_grant', note: 'Event duty', state: 'reversed', reversed: { on: addDays(on, 1), days: -1, actor: h.hrUser, why: 'Entered twice' } });
      if (n === 3) await w.lot(who, { ...base, expires: addDays(worked, 21), source: 'hr_manual_grant', note: 'Audit support', state: 'lapsed', settled: { on: addDays(worked, 22), days: -1, actor: 'system' } });
      if (n === 4) await w.lot(who, { ...base, expires: addDays(worked, 21), source: 'hr_manual_grant', note: 'System move', state: 'converted_to_pay', settled: { on: addDays(worked, 22), days: -1, actor: 'system' } });
    }
  }
  const signedIn = await historyPerson(b, b.companyId, 'Hana Personnel', 'RC-0002');
  await owner.db.update(s.appUser).set({ personId: signedIn.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  const origin = 'http://127.0.0.1:3190';
  preview = new OwnedVisualPreview(origin, join(evidence, '939767d3-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '939767d3-checks.json'), JSON.stringify(checks, null, 1));
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `939767d3-${name}.png`) });
  const open = async (locale: Locale, size: Size, theme: 'light' | 'dark' = 'light', address = ADDRESS) => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    await context.addInitScript((wanted) => { try { localStorage.setItem('theme', wanted); } catch { /* blank page */ } }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', (error) => errors.push(`${locale} ${size}: ${error.message}`));
    expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // A hidden copy can stand beside the list for a moment while the page streams in: wait for the one that is seen, then for exactly one.
    await page.locator(LIST).filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => page.locator(LIST).count(), { timeout: 30_000, message: `${locale} ${size}: one list` }).toBe(1);
    // Drawn by the server, a button or a box does nothing until React has taken it over: a press or a typed word would be lost.
    await page.waitForFunction(() => [...document.querySelectorAll('main button, main input:not([type="hidden"]), main select')]
      .every((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber'))));
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark')), `${locale} ${size}`).toBe(theme === 'dark');
    expect(await page.locator('main').innerText(), `${locale} ${size}`).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveCredit\.|leaveCreditRegister\.|\[\[/);
    return page;
  };
  /** A language whose letters this machine cannot draw is recorded, not judged. In a window below 1280 the list slides inside its own
   *  box, as it always did; the page around it never does, and the panel has cards there. */
  const judged = (locale: Locale, name: string, found: Awaited<ReturnType<typeof fits>>, columns: number, size: Size) => {
    checks[`${name}: fits`] = found;
    save();
    if (!canDraw(locale)) return;
    const slides = !isWide(size) && columns === 10;
    expect.soft({ ...found, ...(slides ? { table: 0 } : {}), columns: isWide(size) ? found.columns : 0 }, name).toEqual({ page: 0, main: 0, panel: 0, table: 0, columns: isWide(size) ? columns : 0, broken: [] });
  };
  const still = async (page: Page, name: string, parts: string, atLeast: number, act: () => Promise<unknown>) => {
    await settled(page);
    await watch(page, parts);
    await act();
    await settled(page);
    await page.waitForTimeout(150);
    const places = await seen(page), moved = Object.entries(places).filter(([, lines]) => lines.length !== 1);
    checks[`${name}: moved`] = { of: Object.keys(places).length, moved };
    save();
    expect.soft(Object.keys(places).length, `${name}: watched`).toBeGreaterThanOrEqual(atLeast);
    // Boxes drawn in place of letters are wider and break a figure over two lines: recorded above, not judged, as in `judged`.
    if (!canDraw(name.slice(0, 2))) return;
    expect.soft(moved, `${name}: nothing moves`).toEqual([]);
  };
  const choose = async (page: Page, root: string, typed: string, name: string) => {
    await page.locator(`${root} [role="combobox"]`).fill(typed);
    await page.locator(`${root} [role="option"]`).filter({ hasText: name }).first().click();
  };
  const answered = (page: Page) => page.locator('[data-testid="audit-history"] [aria-busy="false"]').first().waitFor();
  const openPanel = async (page: Page) => {
    await page.locator(BUTTON).click();
    await page.locator(`${PANEL} [data-testid="numbered-pager"]`).waitFor();
    await settled(page);
  };

  /** What HR does, on one size of screen in one language, with a picture of every state. */
  const journey = async (locale: Locale, size: Size) => {
    const name = `${locale}-${size}`, words = WORDS[locale].admin.leaveCredit, page = await open(locale, size);
    judged(locale, `${name} page`, await fits(page, LIST), 10, size);
    await shot(page, `${name}-1-main`);

    // Filters of the list: one employee, none again, a page further, dates the wrong way round.
    const who = size === 'narrow' ? LONG : h.aina, headings = isWide(size) ? 10 : 0;
    await still(page, `${name}: an employee applied`, PAGE_PARTS, 17 + headings, async () => {
      await choose(page, FORM, who.code, who.name);
      await page.locator(`${FORM} button[type="submit"]`).click();
      await page.waitForURL((url) => url.searchParams.get('employee') === who.employmentId);
      await page.locator('[data-testid="credit-summary-whose"]').filter({ hasText: who.name }).waitFor();
    });
    await page.locator('main').evaluate((main) => main.scrollTo({ top: 0 }));
    await shot(page, `${name}-2-filtered`);
    checks[`${name}: figures of ${who.name}`] = await page.locator('[data-figure]').evaluateAll((all) => all.map((el) => [(el as HTMLElement).dataset.figure, el.querySelector('dd')!.textContent]));
    await still(page, `${name}: cleared`, PAGE_PARTS, 17 + headings, async () => {
      await page.locator(`${FORM} button[type="submit"] + button`).click();
      await page.waitForURL((url) => url.search === '');
      await page.locator('[data-testid="credit-summary-whose"]').filter({ hasText: who.name }).waitFor({ state: 'detached' });
    });
    await still(page, `${name}: dates the wrong way round`, PAGE_PARTS, 17 + headings, async () => {
      await page.locator('#credit-filter-from').fill('2026-05-01');
      await page.locator('#credit-filter-to').fill('2026-04-30');
      await page.locator('#credit-filter-dates').filter({ hasText: WORDS[locale].admin.leaveCreditRegister.datesReversed }).waitFor();
      await page.locator(`${FORM} button[type="submit"]`).click();
      await page.locator(`${FORM} button[type="submit"] + button`).click();
      await page.locator('#credit-filter-dates:empty').waitFor({ state: 'attached' });
    });
    const second = page.locator('main [data-testid="numbered-pager"]').getByRole('link', { name: WORDS[locale].components.pagedSearch.next, exact: true });
    await second.scrollIntoViewIfNeeded();
    const where = await page.locator('main').evaluate((main) => main.scrollTop);
    await still(page, `${name}: page 2`, PAGE_PARTS, 17 + headings, async () => {
      await second.click();
      await page.waitForURL((url) => url.searchParams.get('page') === '2');
      await page.locator('main [data-testid="numbered-pager"] [aria-current="page"]').filter({ hasText: /^2$/ }).waitFor();
    });
    const reading = await page.locator('main').evaluate((main) => ({ now: main.scrollTop, most: main.scrollHeight - main.clientHeight }));
    expect.soft(Math.abs(reading.now - Math.min(where, reading.most)), `${name}: turning the page does not scroll`).toBeLessThanOrEqual(2);

    // Audit History over the page as it stands: the whole page under it holds still, and its address stays.
    const address = page.url();
    await page.locator('main').evaluate((main) => main.scrollTo({ top: 0 }));
    await still(page, `${name}: the panel opens and closes`, 'main :is(h1, button, a, dl > div, tr, label, select)', 60, async () => {
      await openPanel(page);
      await page.keyboard.press('Escape');
      await page.locator(PANEL).waitFor({ state: 'detached' });
    });
    expect.soft(await page.locator(BUTTON).evaluate((el) => el === document.activeElement), `${name}: the keyboard is back on the button`).toBe(true);
    await page.keyboard.press('Enter');
    await page.locator(`${PANEL} [data-testid="numbered-pager"]`).waitFor();
    await settled(page);
    const { x, width } = (await page.locator(PANEL).boundingBox())!;
    checks[`${name}: the panel`] = { x, width };
    if (isWide(size)) expect.soft([Math.round(x + width), width < SIZES[size].width], `${name}: at the right, over a part of the page`).toEqual([SIZES[size].width, true]);
    else expect.soft([x, width].map(Math.round), `${name}: the panel fills the screen`).toEqual([0, SIZES[size].width]);
    judged(locale, `${name} panel`, await fits(page, `${PANEL} table`), 11, size);
    await shot(page, `${name}-3-panel`);

    const panel = page.locator(PANEL), movement = panel.locator('select'), lines = isWide(size) ? 11 : 0;
    await still(page, `${name}: a filter in the panel`, PANEL_PARTS, 9 + lines, async () => {
      await choose(page, PANEL, h.aina.code, h.aina.name);
      await answered(page);
      await movement.selectOption('used');
      await answered(page);
    });
    await panel.locator('tbody tr').nth(1).waitFor();
    expect.soft(await panel.locator('tbody tr').count(), `${name}: her three days of leave`).toBe(3);
    judged(locale, `${name} panel filtered`, await fits(page, `${PANEL} table`), 11, size);
    await shot(page, `${name}-4-panel-filter`);
    if (!isWide(size)) {
      // One movement as a card, from its name to who wrote it, clear of the page numbers at the foot.
      await panel.locator('tbody tr').first().evaluate((card) => card.scrollIntoView({ block: 'start' }));
      await panel.locator('tbody tr').first().screenshot({ path: join(evidence, `939767d3-${name}-7-panel-card.png`) });
      await panel.locator('[data-drawer-body]').evaluate((body) => body.scrollTo({ top: 0 }));
    }
    await still(page, `${name}: nothing found`, `${PANEL} h2, ${PANEL} [data-testid="audit-history"] ${FIELDS}, ${PANEL} [data-testid="numbered-pager"]`, 9, async () => {
      await panel.locator('input[type="date"]').last().fill('2020-01-02');
      await page.locator('[data-testid="audit-history-empty"]').waitFor();
    });
    await shot(page, `${name}-5-panel-empty`);
    // The server cannot be reached.
    await page.route(`**${ADDRESS}**`, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await still(page, `${name}: not loaded`, `${PANEL} h2, ${PANEL} [data-testid="audit-history"] ${FIELDS}`, 9, async () => {
      await movement.selectOption('reversed');
      await page.locator('[data-testid="audit-history-failed"]').waitFor();
    });
    await shot(page, `${name}-6-panel-error`);
    await page.unroute(`**${ADDRESS}**`);
    await panel.getByRole('button', { name: WORDS[locale].components.pagedSearch.retry, exact: true }).click();
    await page.locator('[data-testid="audit-history-empty"]').waitFor();
    await panel.getByRole('button', { name: words.filterClear, exact: true }).click();
    await panel.locator('tbody tr').nth(20).waitFor();
    await still(page, `${name}: page 2 of the panel`, PANEL_PARTS, 9 + lines, async () => {
      await panel.locator('[data-testid="numbered-pager"]').getByRole('button', { name: WORDS[locale].components.pagedSearch.next, exact: true }).click();
      await panel.locator('[data-testid="numbered-pager"] [aria-current="page"]').filter({ hasText: /^2$/ }).waitFor();
      await answered(page);
    });
    expect.soft(page.url(), `${name}: no filter of the panel is in the address`).toBe(address);
    await page.context().close();
  };
  for (const size of Object.keys(SIZES) as Size[]) await journey('en', size);
  for (const size of ['laptop', 'tablet', 'phone', 'small'] as const) await journey('ta', size);

  // The other languages, and dark: the page and the panel fit.
  for (const locale of locales) for (const size of ['narrow', 'tablet', 'phone'] as const) {
    if (locale === 'en' || (locale === 'ta' && size !== 'narrow')) continue;
    const page = await open(locale as Locale, size);
    judged(locale as Locale, `${locale}-${size} page`, await fits(page, LIST), 10, size);
    if (size !== 'tablet') await shot(page, `${locale}-${size}-1-main`);
    await openPanel(page);
    judged(locale as Locale, `${locale}-${size} panel`, await fits(page, `${PANEL} table`), 11, size);
    if (size !== 'tablet') await shot(page, `${locale}-${size}-3-panel`);
    await page.context().close();
  }
  for (const size of ['laptop', 'phone'] as const) {
    const page = await open('en', size, 'dark');
    judged('en', `dark-${size} page`, await fits(page, LIST), 10, size);
    await shot(page, `dark-${size}-1-main`);
    await openPanel(page);
    judged('en', `dark-${size} panel`, await fits(page, `${PANEL} table`), 11, size);
    await shot(page, `dark-${size}-3-panel`);
    await page.context().close();
  }

  // Totals of five figures, up to 99999.50 days. Written last: everything above counts the lines of the history.
  const many = await historyPerson(b, b.companyId, 'Fictional Total', 'RC-0900');
  for (const [i, state] of (['active', 'taken', 'lapsed', 'converted_to_pay'] as const).entries()) for (let n = 0; n < 10; n++)
    await w.lot(many, { worked: addDays(today, -400 - 10 * i - n), expires: addDays(today, 200), source: 'hr_manual_grant', kind: 'rest_day', note: 'Fictional total', days: 9999.95, taken: state === 'taken' ? 9999.95 : 0, state });
  const LONGEST = [...locales.map((locale) => [locale as Locale, 'small'] as const), ['ta', 'tablet'], ['ta', 'narrow'], ['en', 'narrow']] as const;
  for (const [locale, size] of LONGEST) {
    const name = `${locale}-${size}`, page = await open(locale, size, 'light', `${ADDRESS}?employee=${many.employmentId}`);
    const whole = async (what: string, days: RegExp, expiry: RegExp | string) => {
      const drawn = await figuresDrawn(page);
      checks[`${name}: ${what}`] = drawn;
      save();
      expect(drawn.map((figure) => figure.figure), `${name}: ${what}`).toEqual(['available', 'used', 'expired', 'paidOut', 'nextExpiry']);
      for (const figure of drawn) expect.soft(figure.says, `${name}: ${what}, ${figure.figure}`).toMatch(figure.figure === 'nextExpiry' ? expiry : days);
      if (!canDraw(locale)) return;
      expect.soft(drawn.filter((figure) => figure.lines !== 1 || figure.left < 0), `${name}: ${what}, each on one line and whole`).toEqual([]);
    };
    await whole('a total of five figures', /^99999\.50 \S+$/, formatDmy(addDays(today, 200)));
    await shot(page, `${name}-8-long-total`);
    await still(page, `${name}: a long total becomes a short one`, OVER_THE_LIST, 17, async () => {
      await choose(page, FORM, h.aina.code, h.aina.name);
      await page.locator(`${FORM} button[type="submit"]`).click();
      await page.waitForURL((url) => url.searchParams.get('employee') === h.aina.employmentId);
      await page.locator('[data-testid="credit-summary-whose"]').filter({ hasText: h.aina.name }).waitFor();
    });
    await whole('a short total', /^\d\.\d\d \S+$/, /^(\d\d-\S{3}-\d{4}|—)$/);
    await page.context().close();
  }
  checks['languages with a font here'] = locales.filter(canDraw);
  save();
  expect(locales.filter(canDraw)).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  expect(errors).toEqual([]);
}, 900_000);
