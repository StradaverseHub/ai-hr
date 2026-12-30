/**
 * New Event, its Record history mode and the movement edit form hold still while Group structure answers, in a real browser
 * against the real pages (Turbopack preview, test database), at 1440 and 390 wide.
 *
 * The form asks Group structure after it is drawn: once for its own rows and once for Record history. Those answers are held
 * back here, every frame notes where each row, heading, field and button of the page stands, and how long the page is, from
 * before the answer until after it, and nothing may have stood in two places. For every answer:
 *   · nothing published: HR chooses, then changes the date;
 *   · the answer does not come (the request fails);
 *   · a mapping in use from today: a value from it, a date before it (the stored value is kept), a company it does not name.
 * Then a type that asks for the change and a document, Resignation, and Entity Transfer to another company.
 *
 * At each width one row is pushed down on purpose and the same recording must show it: a recording that sees nothing proves
 * nothing. What is posted: test/new-event-group.dom.test.tsx. Fictional fixtures only; every date is counted from the HR day.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { createBusinessUnit, createDepartment } from '../core/admin';
import { companyOrganisationRunReport, decideCompanyOrganisationRun, prepareCompanyOrganisationRun, processCompanyOrganisationRun } from '../core/company-organisation';
import { createMovementEvent, movementHistory } from '../core/movement';
import { saveMovementEventType } from '../core/movement-type';
import { hireEmployee } from '../core/org';
import { setLabelGlobal } from '../core/system-labels';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { movementPageHref } from '../lib/personnel-movement-navigation';
import en from '../messages/en.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { stillSeen, watchStill } from './helpers/holds-still';
import { day } from './helpers/movement-historical-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
type Size = (typeof SIZES)[number];
const SCREENS = ['new', 'history', 'edit'] as const;
type Screen = (typeof SCREENS)[number];
const FORM = ':is(#section-movement-new-event, #section-movement-edit-event) form';
const COMPARISON = `${FORM} [data-field="businessUnitId"]`, HISTORY = `${FORM} [data-field="history.businessUnitId"]`;
/** The whole page: every row and caption of the form, its headings, fields and buttons, and the cards above and below. Not the
 *  Business Group's own list, which only one answer has: its box is compared below. Its row, its caption and its file are in. */
const OWN_LIST = '[data-field$="businessUnitId"] :is(select, button)';
const PARTS = `main :is(h1, h2, h3, label, summary, textarea, a), main :is(button, select, input:not([type="hidden"])):not(${OWN_LIST}), ${FORM} div.grid, ${FORM} div.grid > :first-child`;
const G = en.derivedOrganisation, F = en.people.detail.movement.form, K = en.people.detail.movement.eventType;

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
/** What was on screen when an expectation failed. */
let onFailure: (() => Promise<unknown>) | undefined;
afterEach(async ({ task }) => { if (task.result?.state === 'fail') await onFailure?.().catch(() => undefined); });
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'new event rendered cleanup failed');
}, 30_000);

/** The questions to Group structure: kept waiting until `letGo`, then answered, or cut off when `fail`. */
const hold = (fail = false) => {
  let letGo = () => {};
  const held = new Promise<void>((done) => { letGo = done; });
  return { fail, held, letGo, asked: [] as string[], done: 0 };
};
type Gate = { now: ReturnType<typeof hold> };

/** The Business Group box of the mode on screen, its line, and what the row says. */
const groupRow = (page: Page, screen: Screen) => page.evaluate(([row, form, ...lines]) => {
  const cell = document.querySelector<HTMLElement>(row), card = document.querySelector(form)!.getBoundingClientRect();
  if (!cell) return null;
  const line = [...cell.querySelectorAll<HTMLElement>('span')].find((el) => el.childElementCount === 0 && getComputedStyle(el).visibility === 'visible' && lines.includes(el.textContent ?? ''));
  const box = cell.querySelector<HTMLElement>('select, button[aria-haspopup], [data-business-group], [data-testid^="readonly-"]'), at = box?.getBoundingClientRect(), words = line?.getBoundingClientRect();
  return {
    box: at ? [at.x, at.y, at.width, at.height].map(Math.round) : null,
    line: words ? { says: line!.textContent, space: Math.round(Math.min(words.left - card.left, card.right - words.right)) } : null,
    says: box?.dataset.businessGroup ? box.innerText.replace(/\s+/g, ' ').trim() : null,
    state: box?.dataset.businessGroup ?? (box ? 'choose' : null),
    before: (cell.children[1] as HTMLElement | undefined)?.innerText.trim() ?? null,
  };
}, [screen === 'history' ? HISTORY : COMPARISON, FORM, G.preparation, G.derived, G.unavailable]);

