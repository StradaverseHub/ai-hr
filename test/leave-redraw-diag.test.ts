/** TEMPORARY diagnosis, never to be merged: what is drawn in <main> while View Details opens and closes, and which update does it. */
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined, server: ChildProcess | undefined;
afterAll(async () => { await browser?.close(); await preview?.close(); server?.kill('SIGTERM'); await closeAll(); }, 30_000);
const HR = '/admin/leave-config/leave-management';

/** Runs in the page before anything else. */
const recorder = () => {
  type Line = Record<string, unknown>;
  const w = window as unknown as { log: Line[]; slices: number; gap: number };
  w.log = []; w.slices = 0; w.gap = 0;
  const say = (what: string, more: Line = {}) => w.log.push({ t: Math.round(performance.now()), what, type: new URL(location.href).searchParams.has('type'), dialog: document.querySelector('[role="dialog"]')?.getAttribute('data-state') ?? null, scroll: Math.round(document.querySelector('main')?.scrollTop ?? -1), ...more });
  (w as unknown as { say: typeof say }).say = say;
  const set = CSSStyleDeclaration.prototype.setProperty;
  let told = 0;
  CSSStyleDeclaration.prototype.setProperty = function (name: string, value: string | null, priority?: string) {
    if (name === 'display' && value === 'none' && priority === 'important' && performance.now() - told > 20) { told = performance.now(); Error.stackTraceLimit = 60; say('HIDE', { stack: new Error().stack }); }
    return set.call(this, name, value, priority);
  };
  let shown = false;
  new MutationObserver(() => {
    const now = !!document.querySelector('main [data-route-loading]');
    if (now !== shown) { shown = now; say(now ? 'route loading drawn' : 'route loading gone', { switching: !!document.querySelector('[data-testid="leave-management-switching"]') }); }
  }).observe(document, { subtree: true, childList: true });
  const ask = window.fetch;
  window.fetch = async (...args) => {
    const url = String(args[0] instanceof Request ? args[0].url : args[0]);
    const answer = await ask(...args);
    if (!url.includes('_rsc=') || !url.includes('leave-management') || !answer.body) return answer;
    const open = new URL(url, location.href).searchParams.has('type'), reader = answer.body.getReader(), slices = w.slices, gap = w.gap;
    say('answer begins', { open });
    const body = new ReadableStream({
      async start(out) {
        if (!slices) {
          for (;;) { const { done, value } = await reader.read(); if (done) break; say('chunk', { open, bytes: value.length }); out.enqueue(value); }
        } else {
          const parts: Uint8Array[] = []; let size = 0;
          for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); size += value.length; }
          const all = new Uint8Array(size); let at = 0;
          for (const p of parts) { all.set(p, at); at += p.length; }
          const step = Math.ceil(size / slices);
          for (let i = 0; i < size; i += step) { out.enqueue(all.slice(i, i + step)); await new Promise((r) => setTimeout(r, gap)); }
        }
        say('answer ends', { open });
        out.close();
      },
    });
    Object.defineProperty(answer, 'body', { value: body });
    return answer;
  };
};

