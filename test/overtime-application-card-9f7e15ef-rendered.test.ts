/**
 * Board 9f7e15ef, stage 2 — the approver's card for an overtime application with several dates, RENDERED in a real browser
 * on the real approvals page (Turbopack preview, test database, fictional people). Pictures go to AIHR_FOCUSED_EVIDENCE_DIR
 * (the focused evidence artifact). jsdom, which the card's other test uses, computes no layout.
 *
 *   · Phone and desktop, light and dark: the page never scrolls sideways, both buttons are inside the screen, and only the
 *     table of dates scrolls inside its own box when it is wider than the screen.
 *   · Ticking dates moves nothing, and the bar it opens at the foot of the page is inside a phone's screen in all six languages.
 *   · Two of fourteen dates are approved from the card on each screen: those two are saved, the others keep waiting.
 */
import { afterAll, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { eq } from 'drizzle-orm';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule } from './harness';
import { saveAttendanceWorkflow } from '../core/attendance-workflow';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import en from '../messages/en.json';
import { configureAttendanceSubmissionFixtures } from './helpers/attendance-submission-fixture';
import { actor, applied, corrections, day, level, overtimeWorkflow, reports, shifts, superior, worker } from './helpers/overtime-application-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const words = en.approvals;
let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '9f7e15ef card cleanup failed');
}, 30000);

/** Everything in one card, and the bar at the foot of the page. Places are counted from the top of what scrolls: the page scrolls
 *  inside the shell, and its heading stays in view on a wide screen. */
const measure = (page: Page, name: string) =>
  page.evaluate((who) => {
    const card = [...document.querySelectorAll<HTMLElement>('[data-overtime-application]')].find((el) => el.getAttribute('aria-label')?.startsWith(who))!;
    let scrolled = 0;
    for (let el = card.parentElement; el; el = el.parentElement) scrolled += el.scrollTop;
    const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left, r.top + scrolled, r.width, r.height].map((n) => Math.round(n)).join(','); };
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; };
    const buttons = [...card.querySelectorAll('button')], table = card.querySelector('table')!, frame = table.parentElement!, bar = document.querySelector('[data-bulk-bar]');
    return {
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      screen: document.documentElement.clientWidth,
      card: { left: card.getBoundingClientRect().left, right: card.getBoundingClientRect().right },
      buttons: buttons.map(box),
      bar: bar ? [bar, ...bar.querySelectorAll('button')].map(box) : [],
      table: { width: table.scrollWidth, room: frame.clientWidth },
      places: [card, ...buttons, frame, ...card.querySelectorAll('tr')].map(at),
    };
  }, name);

