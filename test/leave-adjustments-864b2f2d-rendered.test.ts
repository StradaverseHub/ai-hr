/**
 * Board 864b2f2d: Leave Adjustments RENDERED in a real browser against the real pages (Turbopack preview, test database,
 * fictional company). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 * MEASURED HERE, NOT JUDGED:
 *  - the details drawer is two thirds of a desktop window and all of a tablet's or a phone's, and the list behind it does not
 *    move by half a pixel, sideways or up, in every theme, light and dark;
 *  - the filters and all four steps of Add Adjustment hold still: every box, button and heading is where it was before HR
 *    typed, ticked, was refused, searched or turned a page, at desktop and phone width, in every frame drawn on the way;
 *  - Escape closes the drawer and gives the focus back to the button that opened it, and the place in the list is kept;
 *  - in all six languages every page draws, with no missing words and nothing wider than the window.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { applyLeaveAdjustmentBatch } from '../core/leave-adjustment';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { ADJUSTMENTS_HISTORY_HREF, ADJUSTMENTS_HREF, ADJUSTMENTS_NEW_HREF } from '../lib/leave-adjustment-list';
import { requestRefOf } from '../lib/leave-credit-history';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const M = en.admin.leaveAdjustments;
const L = en.admin.leave;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '864b2f2d rendered cleanup failed');
}, 30_000);

type Watch = { root: string; within: boolean; leaveOut: string };
type Rects = Record<string, [number, number, number, number]>;
type Watched = Window & { __rects: (w: Watch) => Rects; __watch?: { base: Rects; worst: Record<string, number>; on: boolean } };

/**
 * Installed in every page. `__rects` is where everything HR can see or press is, each ELEMENT under a name of its own, so a
 * list that opens over the form adds names and changes none. Measured in the window, or (`within`) from the corner of the
 * root, for a form the window may scroll. The count of selected employees is left out: its own words are what changed.
 */
function installRects() {
  const names = new WeakMap<Element, string>();
  let n = 0;
  (window as unknown as Watched).__rects = ({ root, within, leaveOut }) => {
    const out: Record<string, [number, number, number, number]> = {};
    const from = within ? document.querySelector(root)?.getBoundingClientRect() : undefined;
    for (const el of document.querySelectorAll<HTMLElement>(`${root} :is([data-testid], [data-step], input, select, textarea, button, th, legend, label, h1, h2, h3)`)) {
      const r = el.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || el.matches('[data-testid="employee-picker-count"]') || (leaveOut && el.closest(leaveOut))) continue;
      if (!names.has(el)) names.set(el, `${el.tagName.toLowerCase()} ${el.dataset.testid ?? el.getAttribute('name') ?? el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40)} #${++n}`);
      out[names.get(el)!] = [r.left - (from?.left ?? 0), r.top - (from?.top ?? 0), r.width, r.height];
    }
    return out;
  };
}
/** Two drawn frames and the end of every animation that ends. */
async function atRest(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity));
}
async function positions(page: Page, watch: Watch): Promise<Rects> {
  await atRest(page);
  return page.evaluate((w) => (window as unknown as Watched).__rects(w), watch);
}
/** What is still there and moved or changed size by more than half a pixel. */
const moved = (before: Rects, after: Rects): string[] =>
  Object.entries(before).flatMap(([key, a]) => {
    const b = after[key];
    return b && a.some((v, i) => Math.abs(v - b[i]) > 0.5) ? [`${key} ${a.map(Math.round).join(',')} -> ${b.map(Math.round).join(',')}`] : [];
  });