it('nothing on New Event, Record history or the edit form moves when Group structure answers, at 1440 and 390 wide', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-new-event-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── Fictional data ────────────────────────────────────────────────────────────────────────────────────────────────
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = await entitledCtx(b);
  await owner.db.update(s.company).set({ country: 'MY', legalName: 'Fictional Acme Trading Sdn Bhd' }).where(eq(s.company.id, b.companyId));
  const [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Logistics Sdn Bhd', country: 'MY' }).returning({ id: s.company.id });
  const { id: harbourSales } = await createDepartment(ctx, { companyId: harbour, name: 'Harbour Sales' });
  const { id: harbourYard } = await createDepartment(ctx, { companyId: harbour, name: 'Harbour Yard' });
  const { id: stored } = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'CONS', name: 'Fictional Consumer Group' });
  const { id: chosen } = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'RETL', name: 'Fictional Retail Group' });
  await setLabelGlobal(ctx, { kind: 'business_unit', labelId: chosen, isGlobal: true });
  await saveMovementEventType(ctx, { label: 'Fictional Redeployment', behaviourKind: 'transfer', fieldRules: [{ field: 'businessUnitId', included: true, editable: true, mustChange: true, document: 'optional' }] });
  const hire = (fullName: string, employeeCode: string, hiredOn: string, more: Record<string, unknown> = {}) => hireEmployee(ctx, {
    person: { fullName, primaryEmail: `${employeeCode.toLowerCase()}@fixture.invalid` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn, employeeCode, ...more,
  } as never);
  const hr = await hire('Fictional Officer Amir', 'FIC00001', day(-900));
  await owner.db.update(s.appUser).set({ personId: hr.personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const { employmentId: nadia } = await hire('Fictional Nadia Rahman', 'FIC00142', day(-80), { businessUnitId: stored });
  const { employmentId: ravi } = await hire('Fictional Ravi Kumar', 'FIC00145', day(-80), { companyId: harbour, departmentId: harbourSales });
  /** A Transfer twenty days ago, which the edit form opens. */
  const moved: Record<string, string> = {};
  for (const [employmentId, departmentId] of [[nadia, b.deptB], [ravi, harbourYard]]) {
    await createMovementEvent(ctx, { employmentId, kind: 'transfer', departmentId, effectiveDate: day(-20) } as never);
    moved[employmentId] = (await movementHistory(ctx, employmentId)).find((row) => row.kind === 'transfer')!.id;
  }

  // ── The browser ───────────────────────────────────────────────────────────────────────────────────────────────────
  const origin = 'http://127.0.0.1:3181';
  preview = new OwnedVisualPreview(origin, join(evidence, 'new-event-preview.log'), signal, evidence);
  const server = preview;
  // Playwright hides scrollbars unless told not to; one that comes or goes would move everything beside it.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await server.start();
  const checks: Record<string, unknown> = {}, pictures: string[] = [];
  const write = () => writeFileSync(join(evidence, 'new-event-still.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, pictures, checks }, null, 1));

  /** Opens a form with the answers held back: the rows are drawn and Group structure has been asked. */
  const open = async (screen: Screen, employmentId: string, viewport: Size, gate: Gate) => {
    const context = await browser!.newContext({ viewport });
    await context.addInitScript(() => localStorage.setItem('theme', 'light'));
    // How far down the form its foot stands, on every frame from the first one that shows it: also before the page can be used.
    await context.addInitScript((form) => {
      const stood: number[] = ((window as unknown as { footStood: number[] }).footStood = []);
      const look = () => {
        const card = document.querySelector<HTMLElement>(form), foot = card?.querySelector<HTMLElement>(':scope > details')?.getBoundingClientRect();
        if (foot?.height) { const at = Math.round(foot.top - card!.getBoundingClientRect().top); if (stood.at(-1) !== at) stood.push(at); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, FORM);
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    onFailure = async () => {
      await page.screenshot({ path: join(evidence, 'new-event-failure.png') });
      writeFileSync(join(evidence, 'new-event-failure.html'), await page.content());
    };
    const mine = new Map<unknown, Gate['now']>();
    const over = (request: unknown) => { const asked = mine.get(request); if (asked) asked.done++; };
    page.on('requestfinished', over);
    page.on('requestfailed', over);
    await page.route((url) => url.pathname.startsWith('/admin/personnel/'), async (route) => {
      const request = route.request(), sent = request.headers()['next-action'] ? request.postData() ?? '' : '';
      if (!sent.includes('"asOf"')) return route.continue();
      const now = gate.now;
      now.asked.push(sent);
      mine.set(request, now);
      await now.held;
      return now.fail ? route.abort() : route.continue();
    });
    const href = screen === 'edit' ? movementPageHref(employmentId, 'edit', moved[employmentId]) : movementPageHref(employmentId, 'new');
    expect((await server.goto(page, href, { waitUntil: 'load', timeout: 180_000 }))?.status()).toBe(200);
    // While the page arrives in parts, the form is there twice: on the page and in the part not yet moved in.
    await expect.poll(async () => [await page.locator('div[hidden][id^="S:"]').count(), await page.locator(FORM).count()], { timeout: 90_000, message: 'the form has arrived' }).toEqual([0, 1]);
    await page.locator(FORM).waitFor();
    await expect.poll(() => gate.now.asked.length, { timeout: 90_000, message: 'Group structure is asked' }).toBeGreaterThan(0);
    await page.waitForLoadState('load');
    await page.waitForTimeout(1_000); // the shell's own entrance
    if (screen === 'history') {
      // A real press, while Group structure has not answered. It used to be lost: test/movement-history-editor.browser.test.tsx.
      await page.locator(`${FORM} input[name="recordHistory"]`).click();
      await page.locator(`${FORM} [name="history.locationId"]`).waitFor();
      await page.waitForTimeout(300);
    }
    // Chrome keeps its place in a scrolled page by itself when something above it grows; Safari on an iPhone does not.
    await page.locator('main').evaluate((el) => { el.style.overflowAnchor = 'none'; });
    return page;
  };
  /** Typed without the browser's own scrolling to the field, which is not the page moving. */
  const setDate = (page: Page, value: string) => page.locator(`${FORM} input[name="effectiveDate"]`).evaluate((el: HTMLInputElement, next) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  const pickKind = async (page: Page, label: string) => {
    await page.locator(`${FORM} [data-enter-owner="combobox"]:has(input[name="kind"]) button[aria-haspopup="listbox"]`).click();
    await page.getByRole('option', { name: label, exact: true }).click();
    await page.waitForTimeout(300);
  };
  /** Puts the Business Group and its neighbours in the middle of the screen, on the old form as well. */
  const centre = async (page: Page, screen: Screen) => {
    await page.locator(`${FORM} ${screen === 'history' ? '[name="history.positionId"]' : '[data-field="departmentId"]'}`).first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
  };
  const picture = async (page: Page, name: string) => {
    const file = `new-event-${page.viewportSize()!.width}-${name}.png`;
    await page.screenshot({ path: join(evidence, file) });
    pictures.push(file);
  };
  /** Every answer has arrived: Next.js sends the questions one after another. */
  const settled = async (page: Page, gate: Gate) => {
    for (let quiet = 0, seen = -1, tries = 0; quiet < 4; tries++) {
      if (tries > 400) throw new Error(`Group structure: ${gate.now.done} of ${gate.now.asked.length} questions were answered`);
      await page.waitForTimeout(150);
      const { asked, done } = gate.now;
      quiet = asked.length > 0 && done === asked.length && done === seen ? quiet + 1 : 0;
      seen = done;
    }
  };
  /** Records from before `act` until the page has nothing left to do after it. Save may switch off and on again. */
  const record = async (page: Page, act: () => Promise<unknown>) => {
    // `main` is what scrolls: a page that grows by a line somewhere shows in it.
    await watchStill(page, PARTS, 'main');
    await page.waitForTimeout(200);
    await act();
    await page.waitForTimeout(500);
    const { frames, places } = await stillSeen(page);
    const stood = Object.entries(places).map(([name, lines]) => [name, lines.map((line) => line.replace(/ off$/, '')).filter((line, i, all) => line !== all[i - 1])] as const);
    const uneven = stood.filter(([, lines]) => lines.length !== 1);
    // Another company has other choices, so the form puts a new list in the place of the old one. A pair counts as one swap
    // when both stood in one place only and that is the same place; anything else that comes or goes has moved.
    const fresh = uneven.filter(([, lines]) => lines.length === 2 && lines[0] === 'not there'), swapped = new Set<string>();
    for (const [name, lines] of uneven) {
      if (lines.length !== 2 || lines[1] !== 'gone') continue;
      const other = fresh.find(([next, at]) => !swapped.has(next) && at[1] === lines[0] && next.split(' ')[0] === name.split(' ')[0]);
      if (other) swapped.add(name).add(other[0]);
    }
    const shifted = uneven.filter(([name]) => !swapped.has(name));
    const drop = Math.max(0, ...shifted.map(([, lines]) => {
      const tops = lines.filter((line) => /^-?\d+ -?\d+ \d+ \d+$/.test(line)).map((line) => Number(line.split(' ')[1]));
      return tops.length > 1 ? Math.max(...tops) - Math.min(...tops) : 0;
    }));
    return { frames, parts: stood.length, moved: shifted.length, swapped: swapped.size / 2, drop, first: shifted.slice(0, 5) };
  };
  const stands = (label: string, seen: Awaited<ReturnType<typeof record>>, swapped = 0) => {
    checks[label] = { ...(checks[label] as object), ...seen };
    write();
    expect.soft(seen.parts, `${label}: the whole page is measured`).toBeGreaterThan(30);
    expect.soft(seen.frames, `${label}: over many frames`).toBeGreaterThan(20);
    expect.soft({ moved: seen.moved, drop: seen.drop }, `${label}: nothing moves`).toEqual({ moved: 0, drop: 0 });
    expect.soft(seen.swapped, `${label}: lists replaced where they stood`).toBe(swapped);
  };
  /** The answers arrive while everything is recorded. */
  const arrives = async (label: string, page: Page, screen: Screen, gate: Gate, name?: string) => {
    await centre(page, screen);
    const before = await groupRow(page, screen);
    if (name) await picture(page, `${name}-1-waiting`);
    const seen = await record(page, async () => { gate.now.letGo(); await settled(page, gate); });
    const after = await groupRow(page, screen);
    if (name) await picture(page, `${name}-2-answered`);
    checks[label] = { before, after };
    stands(label, seen);
    expect.soft(before?.says, `${label}: the box is there while the answer is awaited`).toBe(G.loading);
    expect.soft(after?.box, `${label}: the same box, whatever is in it`).toEqual(before?.box);
    // The rows stand 16 px inside the card.
    if (after?.line) expect.soft(after.line.space, `${label}: space to the edges of the card`).toBeGreaterThanOrEqual(16);
    return after;
  };
  const posted = (page: Page) => page.locator(FORM).evaluate((form: HTMLFormElement) => [...new FormData(form).entries()].filter(([name, value]) => name.endsWith('businessUnitId') && typeof value === 'string' && value));

  /** One answer on the three forms at both widths. `date` is set while the first answer is still held back. */
  const everywhere = async (name: string, state: string, employmentId: string, options: { fail?: boolean; date?: Partial<Record<Screen, string>> } = {}, then?: (page: Page, screen: Screen, gate: Gate, label: string) => Promise<void>) => {
    for (const screen of SCREENS) for (const viewport of SIZES) {
      const label = `${viewport.width} ${screen}: ${name}`, gate: Gate = { now: hold(options.fail) };
      const page = await open(screen, employmentId, viewport, gate), date = options.date?.[screen];
      if (date) await setDate(page, date);
      const after = await arrives(label, page, screen, gate, screen === 'new' || name === 'none' || name === 'set' ? `${screen}-${name}` : undefined);
      expect.soft(after?.state, label).toBe(state);
      const known = await posted(page);
      expect.soft(known, `${label}: what is posted`).toEqual(state === 'choose' && screen !== 'history' ? [['businessUnitId', stored]] : []);
      if (state === 'choose') expect.soft(after?.line?.says, label).toBe(G.preparation);
      if (state === 'kept') expect.soft(after?.says, `${label}: the stored value stays`).toBe(screen === 'history' ? F.historyUnchanged : after?.before);
      if (state === 'unavailable') expect.soft(after?.line?.says, label).toBe(G.unavailable);
      // Group structure answers with the group's code where it has one (organisationDisplayTx); the stored side shows its name.
      if (state === 'set') expect.soft([after?.says, after?.line?.says], label).toEqual(['RETL', G.derived]);
      await then?.(page, screen, gate, label);
      await page.context().close();
    }
  };

  try {
    // ── The record-only choice: there from the first paint, and in its place when a choice takes it away and gives it back ──
    for (const viewport of SIZES) {
      const label = `${viewport.width} record only`, gate: Gate = { now: hold() };
      const page = await open('new', nadia, viewport, gate);
      gate.now.letGo();
      await settled(page, gate);
      const foot = await page.evaluate(() => (window as unknown as { footStood: number[] }).footStood);
      checks[`${label}: the foot of the form since the first paint`] = foot;
      write();
      expect.soft(foot, `${label}: the form is as long as it was first drawn`).toHaveLength(1);
      const tick = page.locator(`${FORM} input[name="recordOnly"]`), saveIt = page.locator(FORM).getByRole('button', { name: F.save, exact: true });
      const department = (value: string) => page.locator(`${FORM} select[name="departmentId"]`).evaluate((el: HTMLSelectElement, next) => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, next);
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      await tick.click();
      expect.soft([await tick.isChecked(), await saveIt.isEnabled()], `${label}: one press ticks it, and Save is there`).toEqual([true, true]);
      await picture(page, 'record-only-1-ticked');
      stands(`${label}, a department is chosen`, await record(page, () => department(b.deptA)));
      expect.soft([await tick.isDisabled(), await tick.isChecked(), await saveIt.isEnabled()], `${label}: nothing to tick for a change`).toEqual([true, false, true]);
      await picture(page, 'record-only-2-a-change');
      stands(`${label}, the recorded department again`, await record(page, () => department(b.deptB)));
      expect.soft(await tick.isEnabled(), label).toBe(true);
      await page.context().close();
    }

    // ── 1. Nothing published: HR chooses, then changes the date, which asks the same questions for another day ───────
    await everywhere('none', 'choose', nadia, {}, async (page, screen, gate, label) => {
      const field = screen === 'history' ? 'history.businessUnitId' : 'businessUnitId', group = page.locator(`${screen === 'history' ? HISTORY : COMPARISON} select`);
      if (await group.count() === 0) return; // the old Record history has no such row to point at
      await group.selectOption(chosen);
      const saveIt = page.locator(FORM).getByRole('button', { name: screen === 'edit' ? F.saveCorrection : F.save, exact: true });
      await centre(page, screen);
      gate.now = hold();
      const seen = await record(page, async () => {
        await setDate(page, day(-10));
        await expect.poll(() => gate.now.asked.length, { timeout: 90_000 }).toBeGreaterThan(0);
        await page.waitForTimeout(300);
        expect.soft(await saveIt.isEnabled(), `${label}: not saved before it is known whether the choice counts`).toBe(false);
        expect.soft(await group.evaluateAll((lists) => lists.map((list) => (list as HTMLSelectElement).value)), `${label}: the choice stays on screen`).toEqual([chosen]);
        gate.now.letGo();
        await settled(page, gate);
      });
      stands(`${label}, another date`, seen);
      expect.soft(await saveIt.isEnabled(), label).toBe(true);
      expect.soft(await posted(page), `${label}: the choice is what is saved`).toEqual([[field, chosen]]);

      // The recording sees a row that is pushed down.
      const pushed = await record(page, () => page.evaluate((form) => {
        const row = document.createElement('p');
        row.style.height = '10px';
        document.querySelector(form)!.prepend(row);
      }, FORM));
      checks[`${label}, pushed down on purpose`] = { parts: pushed.parts, moved: pushed.moved, drop: pushed.drop };
      expect(pushed.moved, 'a pushed row is seen').toBeGreaterThan(20);
      expect(pushed.drop, 'by how much').toBe(10);
    });

    // ── 2. The answer does not come ─────────────────────────────────────────────────────────────────────────────────
    await everywhere('failed', 'unavailable', nadia, { fail: true });

    // ── 3. A type that asks for the change and a document ───────────────────────────────────────────────────────────
    const typed = async (kind: string, name: string) => {
      for (const viewport of SIZES) {
        const label = `${viewport.width} ${kind}: ${name}`, gate: Gate = { now: hold() };
        const page = await open('new', nadia, viewport, gate);
        await pickKind(page, kind);
        await arrives(label, page, 'new', gate, `${kind.replace(/\W+/g, '-').toLowerCase()}-${name}`);
        await page.context().close();
      }
    };
    await typed('Fictional Redeployment', 'none');
    await typed(K.resignation, 'none');

    // ── 4. A mapping in use from today, for the first company only ─────────────────────────────────────────────────
    const maker = adminCtx(b), checker = { ...maker, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    const id = await prepareCompanyOrganisationRun(maker, { kind: 'mapping', companyIds: [b.companyId], effectiveOn: day(0), changes: [{ companyId: b.companyId, businessUnitId: chosen, parentCompanyId: null }] });
    const { run } = await companyOrganisationRunReport(checker, id);
    await decideCompanyOrganisationRun(checker, { id, digest: run.digest, approve: true, reason: 'Reviewed exact fictional scope and mapping' });
    let result = await processCompanyOrganisationRun(maker, id);
    for (let i = 0; result.state === 'staging' && i < 20; i++) result = await processCompanyOrganisationRun(maker, id);
    expect(result.state).toBe('published');
    await everywhere('set', 'set', nadia, { date: { edit: day(0) } }, async (page, screen, _gate, label) => {
      // The parent company, the group and the version are in the folded part at the foot of the form.
      const details = page.locator(`${FORM} > details`), tags = page.locator(FORM).getByRole('region', { name: G.title, exact: true });
      expect.soft(await tags.isVisible(), `${label}: folded`).toBe(false);
      if (await details.count() === 0) return;
      await details.locator('summary').click();
      await tags.waitFor();
      expect.soft(await tags.innerText(), label).toContain('Fictional Acme Trading Sdn Bhd');
      if (screen === 'new') await picture(page, 'new-set-3-details');
    });
    await everywhere('kept', 'kept', nadia, { date: { new: day(-30), history: day(-30) } });
    await everywhere('open', 'open', ravi, { date: { edit: day(0) } });
    await typed('Fictional Redeployment', 'set');
    await typed(K.resignation, 'set');

    // ── 5. Entity Transfer: another company is chosen, which is not in the mapping ──────────────────────────────────
    for (const viewport of SIZES) {
      const label = `${viewport.width} entity transfer: another company`, gate: Gate = { now: hold() };
      const page = await open('new', nadia, viewport, gate);
      await pickKind(page, K.entityTransfer);
      gate.now.letGo();
      await settled(page, gate);
      await centre(page, 'new');
      gate.now = hold();
      const seen = await record(page, async () => {
        await page.locator(`${FORM} select[name="companyId"]`).evaluate((el: HTMLSelectElement, next) => {
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, next);
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }, harbour);
        await expect.poll(() => gate.now.asked.length, { timeout: 90_000 }).toBeGreaterThan(0);
        await page.waitForTimeout(300);
        gate.now.letGo();
        await settled(page, gate);
      });
      stands(label, seen, 5); // department, position, job grade, location and reporting manager
      expect.soft((await groupRow(page, 'new'))?.says, label).toBe(G.pending);
      await page.context().close();
    }
    checks.complete = true;
  } finally {
    write();
  }
  expect(pictures).toHaveLength(58);
  await server.stop();
}, 1_200_000);
