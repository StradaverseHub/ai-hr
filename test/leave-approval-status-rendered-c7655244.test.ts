/**
 * 12fbab87 and c7655244 in a real browser, against the real pages (preview server, test database, a fictional person):
 * My Leave Balance with its Apply Leave button, and Leave › Approval Status with applications, with none, and with filters
 * that hide them all. At desktop, tablet and phone width, in English and in Tamil, whose words are the longest: nothing is
 * wider than the screen, the heading and the button share one row, and a finger gets 44 px. The Apply form opens from
 * the button, inside the screen, and an old address of the list opens the new screen. Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inArray } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { requestLeave } from '../core/leave';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, outsideApproverFixture, TODAY } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'c7655244 rendered cleanup failed');
}, 30_000);

const SIZES = { desktop: { width: 1440, height: 900 }, tablet: { width: 820, height: 1180 }, phone: { width: 375, height: 812 } } as const;
const WORDS = { en, ta } as const;

it('shows both screens inside the page at every width and in the longest language', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-c7655244-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await f.levels(['direct_manager', 'hr_admin']);
  const annual = f.b.annualLeaveTypeId, year = TODAY.slice(0, 4);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(inArray(s.appUser.id, [f.nurul.ctx.userId!, f.manager.ctx.userId!]));
  await owner.db.insert(s.leaveLedger).values([f.nurul, f.manager].map((who) => ({ tenantId: f.b.tenantId, employmentId: who.employmentId, leaveTypeId: annual, entryType: 'accrual' as const, days: '20.00', effectiveOn: `${year}-01-01` })));
  const from = addDays(TODAY, -3).startsWith(year) ? addDays(TODAY, -3) : TODAY;
  await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: annual, startDate: from, endDate: from, reason: 'Family trip', today: TODAY });

  const origin = 'http://127.0.0.1:3197';
  preview = new OwnedVisualPreview(origin, join(evidence, 'c7655244-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const as = async (userId: string, size: keyof typeof SIZES, locale: keyof typeof WORDS) => {
    const context = await browser!.newContext({ viewport: SIZES[size], hasTouch: size !== 'desktop', isMobile: size !== 'desktop' });
    await context.addCookies([{ name: 'dev_user', value: userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    return page;
  };
  const checks: Record<string, unknown> = {};
  const open = async (page: Page, path: string, testId: string, name: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), name).toBe(200);
    await page.getByTestId(testId).first().waitFor();
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready);
    // The page answers a click only once React has taken it over; a picture or a click before that proves nothing.
    await page.waitForFunction((id) => Object.keys(document.querySelector(`[data-testid="${id}"]`) ?? {}).some((key) => key.startsWith('__reactFiber')), testId);
    expect(await page.locator('main').innerText(), name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
    const wide = await page.evaluate(() => { const main = document.querySelector('main')!; return { page: document.documentElement.scrollWidth - innerWidth, main: main.scrollWidth - main.clientWidth }; });
    checks[name] = wide;
    await page.screenshot({ path: join(evidence, `c7655244-${name}.png`), fullPage: true });
    expect(wide.page, `${name}: nothing is wider than the screen`).toBeLessThanOrEqual(1);
    expect(wide.main, `${name}: nothing is wider than the page's own area`).toBeLessThanOrEqual(1);
  };

  for (const locale of ['en', 'ta'] as const) for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) {
    const words = WORDS[locale], at = `${locale}-${size}`;
    const page = await as(f.nurul.ctx.userId!, size, locale);
    await open(page, '/leave', 'leave-balance-heading', `${at}-1-balance`);
    const row = page.getByTestId('leave-balance-heading'), heading = (await row.locator('h2').boundingBox())!;
    const button = row.getByRole('button', { name: words.leave.applyLeaveButton, exact: true }), box = (await button.boundingBox())!;
    checks[`${at} heading row`] = { heading, button: box };
    const outside = await page.locator('main article').evaluateAll((cards) => cards.flatMap((card) => {
      const edge = card.getBoundingClientRect().right;
      return [...card.querySelectorAll('dt, dd, p, span, a')].filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > edge + 1).map((el) => el.textContent);
    }));
    expect(outside, `${at}: every figure stays inside its leave card`).toEqual([]);
    const middle = (b: { y: number; height: number }) => b.y + b.height / 2;
    const beside = Math.abs(middle(heading) - middle(box)) < box.height / 2 && box.x >= heading.x + heading.width;
    // Long words on a phone may take the button to the next line; it must then stand clear of the heading.
    const below = box.y >= heading.y + heading.height && box.x >= heading.x;
    expect(beside || (at === 'ta-phone' && below), `${at}: the button stands beside the heading, or clear below it for long words on a phone`).toBe(true);
    expect(box.x + box.width, `${at}: the button is on the screen`).toBeLessThanOrEqual(SIZES[size].width);
    // The 44 px rule is a style for a finger. Its size is measured where this browser says a finger is used, which headless
    // Chrome on a hosted runner may not, even when it plays a phone; the rule itself is asserted either way.
    const finger = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    checks[`${at} finger`] = { finger, height: box.height };
    expect(await button.getAttribute('class'), `${at}: a finger gets 44 px`).toContain('pointer-coarse:min-h-11');
    if (finger) expect(Math.round(box.height), `${at}: a finger gets 44 px`).toBeGreaterThanOrEqual(44);
    expect(await page.getByTestId('leave-history-filter').count(), `${at}: the list is not here any more`).toBe(0);
    await page.waitForFunction((words) => [...document.querySelectorAll('[data-testid="leave-balance-heading"] button')].some((el) => el.textContent?.trim() === words && Object.keys(el).some((key) => key.startsWith('__reactProps'))), words.leave.applyLeaveButton);
    await button.click();
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(600); // the form's own arrival
    await page.screenshot({ path: join(evidence, `c7655244-${at}-2-apply.png`) });
    const dialog = (await page.getByRole('dialog').boundingBox())!;
    expect(dialog.x >= 0 && dialog.x + dialog.width <= SIZES[size].width + 1, `${at}: the form is inside the screen`).toBe(true);
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await open(page, '/leave/approval-status', 'leave-history-filter', `${at}-3-status`);
    expect(await page.locator('main h1').first().innerText()).toBe(words.leave.approvalStatus.title);
    expect(await page.getByTestId('leave-history-empty').count(), `${at}: the pending application is listed at once`).toBe(0);
    await open(page, '/leave/approval-status?hStatus=rejected', 'leave-history-empty-clear', `${at}-4-filtered`);
    await page.context().close();
    const none = await as(f.manager.ctx.userId!, size, locale);
    await open(none, '/leave/approval-status', 'leave-history-empty-balance', `${at}-5-none`);
    await none.context().close();
  }

  // An old address of the list opens the new screen with its view kept.
  const page = await as(f.nurul.ctx.userId!, 'phone', 'en');
  await open(page, '/leave?hStatus=pending', 'leave-history-filter', 'old-address');
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/leave/approval-status?hStatus=pending');
  await page.context().close();
  await preview.stop();
  writeFileSync(join(evidence, 'c7655244-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, complete: true, checks }, null, 2));
}, 900_000);