it('notes what is drawn while View Details opens and closes', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-redraw-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase(), ctx = adminCtx(b), { tenantId, annualLeaveTypeId: AL } = b;
  const year = todayInKualaLumpur().slice(0, 4);

  // Sixty people: three pages of names. The first two are looked at, the last one is the administrator.
  const people: { employmentId: string; personId: string }[] = [];
  for (let i = 1; i <= 60; i++) {
    people.push(await hireEmployee(ctx, { person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `person${i}@fixture.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' }));
  }
  const [first, second] = people, employeeUserId = await createAppUser(tenantId, first.personId, 'employee');
  await owner.db.update(s.appUser).set({ personId: people[59].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, employeeUserId));

  // Fictional leave types: one that uses Annual Leave's balance, one given per event, and enough others to scroll.
  const type = async (code: string, name: string, over: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: s.leaveType.id }))[0].id;
  const EL = await type('FXEL', 'Fictional Emergency Leave', { balanceSourceTypeId: AL });
  const ML = await type('FXML', 'Fictional Marriage Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const others: string[] = [];
  for (let i = 0; i < 14; i++) others.push(await type(`FX${String(i).padStart(2, '0')}`, `Fictional Leave ${i}`));
  const entry = (employmentId: string, leaveTypeId: string, days: number, over: Partial<typeof s.leaveLedger.$inferInsert> = {}) => ({ tenantId, employmentId, leaveTypeId, entryType: 'accrual' as const, days: days.toFixed(2), effectiveOn: `${year}-01-01`, ...over });
  for (const { employmentId } of [first, second]) {
    await owner.db.insert(s.leaveLedger).values([entry(employmentId, AL, 14), ...others.map((id, i) => entry(employmentId, id, i + 1))]);
    // From the first day of the year, so it counts whenever this runs: the employee's own page lists no type whose figures are all zero today.
    for (const [leaveTypeId, from, days] of [[AL, AL, 2], [EL, AL, 1], [ML, ML, 3]] as const) {
      const [r] = await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId, leaveTypeId, startDate: `${year}-01-01`, endDate: `${year}-01-0${days}`, days: days.toFixed(2), status: 'approved' }).returning({ id: s.leaveRequest.id });
      await owner.db.insert(s.leaveLedger).values(entry(employmentId, from, -days, { entryType: 'debit', effectiveOn: `${year}-01-01`, sourceRequestId: r.id }));
    }
  }


  void employeeUserId;
  const origin = 'http://127.0.0.1:3199', results: Record<string, unknown> = {};
  const save = () => writeFileSync(join(evidence, 'redraw.json'), JSON.stringify(results, null, 1));
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  let bad = 0;
  const gate = randomUUID(); // this run's own demo password, for the production build
  const measure = async (build: string) => {
    const context = await browser!.newContext({ viewport: { width: 390, height: 844 }, httpCredentials: { username: 'fictional', password: gate } });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: UI_THEME_COOKIE, value: 'classic', url: origin }]);
    const page: Page = await context.newPage();
    page.setDefaultTimeout(60_000);
    await page.addInitScript(recorder);
    expect((await page.goto(`${origin}${HR}?emp=${first.employmentId}&tab=entitlement`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);
    const ids = await page.locator('[data-testid="view-details"]').evaluateAll((all) => all.map((el) => el.id));
    const once = async (id: string) => {
      await page.evaluate((one) => { const el = document.querySelector('main')!, r = document.getElementById(one)!.getBoundingClientRect(); el.style.overflowAnchor = 'none'; el.scrollTop += r.top + r.height / 2 - window.innerHeight; (window as unknown as { log: unknown[] }).log.length = 0; }, id);
      await page.waitForTimeout(100);
      const ended = (open: boolean) => page.waitForFunction((was) => (window as unknown as { log: { what: string; open: boolean }[] }).log.some((l) => l.what === 'answer ends' && l.open === was), open);
      await page.evaluate((one) => { (window as unknown as { say: (w: string) => void }).say('PRESS'); document.getElementById(one)!.click(); }, id);
      await page.getByRole('dialog').waitFor();
      await ended(true);
      await page.waitForTimeout(600);
      await page.evaluate(() => (window as unknown as { say: (w: string) => void }).say('ESCAPE'));
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
      await ended(false);
      await page.waitForTimeout(450);
      return page.evaluate(() => (window as unknown as { log: Record<string, unknown>[] }).log.slice());
    };
    const series = async (name: string, times: number, slices: number, gap: number, idle = 0) => {
      await page.evaluate(([x, y]) => { const w = window as unknown as { slices: number; gap: number }; w.slices = x; w.gap = y; }, [slices, gap]);
      const seen: unknown[] = []; let opening = 0, closing = 0, sample: unknown;
      for (let i = 0; i < times; i++) {
        if (idle) await page.waitForTimeout(idle);
        const log = await once(ids[i % ids.length]), esc = log.findIndex((l) => l.what === 'ESCAPE'), at = log.flatMap((l, n) => (l.what === 'route loading drawn' ? [n] : []));
        if (at.some((n) => n < esc)) opening++;
        if (at.some((n) => n > esc)) closing++;
        if (at.length && seen.length < 3) seen.push(log);
        sample ??= log.map((l) => ({ ...l, stack: undefined }));
      }
      bad += opening + closing;
      results[`${build}: ${name}`] = { times, opening, closing, seen, sample };
      console.log(`REDRAW ${build}: ${name}: ${times} times, page replaced while opening ${opening}, while closing ${closing}`);
      save();
    };
    await series('as it comes', 40, 0, 0);
    await series('after 31 s of rest', 2, 0, 0, 31_000);
    await series('the answer in 24 pieces, 25 ms apart', 16, 24, 25);
    await context.close();
  };

  preview = new OwnedVisualPreview(origin, join(evidence, 'preview.log'), signal, evidence);
  await preview.start();
  await measure('development');
  await preview.stop();

  const env = { ...process.env, NODE_ENV: 'production' as const, NEXT_TELEMETRY_DISABLED: '1', AUTH_PROVIDER: 'workos', ALLOW_DEMO_SESSION: 'true', SHARE_PASSWORD: gate, DEV_USER_ID: '', DATABASE_URL: process.env.TEST_DATABASE_URL!, MIGRATION_DATABASE_URL: process.env.TEST_MIGRATION_DATABASE_URL!, NODE_OPTIONS: '--max-old-space-size=8192', AIHR_CI_APP_TYPECHECK_DELEGATED: process.env.AIHR_CI_HEAD ?? '' };
  const log = join(evidence, 'production.log'), run = (...args: string[]) => {
    const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }), file = createWriteStream(log, { flags: 'a' });
    child.stdout!.pipe(file, { end: false }); child.stderr!.pipe(file, { end: false });
    return child;
  };
  const began = Date.now(), built = await new Promise((done) => run('build', '--debug-build-paths', 'app/admin/leave-config/leave-management/page.tsx,app/login/page.tsx').once('exit', done));
  console.log(`REDRAW production build: exit ${built}, ${Math.round((Date.now() - began) / 1000)} s`);
  if (built !== 0) throw new Error(readFileSync(log, 'utf8').slice(-5000));
  server = run('start', '--hostname', '127.0.0.1', '--port', '3199');
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${origin}/login`)).status < 500) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
  try { await measure('production'); } catch (error) { throw new Error(readFileSync(log, 'utf8').slice(-5000), { cause: error }); }
  expect(bad, 'the page is never replaced').toBe(0);
}, 1_260_000);
