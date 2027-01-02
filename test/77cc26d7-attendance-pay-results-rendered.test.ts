/**
 * Board 77cc26d7 — ATTENDANCE PAYROLL RESULTS RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional people), at 1280, 768 and 375 pixels. Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · While the page loads nothing that is already drawn moves (the browser's own layout-shift records), and neither the page nor its
 *    frame slides sideways: a table scrolls inside its own box. Also in all six languages on a phone.
 *  · Applying a filter leaves every filter field where it was, and keeps what was chosen in the address.
 *  · An employee opens to dates, a date to its panel; nothing behind the panel moves, Escape closes it, and Back keeps the filters.
 *  · A manager is turned away and sees no name.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { ATTENDANCE_PAY_PATH as PATH } from '../app/attendance/payroll-results/filters';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { closeAll, createAppUser, migrateTestDb, owner } from './harness';
import { approvedLeave, clocked, daysItem, deductionBase, group, may, minutesItem, present, savedSetting, secondCompany, worker } from './helpers/attendance-deduction-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '77cc26d7 rendered cleanup failed');
}, 30_000);

const SIZES = { desktop: { width: 1280, height: 800 }, tablet: { width: 768, height: 1024 }, phone: { width: 375, height: 812 }, laptop: { width: 1024, height: 768 }, wide: { width: 1440, height: 900 } } as const;
type Size = keyof typeof SIZES;
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
/** How far the page or its frame slides sideways. */
const sideways = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement;
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth) };
});
/** Where everything on the page stands, from the top of the scrolled page: the fields, the buttons, the headings and the cells of the table. */
const places = (page: Page, of: string) => page.evaluate((selector) => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY;
  return [...main.querySelectorAll<HTMLElement>(selector)].map((el) => { const r = el.getBoundingClientRect(); return [el.getAttribute('name') ?? el.textContent!.trim().slice(0, 40), r.x, r.y + scrolled, r.width, r.height] as const; });
}, of);
const FILTER = 'form[method="GET" i] :is(input, select, button)', EVERYTHING = 'h1, h2, th, td, table, a, button';
/** The filters whose words do not fit, by how much room the browser itself gives the same field when it may be as wide as it likes. Of the
 * payroll month every choice has to fit, and not only the one that is chosen: it is what HR looks at before closing. */
