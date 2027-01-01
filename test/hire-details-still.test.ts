/**
 * Employment History > First Hired > Edit ("Correct hire details") holds still while Group structure answers, in a real
 * browser against the real page (Turbopack preview, test database), at 1440 and 390 wide.
 *
 * The form asks Group structure for the Business Group after it is drawn. That answer is held back here, every frame notes
 * where each row, caption and field of the page stands, and how long the page is, from before the answer until after it, and
 * nothing may have stood in two places:
 *   · nothing published: the list and "No reviewed mapping…"; then HR chooses a Business Group and changes the join date;
 *   · the answer does not come (the request fails);
 *   · a mapping in use from today: an employee hired before it, one hired today, and one in a company it does not name.
 * The line under the Business Group has the same space to the edges of the card as the rows.
 *
 * At the end one row is pushed down on purpose and the same recording must show it: a recording that sees nothing proves
 * nothing. Fictional fixtures only; every date is counted from the HR day.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { createBusinessUnit, createDepartment } from '../core/admin';
import { companyOrganisationRunReport, decideCompanyOrganisationRun, prepareCompanyOrganisationRun, processCompanyOrganisationRun } from '../core/company-organisation';
import { hireEmployee } from '../core/org';
import { setLabelGlobal } from '../core/system-labels';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { movementPageHref } from '../lib/personnel-movement-navigation';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { moved, stillSeen, watchStill } from './helpers/holds-still';
import { day } from './helpers/movement-historical-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const CARD = '#section-hire-correction', FORM = `${CARD} form`;
/** The whole page: every row of the form, its caption and its field, the reason, Cancel beside Review, and the headings, fields
 *  and buttons of the cards above and below. Not the Business Group's own field (its box is compared below) and not Review,
 *  which is off or on. */
const PARTS = `main :is(h1, h2, h3, label, summary, textarea, a), main button:not(${FORM} button), ${FORM} div.grid, ${FORM} div.grid > :first-child, ${FORM} [id^="hire-information-"]`;
const G = en.derivedOrganisation, H = en.people.detail.movement.hireCorrection;

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
/** What was on screen when an expectation failed. */
let onFailure: (() => Promise<unknown>) | undefined;
afterEach(async ({ task }) => { if (task.result?.state === 'fail') await onFailure?.().catch(() => undefined); });
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'hire details rendered cleanup failed');
}, 30_000);

/** One question to Group structure: kept waiting until `letGo`, then answered, or cut off when `fail`. */
const hold = (fail = false) => {
  let letGo = () => {};
  const held = new Promise<void>((done) => { letGo = done; });
  return { fail, held, letGo, asked: [] as string[] };
};

/** Where the line under the Business Group stands in the card, and the size and place of the box above it. */
const groupRow = (page: Page) => page.evaluate(([form, ...lines]) => {
  const card = document.querySelector(form)!.getBoundingClientRect();
  const row = [...document.querySelectorAll<HTMLElement>(`${form} div.grid`)].find((el) => el.firstElementChild?.textContent?.trim().startsWith('Business Group'));
  const box = row?.lastElementChild?.firstElementChild?.getBoundingClientRect();
  const line = [...document.querySelectorAll<HTMLElement>(`${form} p, ${form} span`)]
    .find((el) => el.childElementCount === 0 && getComputedStyle(el).visibility === 'visible' && lines.includes(el.textContent ?? ''));
  const words = line?.getBoundingClientRect();
  return {
    box: box ? [box.x, box.y, box.width, box.height].map(Math.round) : null,
    line: words ? { left: Math.round(words.left - card.left), right: Math.round(card.right - words.right) } : null,
    says: (row?.lastElementChild as HTMLElement | undefined)?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    stored: (row?.children[1] as HTMLElement | undefined)?.innerText.trim() ?? null,
    state: row?.querySelector('[data-business-group]')?.getAttribute('data-business-group') ?? null,
  };
}, [FORM, G.preparation, G.derived, G.unavailable]);

