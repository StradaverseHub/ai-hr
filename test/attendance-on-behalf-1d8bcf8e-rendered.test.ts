/**
 * Board 1d8bcf8e — ATTENDANCE › APPROVE ON BEHALF RENDERED in a real browser against the real page (Turbopack preview, test
 * database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · On a laptop and a phone, in the three looks and in all six languages, nothing is cut off: neither the page nor the list
 *    slides sideways, and Review stands inside the approver's card.
 *  · The decision form HOLDS STILL: a missing remark, a refusal and the wait for the answer move no field and no button.
 *  · Opening an approver, reviewing, approving and rejecting work by mouse and by keyboard, and come back to the same filters
 *    with the same approver open and the numbers read again.
 *  · A person without the permission sees no name.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import type { SessionContext } from '../db/client';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { saveAttendanceWorkflow } from '../core/attendance-workflow';
import { addDaysIso } from '../core/leave-escalation';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { ON_BEHALF_APPROVE_PATH as PATH } from '../lib/attendance-on-behalf-query';
import { todayInKualaLumpur } from '../lib/hr-date';
import { UI_THEME_COOKIE, UI_THEMES } from '../lib/ui-theme';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { canDraw } from './helpers/script-fonts';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '1d8bcf8e rendered cleanup failed');
}, 30_000);

const SIZES = { laptop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } } as const;
type Size = keyof typeof SIZES;
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });

/** How far the page and the lists slide sideways, and how many Review links are not whole inside their card and the window. */
const cutOff = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, doc = document.documentElement;
  const links = [...main.querySelectorAll<HTMLElement>('[data-testid="on-behalf-review-link"]')];
  const inside = (el: HTMLElement) => { const box = el.getBoundingClientRect(), card = el.closest('[data-testid="on-behalf-approver"]')!.getBoundingClientRect(); return box.width > 0 && box.left >= Math.max(0, card.left) && box.right <= Math.min(window.innerWidth, card.right); };
  return { page: Math.max(0, doc.scrollWidth - doc.clientWidth), main: Math.max(0, main.scrollWidth - main.clientWidth),
    list: Math.max(0, ...[...main.querySelectorAll('table')].map((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)), beyond: links.filter((l) => !inside(l)).length };
});
const NOTHING = { page: 0, main: 0, list: 0, beyond: 0 };
/** Where every field and button of the filter and of the decision stands, and how large it is. */
const places = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, scrolled = main.scrollTop + window.scrollY;
  return Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-testid="on-behalf-filter"] :is(input:not([type="hidden"]), select, button, a), [data-testid="on-behalf-review"] :is(textarea, button)')]
    .filter((el) => !el.closest('[role="dialog"]')).map((el): [string, number[]] => { const r = el.getBoundingClientRect(); return [el.getAttribute('value') ?? el.getAttribute('name') ?? el.getAttribute('aria-labelledby') ?? el.textContent!, [r.x, r.y + scrolled, r.width, r.height]]; }));
});
type Places = Awaited<ReturnType<typeof places>>;
/** What stands somewhere else than before, with both places. A row can end on half a pixel, and what is added back for the scrolling is
 *  then rounded either way: a whole pixel counts as moved, less does not. */
const movedFrom = (before: Places, now: Places) => [...new Set([...Object.keys(before), ...Object.keys(now)])]
  .filter((name) => !before[name] || !now[name] || now[name].some((n, i) => Math.abs(n - before[name]![i]!) >= 0.75)).map((name) => ({ name, before: before[name] ?? null, now: now[name] ?? null }));

