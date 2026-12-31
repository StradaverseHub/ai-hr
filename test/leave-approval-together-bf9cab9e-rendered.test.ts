/**
 * Board bf9cab9e, stage 2 — A LEVEL THAT ASKS EVERYONE AT ONCE, in a real browser against the real pages (preview server, test
 * database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  1. HR opens a workflow saved before: its box is ticked. HR unticks it and ticks it, and nothing on the form moves by half a
 *     pixel; with the keyboard alone HR unticks it and saves, and the workflow then says that everyone is asked at once.
 *  2. A request waits for three people. The approval page of each approver, the employee's own request and Application Status
 *     say so in the same words and count; the next approver's page has nothing.
 *  3. With the keyboard alone one approver approves: the request leaves their page, stays on the other's, and moves on only
 *     when the last one has approved.
 *
 * At 1280, 768 and 375 px, in English and in Tamil, whose words are the longest. Select it together with
 * test/security-center-sidebar.dom.test.tsx, which brings the Tamil font.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { asc, eq, sql } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { decideLeave } from '../core/leave';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { outsideApproverFixture, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'bf9cab9e rendered cleanup failed');
}, 30_000);

const SIZES = { 1280: { width: 1280, height: 800 }, 768: { width: 768, height: 1024 }, 375: { width: 375, height: 812 } } as const;
type Size = keyof typeof SIZES;
const WORDS = { en, ta } as const;
type Locale = keyof typeof WORDS;
const LOOKS = (['en', 'ta'] as const).flatMap((locale) => ([1280, 768, 375] as const).map((size) => [locale, size] as const));
const soon = <T,>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 60_000 });
const fill = (words: string, values: Record<string, string | number>) => words.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key]));

/** Where every heading, field and button of the levels stands, from the top of what scrolls. */
const places = (page: Page) => page.evaluate(() => {
  const scrolled = document.querySelector('main')!.scrollTop + window.scrollY;
  return [...document.querySelectorAll<HTMLElement>('#template-levels :is(h3, h4, li, input, button)')].map((el) => {
    const box = el.getBoundingClientRect();
    return `${el.tagName} ${[box.x, box.y + scrolled, box.width, box.height].map((n) => Math.round(n * 2) / 2).join(' ')}`;
  });
});
/** Tab until `reached` has the focus; the focus shows on it. */
async function tabTo(page: Page, selector: string) {
  for (let presses = 0; presses < 250; presses++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate((wanted) => {
      const el = document.activeElement;
      if (!el?.matches(wanted)) return null;
      const style = getComputedStyle(el);
      return style.outlineStyle !== 'none' || style.boxShadow !== 'none';
    }, selector);
    if (at !== null) { expect(at, `the focus shows on ${selector}`).toBe(true); return; }
  }
  throw new Error(`Tab never reached ${selector}`);
}