it('no row of Correct hire details moves when Group structure answers, at 1440 and 390 wide', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-hire-details-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Fictional data ────────────────────────────────────────────────────────────────────────────────────────────────
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = await entitledCtx(b);
  await owner.db.update(s.company).set({ country: 'MY', legalName: 'Fictional Acme Trading Sdn Bhd' }).where(eq(s.company.id, b.companyId));
  const [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Logistics Sdn Bhd', country: 'MY' }).returning({ id: s.company.id });
  const { id: harbourSales } = await createDepartment(ctx, { companyId: harbour, name: 'Harbour Sales' });
  const { id: stored } = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'CONS', name: 'Fictional Consumer Group' });
  const { id: chosen } = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'RETL', name: 'Fictional Retail Group' });
  await setLabelGlobal(ctx, { kind: 'business_unit', labelId: chosen, isGlobal: true });
  const hire = (fullName: string, employeeCode: string, hiredOn: string, more: Record<string, unknown> = {}) => hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fixture.invalid` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn, employeeCode, ...more,
  } as never);
  const hr = await hire('Fictional Officer Amir', 'FIC00001', day(-900));
  await owner.db.update(s.appUser).set({ personId: hr.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const { employmentId: nadia } = await hire('Fictional Nadia Rahman', 'FIC00142', day(-80), { businessUnitId: stored });
  const { employmentId: hana } = await hire('Fictional Hana Lim', 'FIC00144', day(0));
  const { employmentId: ravi } = await hire('Fictional Ravi Kumar', 'FIC00145', day(0), { companyId: harbour, departmentId: harbourSales });

  // ── The browser ───────────────────────────────────────────────────────────────────────────────────────────────────
  const origin = 'http://127.0.0.1:3179';
  preview = new OwnedVisualPreview(origin, join(evidence, 'hire-details-preview.log'), signal, evidence);
  const server = preview;
  // Playwright hides scrollbars unless told not to; one that comes or goes would move everything beside it.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await server.start();
  const checks: Record<string, unknown> = {}, pictures: string[] = [];
  const save = () => writeFileSync(join(evidence, 'hire-details-still.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, pictures, checks }, null, 1));

  /** Opens the form with the answer held back: the rows are drawn and Group structure has been asked. */
  const open = async (employmentId: string, viewport: { width: number; height: number }, gate: { now: ReturnType<typeof hold> }) => {
    const context = await browser!.newContext({ viewport });
    await context.addInitScript(() => localStorage.setItem('theme', 'light'));
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    onFailure = async () => {
      await page.screenshot({ path: join(evidence, 'hire-details-failure.png') });
      writeFileSync(join(evidence, 'hire-details-failure.html'), await page.content());
    };
    await page.route((url) => url.pathname.startsWith('/admin/personnel/'), async (route) => {
      const request = route.request(), sent = request.headers()['next-action'] ? request.postData() ?? '' : '';
      if (!sent.includes('"asOf"')) return route.continue();
      const mine = gate.now;
      mine.asked.push(sent);
      await mine.held;
      return mine.fail ? route.abort() : route.continue();
    });
    expect((await server.goto(page, movementPageHref(employmentId, 'correct-hire'), { waitUntil: 'load', timeout: 180_000 }))?.status()).toBe(200);
    // While the page arrives it can hold the form twice, one of them waiting in a hidden part. As in new-event-still.test.ts.
    await expect.poll(async () => [await page.locator('div[hidden][id^="S:"]').count(), await page.locator(FORM).count()], { timeout: 90_000, message: 'the form has arrived' }).toEqual([0, 1]);
    await page.locator(FORM).waitFor();
    await expect.poll(() => gate.now.asked.length, { timeout: 90_000, message: 'Group structure is asked' }).toBeGreaterThan(0);
    await page.waitForLoadState('load');
    await page.waitForTimeout(1_000); // the shell's own entrance
    // Chrome keeps its place in a scrolled page by itself when something above it grows; Safari on an iPhone does not.
    await page.locator('main').evaluate((el) => { el.style.overflowAnchor = 'none'; });
    return page;
  };
  /** Puts a row in the middle of the screen, so that a picture shows it and its neighbours. */
  const centre = async (page: Page, caption: string) => {
    await page.evaluate(([form, words]) => {
      const cell = [...document.querySelectorAll(`${form} div.grid > :first-child`)].find((el) => el.textContent!.trim().startsWith(words))!;
      cell.parentElement!.scrollIntoView({ block: 'center' });
    }, [FORM, caption] as const);
    await page.waitForTimeout(300);
  };
  const picture = async (page: Page, name: string) => {
    const file = `hire-details-${page.viewportSize()!.width}-${name}.png`;
    await page.screenshot({ path: join(evidence, file) });
    pictures.push(file);
  };
  /** Records from before `act` until the page has nothing left to do after it. */
  const record = async (page: Page, act: () => Promise<unknown>) => {
    // `main` is what scrolls: a page that grows by a line somewhere shows in it.
    await watchStill(page, PARTS, 'main');
    await page.waitForTimeout(200);
    await act();
    await page.waitForTimeout(600);
    const { frames, places } = await stillSeen(page);
    return { frames, parts: Object.keys(places).length, moved: moved(places) };
  };
  const answered = (page: Page) => page.locator(FORM).getByText(G.loading, { exact: true }).first().waitFor({ state: 'hidden' });
  const stands = (label: string, seen: Awaited<ReturnType<typeof record>>) => {
    checks[label] = { ...(checks[label] as object), ...seen };
    save();
    expect.soft(seen.parts, `${label}: every row is measured`).toBeGreaterThan(40);
    expect.soft(seen.frames, `${label}: over many frames`).toBeGreaterThan(20);
    expect.soft(seen.moved, `${label}: nothing moves`).toEqual([]);
  };
  /** The answer arrives while everything is recorded. */
  const arrives = async (label: string, page: Page, gate: { now: ReturnType<typeof hold> }, name: string) => {
    await centre(page, 'Position');
    const before = await groupRow(page);
    await picture(page, `${name}-1-waiting`);
    const seen = await record(page, async () => { gate.now.letGo(); await answered(page); });
    const after = await groupRow(page);
    await picture(page, `${name}-2-answered`);
    checks[label] = { before, after };
    stands(label, seen);
    expect.soft(before.box, `${label}: the box is there while the answer is awaited`).not.toBeNull();
    expect.soft(before.says, label).toBe(G.loading);
    expect.soft(after.box, `${label}: the same box, whatever is in it`).toEqual(before.box);
    return after;
  };
  /** The rows stand 16 px inside the card. */
  const inside = (label: string, line: { left: number; right: number } | null) => {
    expect.soft(line, `${label}: the line under the box`).not.toBeNull();
    expect.soft(Math.min(line?.left ?? 0, line?.right ?? 0), `${label}: space to the edges of the card`).toBeGreaterThanOrEqual(16);
  };

  try {
    // ── 1. Nothing published: HR chooses ────────────────────────────────────────────────────────────────────────────
    for (const viewport of SIZES) {
      const { width } = viewport, gate = { now: hold() };
      const page = await open(nadia, viewport, gate);
      const after = await arrives(`${width}: nothing published`, page, gate, 'none');
      inside(`${width}: nothing published`, after.line);
      expect.soft(after.says).toContain(G.preparation);
      const group = page.locator(FORM).getByLabel('Business Group', { exact: true });
      expect(await group.inputValue(), 'the stored value').toBe(stored);

      // A Business Group is chosen, then the join date is changed: the same question for another day.
      await group.selectOption(chosen);
      await page.locator(`${FORM} textarea`).fill('Fictional correction');
      const review = page.locator(FORM).getByRole('button', { name: H.review, exact: true });
      expect(await review.isEnabled()).toBe(true);
      await centre(page, 'Position');
      gate.now = hold();
      const next = page.locator('#hire-information-hiredOn'), seen = await record(page, async () => {
        // Typed without the browser's own scrolling to the field, which is not the page moving.
        await next.evaluate((el: HTMLInputElement, value) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }, day(-70));
        await expect.poll(() => gate.now.asked.length, { timeout: 90_000 }).toBeGreaterThan(0);
        await page.waitForTimeout(300);
        expect.soft(await review.isEnabled(), 'not before it is known whether the choice counts').toBe(false);
        expect.soft(await group.evaluateAll((lists) => lists.map((list) => (list as HTMLSelectElement).value)), 'the choice stays on screen').toEqual([chosen]);
        gate.now.letGo();
        await expect.poll(() => review.isEnabled(), { timeout: 90_000 }).toBe(true);
      });
      stands(`${width}: another join date`, seen);
      expect.soft(gate.now.asked[0]).toContain(day(-70));
      expect.soft(await page.locator(`${FORM} input[type="hidden"][name="businessUnitId"]`).inputValue(), 'the choice is what is saved').toBe(chosen);

      // The recording sees a row that is pushed down.
      const pushed = await record(page, () => page.evaluate((form) => {
        const row = document.createElement('p');
        row.style.height = '10px';
        document.querySelector(`${form} div.grid > label`)!.closest('.grid')!.parentElement!.before(row);
      }, FORM));
      checks[`${width}: pushed down on purpose`] = { parts: pushed.parts, moved: pushed.moved.length };
      expect(pushed.moved.length, 'a pushed row is seen').toBeGreaterThan(40);
      await page.context().close();
    }

    // ── 2. The answer does not come ─────────────────────────────────────────────────────────────────────────────────
    for (const viewport of SIZES) {
      const label = `${viewport.width}: no answer`, gate = { now: hold(true) };
      const page = await open(nadia, viewport, gate);
      const after = await arrives(label, page, gate, 'failed');
      expect.soft(after.state, label).toBe('unavailable');
      expect.soft(after.says, `${label}: the stored value, and that it could not be checked`).toBe(`Fictional Consumer Group ${G.unavailable}`);
      inside(label, after.line);
      await page.context().close();
    }

    // ── 3. A mapping in use from today, for the first company only ──────────────────────────────────────────────────
    const maker = adminCtx(b), checker = { ...maker, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    const id = await prepareCompanyOrganisationRun(maker, { kind: 'mapping', companyIds: [b.companyId], effectiveOn: day(0), changes: [{ companyId: b.companyId, businessUnitId: chosen, parentCompanyId: null }] });
    const { run } = await companyOrganisationRunReport(checker, id);
    await decideCompanyOrganisationRun(checker, { id, digest: run.digest, approve: true, reason: 'Reviewed exact fictional scope and mapping' });
    let result = await processCompanyOrganisationRun(maker, id);
    for (let i = 0; result.state === 'staging' && i < 20; i++) result = await processCompanyOrganisationRun(maker, id);
    expect(result.state).toBe('published');
    for (const [name, employmentId, state] of [['kept', nadia, 'kept'], ['set', hana, 'set'], ['open', ravi, 'open']] as const) for (const viewport of SIZES) {
      const label = `${viewport.width}: ${name}`, gate = { now: hold() };
      const page = await open(employmentId, viewport, gate);
      const after = await arrives(label, page, gate, name);
      expect.soft(after.state, label).toBe(state);
      if (name === 'kept') expect.soft([after.stored, after.says], `${label}: the stored value stays`).toEqual(['Fictional Consumer Group', 'Fictional Consumer Group']);
      expect.soft(await page.locator(FORM).getByLabel('Business Group', { exact: true }).count(), `${label}: nobody can choose one`).toBe(0);
      // The parent company, the group and the version are in the folded part at the foot of the form.
      const details = page.locator(`${FORM} details`), tags = details.getByRole('region', { name: G.title, exact: true });
      expect.soft(await tags.isVisible(), `${label}: folded`).toBe(false);
      await details.locator('summary').click();
      await tags.waitFor();
      const space = await tags.evaluate((el) => {
        const at = el.getBoundingClientRect(), card = el.closest('form')!.getBoundingClientRect();
        return Math.round(Math.min(at.left - card.left, card.right - at.right));
      });
      expect.soft(space, `${label}: space to the edges of the card`).toBeGreaterThanOrEqual(16);
      expect.soft(await tags.innerText(), label).toContain(name === 'set' ? 'Fictional Acme Trading Sdn Bhd' : name === 'kept' ? G.historical : G.groupingHint);
      if (name === 'set') await picture(page, 'set-3-details');
      await page.context().close();
    }
    checks.complete = true;
  } finally {
    save();
  }
  expect(pictures).toHaveLength(22);
  await server.stop();
}, 900_000);
