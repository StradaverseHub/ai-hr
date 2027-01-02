/**
 * Leave Management > View details: BALANCE MOVEMENT OF A SHARED BALANCE, on the real page in a real browser (preview server, test database,
 * invented people), at 1280, 768 and 375 pixels, light and dark, in English and Tamil: every line stands in its place with its sign and its
 * figure, what is behind it opens, and nothing runs out of the panel. That the lines add up for every kind of leave type is
 * test/leave-balance-movement-adds-up-db.test.ts. Pictures go to AIHR_FOCUSED_EVIDENCE_DIR; select this file together with
 * test/security-center-sidebar.dom.test.tsx, or the widths of Tamil are recorded but not judged (test/helpers/script-fonts.ts).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { buildLeaveFigures } from './helpers/leave-figures-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';
import { canDraw } from './helpers/script-fonts';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'Balance Movement rendered cleanup failed');
}, 30_000);

const RAW = { en, ta } as const;
const VISITS = [[1280, 900, 'en', 'light'], [768, 1024, 'en', 'light'], [375, 812, 'en', 'light'], [1280, 900, 'en', 'dark'], [1280, 900, 'ta', 'light'], [375, 812, 'ta', 'dark']] as const;

it('the lines of a shared balance, and what is behind them', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-balance-movement-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), figures = await buildLeaveFigures(b);
  await owner.db.update(s.appUser).set({ personId: figures.of('joiner', 3).personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  const origin = 'http://127.0.0.1:3223';
  preview = new OwnedVisualPreview(origin, join(evidence, 'balance-movement-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {}, errors: string[] = [];

  try {
    for (const [width, height, locale, colours] of VISITS) {
      const words = RAW[locale], where = `${width}-${locale}-${colours}`, d = words.admin.leaveManagement.details;
      const context = await browser.newContext({ viewport: { width, height } });
      await context.addInitScript((theme) => { try { localStorage.setItem('theme', theme); } catch { /* blank page */ } }, colours);
      await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(90_000);
      page.on('pageerror', (e) => errors.push(`${where}: ${String(e).slice(0, 400)}`));
      const address = `/admin/leave-config/leave-management?emp=${figures.of('pool').employmentId}&tab=entitlement&leaveYear=2026&type=${figures.types.ANNUAL}`;
      expect((await preview!.goto(page, address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
      const section = page.getByTestId('leave-details-section-movement');
      await section.waitFor();
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(800);

      // The figures of test/leave-balance-movement-adds-up-db.test.ts, worked out by hand there.
      const lines = await section.locator('[data-testid^="leave-details-movement-"]:has([data-figure])').evaluateAll((all) => all.map((line) => [
        line.querySelector('[aria-hidden]')!.textContent, line.querySelector('[data-figure]')!.previousElementSibling!.lastChild!.textContent, line.querySelector('[data-figure]')!.textContent]));
      expect.soft(lines, where).toEqual([
        ['', words.leaveFigure.earnedToDate, '14.00'], ['+', d.lineOpening, '6.00'], ['−', words.admin.leaveManagement.colExpiredBf, '3.00'], ['+', words.me.leaveBalanceTable.colAdjustment, '1.25'],
        ['−', words.admin.leaveManagement.colLeaveTaken, '3.50'], ['−', d.lineSharedUse, '3.00'], ['+', d.lineWithoutBalance, '0.50'],
        ['−', words.admin.leaveManagement.colPendingDuration, '0.50'], ['−', d.linePendingShared, '1.00'],
      ]);
      expect.soft(await section.locator('[data-field="available"] dd').innerText(), where).toBe('10.75');

      const look = async (name: string) => {
        const wide = await page.getByRole('dialog').locator('[data-drawer-body]').evaluate((el) => ({
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: el.scrollWidth - el.clientWidth,
          // A figure stands on the line of its name, and nothing is wider than its room.
          figures: [...el.querySelectorAll<HTMLElement>('[data-figure]')].filter((x) => x.getBoundingClientRect().right > el.getBoundingClientRect().right || x.scrollWidth > x.clientWidth + 1).map((x) => x.innerText),
        }));
        checks[`${name}-${where}`] = { wide, judged: canDraw(locale) };
        if (canDraw(locale)) expect.soft(wide, `${name}, ${where}`).toEqual({ page: 0, panel: 0, figures: [] });
      };
      await section.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(evidence, `balance-movement-${where}.png`), animations: 'disabled' });
      await look('closed');

      // What is behind the lines, opened by keyboard, in a window that holds the whole section.
      await page.setViewportSize({ width, height: 2_400 });
      for (const summary of await section.locator('[data-testid^="leave-details-movement-"] summary').all()) { await summary.focus(); await page.keyboard.press('Enter'); }
      await page.waitForTimeout(300);
      const behind = (id: string) => page.getByTestId(id).locator('tbody tr').evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent)));
      expect.soft(await behind('leave-details-shared-use'), where).toEqual([['Emergency Leave', '1.00'], ['Family Care Leave', '2.00']]);
      expect.soft(await behind('leave-details-without-balance'), where).toEqual([['2026-05-04', '0.50']]);
      expect.soft(await behind('leave-details-pending-shared'), where).toEqual([['Emergency Leave', '1.00']]);
      expect.soft(await page.getByTestId('leave-details-bf').innerText(), where).toContain(d.bfWithinLimit);
      await section.screenshot({ path: join(evidence, `balance-movement-open-${where}.png`), animations: 'disabled' });
      await look('open');
      expect.soft(await page.locator('body').innerText(), where).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
      await context.close();
    }
  } finally {
    writeFileSync(join(evidence, 'balance-movement-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks, errors }, null, 2));
  }
  expect(errors, 'no error in the browser').toEqual([]);
  await preview.stop();
}, 600_000);
