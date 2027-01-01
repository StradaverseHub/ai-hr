/**
 * Board db78f269 — the EPF, SOCSO, SKBBK and EIS pages of Statutory Configuration as an administrator opens them, view and
 * Advanced edit, in English and Malay: every table starts at RM0.01. Real pages (preview server, test database, fictional
 * company). The figures are the published rows. The edit tables are also opened on a phone, where the extra column must
 * scroll inside its table and not widen the page.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'statutory From cleanup failed');
}, 30_000);

const BODIES = ['epf', 'socso', 'skbbk', 'eis'] as const;
/** The tables of the page: headings, and the first two rows as read on screen (a box reads as what is typed in it). */
const tables = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main table')].map((table) => ({
  head: [...table.querySelectorAll('thead th')].filter((th) => !th.querySelector('.sr-only')).map((th) => th.textContent),
  rows: [...table.querySelectorAll('tbody tr')].slice(0, 2).map((tr) => [...tr.querySelectorAll('td')]
    .filter((td) => !td.querySelector('button')).map((td) => td.querySelector('input')?.value ?? td.textContent)),
})));
/** Label and value of each line of the page's first card that names a wage range. */
const ranges = (page: Page) => page.evaluate(() => [...document.querySelectorAll('main .justify-between')]
  .filter((row) => row.children.length === 2 && / – RM /.test(row.textContent ?? '')).map((row) => [...row.children].map((c) => c.textContent)));
const sideways = (page: Page) => page.evaluate(() => [document.querySelector('main')!, document.documentElement].map((el) => el.scrollWidth - el.clientWidth));

it('every statutory table starts at RM0.01, view and Advanced edit, in English and Malay', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-statutory-from-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'payroll', 'active');
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));

  const origin = 'http://127.0.0.1:3207';
  preview = new OwnedVisualPreview(origin, join(evidence, 'statutory-from-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();

  const seen: Record<string, unknown> = {};
  for (const [locale, messages] of [['en', en], ['ms', ms]] as const) {
    const c = messages.payroll.config;
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    const open = async (path: string, name: string) => {
      expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded' }))?.status(), path).toBe(200);
      await page.locator('main h1').first().waitFor();
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: join(evidence, `statutory-from-${locale}-${name}.png`) });
      const found = { tables: await tables(page), ranges: await ranges(page) };
      seen[`${locale} ${name}`] = found;
      writeFileSync(join(evidence, 'statutory-from-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, seen }, null, 2));
      return found;
    };

    // ── View ──
    const view = Object.fromEntries(await (async () => {
      const out = [];
      for (const body of BODIES) out.push([body, await open(`/payroll/configuration/${body}`, `${body}-view`)] as const);
      return out;
    })());
    expect(view.epf.ranges).toEqual([[c.epfPartA, 'RM 0.01 – RM 20,000'], [c.epfPartE, 'RM 0.01 – RM 20,000']]);
    expect(view.socso.ranges).toEqual([['Cat 1 RM 0.01 – RM 30', 'RM 0.4 / RM 0.1'], ['Cat 1 RM 5,900.01 – RM 6,000', 'RM 104.15 / RM 29.75']]);
    expect(view.eis.ranges).toEqual([['RM 0.01 – RM 30', 'RM 0.05 / RM 0.05'], ['RM 5,900.01 – RM 6,000', 'RM 11.9 / RM 11.9']]);
    expect(view.skbbk.tables[0]).toEqual({
      head: [c.colWageFrom, c.colWageTo, c.colSkbbkRm], rows: [['RM 0.01', 'RM 30', 'RM 0.2'], ['RM 30.01', 'RM 50', 'RM 0.3']],
    });

    // ── Advanced edit ──
    const epf = (await open('/payroll/configuration/epf?edit=1', 'epf-edit')).tables;
    expect(epf).toEqual([
      { head: [c.colWageFrom, c.colEpfUpTo, c.colEpfEmployee, c.colEpfEmployer], rows: [['0.01', '10', '0', '0'], ['10.01', '20', '3', '3']] },
      { head: [c.colWageFrom, c.colEpfUpTo, c.colEpfEmployee, c.colEpfEmployer], rows: [['0.01', '10', '0', '0'], ['10.01', '20', '0', '1']] },
    ]);
    const socsoHead = [c.colWageFrom, c.colWageTo, c.colEmployerRm, c.colEmployeeRm, c.colSkbbkRm];
    const socsoTables = [
      { head: socsoHead, rows: [['0.01', '30', '0.4', '0.1', '0.2'], ['30.01', '50', '0.7', '0.2', '0.3']] },
      { head: socsoHead, rows: [['0.01', '30', '0.3', '0', '0.2'], ['30.01', '50', '0.5', '0', '0.3']] },
    ];
    expect((await open('/payroll/configuration/socso?edit=1', 'socso-edit')).tables).toEqual(socsoTables);
    expect((await open('/payroll/configuration/skbbk?edit=1', 'skbbk-edit')).tables, 'SKBBK is edited in the SOCSO tables').toEqual(socsoTables);
    expect((await open('/payroll/configuration/eis?edit=1', 'eis-edit')).tables).toEqual([
      { head: [c.colWageFrom, c.colWageTo, c.colEmployerRm, c.colEmployeeRm], rows: [['0.01', '30', '0.05', '0.05'], ['30.01', '50', '0.1', '0.1']] },
    ]);

    // ── On a phone ──
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['epf?edit=1', 'skbbk']) {
      await open(`/payroll/configuration/${path}`, `${path.replace(/\?.*/, '-edit')}-phone`);
      await page.locator('main table tbody tr').first().evaluate((row) => row.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: join(evidence, `statutory-from-${locale}-${path.replace(/\?.*/, '-edit')}-phone-table.png`) });
      expect(await sideways(page), `${path}: the page does not slide sideways`).toEqual([0, 0]);
      // The From column does not squeeze the limit beside it: "20000" needs 96 px with its padding.
      const limits = await page.evaluate(() => [...document.querySelectorAll('main table tbody tr')].flatMap((tr) => tr.querySelector('input')?.getBoundingClientRect().width ?? []));
      expect(limits.length, path).toBe(path === 'skbbk' ? 0 : 200);
      expect(Math.min(96, ...limits), `${path}: every limit can be read`).toBe(96);
    }
    await context.close();
  }
  await preview.stop();
}, 900_000);