const cut = (page: Page, only?: string) => page.evaluate((wanted) => [...document.querySelectorAll<HTMLSelectElement | HTMLInputElement>('form[data-pay-filters] :is(select, input)')].flatMap((el) => {
  if (wanted && el.name !== wanted) return [];
  let needs: number, has: number;
  if (el.type === 'search') {
    const style = getComputedStyle(el), words = document.createElement('span');
    Object.assign(words.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', font: style.font, letterSpacing: style.letterSpacing });
    words.textContent = el.value || (el as HTMLInputElement).placeholder;
    document.body.append(words);
    needs = words.getBoundingClientRect().width;
    words.remove();
    has = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  } else {
    const copy = el.cloneNode(true) as HTMLSelectElement | HTMLInputElement;
    if (el instanceof HTMLSelectElement && el.name !== 'month') for (const [at, one] of [...(copy as HTMLSelectElement).options].entries()) if (at !== el.selectedIndex) one.remove();
    Object.assign(copy.style, { position: 'absolute', visibility: 'hidden', width: 'max-content', maxWidth: 'none' });
    el.parentElement!.append(copy);
    needs = copy.getBoundingClientRect().width;
    copy.remove();
    has = el.getBoundingClientRect().width;
  }
  return needs > has + 0.5 ? [`${el.name} needs ${Math.round(needs)} and has ${Math.round(has)}`] : [];
}), only);
/** The space above the four numbers, from the last filter, and below them, to the line of the list. */
const room = (page: Page) => page.evaluate(() => {
  const box = document.querySelector('[data-close-counts]')!, cards = box.querySelector('nav')!.getBoundingClientRect();
  const filters = Math.max(...[...document.querySelectorAll('form[data-pay-filters] :is(select, input, button)')].map((el) => el.getBoundingClientRect().bottom));
  return { above: Math.round(cards.top - filters), below: Math.round(box.nextElementSibling!.getBoundingClientRect().top - cards.bottom) };
});
/** What the browser itself recorded as moved, inside the page's own part. */
const shifts = (page: Page) => page.evaluate(() => (window as unknown as { __moved: string[] }).__moved);

it('loads, filters and opens a date without moving anything, at three widths and in six languages', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-77cc26d7-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  const f = await deductionBase(), other = await secondCompany(f, 'Contoh Foods Manufacturing Sdn Bhd'), ruleId = await group(f, 'Fictional store group');
  await owner.db.update(s.company).set({ legalName: 'Contoh Retail Sdn Bhd' }).where(eq(s.company.id, f.b.companyId));
  await savedSetting(f, { ruleId, from: may(1), minutes: await minutesItem(f), absent: await daysItem(f) });
  const aina = await worker(f, { ruleId, name: 'Nurul Aina binti Contoh' }), long = await worker(f, { ruleId, name: 'Muhammad Hafizuddin bin Abdul Rahman Contoh' });
  // Nobody deducts anything in this group: a day late, a day absent and a day with both late and early minutes are shown, and say so.
  const plain = await worker(f, { ruleId: await group(f, 'Fictional group without deductions'), name: 'Siti Contoh' });
  await clocked(f, plain.employmentId, may(5), '09:20', '18:00');
  await clocked(f, plain.employmentId, may(7), '09:10', '17:30');
  await present(f, plain.employmentId, { except: [may(5), may(6), may(7)] });
  const foods = await worker(f, { ruleId, name: 'Letchumanan Contoh a/l Subramaniam', companyId: other.companyId, departmentId: other.departmentId });
  await clocked(f, aina.employmentId, may(4), '09:10', '17:45');
  await clocked(f, aina.employmentId, may(5), '09:20', '18:00');
  await present(f, aina.employmentId, { except: [may(4), may(5), may(6)] });
  // Two approved leaves on one day that do not agree on how much of it they cover: a reason in the list, in full.
  await clocked(f, long.employmentId, may(11), '09:45', '18:00');
  await approvedLeave(f, long.employmentId, { from: may(11), type: 'half_day_am' });
  await approvedLeave(f, long.employmentId, { from: may(11), type: 'hourly', fromTime: '09:00', toTime: '10:00', hours: '1' });
  await present(f, long.employmentId, { except: [may(11)] });
  await present(f, foods.employmentId);
  const hr = await createAppUser(f.b.tenantId, null, 'hr_admin'), manager = await createAppUser(f.b.tenantId, foods.personId, 'manager');
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, f.b.tenantId));

  const origin = 'http://127.0.0.1:3191';
  preview = new OwnedVisualPreview(origin, join(evidence, '77cc26d7-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const check = (name: string, value: unknown, expected: unknown) => {
    checks[name] = value;
    writeFileSync(join(evidence, '77cc26d7-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
    expect(value, name).toEqual(expected);
  };
  const as = async (userId: string, size: Size, locale = 'en') => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript(() => {
      localStorage.setItem('theme', 'light');
      const moved: string[] = ((window as unknown as { __moved: string[] }).__moved = []);
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as { value: number; sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[] }[]) for (const one of entry.sources) {
          const el = one.node instanceof Element ? one.node : one.node?.parentElement;
          if (el?.closest('main') && one.previousRect.width > 0 && one.currentRect.width > 0) moved.push(`${el.tagName} ${(el.textContent ?? '').trim().slice(0, 40)} from ${Math.round(one.previousRect.x)},${Math.round(one.previousRect.y)} to ${Math.round(one.currentRect.x)},${Math.round(one.currentRect.y)}`);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    return page;
  };
  const settled = async (page: Page, marker: string) => {
    // While a page streams in, its parts stand beside the frame of the page before they take their place.
    await page.waitForFunction((selector) => { const found = document.querySelectorAll<HTMLElement>(selector); return found.length === 1 && found[0]!.offsetParent !== null; }, marker);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    // The four numbers below the filters come after the list; whatever moves for them is measured with the rest.
    if (marker === '[data-pay-table]') await page.locator('[data-close-counts="shown"]').waitFor();
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|payResults\.|closing\.|\[\[/);
  };
  const open = async (page: Page, query: string) => {
    expect((await page.goto(`${origin}${PATH}?${query}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await settled(page, '[data-pay-table]');
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `77cc26d7-${name}.png`) });
  const NOTHING = { page: 0, main: 0 };

  // The first visit compiles the page, so its own timing says nothing; each later one is a fresh load.
  { const page = await as(hr, 'desktop'); await open(page, 'month=2026-05'); await page.context().close(); }

  // The filters can be read, and the numbers have the same space above as below.
  for (const size of ['laptop', 'desktop', 'wide'] as const) {
    const page = await as(hr, size);
    await open(page, 'month=2026-05');
    await shot(page, `${size}-0-filters`);
    check(`${size}: moved while the list loaded at first`, await shifts(page), []);
    check(`${size}: filters that are cut`, await cut(page), []);
    const space = await room(page);
    check(`${size}: the space around the numbers`, space, { above: space.below, below: space.below });
    expect(space.below).toBeGreaterThanOrEqual(12);
    await page.context().close();
  }

  for (const size of ['desktop', 'tablet', 'phone'] as const) {
    const page = await as(hr, size);
    await open(page, 'month=2026-05');
    await shot(page, `${size}-1-list`);
    check(`${size}: the list slides sideways`, await sideways(page), NOTHING);
    check(`${size}: moved while the list loaded`, await shifts(page), []);
    const words = await page.locator('main').innerText();
    for (const name of ['Nurul Aina binti Contoh', 'Muhammad Hafizuddin bin Abdul Rahman Contoh', 'Letchumanan Contoh a/l Subramaniam', 'Late In: 30 minutes', '45 minutes deducted', '1 day deducted', 'does not say how much of the day it covers']) expect(words).toContain(name);

    // A filter: chosen, applied, and every field stands where it stood.
    const before = await places(page, FILTER);
    expect(before.length).toBeGreaterThanOrEqual(8);
    await page.getByLabel('Employee', { exact: true }).fill('Aina');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => new URL(page.url()).searchParams.get('q')).toBe('Aina');
    await settled(page, '[data-pay-table]');
    await soon(() => page.locator('[data-pay-row]').count()).toBe(1);
    check(`${size}: the filter moved`, await places(page, FILTER), before);
    check(`${size}: moved while the filtered list loaded`, await shifts(page), []);

    // One employee, then one date.
    await page.getByRole('link', { name: 'Nurul Aina binti Contoh' }).click();
    await settled(page, 'table[data-pay-dates]');
    await shot(page, `${size}-2-dates`);
    check(`${size}: the dates slide sideways`, await sideways(page), NOTHING);
    await page.evaluate(() => { (window as unknown as { __moved: string[] }).__moved.length = 0; });
    const date = page.getByRole('button', { name: '04-May-2026' });
    await date.scrollIntoViewIfNeeded();
    const still = await places(page, EVERYTHING);
    await date.click();
    const panel = page.getByRole('dialog');
    await panel.waitFor();
    await page.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished.catch(() => undefined))));
    await shot(page, `${size}-3-date`);
    const said = await panel.innerText();
    for (const text of ['09:10 to 17:45', 'Late In and Early Out', 'Fictional Late and Early Out', '10 minutes late: clocked in at 09:10, the shift starts at 09:00', '15 minutes early: clocked out at 17:45, the shift ends at 18:00']) expect(said).toContain(text);
    check(`${size}: the panel is in the window`, await panel.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5; }), true);
    check(`${size}: the open panel moved the page`, await places(page, EVERYTHING), still);
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    check(`${size}: the closed panel moved the page`, await places(page, EVERYTHING), still);
    check(`${size}: moved by the panel`, await shifts(page), []);
    expect(await date.evaluate((el) => el === document.activeElement), 'the keyboard is back on the date').toBe(true);
    // Back to the list, with the same filters.
    await page.getByRole('link', { name: 'Back to Attendance Payroll Results' }).click();
    await settled(page, '[data-pay-table]');
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ month: '2026-05', q: 'Aina' });
    await page.context().close();
  }

  // What is recorded and not deducted stands in the panel as it stands in the list.
  for (const size of ['desktop', 'phone'] as const) {
    const page = await as(hr, size);
    expect((await page.goto(`${origin}${PATH}/${plain.employmentId}?month=2026-05`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await settled(page, 'table[data-pay-dates]');
    for (const [name, label, text] of [['absent', '06-May-2026', /Absent\s+1 day\s+Not deducted/], ['late', '05-May-2026', /Late In and Early Out\s+Late In: 20 minutes\s+Not deducted/], ['both', '07-May-2026', /Late In and Early Out\s+Late In: 10 minutes\s+Early Out: 30 minutes\s+Not deducted/]] as const) {
      await page.getByRole('button', { name: label }).click();
      const panel = page.getByRole('dialog');
      await panel.waitFor();
      await page.evaluate(() => Promise.all(document.getAnimations().map((one) => one.finished.catch(() => undefined))));
      await shot(page, `${size}-4-${name}-not-deducted`);
      expect(await panel.innerText()).toMatch(text);
      expect(await panel.innerText()).not.toContain('There is no result for Payroll on this date.');
      await page.keyboard.press('Escape');
      await panel.waitFor({ state: 'detached' });
    }
    await page.context().close();
  }

  // The numbers come last and move nothing, in every language: a status with a long name keeps its room from the start.
  for (const locale of locales) for (const size of ['phone', 'tablet', 'desktop'] as const) {
    const page = await as(hr, size, locale);
    await open(page, 'month=2026-05');
    await shot(page, `${size}-${locale}`);
    check(`${locale} ${size} slides sideways`, await sideways(page), NOTHING);
    check(`${locale} ${size}: moved while the list loaded`, await shifts(page), []);
    if (size === 'desktop') check(`${locale}: a payroll period that is cut`, await cut(page, 'month'), []);
    await page.context().close();
  }

  const page = await as(manager, 'desktop');
  await page.goto(`${origin}${PATH}?month=2026-05`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await soon(() => new URL(page.url()).pathname).not.toBe(PATH);
  expect(await page.locator('body').innerText()).not.toContain('Nurul Aina binti Contoh');
  await page.context().close();
  expect(errors).toEqual([]);
  await preview.stop();
}, 1_100_000);
