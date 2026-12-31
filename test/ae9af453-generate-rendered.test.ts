/**
 * Board ae9af453: Generate Entitlement RENDERED in a real browser against the real page (Turbopack preview, test database,
 * fictional company). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 * MEASURED HERE, NOT JUDGED:
 *  - Enter in any box of the four steps starts nothing, and the button on step 4 starts one run with what the form holds;
 *  - the form holds still: every box, button and heading is where it was before HR chose, searched, picked, pasted or turned a
 *    page, at desktop and phone width, in every frame drawn on the way;
 *  - step 3 names every employee by status, the counts add up, and a filter or a search moves neither the figures nor the list;
 *  - View Results is two thirds of a desktop window and all of a tablet's or a phone's; the page behind it does not move, in
 *    every theme, light and dark; Escape closes it and gives the focus back; over the four steps, they keep what HR entered;
 *  - fed8129b revision 2: the list of runs is on the History Log, one button from the steps and one link back, and an old address
 *    leads there;
 *  - the figures on the screen are the ones the service's own rehearsal returns;
 *  - the 14 columns scroll sideways while the leave type and the employee stay in view;
 *  - in all six languages every step draws, with no missing words, nothing wider than the window and no words out of their box.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { runBulkJobTick, type BulkJobHandler } from '../core/bulk-job-worker';
import { leaveGenerationJobHandler } from '../core/leave-cohort-worker';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { formatDmyTime } from '../lib/date-display';
import { GENERATE_HREF, GENERATION_RUN_PARAM, GENERATION_RUNS_HREF } from '../lib/leave-generation-results';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import en from '../messages/en.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const G = en.admin.leaveGenerate;
const L = en.admin.leave;
const PICKER = en.components.employeePicker;
const PAGED = en.components.pagedSearch;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-ae9af453-evidence');
mkdirSync(evidence, { recursive: true });
/** What was measured, by where. */
const checks: Record<string, number> = {};
const spills: Record<string, string[]> = {};
const movements: Record<string, string[]> = {};
const browserErrors: string[] = [];
const tooWide = () => Object.fromEntries(Object.entries(checks).filter(([, by]) => by > 0));
const seen = <T,>(all: Record<string, T[]>) => Object.fromEntries(Object.entries(all).filter(([, found]) => found.length));
afterAll(async () => {
  // Written even when a step above failed: what was measured until then says why.
  writeFileSync(join(evidence, 'ae9af453-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, spills, movements, browserErrors }, null, 2));
  for (const [name, found] of [['MOVEMENT', seen(movements)], ['CHECKS', tooWide()], ['SPILLS', seen(spills)]] as const) {
    console.log(`AE9AF453_${name} ${Object.keys(found).length} ${JSON.stringify(found)}`);
  }
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'ae9af453 rendered cleanup failed');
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
    for (const el of document.querySelectorAll<HTMLElement>(`${root} :is([data-testid], [data-step], input, select, textarea, button, summary, nav, ul, th, legend, label, h1, h2, h3)`)) {
      const r = el.getBoundingClientRect();
      if ((r.width === 0 && r.height === 0) || el.matches('[data-testid="employee-picker-count"], [data-testid="generate-records-range"]') || (leaveOut && el.closest(leaveOut))) continue;
      if (!names.has(el)) names.set(el, `${el.tagName.toLowerCase()} ${el.dataset.testid ?? el.getAttribute('name') ?? el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40)} #${++n}`);
      out[names.get(el)!] = [r.left - (from?.left ?? 0), r.top - (from?.top ?? 0), r.width, r.height];
    }
    return out;
  };
}
/** Two drawn frames and the end of every animation that ends by itself. The line under the page header follows the scroll, not
 *  the clock, so it never does. */
async function atRest(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForFunction(() => document.getAnimations().every((a) =>
    a.playState !== 'running' || !(a.timeline instanceof DocumentTimeline) || a.effect?.getComputedTiming().iterations === Infinity));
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
/** Words that come out of the box they are in: headings, cells, buttons and boxes of words of the page on screen. */
const outOfTheirBox = (page: Page, root: string) =>
  page.evaluate((at) => [...document.querySelectorAll<HTMLElement>(`${at} :is(h2, h3, th, td, button, summary, dt, dd, label, p, li, span)`)]
    .filter((el) => el.clientWidth > 1 && !el.closest('.sr-only') && getComputedStyle(el).overflowX === 'visible' && el.scrollWidth - el.clientWidth > 1)
    .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 50)}" by ${el.scrollWidth - el.clientWidth}`), root);
/** How far the table of records is wider than its place. The widths of its columns are in the log. */
const recordsTooWide = async (page: Page, where: string) => {
  const { place, table, columns } = await page.getByTestId('generate-records').locator('table').evaluate((el) => ({
    place: el.parentElement!.clientWidth, table: el.parentElement!.scrollWidth, columns: [...el.querySelectorAll('th')].map((th) => Math.round(th.getBoundingClientRect().width)).join(' '),
  }));
  console.info(`RECORDS_WIDTH ${where}: ${table} in ${place} (${columns})`);
  return table - place;
};
/** Words that a heading of the records breaks in two to fit its column: each look has letters of its own width. A Chinese heading
 *  is one word, and Thai has words without spaces. Also the links of a run that are out of sight, the words for how it was run and for
 *  whom that are cut (in the languages of these letters), and lines made taller by a link on two lines, which only Tamil and Thai have. */
const brokenRecords = async (page: Page, locale: string) => {
  const records = page.getByTestId('generate-records');
  const headings = await records.locator('th').evaluateAll((all, thai) => all.flatMap((th) => {
    const text = th.firstChild;
    if (!(text instanceof Text)) return [];
    const words = thai
      ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(text.data)].map((part) => [part.index, part.segment] as const)
      : [...text.data.matchAll(/\S+/g)].map((part) => [part.index, part[0]] as const);
    return words.filter(([from, word]) => {
      const range = document.createRange();
      range.setStart(text, from);
      range.setEnd(text, from + word.length);
      return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1;
    }).map(([, word]) => `the heading breaks "${word}"`);
  }), locale === 'th');
  const outOfSight = await records.locator('tr[data-run] td:last-child :is(button, a)').evaluateAll((links) => links.flatMap((link) => {
    const [place, at] = [link.closest('table')!.parentElement!.getBoundingClientRect(), link.getBoundingClientRect()];
    return at.right > place.right + 1 || at.left < place.left ? [`"${link.textContent}" is out of sight`] : [];
  }));
  const cut = ['en', 'ms', 'vi'].includes(locale)
    ? await records.locator(':is(td:nth-child(2), td:nth-child(4)) .line-clamp-2').evaluateAll((words) => words.flatMap((el) => (el.scrollHeight - el.clientHeight > 1 ? [`"${el.textContent}" is cut`] : [])))
    : [];
  const said = [...headings, ...outOfSight, ...cut];
  if (locale === 'ta' || locale === 'th') return said;
  const heights = await records.locator('tr[data-run]').evaluateAll((lines) => lines.map((line) => Math.round(line.getBoundingClientRect().height)));
  expect(heights.length, `${locale}: runs in the list`).toBeGreaterThan(0);
  return [...said, ...heights.filter((height) => height !== 64).map((height) => `a line of ${height} pixels`)];
};