it('fits, holds still, decides and comes back, in every look and language', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-1d8bcf8e-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), admin = adminCtx(b);
  await setModule(b.tenantId, 'attendance', 'active');
  await owner.db.update(s.company).set({ legalName: 'Contoh Retail Sdn Bhd' }).where(eq(s.company.id, b.companyId));
  let made = 0;
  const person = async (name: string, role: 'employee' | 'hr_admin' = 'employee') => {
    const hired = await hireEmployee(admin, { person: { fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }, companyId: b.companyId, departmentId: b.deptB, employmentType: 'full_time', hiredOn: '2020-01-01' });
    await owner.db.update(s.employment).set({ employeeCode: `FIC-${String(++made).padStart(4, '0')}` }).where(eq(s.employment.id, hired.employmentId));
    const userId = await createAppUser(b.tenantId, hired.personId, role);
    return { ...hired, name, userId, ctx: { ...admin, userId, personId: hired.personId, roles: [role], grants: [{ role, companyId: null }] } as SessionContext };
  };
  type Person = Awaited<ReturnType<typeof person>>;
  const hr = await person('Hana Contoh HR', 'hr_admin'), last = await person('Citra Contoh Payroll', 'hr_admin');
  const ana = await person('Ana Contoh Lim'), ben = await person('Benjamin Contoh Lee'), long = await person('Muhammad Hafizuddin bin Abdul Rahman Contoh');
  const today = todayInKualaLumpur(), ids: string[] = [];
  const team = [['Nurul Aina Contoh', [ana, long]], ['Siti Contoh', [ana]], ['Letchumanan Contoh a/l Subramaniam', [ben]], ['Farah Contoh', [ben]]] as const;
  for (const [n, [name, approvers]] of team.entries()) {
    const who = await person(name);
    await saveAttendanceWorkflow(admin, { companyId: b.companyId, applicationType: 'irregularity', routingVersion: 4, code: `OB_${n}`, name: `Fictional workflow ${n}`, priority: 100 + n, active: true, criteria: { employeeIds: [who.employmentId] }, cc: [],
      stages: [approvers, [last]].map((people, i) => ({ name: `Level ${i + 1}`, mode: 'any_one' as const, sources: [{ kind: 'specific_employee' as const, employmentIds: people.map((p) => p.employmentId) }], hrAlternative: false })) });
    for (const back of [2, 3]) {
      const date = addDaysIso(today, -back);
      await checkIn(admin, { employmentId: who.employmentId, date, time: '08:00', manual: true });
      await checkOut(admin, { employmentId: who.employmentId, date, time: '17:00', manual: true });
      ids.push((await requestAttendanceCorrection(who.ctx, { employmentId: who.employmentId, date, checkIn: '09:00', checkOut: '18:00', reason: 'I forgot my card at home and signed the paper list at the gate.' })).correctionId);
    }
  }
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const [n, id] of ids.entries()) await tx.update(s.attendanceWorkflowRequest).set({ stageReachedAt: new Date(Date.now() - (n + 1) * 2 * 86_400_000) }).where(eq(s.attendanceWorkflowRequest.correctionId, id));
    // One of Benjamin's is overtime, as the list shows both kinds. It is only looked at.
    await tx.update(s.attendanceCorrection).set({ requestKind: 'self_overtime', requestedOtMinutes: 150 }).where(eq(s.attendanceCorrection.id, ids[7]!));
    await tx.update(s.attendanceWorkflowRequest).set({ applicationType: 'self_overtime' }).where(eq(s.attendanceWorkflowRequest.correctionId, ids[7]!));
    await tx.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, b.tenantId));
  });

  const origin = 'http://127.0.0.1:3188';
  preview = new OwnedVisualPreview(origin, join(evidence, '1d8bcf8e-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, '1d8bcf8e-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  const as = async (who: Person, size: Size, over: { locale?: string; theme?: string } = {}) => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: who.userId, url: origin }, { name: LOCALE_COOKIE, value: over.locale ?? 'en', url: origin }, ...(over.theme ? [{ name: UI_THEME_COOKIE, value: over.theme, url: origin }] : [])]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    return page;
  };
  /** The page to its end: `main` scrolls, not the window, so the window is made tall for the picture. */
  const whole = async (page: Page, name: string) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: size.width < 600 ? 3600 : 1600 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(evidence, `1d8bcf8e-${name}.png`) });
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  };
  const open = async (page: Page, query: Record<string, string> = {}) => {
    const qs = new URLSearchParams(query).toString();
    expect((await page.goto(`${origin}${PATH}${qs ? `?${qs}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // While a page streams in, its parts stand beside the frame of the page before they take their place.
    await page.waitForFunction(() => { const found = document.querySelectorAll<HTMLElement>('[data-testid="on-behalf-filter"]'); return found.length === 1 && found[0]!.offsetParent !== null; });
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => Object.keys(document.querySelector('[data-testid="on-behalf-filter"]')!).some((key) => key.startsWith('__reactFiber')));
    expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|attendanceApproveOnBehalf\.|\[\[/);
  };
  const at = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
  const words = (page: Page) => page.locator('main').innerText();

  // ── The three looks, on a laptop and a phone: closed, an approver open, a request under review ───────────────────────
  for (const theme of UI_THEMES) for (const size of Object.keys(SIZES) as Size[]) {
    const page = await as(hr, size, { theme });
    for (const [step, query] of [['1-list', {}], ['2-open', { open: ben.employmentId }], ['3-review', { open: ana.employmentId, review: ids[0]! }]] as const) {
      await open(page, query);
      await whole(page, `${theme}-${size}-${step}`);
      checks[`${theme} ${size} ${step}`] = await cutOff(page);
      save();
      expect(checks[`${theme} ${size} ${step}`], `${theme} ${size} ${step}`).toEqual(NOTHING);
    }
    await page.context().close();
  }

  // ── Every language ───────────────────────────────────────────────────────────────────────────────────────────────────
  for (const locale of locales) for (const size of Object.keys(SIZES) as Size[]) {
    const page = await as(hr, size, { locale });
    await open(page, { open: ana.employmentId, review: ids[0]! });
    await whole(page, `${locale}-${size}`);
    checks[`${locale} ${size} cut off`] = await cutOff(page);
    save();
    await page.context().close();
  }
  const drawn = locales.filter(canDraw);
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const locale of drawn) for (const size of Object.keys(SIZES)) expect(checks[`${locale} ${size} cut off`], `${locale} ${size}`).toEqual(NOTHING);

  // ── What a person does ───────────────────────────────────────────────────────────────────────────────────────────────
  for (const size of Object.keys(SIZES) as Size[]) {
    // On the laptop Nurul's two requests, on the phone Siti's two. What Ana approves herself waits for Citra next; what Hana
    // approves for her leaves Hana's page, as nobody decides two levels of one request.
    const page = await as(hr, size), [id, other] = size === 'laptop' ? [ids[0]!, ids[1]!] : [ids[2]!, ids[3]!];
    await open(page);
    expect(await words(page)).toContain(`${size === 'laptop' ? 8 : 7} requests are waiting, with 3 approvers`);
    expect(await page.evaluate(() => document.activeElement === document.body), 'nothing takes the keyboard when the page opens').toBe(true);
    // The filter: the dates open in their own panel, and no field moves while one is chosen.
    const before = await places(page);
    await page.getByRole('button', { name: /^Submitted Date/ }).click();
    await page.getByLabel('Submitted Date, from').fill(addDaysIso(today, -5));
    await page.screenshot({ path: join(evidence, `1d8bcf8e-${size}-dates.png`) });
    expect(await page.getByRole('dialog').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight; }), `${size}: the dates are whole on the screen`).toBe(true);
    await page.getByRole('button', { name: 'Done' }).click();
    checks[`${size} moved by the filter`] = movedFrom(before, await places(page));
    save();
    expect(checks[`${size} moved by the filter`]).toEqual([]);
    await page.getByLabel('Approver', { exact: true }).fill('Contoh');
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await soon(() => at(page)).toEqual({ approver: 'Contoh', from: addDaysIso(today, -5) });

    // By keyboard: the approver, then the request.
    const heading = page.getByRole('link', { name: /^Ana Contoh Lim/ });
    await heading.focus();
    await page.keyboard.press('Enter');
    await soon(() => at(page).open).toBe(ana.employmentId);
    await soon(() => heading.getAttribute('aria-expanded')).toBe('true');
    const link = page.locator(`[href*="review=${id}"]`);
    await link.focus();
    await page.keyboard.press('Enter');
    const review = page.getByTestId('on-behalf-review'), remarks = review.getByRole('textbox');
    await review.waitFor();
    expect(await review.innerText()).toContain('Proposed times: 09:00 to 18:00');
    expect(await review.innerText()).toContain('Assigned approver: Ana Contoh Lim. Next: Citra Contoh Payroll.');
    await page.waitForLoadState('networkidle');

    // A rejection without a remark is stopped in the browser, on the box itself.
    const still = await places(page), reject = review.getByRole('button', { name: 'Reject On Behalf' }), approve = review.getByRole('button', { name: 'Approve On Behalf' });
    const moved = async (when: string) => { checks[`${size} moved ${when}`] = movedFrom(still, await places(page)); save(); expect(checks[`${size} moved ${when}`], `${size}: ${when}`).toEqual([]); };
    await reject.click();
    expect(await remarks.evaluate((el: HTMLTextAreaElement) => [el === document.activeElement, el.validationMessage])).toEqual([true, 'Type a remark to reject this request.']);
    await moved('by a missing remark');

    // Someone else decides it first: the refusal stands beside the buttons, and what was typed stays.
    await remarks.fill('I saw the paper list');
    await decideAttendanceCorrection(ana.ctx, { correctionId: id, decision: 'approved', expectedStageIndex: 0, expectedParticipantSlot: '0:0' });
    let release!: () => void;
    const held = new Promise<void>((done) => { release = done; });
    await page.route(`${origin}${PATH}**`, async (route) => { if (route.request().method() === 'POST') await held; await route.continue(); });
    await approve.click();
    // Its words say Saving while the answer is awaited, so it is found by its state.
    await soon(() => review.locator('button[aria-busy="true"]').count()).toBe(1);
    expect(await reject.innerText()).toBe('Reject On Behalf');
    await moved('while it is sent');
    release();
    await review.getByRole('alert').waitFor();
    await page.unroute(`${origin}${PATH}**`);
    expect(await remarks.inputValue()).toBe('I saw the paper list');
    await whole(page, `${size}-refused`);
    await moved('by a refusal');

    // The next one is approved, or rejected on the phone, and the page comes back to the same place.
    await open(page, { approver: 'Contoh', open: ana.employmentId, review: other });
    await review.getByRole('textbox').fill('Agreed with Ana by phone');
    await (size === 'laptop' ? approve : reject).click();
    await soon(() => at(page)).toEqual({ approver: 'Contoh', open: ana.employmentId });
    await soon(() => page.locator('[data-sonner-toast]').count()).toBeGreaterThan(0);
    await whole(page, `${size}-decided`);
    const [saved] = await owner.db.select({ status: s.attendanceCorrection.status }).from(s.attendanceCorrection).where(eq(s.attendanceCorrection.id, other));
    const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '');
    if (size === 'laptop') {
      expect(saved!.status, 'the second person is asked next').toBe('pending');
      await soon(() => words(page)).toContain('7 requests are waiting, with 3 approvers');
      expect(await focused(), 'the keyboard is on the approver, who has two left').toContain('Ana Contoh Lim');
    } else {
      expect(saved!.status).toBe('rejected');
      // That was Ana's last one: her card is gone, the page says so, and the keyboard is on the new number.
      await soon(() => words(page)).toContain('6 requests are waiting, with 2 approvers');
      expect(await words(page)).toContain('Nothing is waiting for this approver that you may decide.');
      await soon(focused).toContain('6 requests are waiting');
    }
    await page.context().close();
  }

  // ── Nobody else ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const page = await as(ben, 'laptop');
  await page.goto(`${origin}${PATH}?open=${ana.employmentId}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
  await soon(() => words(page)).toContain('Your role does not have this permission.');
  expect(await words(page)).not.toContain('Ana Contoh Lim');
  await page.context().close();
  save();
  expect(errors).toEqual([]);
  await preview.stop();
}, 1_100_000);