/** Runs one thing HR does and returns what moved: at the end, and in ANY frame drawn while it ran (a jump that comes back). */
async function movement(page: Page, act: () => Promise<unknown>, watch: Watch): Promise<string[]> {
  const before = await positions(page, watch);
  expect(Object.keys(before).length, `something to watch in ${watch.root}`).toBeGreaterThan(2);
  await page.evaluate((w) => {
    const win = window as unknown as Watched;
    const seen = (win.__watch = { base: win.__rects(w), worst: {} as Record<string, number>, on: true });
    const frame = () => {
      if (!seen.on) return;
      const now = win.__rects(w);
      for (const [key, a] of Object.entries(seen.base)) {
        const b = now[key];
        const by = b ? Math.max(...a.map((v, i) => Math.abs(v - b[i]))) : 0;
        if (by > 0.5) seen.worst[key] = Math.max(seen.worst[key] ?? 0, by);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, watch);
  await act();
  const after = await positions(page, watch);
  expect(Object.keys(before).filter((k) => k in after).length, `something stayed in ${watch.root}`).toBeGreaterThan(2);
  const during = await page.evaluate(() => {
    const seen = (window as unknown as Watched).__watch!;
    seen.on = false;
    return seen.worst;
  });
  const end = moved(before, after);
  return [...end, ...Object.entries(during).filter(([key]) => !end.some((m) => m.startsWith(`${key} `))).map(([key, by]) => `${key} by ${by.toFixed(1)} and back`)];
}

const FORM: Watch = { root: '[data-testid="adjustment-form"]', within: true, leaveOut: '' };
const STEPS: Watch = { root: '[data-testid="step-progress"]', within: true, leaveOut: '' };
const FILTERS: Watch = { root: '[data-testid="adjustment-filters"]', within: true, leaveOut: '' };
/** The page behind the drawer, in the window. */
const BEHIND: Watch = { root: 'main', within: false, leaveOut: '' };
/** Rows are the answer and may change; everything around them may not. */
const DRAWER: Watch = { root: '[role="dialog"]', within: true, leaveOut: 'tbody' };
const BALANCES: Watch = { root: '[data-testid="adjustment-balances"]', within: true, leaveOut: 'tbody' };
const PICKER: Watch = { ...FORM, leaveOut: 'ul' };

it('the list, its details and Add Adjustment, holding still on a desktop, a tablet and a phone', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-864b2f2d-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const ctx = await entitledCtx(b);
  const [second] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Services Sdn Bhd' }).returning({ id: s.company.id });
  const [secondDept] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: second.id, name: 'Fictional Services' }).returning({ id: s.department.id });
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 26; i++) {
    people.push(await hireEmployee(ctx, {
      person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `person${i}@fixture.invalid` },
      companyId: i > 21 ? second.id : b.companyId, departmentId: i > 21 ? secondDept.id : b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    }));
  }
  await owner.db.update(s.appUser).set({ personId: people[0].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [annual, study] = await owner.db.insert(s.leaveType)
    .values(['Fictional Annual Leave', 'Fictional Study Leave'].map((name, i) => ({ tenantId: b.tenantId, code: `FICT${i}`, name, paid: true })))
    .returning({ id: s.leaveType.id });
  const today = todayInKualaLumpur();
  /** So a run around midnight still finds what was made a few minutes ago. */
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  const adjust = (reason: string, days: number, leaveTypeIds: string[], employmentIds?: string[]) =>
    applyLeaveAdjustmentBatch(ctx, { leaveTypeIds, days, effectiveOn: today, reason, targetMode: employmentIds ? 'individual' : 'criteria', criteria: {}, employmentIds: employmentIds ?? [] });
  for (let i = 1; i <= 27; i++) await adjust(`Fictional correction ${i}`, i % 3 ? 1 : -0.5, [annual.id], [people[i % 26].employmentId]);
  const everyone = await adjust('Fictional goodwill day for everyone, with a reason long enough to need a second line in the list', 1, [annual.id, study.id]);
  const batchOf = async (reason: string) => (await owner.db.select().from(s.leaveAdjustmentBatch).where(eq(s.leaveAdjustmentBatch.reason, reason)))[0];
  const codes = (await owner.db.select({ id: s.employment.id, code: s.employment.employeeCode }).from(s.employment))
    .filter((e) => people.slice(1, 3).some((p) => p.employmentId === e.id)).map((e) => e.code!);
  expect(codes).toHaveLength(2);
  expect([...(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment`))][0].n, 'nobody but the 26').toBe(26);
  const target = await batchOf('Fictional correction 16');

  const checks: Record<string, number> = {};
  const movements: Record<string, string[]> = {};
  const browserErrors: string[] = [];
  const origin = 'http://127.0.0.1:3194';
  preview = new OwnedVisualPreview(origin, join(evidence, '864b2f2d-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const session = async (width: number, height: number) => {
    const context = await browser!.newContext({ viewport: { width, height } });
    const cookie = (name: string, value: string) => context.addCookies([{ name, value, url: origin }]);
    await cookie('dev_user', b.adminUserId);
    await cookie(LOCALE_COOKIE, 'en');
    await context.addInitScript(installRects);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('console', (m) => { if (m.type() === 'error') browserErrors.push(m.text().slice(0, 8000)); });
    page.on('pageerror', (e) => browserErrors.push(String(e).slice(0, 400)));
    return { context, cookie, page };
  };
  const shot = async (page: Page, name: string, fullPage = false) => {
    await atRest(page); // A drawer is photographed where it stops.
    await page.screenshot({ path: join(evidence, `864b2f2d-${name}.png`), fullPage, caret: 'initial' });
  };
  const open = async (page: Page, path: string) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    // Every island is running before anything is pressed.
    await page.waitForLoadState('networkidle');
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  /** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
  const sideways = (page: Page) => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));
  /** The first line of a step, and the bar above it, are not under the pinned title. */
  const inSight = (page: Page, line: Locator, label: string) => expect.poll(async () => {
    const seen = (el: Element) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2)); };
    return [await line.evaluate(seen), await page.locator('[data-step][data-state="current"]').evaluate(seen)];
  }, { message: label, timeout: 30_000 }).toEqual([true, true]);
  /** No control lies over another or sticks out of `root`, at the window's own width and at the others. */
  const apart = async (page: Page, root: string, label: string, widths: readonly number[] = []) => {
    const own = page.viewportSize()!;
    for (const width of [own.width, ...widths]) {
      await page.setViewportSize({ ...own, width });
      await atRest(page);
      expect(await page.evaluate((selector) => {
        const box = document.querySelector(selector)!;
        const whole = box.getBoundingClientRect();
        // Not the lists that scroll, nor what is drawn inside another control on purpose.
        const controls = [...box.querySelectorAll<HTMLElement>('button, select, input, textarea, a, [data-date-field]')].filter((el) => {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return !el.closest('ul, table') && !el.parentElement!.closest('[data-date-field]') && r.width > 1 && r.height > 1 && el.checkVisibility()
            && style.opacity !== '0' && style.position !== 'absolute';
        });
        const name = (el: HTMLElement) => `${el.tagName.toLowerCase()} ${el.getAttribute('aria-label') ?? el.getAttribute('name') ?? (el.textContent ?? '').trim().slice(0, 30)}`;
        const wrong = controls.length ? [] : ['nothing to look at'];
        controls.forEach((a, i) => {
          const r = a.getBoundingClientRect();
          if (r.left < whole.left - 0.5 || r.right > whole.right + 0.5) wrong.push(`${name(a)} sticks out`);
          for (const c of controls.slice(i + 1)) {
            const q = c.getBoundingClientRect();
            if (!a.contains(c) && !c.contains(a) && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0.5 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0.5) {
              wrong.push(`${name(a)} lies over ${name(c)}`);
            }
          }
        });
        return wrong;
      }, root), `${label} at ${width} px`).toEqual([]);
    }
    await page.setViewportSize(own);
    await atRest(page);
  };
  const viewButton = (page: Page, id: string) => page.locator(`tr[data-adjustment="${id}"] button`).first();
  const drawerOf = (page: Page) => page.getByRole('dialog');
  const centre = (el: Locator) => el.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'center' }));
  const loaded = (page: Page) => drawerOf(page).getByTestId('adjustment-balances').locator('tbody tr').first().getByText('Fictional Person').waitFor();
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');

  // ── The details, over the list, at three widths ──────────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1180], ['phone', 390, 844]] as const) {
    const { context, page } = await session(width, height);
    await open(page, ADJUSTMENTS_HREF);
    expect(await page.locator('tr[data-adjustment]').count(), 'a full page').toBe(25);
    await shot(page, `01-list-${device}`, true);
    expect(await sideways(page), `${device}: nothing wider than the window`).toBeLessThanOrEqual(0);
    await apart(page, FILTERS.root, 'the filters', device === 'desktop' ? [1280, 1100, 1024, 700, 360] : []);
    const button = viewButton(page, target.id);
    await centre(button);
    const list = await positions(page, BEHIND);
    movements[`${device}: open the details`] = await movement(page, async () => {
      await button.focus();
      await page.keyboard.press('Enter');
      await loaded(page);
    }, BEHIND);
    const panel = (await drawerOf(page).boundingBox())!;
    expect([panel.x, panel.y, panel.width, panel.height].map(Math.round), `${device}: the drawer`).toEqual(width >= 1024 ? [width / 3, 0, (width * 2) / 3, height] : [0, 0, width, height]);
    expect(new URL(page.url()).searchParams.get('details')).toBe(target.id);
    await shot(page, `02-details-${device}`);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), 'the keyboard stays in the drawer').toBe(true);
    }
    movements[`${device}: close the details`] = await movement(page, async () => {
      await page.keyboard.press('Escape');
      await drawerOf(page).waitFor({ state: 'detached' });
    }, BEHIND);
    expect(moved(list, await positions(page, BEHIND)), `${device}: the place in the list`).toEqual([]);
    expect(await focused(page), `${device}: the focus`).toBe(M.list.viewDetailsOf.replace('{reference}', requestRefOf(target.id)));
    expect(new URL(page.url()).search).toBe('');

    // Everyone, two leave types: a page of balances, its search and its pages.
    const all = viewButton(page, everyone.batchId);
    await centre(all);
    await all.click();
    await loaded(page);
    await shot(page, `03-details-of-everyone-${device}`);
    const drawer = drawerOf(page);
    const search = drawer.getByRole('searchbox', { name: M.balances.search });
    for (const [label, typed, says] of [['one match', 'Person 07', /1 to 2 of 2/], ['no match', 'nobody at all', M.balances.noMatch.replace('{query}', 'nobody at all')], ['cleared', '', /1 to 20 of 52/]] as const) {
      movements[`${device}: details search, ${label}`] = await movement(page, async () => {
        await search.fill(typed);
        await drawer.getByText(says).waitFor();
      }, DRAWER);
    }
    const nextPage = drawer.getByRole('button', { name: en.components.pagedSearch.next, exact: true });
    await centre(nextPage); // Under twenty lines: getting there scrolls, pressing it may not.
    for (const says of [/21 to 40 of 52/, /41 to 52 of 52/]) {
      movements[`${device}: details page ${says.source}`] = await movement(page, async () => {
        await nextPage.click();
        await drawer.getByText(says).waitFor();
      }, DRAWER);
    }
    await page.keyboard.press('Escape');
    await drawer.waitFor({ state: 'detached' });
    await context.close();
  }

  // ── Every theme, light and dark: the list behind the drawer stays ────────────────────────────────────────────────────
  {
    const { context, cookie, page } = await session(1440, 900);
    for (const theme of UI_THEMES) {
      await cookie(UI_THEME_COOKIE, theme);
      await open(page, ADJUSTMENTS_HREF);
      for (const dark of [false, true]) {
        const where = `${theme} ${dark ? 'dark' : 'light'}`;
        await page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark);
        // Every button of a row is in view without scrolling the list sideways.
        checks[`list at 1440 px, ${where}`] = await page.getByTestId('adjustment-list').evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
        const button = viewButton(page, target.id);
        await centre(button);
        movements[`${where}: open the details`] = await movement(page, async () => { await button.click(); await loaded(page); }, BEHIND);
        expect(Math.round((await drawerOf(page).boundingBox())!.width), where).toBe(960);
        await shot(page, `04-details-${theme}-${dark ? 'dark' : 'light'}`);
        movements[`${where}: close the details`] = await movement(page, async () => {
          await page.keyboard.press('Escape');
          await drawerOf(page).waitFor({ state: 'detached' });
        }, BEHIND);
        await shot(page, `05-list-${theme}-${dark ? 'dark' : 'light'}`);
      }
    }
    await context.close();
  }

  // ── The filters, then Reverse, on the list they leave ────────────────────────────────────────────────────────────────
  {
    const { context, page } = await session(1440, 900);
    await open(page, ADJUSTMENTS_HREF);
    const filters = page.getByTestId('adjustment-filters');
    const still = async (label: string, act: () => Promise<unknown>) => { movements[`filters: ${label}`] = await movement(page, act, FILTERS); };
    await still('leave type', () => filters.getByLabel(M.filters.leaveType, { exact: true }).selectOption(annual.id));
    await still('type', () => filters.getByLabel(M.filters.type, { exact: true }).selectOption('deduct'));
    await still('dates', async () => {
      await filters.locator('input[type="date"]').first().fill(yesterday);
      await filters.locator('input[type="date"]').last().fill(today);
    });
    await still('employee', () => filters.getByRole('searchbox').fill('Fictional Person 04'));
    await still('apply', async () => {
      await filters.getByRole('button', { name: M.filters.apply }).click();
      await page.waitForURL((url) => url.searchParams.get('direction') === 'deduct');
      await expect.poll(() => page.locator('tr[data-adjustment]').count(), { timeout: 30_000 }).toBe(1);
    });
    const address = new URL(page.url()).search;
    const correction = await batchOf('Fictional correction 3');
    const row = page.locator(`tr[data-adjustment="${correction.id}"]`);
    await shot(page, '06-filtered', true);
    await row.getByRole('button', { name: M.list.reverseOf.replace('{reference}', requestRefOf(correction.id)) }).click();
    const ask = page.getByRole('alertdialog');
    await ask.waitFor();
    await shot(page, '07-reverse');
    expect((await batchOf('Fictional correction 3')).reversedAt, 'nothing before the confirmation').toBeNull();
    await ask.getByRole('button', { name: L.adjustmentsReverse, exact: true }).click();
    await row.getByText(M.status.reversed, { exact: true }).waitFor();
    expect((await batchOf('Fictional correction 3')).reversedAt).not.toBeNull();
    expect(new URL(page.url()).search, 'the filters are kept').toBe(address);
    // A link opens the same details, of an adjustment that is not on this page of the list too.
    await open(page, `${ADJUSTMENTS_HISTORY_HREF}?direction=deduct&details=${target.id}`);
    await loaded(page);
    await shot(page, '08-history-from-a-link');
    await context.close();
  }

  // ── Add Adjustment, start to finish, at two widths ───────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    const { context, page } = await session(width, height);
    const reason = `Fictional form ${device}`;
    const still = async (label: string, act: () => Promise<unknown>, watch = FORM) => { movements[`${device} form: ${label}`] = await movement(page, act, watch); };
    await open(page, ADJUSTMENTS_NEW_HREF);
    const form = page.getByTestId('adjustment-form');
    const next = page.getByTestId('adjustment-actions').getByRole('button', { name: L.adjustmentsNext, exact: true });
    const matched = page.getByTestId('adjustment-matched');
    /** Next, onto a step that opens. The bar is the one thing on both. */
    const onwards = (step: string) => still(`next, to ${step}`, async () => {
      await next.click();
      await form.locator(`[data-step="${step}"][data-state="current"]`).waitFor();
      await inSight(page, form.locator(':scope > p[tabindex="-1"]'), `${device}: the first line of ${step}`);
    }, STEPS);
    const roomy = (step: string) => apart(page, FORM.root, `${device} form: ${step}`, device === 'desktop' ? [1024, 820] : [360]);
    /** Opens one list of choices, ticks, and closes it again. */
    const tick = async (field: Locator, ...names: string[]) => {
      await field.locator('button').first().click();
      for (const name of names) await field.getByRole('checkbox', { name, exact: true }).click();
      await page.keyboard.press('Escape');
    };

    await still('next with no leave type', async () => { await next.click(); await form.getByText(M.form.problem.leaveTypes).waitFor(); });
    await still('choose two leave types', () => tick(form.locator('[data-problem-field="leaveTypes"]'), 'Fictional Annual Leave', 'Fictional Study Leave'));
    await shot(page, `10-types-${device}`, true);
    await roomy('leave types');
    await onwards('employees');

    // Everyone, until a filter says otherwise.
    await matched.getByText('26 employees match').waitFor();
    await shot(page, `11-everyone-${device}`, true);
    await still('choose a company', async () => {
      await tick(form.locator('[data-criteria-field="companyIds"]'), 'Fictional Services Sdn Bhd');
      await matched.getByText('5 employees match').waitFor();
    });
    await shot(page, `12-criteria-${device}`, true);
    await roomy('filters');
    await still('remove the filter by its tag', async () => {
      await form.getByRole('list', { name: en.components.criteriaFilter.tagsLabel }).getByRole('button').first().click();
      await matched.getByText('26 employees match').waitFor();
    });
    await still('choose the company again', async () => {
      await tick(form.locator('[data-criteria-field="companyIds"]'), 'Fictional Services Sdn Bhd');
      await matched.getByText('5 employees match').waitFor();
    });
    await matched.getByRole('button', { name: M.form.viewEmployees }).click();
    await page.getByTestId('adjustment-covered').getByText('Fictional Person 22').waitFor();
    expect(await page.getByTestId('adjustment-covered').locator('tbody tr').count()).toBe(5);
    await shot(page, `13-view-employees-${device}`);
    await page.keyboard.press('Escape');
    await drawerOf(page).waitFor({ state: 'detached' });

    // One by one, and a pasted list with a mistake in it.
    await form.getByText(L.adjustmentsByIndividual, { exact: true }).click();
    const picker = page.getByTestId('employee-picker');
    const choose = picker.getByRole('list', { name: en.components.employeePicker.chooseTitle });
    await choose.getByRole('checkbox').first().waitFor();
    await still('tick a person', () => choose.getByRole('checkbox').first().click());
    await still('search for a person', async () => {
      await picker.getByRole('searchbox', { name: en.components.employeePicker.search, exact: true }).fill('Person 09');
      await expect.poll(() => choose.getByRole('checkbox').count(), { timeout: 30_000 }).toBe(1);
    }, PICKER);
    await still('paste three, one wrong', async () => {
      await picker.locator('textarea').fill(`${codes.join(', ')}, NOBODY-1`);
      await picker.getByText(en.components.employeePicker.pasteUnmatched.replace('{list}', 'NOBODY-1')).waitFor();
    });
    await still('next with a reference nobody has', async () => { await next.click(); await form.getByText(M.form.problem.pasteUnmatched).waitFor(); });
    await shot(page, `14-pick-${device}`, true);
    await roomy('one by one');
    await still('correct the pasted list', async () => {
      await picker.locator('textarea').fill(codes.join(', '));
      await matched.getByText('3 employees chosen.').waitFor();
    });
    await form.getByText(L.adjustmentsByCriteria, { exact: true }).click();
    await matched.getByText('5 employees match').waitFor();
    await onwards('details');

    const days = form.locator('input[name="days"]');
    await still('next with nothing entered', async () => { await next.click(); await form.getByText(M.form.problem.reason).waitFor(); });
    await still('a quarter of a day', async () => { await days.fill('1.25'); await form.getByText(M.form.problem.amountHalf).waitFor(); });
    await still('deduct', () => form.getByText(L.adjustmentsTypeDeduct, { exact: true }).click());
    await still('one and a half days', () => days.fill('1.5'));
    await still('a date nobody was employed on', async () => {
      await form.locator('input[name="effectiveOn"]').fill('2020-01-01');
      await page.getByTestId('adjustment-date-matters').getByText('0 employees now').waitFor();
    });
    expect(await days.inputValue(), 'two decimals once left, as every leave amount is written').toBe('1.50');
    await shot(page, `15-date-matters-${device}`, true);
    await still('today again', () => form.locator('input[name="effectiveOn"]').fill(today));
    await still('a reason', () => form.locator('input[name="reason"]').fill(reason));
    await shot(page, `16-details-${device}`, true);
    await roomy('details');
    // A double click: the second press lands where Apply adjustment now stands, and must not apply anything (asserted below).
    await still('next, pressed twice, to review', async () => {
      await next.dblclick();
      await form.locator('[data-step="review"][data-state="current"]').waitFor();
    }, STEPS);

    const balances = page.getByTestId('adjustment-balances');
    await balances.getByText('Fictional Person 22').first().waitFor();
    await still('search the review', async () => {
      await balances.getByRole('searchbox').fill('Person 25');
      await balances.getByText(/1 to 2 of 2/).waitFor();
    }, BALANCES);
    await still('and clear it', async () => { await balances.getByRole('searchbox').fill(''); await balances.getByText(/1 to 10 of 10/).waitFor(); }, BALANCES);
    await shot(page, `17-review-${device}`, true);
    await roomy('review');
    checks[`sideways ${device}`] = await sideways(page);
    expect(await batchOf(reason), 'nothing before Apply').toBeUndefined();
    expect(new URL(page.url()).pathname, 'still on the form').toBe(ADJUSTMENTS_NEW_HREF);
    await form.getByRole('button', { name: L.adjustmentsSubmit, exact: true }).click();
    await page.waitForURL((url) => url.pathname === ADJUSTMENTS_HREF);
    await page.locator('tr[data-adjustment]').first().getByText(reason).waitFor();
    await shot(page, `18-applied-${device}`);
    expect(await batchOf(reason)).toMatchObject({ days: '-1.50', effectiveOn: today, targetMode: 'criteria', criteria: { companyIds: [second.id] }, targetedCount: 10, writtenCount: 10 });
    await context.close();
  }

  // ── Every language, at desktop and phone width ───────────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    const { context, cookie, page } = await session(width, height);
    for (const locale of locales) {
      await cookie(LOCALE_COOKIE, locale);
      const words = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8')) as typeof en;
      await open(page, ADJUSTMENTS_NEW_HREF);
      expect(await page.locator('main h1').innerText(), locale).toBe(words.admin.leaveAdjustments.add);
      expect(await sideways(page), `${device} ${locale}: the form`).toBeLessThanOrEqual(0);
      // The place kept under the effective date holds the longest thing it may say, so saying it moves nothing.
      const tForm = createTranslator({ locale, messages: words, namespace: 'admin.leaveAdjustments.form' });
      for (const [what, text] of [
        ['another number', tForm('dateChangesMatch', { count: 1234, before: 1234, date: '22-Dec-2026' })],
        ['no count', `${words.admin.leave.adjustmentsMatchedUnknown} ${words.components.pagedSearch.retry}`],
      ] as const) {
        checks[`${device} ${locale}: ${what} grows its place by`] = await page.getByTestId('adjustment-date-matters').evaluate((place, says) => {
          const section = place.closest('section')!;
          section.hidden = false;
          const empty = place.getBoundingClientRect().height;
          place.textContent = says;
          const full = place.getBoundingClientRect().height;
          place.textContent = '';
          section.hidden = true;
          return empty > 0 ? full - empty : 999;
        }, text);
      }
      // Every step, not only the one on screen: no word runs out of its box in the longer languages.
      checks[`${device} ${locale}: widest step past the form by`] = await page.getByTestId('adjustment-form').evaluate((form) => {
        const past = [...form.querySelectorAll<HTMLElement>('section[data-adjustment-step]')].map((step) => {
          const was = step.hidden;
          step.hidden = false;
          const by = step.scrollWidth - step.clientWidth;
          step.hidden = was;
          return by;
        });
        return past.length === 3 ? Math.max(...past) : 999;
      });
      await shot(page, `20-new-${device}-${locale}`, true);
      await open(page, `${ADJUSTMENTS_HREF}?details=${everyone.batchId}`);
      await loaded(page);
      expect(await drawerOf(page).innerText(), locale).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
      // The words themselves: the headings are drawn in capitals.
      expect(await drawerOf(page).textContent(), locale).toContain(words.admin.leaveAdjustments.balances.previous);
      await shot(page, `21-details-${device}-${locale}`);
      await page.keyboard.press('Escape');
      await drawerOf(page).waitFor({ state: 'detached' });
      expect(await sideways(page), `${device} ${locale}: the list`).toBeLessThanOrEqual(0);
      await shot(page, `22-list-${device}-${locale}`, true);
    }
    await context.close();
  }
  await preview.stop();

  writeFileSync(join(evidence, '864b2f2d-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, movements, browserErrors }, null, 2));
  console.log('LEAVE_ADJUSTMENT_MOVEMENT ' + JSON.stringify(Object.fromEntries(Object.entries(movements).filter(([, m]) => m.length))));
  expect(Object.fromEntries(Object.entries(movements).filter(([, m]) => m.length)), 'nothing moved').toEqual({});
  expect(Object.keys(movements).length).toBeGreaterThan(60);
  expect(Object.values(checks).every((v) => v <= 0), JSON.stringify(checks)).toBe(true);
  // A dialog hides the app frame behind it (aria-hidden). When that reaches the frame's status line before React has started
  // it, the development build reports the attribute it did not draw. That is the frame's, on every page with a dialog.
  const ofTheFrame = (m: string) => {
    const differences = m.split('\n').filter((line) => /^[-+]\s{4,}\S/.test(line));
    return /hydrat/.test(m) && m.includes('action-navigation-feedback') && differences.length > 0 && differences.every((line) => /aria-hidden=/.test(line));
  };
  expect(browserErrors.filter((m) => !m.startsWith('Failed to load resource') && !ofTheFrame(m)), 'no error in the browser').toEqual([]);
}, 1_000_000);