const FORM: Watch = { root: '[data-testid="generate-form"]', within: true, leaveOut: '' };
/** The rows of a list are the answer and may change; everything around them may not. */
const LISTS: Watch = { ...FORM, leaveOut: 'li, tbody' };
const STEPS: Watch = { root: '[data-testid="step-progress"]', within: true, leaveOut: '' };
/** The choice of method changes what is under it, and never where it is itself. */
const METHOD: Watch = { ...FORM, leaveOut: 'fieldset, input[type="search"], [data-testid="generate-employee-count"], [data-testid="generate-matched"], [data-testid="generate-footer"]' };
/** The whole page, in the window. */
const PAGE: Watch = { root: 'main', within: false, leaveOut: 'tbody' };
const DRAWER: Watch = { root: '[role="dialog"]', within: true, leaveOut: 'tbody' };

it('the four steps, the History Log and View Results, holding still on a desktop, a tablet and a phone', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const ctx = await entitledCtx(b);
  const [second] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Services Sdn Bhd' }).returning({ id: s.company.id });
  const [secondDept] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: second.id, name: 'Fictional Services' }).returning({ id: s.department.id });
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 30; i++) {
    const inSecond = i > 27;
    people.push(await hireEmployee(ctx, {
      person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `person${i}@fixture.invalid` },
      companyId: inSecond ? second.id : b.companyId, departmentId: inSecond ? secondDept.id : b.deptA, positionId: inSecond ? undefined : b.positionId,
      employmentType: 'full_time', hiredOn: '2024-01-01',
    }));
  }
  await owner.db.update(s.appUser).set({ personId: people[0].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const NAMES = ['Fictional Annual Leave', 'Fictional Study Leave', 'Fictional Compassionate Leave', 'Fictional Hospitalisation Leave', 'Fictional Marriage Leave'];
  const types = (await owner.db.insert(s.leaveType).values(NAMES.map((name, i) => ({ tenantId: b.tenantId, code: `FICT${i}`, name, paid: true }))).returning({ id: s.leaveType.id })).map((r) => r.id);
  const [annual, study] = types;
  // Only the first company has this table, so the three of the second company are not granted; five hold it already.
  await seedEntitlement(ctx, { leaveTypeId: annual, annualDays: 12, companyId: b.companyId, validFrom: '2020-01-01' });
  const YEAR = new Date().getUTCFullYear();
  await runLeaveGeneration(ctx, { year: YEAR, leaveTypeIds: [annual], targetMode: 'individual', employmentIds: people.slice(0, 5).map((p) => p.employmentId) });
  // fed8129b: HR must look at the sixth first, so the run is not asked for them.
  await owner.client`insert into domain_event (tenant_id, aggregate_type, aggregate_id, event_type, actor_type, subject_employment_id, payload)
    values (${b.tenantId}::uuid, 'employment', ${people[5].employmentId}::uuid, 'employment.information.corrected', 'system', ${people[5].employmentId}::uuid,
      ${JSON.stringify({ effectiveOn: `${YEAR}-03-01`, fields: ['gradeId'] })}::text::jsonb)`;
  // 23 runs in all: three pages. The second one names 26 employees it did not grant.
  const made = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  await owner.db.insert(s.leaveGenerationRun).values(Array.from({ length: 21 }, (_, i) => ({
    tenantId: b.tenantId, actorUserId: i % 3 ? b.adminUserId : null, leaveYear: YEAR - (i % 2), leaveTypeIds: i % 4 ? types.slice(0, i % 4) : [], targetMode: i % 2 ? 'criteria' : 'individual',
    employeesSelected: 1000 + i, employeesPassed: 900 + i, employeesFailed: 60, granted: 12_345 + i, forfeits: i, createdAt: made(30 + i * 31),
  })));
  const [target] = await owner.db.insert(s.leaveGenerationRun)
    .values({ tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, leaveTypeIds: types, targetMode: 'criteria', employeesSelected: 30, employeesPassed: 2, employeesFailed: 26, granted: 2, createdAt: made(2) })
    .returning();
  await owner.db.insert(s.leaveGenerationRunItem).values(people.slice(4).flatMap((p) => [annual, study].map((leaveTypeId) => ({
    tenantId: b.tenantId, runId: target.id, employmentId: p.employmentId, leaveTypeId, outcome: leaveTypeId === annual ? 'not_eligible' : 'no_entitlement' }))));
  const codes = (await owner.db.select({ id: s.employment.id, code: s.employment.employeeCode }).from(s.employment))
    .filter((e) => people.slice(1, 3).some((p) => p.employmentId === e.id)).map((e) => e.code!);
  expect(codes).toHaveLength(2);
  /** What the service itself says of one leave type for everybody. */
  const expected = (await previewLeaveGeneration(ctx, { year: YEAR, leaveTypeIds: [annual], targetMode: 'criteria', criteria: {} })).people;
  expect(expected).toEqual({ total: 30, ready: 21, granted: 5, notEligible: 3, needsReview: 1 });
  const statuses = [expected.ready, expected.granted, expected.notEligible, expected.needsReview].map(String);
  const jobs = () => owner.db.select({ kind: s.bulkJob.kind, input: s.bulkJob.input }).from(s.bulkJob);
  const runs = async () => (await owner.db.select({ id: s.leaveGenerationRun.id }).from(s.leaveGenerationRun)).length;
  expect(await runs()).toBe(23);

  const origin = 'http://127.0.0.1:3196';
  preview = new OwnedVisualPreview(origin, join(evidence, 'ae9af453-preview.log'), signal, evidence);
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
  /** `whole`: the app scrolls inside its frame, so the window is made as tall as the page for the picture, and put back. */
  const shot = async (page: Page, name: string, whole = false) => {
    await atRest(page);
    const size = page.viewportSize()!;
    const more = whole ? await page.evaluate(() => {
      for (let el = document.querySelector('main') as HTMLElement | null; el; el = el.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el.scrollHeight - el.clientHeight;
      }
      return 0;
    }) : 0;
    if (more) {
      await page.setViewportSize({ width: size.width, height: size.height + more });
      await atRest(page);
    }
    await page.screenshot({ path: join(evidence, `ae9af453-${name}.png`), fullPage: whole, caret: 'initial' });
    if (more) await page.setViewportSize(size);
  };
  /** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
  const sideways = (page: Page) => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)));
  /** The first line of a step, and the bar above it, are not under the pinned title. */
  const inSight = (page: Page, line: Locator, label: string) => expect.poll(async () => {
    const seen = (el: Element) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2)); };
    return [await line.evaluate(seen), await page.locator('[data-step][data-state="current"]').evaluate(seen)];
  }, { message: label, timeout: 30_000 }).toEqual([true, true]);
  const drawerOf = (page: Page) => page.getByRole('dialog');
  const centre = (el: Locator) => el.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '');
  /** The rehearsal has answered what the form holds. */
  const answered = async (page: Page) => {
    await page.waitForFunction(() => document.querySelector('[data-testid="generate-form"]')?.getAttribute('aria-busy') === 'false');
  };
  const open = async (page: Page, path = GENERATE_HREF) => {
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    // Every island is running before anything is pressed.
    await page.waitForLoadState('networkidle');
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  const step = (page: Page, key: string) => page.locator(`[data-step="${key}"]`);
  const goTo = async (page: Page, key: string) => {
    await step(page, key).locator('button').click();
    await page.locator(`[data-step="${key}"][data-state="current"]`).waitFor();
  };
  const sectionOf = (page: Page, key: string) => page.locator(`section[data-generate-step="${key}"]`);
  /** Opens one list of choices, ticks, and closes it again. */
  const tick = async (page: Page, trigger: Locator, field: Locator, ...names: string[]) => {
    await trigger.click();
    for (const name of names) await field.getByRole('checkbox', { name, exact: true }).click();
    await page.keyboard.press('Escape');
  };
  const typeField = (page: Page) => sectionOf(page, 'types').getByRole('button', { name: G.types.label, exact: true });
  const company = (page: Page) => page.locator('[data-criteria-field="companyIds"]');
  const matched = async (page: Page, n: number) => {
    await expect.poll(() => page.getByTestId('generate-employee-count').locator('[data-figure="matched"]').innerText(), { timeout: 60_000 }).toBe(String(n));
    await answered(page);
  };
  const countIn = (page: Page, figure: string) => page.getByTestId('generate-employee-count').locator(`[data-figure="${figure}"]`).innerText();

  // ── The four steps, start to finish, at two widths ───────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    const { context, page } = await session(width, height);
    const still = async (label: string, act: () => Promise<unknown>, watch = FORM) => { movements[`${device}: ${label}`] = await movement(page, act, watch); };
    const footer = page.getByTestId('generate-footer');
    const next = footer.getByRole('button', { name: L.adjustmentsNext, exact: true });
    await open(page);
    await answered(page);
    await shot(page, `01-step1-${device}`, true);

    const typesStep = sectionOf(page, 'types');
    await still('another leave year', async () => { await typesStep.locator('select[name="year"]').selectOption(String(YEAR + 1)); await answered(page); });
    await still('back to this year', async () => { await typesStep.locator('select[name="year"]').selectOption(String(YEAR)); await answered(page); });
    await still('choose five leave types', async () => { await tick(page, typeField(page), typesStep, ...NAMES); await answered(page); }, LISTS);
    await shot(page, `02-step1-chosen-${device}`, true);
    await still('remove one by its tag', () => typesStep.getByRole('button', { name: L.chipRemoveAria.replace('{name}', NAMES[4]), exact: true }).click(), LISTS);
    await still('clear them', async () => { await typesStep.getByRole('button', { name: L.generateClearPicked, exact: true }).click(); await answered(page); }, LISTS);
    await still('choose one', async () => { await tick(page, typeField(page), typesStep, NAMES[0]); await answered(page); }, LISTS);
    await still('next, to step 2', async () => { await next.click(); await page.locator('[data-step="employees"][data-state="current"]').waitFor(); }, STEPS);
    await inSight(page, page.getByTestId('generate-form').locator('h2[tabindex="-1"]').first(), `${device}: the heading of step 2`);

    // Step 2: everyone, until a filter says otherwise.
    await matched(page, 30);
    expect(await page.getByTestId('criteria-everyone').isVisible(), 'the warning').toBe(true);
    expect(await Promise.all(['ready', 'granted', 'not_eligible', 'needs_review'].map((k) => countIn(page, k))), 'the figures add up to everyone matched').toEqual(statuses);
    await shot(page, `03-step2-everyone-${device}`, true);
    await still('choose a company', async () => {
      await tick(page, company(page).locator('button').first(), company(page), 'Fictional Services Sdn Bhd');
      await matched(page, 3);
    }, LISTS);
    expect(await page.getByTestId('criteria-everyone').isVisible(), 'no warning while a filter is in use').toBe(false);
    await shot(page, `04-step2-company-${device}`, true);
    await still('remove the filter by its tag', async () => {
      await sectionOf(page, 'employees').getByRole('list', { name: en.components.criteriaFilter.tagsLabel }).getByRole('button').first().click();
      await matched(page, 30);
    }, LISTS);
    expect(await page.getByTestId('criteria-everyone').isVisible(), 'the warning is back with the last filter gone').toBe(true);
    const list = page.getByTestId('generate-matched');
    await still('search the matched employees', async () => { await list.getByRole('searchbox').fill('Person 2'); await list.getByText(/1 to 10 of 10/).waitFor(); }, LISTS);
    await still('and clear it', async () => { await list.getByRole('searchbox').fill(''); await list.getByText(/1 to 25 of 30/).waitFor(); }, LISTS);
    await still('the next page of them', async () => { await list.getByRole('button', { name: PAGED.next, exact: true }).click(); await list.getByText(/26 to 30 of 30/).waitFor(); }, LISTS);

    // One by one, and a pasted list with a mistake in it. The filter survives the way there and back.
    await tick(page, company(page).locator('button').first(), company(page), 'Acme Sdn Bhd');
    await matched(page, 27);
    const method = (name: string) => page.getByRole('radiogroup', { name: L.adjustmentsSelectionMethod }).getByText(name, { exact: true });
    await still('pick individually', async () => { await method(L.adjustmentsByIndividual).click(); await answered(page); }, METHOD);
    const picker = page.getByTestId('employee-picker');
    const choices = picker.getByRole('list', { name: PICKER.chooseTitle });
    await choices.getByRole('checkbox').first().waitFor();
    expect(await next.isDisabled(), 'nobody is chosen yet').toBe(true);
    await shot(page, `05-step2-pick-${device}`, true);
    await still('tick a person', async () => { await choices.getByRole('checkbox').first().click(); await matched(page, 1); }, LISTS);
    await still('search for a person', async () => {
      await picker.getByRole('searchbox', { name: PICKER.search, exact: true }).fill('Person 29');
      await expect.poll(() => choices.getByRole('checkbox').count(), { timeout: 30_000 }).toBe(1);
    }, LISTS);
    await still('and tick them', async () => { await choices.getByRole('checkbox').first().click(); await matched(page, 2); }, LISTS);
    // The engine refuses a run that names somebody who is not an employee; the screen says which, and what to do.
    await still('paste three, one wrong', async () => {
      await picker.locator('textarea').fill(`${codes.join(', ')}, NOBODY-1`);
      await picker.getByText(PICKER.pasteUnmatched.replace('{list}', 'NOBODY-1')).waitFor();
      await page.getByTestId('generate-employee-count').getByText('1 pasted Employee ID is not recognised.').waitFor();
    }, LISTS);
    await shot(page, `06-step2-pasted-wrong-${device}`, true);
    await still('correct the pasted list', async () => { await picker.locator('textarea').fill(codes.join(', ')); await matched(page, 4); }, LISTS);
    await shot(page, `07-step2-picked-${device}`, true);
    await still('back to the filters', async () => { await method(L.adjustmentsByCriteria).click(); await matched(page, 27); }, METHOD);
    await tick(page, company(page).locator('button').first(), company(page), 'Acme Sdn Bhd');
    await matched(page, 30);
    await still('next, to step 3', async () => { await next.click(); await page.locator('[data-step="validate"][data-state="current"]').waitFor(); }, STEPS);
    await inSight(page, page.getByTestId('generate-form').locator('h2[tabindex="-1"]').first(), `${device}: the heading of step 3`);

    // Step 3 (fed8129b): five figures, one line for each employee, and an employee's calculation under the line.
    const figures = page.getByTestId('generate-figures');
    const results = page.getByTestId('generate-people').last();
    const rows = results.locator('tr[data-employee]');
    expect(await figures.locator('[data-figure]').evaluateAll((els) => els.map((el) => [(el as HTMLElement).dataset.figure, el.textContent])), 'the five figures, Ready to Generate first')
      .toEqual([['ready', statuses[0]], ['granted', statuses[1]], ['not_eligible', statuses[2]], ['needs_review', statuses[3]], ['total', '30']]);
    expect(await results.locator('button[data-filter]').evaluateAll((els) => els.map((el) => el.textContent!.trim())))
      .toEqual([`${G.people.all} 30`, `${G.people.readyShort} ${statuses[0]}`, `${G.people.granted} ${statuses[1]}`, `${G.people.not_eligible} ${statuses[2]}`, `${G.people.needs_review} ${statuses[3]}`]);
    expect(await footer.getByTestId('generate-beside').innerText()).toBe(`${statuses[0]} employees will receive entitlement`);
    expect(await rows.count()).toBe(25);
    await shot(page, `07-step3-${device}`, true);
    const filterTo = (key: string, n: number) => async () => { await results.locator(`button[data-filter="${key}"]`).click(); await expect.poll(() => rows.count(), { timeout: 30_000 }).toBe(n); };
    await still('the employees who need review', filterTo('needs_review', 1), LISTS);
    expect(await rows.first().innerText()).toContain('Fictional Person 06');
    expect(await rows.first().innerText()).toContain(`Job Grade was corrected from 01-Mar-${YEAR}. Check the days, then add them in Leave Adjustments.`);
    await shot(page, `08-step3-needs-review-${device}`, true);
    await still('those who are not eligible', filterTo('not_eligible', 3), LISTS);
    await still('and all of them again', filterTo('all', 25), LISTS);
    await still('search by name', async () => { await results.getByRole('searchbox').fill('Person 10'); await expect.poll(() => rows.count(), { timeout: 30_000 }).toBe(1); }, LISTS);
    await still('and clear it', async () => { await results.getByRole('searchbox').fill(''); await expect.poll(() => rows.count(), { timeout: 30_000 }).toBe(25); }, LISTS);
    await still('the next page of results', async () => { await results.getByRole('button', { name: PAGED.next, exact: true }).click(); await results.getByText(/26 to 30 of 30/).waitFor(); }, LISTS);
    expect(await rows.count()).toBe(5);
    const last = rows.last();
    const name = (await last.locator('td').first().locator('span').first().innerText()).trim();
    await last.getByRole('button', { name: G.results.showDetailsOf.replace('{name}', name), exact: true }).click();
    const details = results.locator('tr[data-details]');
    await details.waitFor();
    await centre(details);
    const scrolled = await details.evaluate((row) => {
      // The calculation is the second table: the six columns of what the run gives are above it (790f6fbc).
      const box = [...row.querySelectorAll<HTMLElement>('div[tabindex="0"]')].at(-1)!;
      const type = box.querySelector<HTMLElement>('tbody th')!;
      const who = row.querySelector<HTMLElement>('p')!;
      const at = () => ({ type: Math.round(type.getBoundingClientRect().left), who: Math.round(who.getBoundingClientRect().left) });
      const before = at();
      const room = box.scrollWidth - box.clientWidth;
      box.scrollLeft = room;
      const lastCell = box.querySelector<HTMLElement>('tbody td:last-child')!.getBoundingClientRect();
      const frame = box.getBoundingClientRect();
      return { columns: box.querySelectorAll('thead th').length, room, before, after: at(), lastInView: lastCell.right <= frame.right + 1, frameInWindow: frame.left >= 0 && frame.right <= window.innerWidth, who: who.textContent };
    });
    expect(scrolled.columns, 'the fourteen columns').toBe(14);
    expect(scrolled.room, 'more than fits, so it scrolls').toBeGreaterThan(0);
    expect(scrolled.after, 'the leave type and the employee stay in view').toEqual(scrolled.before);
    expect(scrolled).toMatchObject({ lastInView: true, frameInWindow: true });
    expect(scrolled.who).toContain(name);
    await shot(page, `09-step3-details-${device}`);
    checks[`sideways ${device} step 3`] = await sideways(page);
    await still('next, to step 4', async () => { await next.click(); await page.locator('[data-step="process"][data-state="current"]').waitFor(); }, STEPS);
    await inSight(page, page.getByTestId('generate-form').locator('h2[tabindex="-1"]').first(), `${device}: the heading of step 4`);

    // Step 4: the summary, and "Show them".
    await expect.poll(() => footer.getByRole('button', { name: L.generateButton, exact: true }).isEnabled(), { timeout: 30_000 }).toBe(true);
    await shot(page, `10-step4-${device}`, true);
    expect(await page.getByTestId('generate-will-receive').innerText()).toBe(`${statuses[0]} employees will receive entitlement`);
    await page.getByTestId('generate-confirm-who').getByRole('button', { name: G.confirm.showThem, exact: true }).click();
    await expect.poll(() => rows.count(), { timeout: 30_000 }).toBe(1);
    expect(await focused(page), 'the reader is brought to the results').toBe(L.generateResultsTitle);
    await shot(page, `11-show-them-${device}`);

    // Enter in every box, in a real browser. Nothing is started and nobody is sent anywhere.
    const address = page.url();
    const enterIn = async (field: Locator, typed?: string) => {
      if (typed !== undefined) await field.fill(typed);
      else await field.focus();
      await page.keyboard.press('Enter');
    };
    await enterIn(results.getByRole('searchbox'), 'Person');
    await goTo(page, 'types');
    await enterIn(typesStep.locator('select[name="year"]'));
    await page.keyboard.press('Escape');
    await typeField(page).click();
    await enterIn(typesStep.getByRole('textbox').or(typesStep.getByRole('searchbox')).first(), 'Study');
    await page.keyboard.press('Escape');
    await goTo(page, 'employees');
    const criteria = page.getByTestId('criteria-filter');
    await enterIn(list.getByRole('searchbox'), 'Person');
    await enterIn(page.getByRole('searchbox', { name: en.components.criteriaFilter.find }), 'date');
    for (const box of await criteria.locator('input[type="date"]:visible, input[type="number"]:visible').all()) await enterIn(box);
    await page.getByRole('searchbox', { name: en.components.criteriaFilter.find }).fill('');
    await method(L.adjustmentsByIndividual).click();
    await enterIn(picker.getByRole('searchbox', { name: PICKER.search, exact: true }), 'Person');
    await enterIn(picker.getByRole('searchbox', { name: PICKER.searchSelected, exact: true }), 'Person');
    await answered(page);
    expect(page.url(), `${device}: Enter goes nowhere`).toBe(address);
    expect(await jobs(), `${device}: Enter starts no run`).toEqual([]);
    expect(await runs()).toBe(23);
    await context.close();
  }

  // ── The History Log and View Results, at three widths ────────────────────────────────────────────────────────────────
  const targetTitle = `${en.admin.leaveGenerate.records.manual}, ${formatDmyTime(target.createdAt.toISOString())}`;
  const viewButton = (page: Page) => page.locator(`tr[data-run="${target.id}"]`).getByRole('button', { name: `${L.generateRunsViewResults}: ${targetTitle}`, exact: true });
  const loaded = async (page: Page) => {
    await drawerOf(page).locator('tr[data-employee]').first().waitFor();
    // a90db304: the last part of the panel, the employees with leave added, has answered too.
    await drawerOf(page).locator('[data-part="added"] [role="status"]').filter({ hasNotText: PAGED.loading }).waitFor();
  };
  const listOf = (page: Page) => drawerOf(page).getByTestId('generate-people');
  for (const [device, width, height] of [['desktop', 1440, 900], ['tablet', 820, 1180], ['phone', 390, 844]] as const) {
    const { context, page } = await session(width, height);
    const still = async (label: string, act: () => Promise<unknown>, watch = PAGE) => { movements[`${device} records: ${label}`] = await movement(page, act, watch); };
    // From the button at the top right of the steps, as HR goes there.
    await open(page);
    expect(await page.getByTestId('generate-records').count(), 'the steps have the page to themselves').toBe(0);
    await shot(page, `19-history-button-${device}`);
    await page.locator('[data-page-header]').getByRole('link', { name: L.generateRunsTitle, exact: true }).click();
    await page.waitForURL((url) => url.pathname === GENERATION_RUNS_HREF);
    const records = page.getByTestId('generate-records');
    await records.waitFor();
    await page.waitForLoadState('networkidle');
    expect(await page.locator('h1').innerText()).toBe('History Log');
    expect(await page.locator('[data-page-header]').innerText()).toContain('Every run, by hand or by the scheduler.');
    await shot(page, `19-history-log-${device}`, true);
    await centre(records.locator('nav'));
    const range = page.getByTestId('generate-records-range');
    for (const [direction, says] of [['next', '11–20 of 23'], ['next', '21–23 of 23'], ['previous', '11–20 of 23'], ['previous', '1–10 of 23']] as const) {
      await still(`${direction}, to ${says}`, async () => {
        await records.getByRole('link', { name: en.pagination[direction], exact: true }).click();
        await expect.poll(() => range.innerText(), { timeout: 60_000 }).toBe(says);
      });
    }
    const button = viewButton(page);
    await centre(button);
    await still('open View Results with the keyboard', async () => { await button.focus(); await page.keyboard.press('Enter'); await loaded(page); });
    const panel = (await drawerOf(page).boundingBox())!;
    expect([panel.x, panel.y, panel.width, panel.height].map(Math.round), `${device}: the panel`).toEqual(width >= 1024 ? [width / 3, 0, (width * 2) / 3, height] : [0, 0, width, height]);
    expect(new URL(page.url()).searchParams.get(GENERATION_RUN_PARAM)).toBe(target.id);
    expect(await drawerOf(page).locator('tr[data-employee]').count()).toBe(25);
    await shot(page, `20-view-results-${device}`);
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), 'the keyboard stays in the panel').toBe(true);
    }
    const panelRows = drawerOf(page).locator('tr[data-employee]');
    await still('search its employees', async () => { await listOf(page).getByRole('searchbox').fill('Person 07'); await expect.poll(() => panelRows.count(), { timeout: 30_000 }).toBe(1); }, DRAWER);
    await still('and clear it', async () => { await listOf(page).getByRole('searchbox').fill(''); await expect.poll(() => panelRows.count(), { timeout: 30_000 }).toBe(25); }, DRAWER);
    // Under the list, so the panel is scrolled to it first: a click there would scroll it, and that is not a jump.
    await centre(listOf(page).getByRole('button', { name: PAGED.next, exact: true }));
    await still('the next page of them', async () => { await listOf(page).getByRole('button', { name: PAGED.next, exact: true }).click(); await expect.poll(() => panelRows.count(), { timeout: 30_000 }).toBe(1); }, DRAWER);
    await still('close it with Escape', async () => { await page.keyboard.press('Escape'); await drawerOf(page).waitFor({ state: 'detached' }); });
    expect(await focused(page), `${device}: the focus`).toBe(`${L.generateRunsViewResults}: ${targetTitle}`);
    expect(new URL(page.url()).search).not.toContain(GENERATION_RUN_PARAM);
    checks[`sideways ${device} records`] = await sideways(page);
    // Back closes the panel first, and only then leaves the page.
    await button.click();
    await loaded(page);
    await page.goBack();
    await drawerOf(page).waitFor({ state: 'detached' });
    expect(new URL(page.url()).pathname).toBe(GENERATION_RUNS_HREF);
    await page.locator('[data-page-header]').getByRole('link', { name: '← Back to Generate Entitlement', exact: true }).click();
    await page.waitForURL((url) => url.pathname === GENERATE_HREF);
    await page.getByTestId('generate-form').waitFor();
    // An address from when the list stood below the steps.
    await page.goto(`${origin}${GENERATE_HREF}?runsStatus=completed&${GENERATION_RUN_PARAM}=${target.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL((url) => url.pathname === GENERATION_RUNS_HREF);
    expect(new URL(page.url()).search).toBe(`?runsStatus=completed&${GENERATION_RUN_PARAM}=${target.id}`);
    await loaded(page);
    await context.close();
  }

  // ── Every theme, light and dark ──────────────────────────────────────────────────────────────────────────────────────
  {
    const { context, cookie, page } = await session(1440, 900);
    for (const theme of UI_THEMES) {
      await cookie(UI_THEME_COOKIE, theme);
      for (const dark of [false, true]) {
        const where = `${theme}-${dark ? 'dark' : 'light'}`;
        const inTheDark = () => page.evaluate((on) => document.documentElement.classList.toggle('dark', on), dark);
        await open(page);
        await inTheDark();
        for (const key of ['types', 'employees', 'validate', 'process']) {
          await goTo(page, key);
          await answered(page);
          await shot(page, `30-${where}-${key}`, true);
          spills[`${where} ${key}`] = await outOfTheirBox(page, 'main');
        }
        await open(page, GENERATION_RUNS_HREF);
        await inTheDark();
        // Every button of a run is in view without scrolling the table sideways.
        checks[`records at 1440 px, ${where}`] = await recordsTooWide(page, where);
        spills[`records at 1440 px, ${where}`] = await brokenRecords(page, 'en');
        const button = viewButton(page);
        await centre(button);
        movements[`${where}: open View Results`] = await movement(page, async () => { await button.click(); await loaded(page); }, PAGE);
        await shot(page, `31-${where}-view-results`);
        movements[`${where}: close it`] = await movement(page, async () => { await page.keyboard.press('Escape'); await drawerOf(page).waitFor({ state: 'detached' }); }, PAGE);
      }
      // fed8129b: on a smaller laptop the table scrolls in its card, and the two links of a run stay.
      await page.setViewportSize({ width: 1280, height: 900 });
      spills[`records at 1280 px, ${theme}`] = await brokenRecords(page, 'en');
      await page.getByTestId('generate-records').locator('table').evaluate((el) => { el.parentElement!.scrollLeft = 60; });
      await shot(page, `33-${theme}-1280-records`, true);
      await page.setViewportSize({ width: 1440, height: 900 });
      // Whole words over the fifteen columns and both links in sight in the other five languages too, and all fifteen in view, except
      // in Tamil: its whole words make the table about 1190 pixels wide, where the looks have room for 1116 to 1158, so it scrolls.
      for (const locale of locales.filter((l) => l !== 'en')) {
        await cookie(LOCALE_COOKIE, locale);
        await open(page, GENERATION_RUNS_HREF);
        const by = await recordsTooWide(page, `${theme} ${locale}`);
        if (locale !== 'ta') checks[`records at 1440 px, ${theme} ${locale}`] = by;
        spills[`records at 1440 px, ${theme} ${locale}`] = await brokenRecords(page, locale);
        await shot(page, `32-${theme}-${locale}-records`, true);
      }
      await cookie(LOCALE_COOKIE, 'en');
    }
    await context.close();
  }

  // ── Every language, at desktop and phone width ───────────────────────────────────────────────────────────────────────
  for (const [device, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    const { context, cookie, page } = await session(width, height);
    for (const locale of locales) {
      await cookie(LOCALE_COOKIE, locale);
      const catalog = JSON.parse(readFileSync(resolve(`messages/${locale}.json`), 'utf8')) as typeof en;
      const words = catalog.admin.leaveGenerate;
      const position = (step: number, label: string) => catalog.components.stepProgress.position.replace('{step}', String(step)).replace('{total}', '4').replace('{label}', label);
      await open(page);
      for (const [i, [key, title]] of ([['types', words.types.title], ['employees', words.who.title], ['validate', catalog.admin.leave.generateStepValidate], ['process', words.confirm.title]] as const).entries()) {
        await goTo(page, key);
        await answered(page);
        expect(await page.getByTestId('generate-form').locator('h2').innerText(), `${locale} ${key}`).toBe(position(i + 1, title));
        expect(await page.locator('main').innerText(), `${locale} ${key}`).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
        checks[`sideways ${device} ${locale} ${key}`] = await sideways(page);
        spills[`${device} ${locale} ${key}`] = await outOfTheirBox(page, 'main');
        await shot(page, `40-${device}-${locale}-${key}`, true);
      }
      await open(page, `${GENERATION_RUNS_HREF}?${GENERATION_RUN_PARAM}=${target.id}`);
      await loaded(page);
      expect(await drawerOf(page).innerText(), locale).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|\[\[/);
      spills[`${device} ${locale} View Results`] = await outOfTheirBox(page, '[role="dialog"]');
      await shot(page, `41-${device}-${locale}-view-results`);
    }
    await context.close();
  }

  // ── The button on step 4 starts the run, once, with what the form holds ──────────────────────────────────────────────
  {
    const { context, page } = await session(1440, 900);
    await open(page);
    await tick(page, typeField(page), sectionOf(page, 'types'), NAMES[0]);
    await goTo(page, 'employees');
    await tick(page, company(page).locator('button').first(), company(page), 'Fictional Services Sdn Bhd', 'Acme Sdn Bhd');
    await matched(page, 30);
    await goTo(page, 'process');
    await answered(page);
    await page.getByTestId('generate-footer').getByRole('button', { name: L.generateButton, exact: true }).click();
    await page.waitForURL((url) => url.searchParams.has('job'));
    await page.waitForLoadState('networkidle');
    await shot(page, '50-started', true);
    const started = await jobs();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ kind: 'leave_generation', input: { year: YEAR, leaveTypeIds: [annual], targetMode: 'criteria' } });
    expect([...(started[0].input as { criteria: { companyIds: string[] } }).criteria.companyIds].sort()).toEqual([b.companyId, second.id].sort());

    // fed8129b: the background run ends, and the page says what it did, for employees. Then the same again, which gives nobody anything.
    const days = async () => (await owner.db.select({ id: s.leaveLedger.id, employmentId: s.leaveLedger.employmentId, days: s.leaveLedger.days }).from(s.leaveLedger)).sort((a, z) => (a.id < z.id ? -1 : 1));
    const work = async (id: string) => {
      for (let i = 0; i < 3000; i++) {
        const [job] = await owner.db.select({ state: s.bulkJob.state }).from(s.bulkJob).where(eq(s.bulkJob.id, id));
        if (job.state === 'completed') return;
        expect(['queued', 'preparing', 'running', 'finalizing'], 'still going').toContain(job.state);
        if (!(await runBulkJobTick(owner.client, { handlers: [leaveGenerationJobHandler as BulkJobHandler<never>] as never }))) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('The run did not end.');
    };
    const card = page.getByTestId('generate-run-card');
    const cardFigures = () => card.locator('[data-figure]').evaluateAll((els) => els.map((el) => el.textContent));
    const before = await days();
    const first = new URL(page.url()).searchParams.get('job')!;
    await work(first);
    await card.waitFor();
    expect(await card.locator('h2').innerText()).toBe(`Entitlement generated for ${expected.ready} employees`);
    expect(await cardFigures()).toEqual(['30', ...statuses]);
    expect(await card.innerText()).toContain('1 employee still needs review.');
    await answered(page);
    await shot(page, '51-result', true);
    const after = await days();
    expect(after.length - before.length, 'one row for each employee it said, and nobody else').toBe(expected.ready);
    expect(after.filter((row) => before.some((old) => old.id === row.id)), 'no row that was there has changed').toEqual(before);
    expect(after.filter((row) => row.employmentId === people[5].employmentId), 'the one HR looks at first got nothing').toEqual([]);
    await card.getByRole('button', { name: L.generateRunsViewResults, exact: true }).click();
    await drawerOf(page).locator('tr[data-employee]').first().waitFor();
    expect(await drawerOf(page).locator('tr[data-employee]').count()).toBe(25);
    await shot(page, '52-result-employees');
    await page.keyboard.press('Escape');
    await drawerOf(page).waitFor({ state: 'detached' });
    // The four steps are where HR left them.
    expect(await page.locator('[data-step="process"]').getAttribute('data-state')).toBe('current');
    expect(await page.locator('input[name="leaveTypeIds"]').evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual([annual]);

    await goTo(page, 'process');
    await answered(page);
    expect(await page.getByTestId('generate-will-receive').innerText()).toBe('No employee will receive new entitlement');
    await page.getByTestId('generate-footer').getByRole('button', { name: L.generateButton, exact: true }).click();
    await page.waitForURL((url) => ![null, first].includes(url.searchParams.get('job')));
    await work(new URL(page.url()).searchParams.get('job')!);
    await card.getByText(G.result.nothingNew, { exact: true }).waitFor();
    expect(await cardFigures()).toEqual(['30', '0', String(expected.granted + expected.ready), statuses[2], statuses[3]]);
    expect(await card.innerText()).toContain(G.records.status_completed);
    expect(await days(), 'and no row was written').toEqual(after);
    await answered(page);
    await shot(page, '53-nothing-new', true);
    await open(page, GENERATION_RUNS_HREF);
    const lines = page.getByTestId('generate-records').locator('tr[data-run]');
    expect(await lines.nth(0).locator('td').allInnerTexts().then((cells) => cells.slice(4, 9))).toEqual(['30', '0', '26', '3', '1']);
    expect(await lines.nth(1).locator('td').allInnerTexts().then((cells) => cells.slice(4, 9))).toEqual(['30', ...statuses]);
    await context.close();
  }
  await preview.stop();

  expect.soft(seen(movements), 'nothing moved').toEqual({});
  expect(Object.keys(movements).length).toBeGreaterThan(80);
  expect.soft(tooWide(), 'nothing wider than its place').toEqual({});
  expect.soft(seen(spills), 'no words out of their box').toEqual({});
  // A dialog hides the app frame behind it (aria-hidden). When that reaches the frame's status line before React has started
  // it, the development build reports the attribute it did not draw. That is the frame's, on every page with a dialog.
  const ofTheFrame = (m: string) => {
    const differences = m.split('\n').filter((line) => /^[-+]\s{4,}\S/.test(line));
    return /hydrat/.test(m) && m.includes('action-navigation-feedback') && differences.length > 0 && differences.every((line) => /aria-hidden=/.test(line));
  };
  const refused = browserErrors.filter((m) => m.startsWith('Failed to load resource'));
  expect(refused, 'the one wrong Employee ID, at desktop and at phone width').toHaveLength(2);
  expect(browserErrors.filter((m) => !refused.includes(m) && !ofTheFrame(m)), 'no error in the browser').toEqual([]);
}, 1_100_000);