it('shows the whole application on a phone and a desktop, holds still, and approves only the ticked dates', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-9f7e15ef-card-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  await configureAttendanceSubmissionFixtures(b);
  await setModule(b.tenantId, 'attendance', 'active');
  await setModule(b.tenantId, 'notifications', 'active');
  const kit = await shifts(b), boss = await actor(b, 'Fictional Superior', { role: 'manager' });
  // One applicant for each screen, so both start from fourteen waiting dates.
  const people = [await worker(b, 'Fictional Phone Applicant', kit.day.id), await worker(b, 'Fictional Desktop Applicant', kit.day.id)];
  for (const person of people) await reports(b, person, boss);
  await saveAttendanceWorkflow(adminCtx(b), overtimeWorkflow(b, people, [level([superior(1)])]));
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, boss.userId));
  const dates = Array.from({ length: 14 }, (_, i) => day(10 + i));
  for (const person of people) {
    await applied(person, dates[0], dates[13], dates, { reason: 'Fictional month end stock count at the warehouse', attachment: { fileName: 'fictional.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional evidence') } },
      (date) => (date === dates[2] ? { start: '22:00', end: '01:00' } : { start: '17:30', end: '19:30' }));
  }

  const origin = 'http://127.0.0.1:3197', address = `${origin}/approvals?category=overtime`;
  preview = new OwnedVisualPreview(origin, join(evidence, '9f7e15ef-card-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const checks: Record<string, unknown> = {};
  for (const [person, name, viewport, theme] of [
    [people[0], 'phone', { width: 375, height: 812 }, 'dark'],
    [people[1], 'desktop', { width: 1440, height: 900 }, 'light'],
  ] as const) {
    const context = await browser.newContext({ viewport, colorScheme: theme, timezoneId: 'Asia/Kuala_Lumpur' });
    const speak = (locale: string) => context.addCookies([{ name: 'dev_user', value: boss.userId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }]);
    await speak('en');
    await context.addInitScript((t) => { try { localStorage.setItem('theme', t); } catch { /* blank page */ } }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const card = page.locator(`[data-overtime-application][aria-label^="${person.name}"]`);
    const open = async () => {
      expect((await page.goto(address, { waitUntil: 'domcontentloaded', timeout: 180000 }))?.status()).toBe(200);
      await card.waitFor();
      await page.waitForLoadState('load');
      expect(await card.getAttribute('data-overtime-application')).toBe('14');
      expect(await page.locator('main').innerText()).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|Application error/);
    };
    const tick = async (date: string) => {
      const box = card.locator(`[data-application-date="${date}"] input[type="checkbox"]`);
      // The first click can come before the page listens; a tick that did not count is made again.
      await expect.poll(async () => { if (!(await box.isChecked())) await box.click(); return box.isChecked(); }, { timeout: 60000 }).toBe(true);
    };
    const inside = async (step: string) => {
      const now = await measure(page, person.name);
      expect(now.sideways, `${name}, ${step}: sideways scroll`).toBeLessThanOrEqual(0);
      expect(now.buttons, `${name}, ${step}: reject and approve`).toHaveLength(2);
      for (const box of [now.card, ...now.buttons, ...now.bar]) {
        expect(box.left, `${name}, ${step}: left edge`).toBeGreaterThanOrEqual(0);
        expect(box.right, `${name}, ${step}: right edge`).toBeLessThanOrEqual(now.screen);
      }
      return now;
    };
    if (name === 'phone') for (const locale of ['ms', 'zh', 'ta', 'th', 'vi']) {
      await speak(locale);
      await open();
      await tick(dates[0]);
      expect((await inside(`${locale}, one date ticked`)).bar, `${locale}: the bar and its three buttons`).toHaveLength(4);
      await page.screenshot({ path: join(evidence, `9f7e15ef-card-phone-${locale}.png`) });
    }
    await speak('en');
    await open();
    const before = await inside('nothing ticked');
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, `9f7e15ef-card-${name}-1-open.png`) });

    await tick(dates[0]);
    await tick(dates[2]);
    const approve = card.getByRole('button', { name: `${words.bulkApproveSelected} (2)`, exact: true });
    await approve.waitFor();
    const after = await inside('two dates ticked');
    expect(after.places, `${name}: ticking moves nothing`).toEqual(before.places);
    expect(after.bar, `${name}: the bar and its three buttons`).toHaveLength(4);
    await approve.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, `9f7e15ef-card-${name}-2-ticked.png`) });

    await approve.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    const box = (await dialog.boundingBox())!;
    expect(box.x, `${name}: dialog`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${name}: dialog`).toBeLessThanOrEqual(viewport.width);
    await page.screenshot({ path: join(evidence, `9f7e15ef-card-${name}-3-confirm.png`) });
    await dialog.getByRole('button', { name: words.bulkConfirm, exact: true }).click();
    await page.locator(`[data-overtime-application="12"][aria-label^="${person.name}"]`).waitFor();
    await page.screenshot({ path: join(evidence, `9f7e15ef-card-${name}-4-approved.png`) });
    const saved = await corrections(person.employmentId);
    expect(saved.filter((row) => row.status === 'approved').map((row) => row.attendanceDate)).toEqual([dates[0], dates[2]]);
    expect(saved.filter((row) => row.status === 'pending')).toHaveLength(12);
    checks[name] = { table: before.table, buttons: before.buttons };
    await context.close();
  }
  writeFileSync(join(evidence, '9f7e15ef-card-checks.json'), JSON.stringify(checks, null, 2));
}, 600000);
