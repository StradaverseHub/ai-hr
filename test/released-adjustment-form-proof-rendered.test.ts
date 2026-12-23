/**
 * PROOF, not a feature test. Does the Leave Adjustments form apply an adjustment when HR presses Next on step 3, before
 * step 4 (Review & Process) has been used?
 *
 * The real page in a real browser (Turbopack preview, test database, fictional company). Steps 1 to 3 are filled in with
 * valid values and Next is pressed ONCE in one of four ways: a single click, Enter, Space, a double click. Each way has a
 * browser session and a reason of its own, and the answer is read from the database by that reason. All four are measured
 * before anything is judged, so one bad answer does not hide the others.
 *
 * The control goes first: step 4 is reached through the step bar, without Next, and Apply adjustment is pressed once. It
 * shows that these values can be applied, that reaching step 4 writes nothing by itself, and that the reading used for the
 * four answers does see an adjustment when there is one.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const L = en.admin.leave;
const PATH = '/admin/leave-config/adjustments';
const WAYS = ['single click', 'Enter', 'Space', 'double click'] as const;
type Way = (typeof WAYS)[number];
/** What the page itself saw: every press of a button of the form, and every time the form was sent and by which button. */
type Seen = { presses: { button: string; type: string; detail: number }[]; sent: string[] };
type Watched = Window & { __seen: Seen };

let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'released adjustment form proof cleanup failed');
}, 30_000);

/** Only listens, before the page's own listeners, and changes nothing. */
function installSeen() {
  const seen: Seen = { presses: [], sent: [] };
  (window as unknown as Watched).__seen = seen;
  const words = (el: Element | null | undefined) => (el?.textContent ?? '').trim();
  window.addEventListener('click', (e) => {
    const button = (e.target as Element | null)?.closest?.('button');
    if (button?.form) seen.presses.push({ button: words(button), type: button.type, detail: e.detail });
  }, true);
  window.addEventListener('submit', (e) => { seen.sent.push(words(e.submitter)); }, true);
}

