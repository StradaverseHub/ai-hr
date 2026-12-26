/**
 * On a phone, a page with a wide table does not slide sideways: only the table scrolls. Real pages (preview server, test
 * database, fictional company), 390 px wide.
 *
 * WHAT WENT WRONG. A table's last column often has a heading only a screen reader hears (`sr-only`), which is positioned. The
 * table's scroll wrapper was not, so the heading escaped it and widened <main>, and the whole page could be dragged into empty
 * space. Earlier tests missed it because they measured the document: the app scrolls inside <main> (app/layout.tsx).
 *
 * HOW IT IS MEASURED. <main> must be exactly as wide as what it holds, with a hidden heading that does lie beyond its right edge
 * (otherwise there would be nothing to hold). Then the wrapper loses its `relative` and the same measurement must see the page
 * slide: without the fix this test fails. test/table-wrapper-holds-hidden-labels.test.ts reads every other screen's source.
 *
 * ONE SCREEN SLID FOR ANOTHER REASON. The entitlement table cards of Leave Policy had no wrapper at all: the five columns made
 * the card, and with it the page, wider than the phone. Measured the same way.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { createEntitlementTemplate } from '../core/entitlement-template';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'phone width tables cleanup failed');
}, 30_000);

/** Address, short name, and whose wrapper the table sits in: the shared one or one written in the screen. */
const SCREENS = [
  ['/recruitment/settings?section=offers', 'recruitment-offers', 'shared'],
  ['/performance/leaders?tab=bu', 'performance-leaders', 'shared'],
  ['/admin/leave-config/leave-credit', 'replacement-credit', 'shared'],
  ['/admin/attendance/settings/overtime-patterns?new=1', 'overtime-pattern', 'own'],
] as const;

/** Every table wrapper with a hidden heading beyond the right edge of <main>, marked so it can be found again. */
const markWrappers = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!, edge = main.getBoundingClientRect().left + main.clientWidth;
  let marked = 0;
  for (const label of main.querySelectorAll('table th .sr-only')) {
    const wrapper = label.closest('table')!.parentElement!;
    if (label.getBoundingClientRect().right > edge + 1 && getComputedStyle(wrapper).overflowX === 'auto' && !wrapper.dataset.phoneWidth) wrapper.dataset.phoneWidth = String(++marked);
  }
  return marked;
});
/** How far the page can be dragged sideways: <main> is what scrolls; the document must not either. */
const sideways = (page: Page) => page.evaluate(() => [document.querySelector('main')!, document.documentElement].map((el) => el.scrollWidth - el.clientWidth));

it('only the table scrolls sideways on a phone, never the page', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-phone-width-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  for (const module of ['recruitment', 'performance', 'toil', 'attendance']) await setModule(b.tenantId, module, 'active');
  await createEntitlementTemplate(adminCtx(b), {
    leaveTypeId: b.annualLeaveTypeId, name: 'Annual Leave, Executive', validFrom: '2026-01-01',
    serviceBands: [{ fromYears: 0, toYears: 2, days: 12 }, { fromYears: 2, toYears: null, days: 18 }],
  });
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  const origin = 'http://127.0.0.1:3198';
  preview = new OwnedVisualPreview(origin, join(evidence, 'phone-width-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }]);

  const checks: Record<string, unknown> = {};
  for (const [path, name, wrapper] of SCREENS) {
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
    await page.locator('main table th .sr-only').first().waitFor({ state: 'attached' });
    await page.waitForLoadState('networkidle');
    // A table inside a closed section counts once the section is opened.
    await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('main details').forEach((d) => { d.open = true; }));
    await page.waitForTimeout(500);

    const wrappers = await markWrappers(page);
    const fixed = await sideways(page);
    await page.locator('[data-phone-width="1"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, `phone-width-${name}.png`) });
    // The table is still wider than the phone, and its own scroll reaches the last column.
    const table = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-phone-width]')].map((w) => {
      w.scrollLeft = w.scrollWidth;
      const reached = w.querySelector('table')!.getBoundingClientRect().right <= w.getBoundingClientRect().right + 1;
      w.scrollLeft = 0;
      return { wider: w.scrollWidth - w.clientWidth, reached, position: getComputedStyle(w).position };
    }));
    // Without `relative` the same page slides: the zero above means something.
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-phone-width]').forEach((w) => { w.style.position = 'static'; }));
    const without = await sideways(page);
    checks[name] = { path, wrapper, wrappers, fixed, without, table };
    writeFileSync(join(evidence, 'phone-width-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks }, null, 2));

    expect(wrappers, `${path}: a hidden heading lies beyond the edge of the phone`).toBeGreaterThan(0);
    expect(fixed, `${path}: the page does not slide sideways`).toEqual([0, 0]);
    for (const t of table) { expect(t.wider, `${path}: the table scrolls inside its wrapper`).toBeGreaterThan(0); expect(t.reached, `${path}: its last column can be reached`).toBe(true); }
    expect(without[0], `${path}: without the fix it slides`).toBeGreaterThan(40);
    await page.close();
  }

  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  // ef42c78b — Leave Policy is the one screen that still draws the cards (Employee Assignment and the set-up are gone).
  const path = `/admin/leave-config/policy?leaveType=${b.annualLeaveTypeId}`;
  expect((await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status(), path).toBe(200);
  const tiers = page.locator('main table[data-testid^="entitlement-tiers-"]');
  await tiers.first().waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const fixed = await sideways(page);
  await tiers.first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(evidence, 'phone-width-entitlement-cards.png') });
  const card = await tiers.first().evaluate((table) => {
    const w = table.parentElement!;
    w.scrollLeft = w.scrollWidth;
    const reached = table.getBoundingClientRect().right <= w.getBoundingClientRect().right + 1;
    w.scrollLeft = 0;
    return { wider: w.scrollWidth - w.clientWidth, reached };
  });
  await tiers.evaluateAll((tables) => tables.forEach((table) => {
    table.parentElement!.style.overflow = 'visible';
    table.closest<HTMLElement>('section')!.style.minWidth = 'auto';
  }));
  const without = await sideways(page);
  checks['entitlement-cards'] = { path, fixed, without, card };
  writeFileSync(join(evidence, 'phone-width-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks }, null, 2));
  expect(fixed, `${path}: the page does not slide sideways`).toEqual([0, 0]);
  expect(card.wider, `${path}: the table scrolls inside its card`).toBeGreaterThan(0);
  expect(card.reached, `${path}: its last column can be reached`).toBe(true);
  expect(without[0], `${path}: without the fix it slides`).toBeGreaterThan(40);
  await preview.stop();
}, 600_000);