it('is chosen by HR, waits for everyone, and says the same to everybody', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-bf9cab9e-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  const hr = await f.hire('Hana Contoh', 'hr_admin'), grace = await f.hire('Grace Contoh'), evan = await f.hire('Evan Contoh');
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.tenantId, f.b.tenantId));
  for (const [n, who] of [f.nurul, f.manager, f.daniel, hr, grace, evan].entries()) await owner.db.update(s.employment).set({ employeeCode: `FIC-${100 + n}` }).where(eq(s.employment.id, who.employmentId));
  // Saved before this stage: three sources, everyone, in order. The bytes are the ones an earlier version wrote.
  await f.levels([{ kind: 'direct_manager', source: 1, sequentialSources: true, mode: 'all_required', alternates: [{ ...f.named(f.daniel), source: 2 }, { ...f.named(grace), source: 3 }] }, f.named(evan)]);
  const [template] = await owner.db.select({ id: s.leaveApprovalTemplate.id }).from(s.leaveApprovalTemplate).where(eq(s.leaveApprovalTemplate.tenantId, f.b.tenantId));
  const stored = async () => (await owner.db.execute<{ levels: string }>(sql`select levels::text as levels from leave_approval_template where id=${template!.id}::uuid`))[0]!.levels;
  const before = await stored();
  expect(before).not.toContain('askTogether');
  const inOrder = await f.apply(f.nurul, 0);

  const origin = 'http://127.0.0.1:3187';
  preview = new OwnedVisualPreview(origin, join(evidence, 'bf9cab9e-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];
  const save = () => writeFileSync(join(evidence, 'bf9cab9e-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  const as = async (who: Person, size: Size, locale: Locale = 'en') => {
    const context = await browser!.newContext({ viewport: SIZES[size] });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    await page.addInitScript(() => localStorage.setItem('theme', 'light'));
    return page;
  };
  const open = async (page: Page, path: string, ready: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    await page.locator(ready).filter({ visible: true }).first().waitFor();
    await page.waitForLoadState('networkidle');
    await page.waitForFunction((el) => Object.keys(document.querySelector(el) ?? {}).some((key) => key.startsWith('__reactFiber')), ready);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.locator('main').innerText(), path).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error|\[\[/);
  };
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `bf9cab9e-${name}.png`) });
  /** `main` scrolls, not the window, so the window is made tall for a picture of all of it. */
  const whole = async (page: Page, name: string, height = 2000) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height });
    await page.waitForTimeout(300);
    await shot(page, name);
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
  };
  const sideways = (page: Page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth, document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth));
  /** What is measured in a language this machine has no font for is recorded, not judged. */
  const judged = (locale: Locale, name: string, value: unknown, wanted: unknown) => { checks[name] = value; save(); if (canDraw(locale)) expect.soft(value, name).toEqual(wanted); };

  const TALL: Record<Size, number> = { 1280: 2600, 768: 3000, 375: 4600 };
  // ── 1. The box ────────────────────────────────────────────────────────────────────────────────────────────────────
  const edit = `/admin/leave-config/approval-chains/${template!.id}/edit`, BOX = '#template-levels section:first-of-type label input[type="checkbox"][aria-describedby*="-sequential"]';
  for (const [locale, size] of LOOKS) {
    const page = await as(hr, size, locale), words = WORDS[locale].leaveApprovalTemplates.level;
    await open(page, edit, '#template-levels');
    const box = page.locator(BOX).first();
    expect([await box.getAttribute('aria-label'), await box.isChecked(), await box.isEnabled()]).toEqual([words.sequential, true, true]);
    const ticked = await places(page);
    expect(ticked.length).toBeGreaterThan(15);
    await whole(page, `form-ticked-${size}-${locale}`, TALL[size]);
    await box.uncheck();
    judged(locale, `${size} ${locale} moved by unticking`, (await places(page)).filter((at, i) => at !== ticked[i]), []);
    await whole(page, `form-not-ticked-${size}-${locale}`, TALL[size]);
    await box.check();
    judged(locale, `${size} ${locale} moved by ticking`, (await places(page)).filter((at, i) => at !== ticked[i]), []);
    judged(locale, `${size} ${locale} form sideways`, await sideways(page) <= 1, true);
    await page.context().close();
  }
  expect(await stored(), 'looking at a workflow, and trying the box, saves nothing').toBe(before);

  const form = await as(hr, 1280);
  await open(form, edit, '#template-levels');
  await tabTo(form, BOX);
  await form.keyboard.press('Space');
  expect(await form.locator(BOX).first().isChecked()).toBe(false);
  expect(await form.locator(BOX).first().evaluate((el) => el === document.activeElement), 'a tick keeps the focus').toBe(true);
  await form.getByRole('button', { name: en.leaveApprovalTemplates.form.saveButton, exact: true }).focus();
  await form.keyboard.press('Enter');
  await soon(stored).toContain('"askTogether": true');
  expect(JSON.parse(await stored())[0]).toEqual({ ...JSON.parse(before)[0], askTogether: true });
  await form.context().close();
  for (const [locale, size] of [['en', 1280], ['ta', 375]] as const) {
    const page = await as(hr, size, locale), words = WORDS[locale].leaveApprovalTemplates.level;
    await open(page, `/admin/leave-config/approval-chains/${template!.id}`, 'main h1');
    expect(await page.locator('main').innerText()).toContain(words.atOnce);
    await whole(page, `workflow-${size}-${locale}`, 1400);
    await page.context().close();
  }

  // ── 2. A request that waits for three people, beside the one submitted while the workflow asked in order ──────────────
  const id = await f.apply(f.nurul, 1);
  // With the employment the person decides from, as every screen sends it: the employee reads the name of the one who decided.
  await decideLeave(f.daniel.ctx, { leaveRequestId: id, decision: 'approved', deciderEmploymentId: f.daniel.employmentId });
  await preview.stop();
  await preview.start();
  const progress = (locale: Locale, approved: number) => fill(WORDS[locale].approvals.askedTogether, { approved, total: 3 });
  const mainText = async (page: Page) => (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  const APPROVE = 'main button[data-action-approval]';
  for (const [locale, size] of LOOKS) {
    for (const [name, who] of [['superior', f.manager], ['chosen', grace]] as const) {
      const page = await as(who, size, locale);
      await open(page, '/approvals?category=leave', APPROVE);
      expect(await mainText(page), `${name} ${locale} ${size}`).toContain(progress(locale, 1));
      // Marcus is asked by both requests; Grace only by the one that asks everyone at once.
      expect(await page.locator('main button[data-action-approval]').filter({ visible: true }).count(), name).toBe(name === 'superior' ? 2 : 1);
      await whole(page, `approvals-${name}-${size}-${locale}`, size === 1280 ? 1000 : 1900);
      await page.context().close();
    }
  }
  // Nothing waits for these two: Daniel, who has answered, is taken to the decisions they took; Evan, of the next level, to Home.
  for (const [who, at, named] of [[f.daniel, '/approvals/history', true], [evan, '/', false]] as const) {
    const page = await as(who, 1280);
    expect((await preview.goto(page, '/approvals', { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    // The page is streamed, so the browser is sent on after it has arrived: wait for the address, not for a quiet network.
    await soon(() => new URL(page.url()).pathname).toBe(at);
    await page.waitForLoadState('networkidle');
    if (named) await soon(() => page.locator('main').innerText()).toContain('Nurul Aina');
    expect([who.name, new URL(page.url()).pathname, (await page.locator('main').innerText()).includes('Nurul Aina'), await page.locator(APPROVE).count()]).toEqual([who.name, at, named, 0]);
    await shot(page, `nothing-waits-${who.name.split(' ')[0]!.toLowerCase()}-1280`);
    await page.context().close();
  }

  await preview.stop();
  await preview.start();
  for (const [locale, size] of LOOKS) {
    const page = await as(f.nurul, size, locale);
    await open(page, `/leave/approval-status?request=${id}`, '[data-testid="approval-progress"]');
    await page.waitForTimeout(600); // the panel's own slide-in
    const said = (await page.getByTestId('approval-progress').filter({ visible: true }).first().innerText()).replace(/\s+/g, ' ');
    checks[`own request ${locale} ${size}`] = said;
    save();
    for (const name of ['Marcus Manager', 'Daniel Lim', 'Grace Contoh', 'Evan Contoh']) expect.soft(said, `own request ${locale} ${size}`).toContain(name);
    judged(locale, `${size} ${locale} own request sideways`, await sideways(page) <= 1, true);
    await shot(page, `own-request-${size}-${locale}`);
    await page.context().close();
  }

  await preview.stop();
  await preview.start();
  for (const [locale, size] of LOOKS) {
    const page = await as(hr, size, locale);
    await open(page, '/leave/application-status', '[data-testid="application-status-totals"]');
    const both = new Intl.ListFormat(locale, { type: 'conjunction' }).format(['Marcus Manager', 'Grace Contoh']);
    checks[`application status ${locale} ${size}`] = await mainText(page);
    save();
    expect.soft(checks[`application status ${locale} ${size}`], `application status ${locale} ${size}`).toContain(both);
    judged(locale, `${size} ${locale} application status sideways`, await sideways(page) <= 1, true);
    await whole(page, `application-status-${size}-${locale}`, size === 375 ? 2200 : 1400);
    await open(page, `/leave/application-status?request=${id}`, '[data-testid="application-status-details"]');
    await page.waitForTimeout(600);
    checks[`application status panel ${locale} ${size}`] = (await page.getByTestId('application-status-details').filter({ visible: true }).first().innerText()).replace(/\s+/g, ' ');
    await shot(page, `application-status-panel-${size}-${locale}`);
    await page.context().close();
  }
  save();

  // ── 3. Deciding, with the keyboard alone ───────────────────────────────────────────────────────────────────────────
  await preview.stop();
  await preview.start();
  const statuses = async (request: string) => (await owner.db.select({ status: s.leaveApprovalStep.status }).from(s.leaveApprovalStep).where(eq(s.leaveApprovalStep.leaveRequestId, request)).orderBy(asc(s.leaveApprovalStep.stepIndex))).map((r) => r.status);
  const byKeyboard = async (who: Person, size: Size, left: number) => {
    const page = await as(who, size);
    await open(page, '/approvals?category=leave', APPROVE);
    const own = `form:has(input[name="id"][value="${id}"]) button[data-action-approval]`;
    await tabTo(page, own);
    await page.keyboard.press('Enter');
    await soon(() => page.locator(own).count()).toBe(0);
    await page.waitForLoadState('networkidle');
    await soon(() => page.locator('main button[data-action-approval]').filter({ visible: true }).count()).toBe(left);
    await shot(page, `decided-${who.name.split(' ')[0]!.toLowerCase()}-${size}`);
    await page.context().close();
  };
  await byKeyboard(grace, 375, 0);
  expect(await statuses(id)).toEqual(['pending', 'approved', 'approved', 'pending']);
  await byKeyboard(f.manager, 1280, 1);
  expect(await statuses(id)).toEqual(['approved', 'approved', 'approved', 'pending']);
  expect([await f.status(id), await statuses(inOrder)], 'it waits for the next level, and the earlier request still asks one at a time').toEqual(['pending', ['pending', 'pending', 'pending', 'pending']]);
  const next = await as(evan, 1280);
  await open(next, '/approvals?category=leave', APPROVE);
  expect(await mainText(next)).toContain('Nurul Aina');
  await next.context().close();
  await preview.stop();
  save();
  expect(errors).toEqual([]);
}, 1_100_000);