it('pressing Next on step 3 applies nothing before step 4 is used', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-released-adjustment-form-proof');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const ctx = await entitledCtx(b);
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 3; i++) {
    people.push(await hireEmployee(ctx, {
      person: { fullName: `Fictional Person ${i}`, primaryEmail: `person${i}@fixture.invalid` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    }));
  }
  await owner.db.update(s.appUser).set({ personId: people[0].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'FICT1', name: 'Fictional Annual Leave', paid: true });

  /** What the database holds for one reason: the adjustments, and the leave records written by them. */
  const written = async (reason: string) => {
    const batches = await owner.db.select().from(s.leaveAdjustmentBatch).where(eq(s.leaveAdjustmentBatch.reason, reason));
    const records = await owner.db.select({ id: s.leaveLedger.id }).from(s.leaveLedger).where(eq(s.leaveLedger.reason, reason));
    return { adjustments: batches.length, leaveRecords: records.length };
  };

  const origin = 'http://127.0.0.1:3195';
  preview = new OwnedVisualPreview(origin, join(evidence, 'released-form-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();

  const formOf = (page: Page) => page.locator(`form:has(ol[aria-label="${L.adjustmentsFlowAria}"])`);
  const stepOf = async (page: Page) => ((await formOf(page).locator('ol button[aria-current="step"]').textContent()) ?? '').trim();
  const nextOf = (page: Page) => formOf(page).getByRole('button', { name: L.adjustmentsNext, exact: true });
  const applyOf = (page: Page) => formOf(page).getByRole('button', { name: L.adjustmentsSubmit, exact: true });
  /** The form is not asking the server anything any more, including the count it asks for shortly after a change. */
  const settled = async (page: Page) => {
    await page.waitForTimeout(800);
    await page.locator('form[aria-busy="false"]').filter({ has: page.locator(`ol[aria-label="${L.adjustmentsFlowAria}"]`) }).waitFor();
    await page.waitForLoadState('networkidle');
  };
  /** A session of its own, on step 3, with valid values in steps 1 to 3 and nothing pressed there yet. */
  const readyOnStep3 = async (reason: string) => {
    const context = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);
    await context.addInitScript(installSeen);
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    expect((await page.goto(origin + PATH, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    const form = formOf(page);
    expect(await stepOf(page)).toBe(`1${L.adjustmentsStepTypes}`);
    await form.locator('section').first().locator('button[aria-haspopup="true"]').click();
    await form.getByRole('checkbox', { name: 'Fictional Annual Leave' }).click();
    await page.keyboard.press('Escape');
    await settled(page);
    await nextOf(page).click();
    expect(await stepOf(page)).toBe(`2${L.adjustmentsStepWho}`);
    await form.getByText('3 employees', { exact: true }).first().waitFor();
    await nextOf(page).click();
    expect(await stepOf(page)).toBe(`3${L.adjustmentsStepWhat}`);
    await form.locator('input[name="days"]').fill('1');
    await form.locator('input[name="reason"]').fill(reason);
    await settled(page);
    expect(await written(reason), 'nothing written before the press').toEqual({ adjustments: 0, leaveRecords: 0 });
    expect(await applyOf(page).count(), 'Apply adjustment is not offered on step 3').toBe(0);
    await page.evaluate(() => { const { __seen: seen } = window as unknown as Watched; seen.presses.length = 0; seen.sent.length = 0; });
    return { context, page };
  };
  /** Up to 20 seconds for an adjustment to appear, and 3 more so that a second one is counted too. */
  const after = async (page: Page, reason: string) => {
    for (let i = 0; i < 40 && (await written(reason)).adjustments === 0; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(3_000);
    return written(reason);
  };
  const seenBy = (page: Page) => page.evaluate(() => structuredClone((window as unknown as Watched).__seen));
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `released-form-${name.replaceAll(' ', '-')}.png`), fullPage: true });

  // ── The control ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const controlReason = 'Fictional control through the step bar';
  const control = await readyOnStep3(controlReason);
  await formOf(control.page).locator('ol button').nth(3).click();
  expect(await stepOf(control.page)).toBe(`4${L.adjustmentsStepReview}`);
  await control.page.waitForTimeout(3_000);
  const controlBefore = await written(controlReason);
  await shot(control.page, 'control on step 4');
  await applyOf(control.page).click();
  const controlAfter = await after(control.page, controlReason);
  await control.context.close();
  console.log(`PROOF control: on step 4 ${JSON.stringify(controlBefore)}, after Apply adjustment ${JSON.stringify(controlAfter)}`);

  // ── The four ways of pressing Next on step 3 ─────────────────────────────────────────────────────────────────────────
  const press: Record<Way, (page: Page) => Promise<void>> = {
    'single click': (page) => nextOf(page).click(),
    Enter: (page) => page.keyboard.press('Enter'),
    Space: (page) => page.keyboard.press('Space'),
    'double click': (page) => nextOf(page).dblclick(),
  };
  const answers = {} as Record<Way, { afterNext: Awaited<ReturnType<typeof written>>; step: string; seen: Seen; afterApply: Awaited<ReturnType<typeof written>> | null }>;
  for (const way of WAYS) {
    const reason = `Fictional proof ${way}`;
    const { context, page } = await readyOnStep3(reason);
    if (way === 'Enter' || way === 'Space') {
      // By keyboard only: from the last field, past Back, to Next.
      await formOf(page).locator('input[name="reason"]').focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(L.adjustmentsNext);
    }
    await shot(page, `${way} 1 before Next`);
    await press[way](page);
    const afterNext = await after(page, reason);
    const [step, seen] = [await stepOf(page), await seenBy(page)];
    await shot(page, `${way} 2 after Next`);
    // Only where Next kept to itself: step 4 still applies the adjustment, once.
    let afterApply: Awaited<ReturnType<typeof written>> | null = null;
    if (afterNext.adjustments === 0) {
      await applyOf(page).click();
      afterApply = await after(page, reason);
      await shot(page, `${way} 3 after Apply`);
    }
    answers[way] = { afterNext, step, seen, afterApply };
    console.log(`PROOF ${way}: applied before step 4 was used = ${afterNext.adjustments > 0 ? 'YES' : 'NO'} ${JSON.stringify(answers[way])}`);
    await context.close();
  }
  writeFileSync(join(evidence, 'released-form-proof.json'), JSON.stringify({ controlBefore, controlAfter, answers }, null, 2));

  expect(controlBefore, 'reaching step 4 writes nothing').toEqual({ adjustments: 0, leaveRecords: 0 });
  expect(controlAfter, 'Apply adjustment writes one adjustment for the three people').toEqual({ adjustments: 1, leaveRecords: 3 });
  const each = <T>(value: (way: Way) => T) => Object.fromEntries(WAYS.map((way) => [way, value(way)]));
  expect(each((way) => answers[way].afterNext.adjustments), 'adjustments written by Next on step 3').toEqual(each(() => 0));
  expect(each((way) => answers[way].seen.sent), 'the form was not sent by Next').toEqual(each(() => []));
  expect(each((way) => answers[way].step), 'Next leads to step 4').toEqual(each(() => `4${L.adjustmentsStepReview}`));
  expect(each((way) => answers[way].afterApply), 'step 4 applies it once').toEqual(each(() => ({ adjustments: 1, leaveRecords: 3 })));
}, 1_000_000);
