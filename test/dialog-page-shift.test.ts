/**
 * The page behind a dialog or a side panel stays where it is, in a real browser, against the real leave pages (preview
 * server, test database, fictional people): the Apply for Leave dialog on Leave Request and the application's View Details
 * panel on Approval Status (c7655244 moved the list there), in all three themes, at desktop and phone width.
 *
 * WHAT WENT WRONG. The dialog library locks the page while a dialog is open and sets the body's top and side padding to 0. In
 * Classic that padding is the gap around the shell, so everything behind the dialog moved 16px up and to the left, and back
 * again. app/globals.css hands the padding back. Monolith and Atelier have no padding there, and must keep having none.
 *
 * HOW IT IS MEASURED. The browser records, frame by frame, where the shell and the page's own parts stand (position and
 * size, on the screen, not relative to anything) from before the click until after the close. At the end the rule is taken
 * out of the page and the same measurement must show the 16px again: a recording that sees nothing would prove nothing.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { UI_THEMES, UI_THEME_COOKIE } from '../lib/ui-theme';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { outsideApproverFixture } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, 'dialog page shift cleanup failed');
}, 30_000);

const SIZES = [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const;
type Seen = Record<string, string[]>;
type Win = { seen: Seen; stop: boolean };

/** The shell and the page's own parts. Dialogs and panels are drawn outside `main`, so they are not in it. */
const PARTS = 'aside, header, main, main h1, main h2, main button, main select, main [data-testid="leave-history-row"]';

/** From now on, on every frame, where each part stands. A line is kept only when it differs from the frame before. */
const record = (page: Page) => page.evaluate((selector) => {
  const w = window as unknown as { seen: Record<string, string[]>; stop: boolean };
  w.seen = {};
  w.stop = false;
  const tick = () => {
    if (w.stop) return;
    [...document.querySelectorAll<HTMLElement>(selector)].forEach((el, i) => {
      const r = el.getBoundingClientRect(), pressed = el.tagName === 'BUTTON';
      if (r.width === 0 && r.height === 0) return;
      // A pressed button is drawn slightly smaller for a moment; its middle and its laid-out size do not change.
      const at = pressed ? [r.x + r.width / 2, r.y + r.height / 2, el.offsetWidth, el.offsetHeight] : [r.x, r.y, r.width, r.height];
      const lines = (w.seen[`${i} ${el.tagName} ${el.dataset.testid ?? el.textContent?.trim().slice(0, 24)}`] ??= []), now = at.map(Math.round).join(' ');
      if (lines.at(-1) !== now) lines.push(now);
    });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, PARTS);
const recorded = (page: Page) => page.evaluate(() => { const w = window as unknown as Win; w.stop = true; return w.seen; }) as Promise<Seen>;
const moved = (seen: Seen) => Object.entries(seen).filter(([, lines]) => lines.length !== 1);
const padding = (page: Page) => page.evaluate(() => getComputedStyle(document.body).padding);

it('moves nothing behind a dialog or a side panel, in every theme, at desktop and phone width', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-dialog-page-shift-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await f.apply(f.nurul);
  await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, f.nurul.ctx.userId!));

  const origin = 'http://127.0.0.1:3195';
  preview = new OwnedVisualPreview(origin, join(evidence, 'dialog-page-shift-preview.log'), signal, evidence);
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  await preview.start();
  const open = async (theme: string, viewport: { width: number; height: number }, at: Place) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: f.nurul.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: 'en', url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    expect((await page.goto(`${origin}${at.path}`, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await at.trigger(page).waitFor();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1_000); // the shell's own entrance
    return page;
  };
  // Each opener on the page it is on: Apply Leave on the My Leave Balance heading of Leave Request (12fbab87), View Details
  // on a row of Approval Status.
  const TRIGGERS = [
    ['dialog', { path: '/leave', trigger: (page: Page) => page.locator('[data-tour="leave-request"]') }],
    ['side panel', { path: '/leave/approval-status', trigger: (page: Page) => page.getByTestId('leave-history-row').first().getByRole('button', { name: /^View Details/ }) }],
  ] as const;
  type Place = (typeof TRIGGERS)[number][1];
  type Trigger = Place['trigger'];
  const openWith = async (page: Page, trigger: Trigger) => {
    await trigger(page).click();
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(700); // past its entrance
    expect(await page.evaluate(() => document.body.hasAttribute('data-scroll-locked')), 'the page is locked while it is open').toBe(true);
  };
  const close = async (page: Page) => {
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
  };
  /** One opening and closing, recorded from before the click until after the close. */
  const measure = async (page: Page, trigger: Trigger, shot?: string) => {
    await trigger(page).scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await record(page);
    await page.waitForTimeout(100);
    await openWith(page, trigger);
    const whileOpen = await padding(page);
    if (shot) await page.screenshot({ path: join(evidence, `dialog-page-shift-${shot.replace(/\W+/g, '-')}.png`) });
    await close(page);
    return { seen: await recorded(page), whileOpen };
  };

  const checks: Record<string, unknown> = {};
  try {
    for (const theme of UI_THEMES) for (const [size, viewport] of SIZES) for (const [kind, at] of TRIGGERS) {
      const page = await open(theme, viewport, at);
      const before = await padding(page);
      expect(before, `${theme} ${size} ${at.path}: the body's own padding`).toBe(theme !== 'classic' ? '0px' : size === 'phone' ? '12px' : '16px');
      const name = `${theme} ${size} ${kind}`;
      const { seen, whileOpen } = await measure(page, at.trigger, name);
      checks[name] = { parts: Object.keys(seen).length, before, whileOpen, moved: moved(seen) };
      expect(Object.keys(seen).length, `${name}: something was measured`).toBeGreaterThan(8);
      expect(whileOpen, `${name}: the body keeps its padding while it is open`).toBe(before);
      expect(moved(seen), `${name}: nothing behind it moves`).toEqual([]);
      // Printing with it open: the print layout has no padding, whatever the theme.
      await openWith(page, at.trigger);
      await page.emulateMedia({ media: 'print' });
      expect(await padding(page), `${name}: no padding on a printed page`).toBe('0px');
      await page.emulateMedia({ media: null });
      await close(page);
      await page.context().close();
    }

    // Without the rule the same measurement sees the page move, so the zeroes above mean something.
    for (const [kind, at] of TRIGGERS) {
      const page = await open('classic', SIZES[0][1], at);
      expect(await page.evaluate(() => {
        let removed = 0;
        for (const sheet of [...document.styleSheets]) for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
          const rule = sheet.cssRules[i];
          if (rule instanceof CSSStyleRule && rule.selectorText === 'html body[data-scroll-locked]') { sheet.deleteRule(i); removed++; }
        }
        return removed;
      }), `${kind}: the rule is in the page`).toBe(1);
      const { seen, whileOpen } = await measure(page, at.trigger);
      const [was, moved16] = seen[Object.keys(seen).find((key) => key.includes(' MAIN '))!]!.map((line) => line.split(' ').map(Number));
      checks[`without the rule, ${kind}`] = { whileOpen, main: { was, open: moved16 } };
      expect(whileOpen, `${kind}: the top and the sides lose their padding`).toBe('0px 0px 16px');
      expect([moved16![0]! - was![0]!, moved16![1]! - was![1]!], `${kind}: the page moves 16px left and up without the rule`).toEqual([-16, -16]);
      await page.context().close();
    }
  } finally {
    writeFileSync(join(evidence, 'dialog-page-shift.json'), JSON.stringify(checks, null, 1));
  }
}, 900_000);
