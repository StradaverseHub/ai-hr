/**
 * 6c8fb705 — Mine > Leave Details in a real browser, against the real page (preview server, test database, fictional people):
 * the leave cycle, the balance that stands out, the table that scrolls inside its own box, and View Details, at 1440 and
 * 1366 wide, on a tablet and on a phone, in all three themes, for a person with 6 leave types and one with 30.
 *
 * MEASURED: both scrollbars take up space where there is something to scroll to, or are drawn where the device's take none;
 * the headings, Leave Type and Action (21d5254a) stay put with nothing showing through them, the fields hold still while a
 * year and a date are chosen, and the page behind View Details does not move. Keyboard: the box scrolls, View Details opens,
 * the focus stays inside and comes back to the same button, which is never left under a held heading or column.
 * Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import * as s from '../db/schema';
import { LOCALE_COOKIE } from '../i18n/config';
import { spacedDate } from '../lib/leave-details';
import { UI_THEME_COOKIE } from '../lib/ui-theme';
import { closeAll, migrateTestDb, owner, resetDb, setModule } from './harness';
import { bothInView, moved, placesSeen, watchPlaces } from './helpers/holds-still';
import { addDays, APPLY_ON, outsideApproverFixture, TODAY, type Person } from './helpers/outside-approver-fixture';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

let preview: OwnedVisualPreview | undefined, browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '6c8fb705 rendered cleanup failed');
}, 30_000);

const SIZES = [
  ['laptop', { width: 1366, height: 768 }, 'classic'],
  ['laptop-atelier', { width: 1366, height: 768 }, 'atelier'],
  ['desktop', { width: 1440, height: 900 }, 'monolith'],
  ['tablet', { width: 768, height: 1024 }, 'classic'],
  ['phone', { width: 390, height: 844 }, 'monolith'],
] as const;
/** The other pairs of a size and a theme: the box, both scrolls, and one opening of View Details. */
const PAIRS = [
  ['desktop-classic', { width: 1440, height: 900 }, 'classic'], ['desktop-atelier', { width: 1440, height: 900 }, 'atelier'], ['laptop-monolith', { width: 1366, height: 768 }, 'monolith'],
  ['tablet-atelier', { width: 768, height: 1024 }, 'atelier'], ['tablet-monolith', { width: 768, height: 1024 }, 'monolith'],
  ['phone-classic', { width: 390, height: 844 }, 'classic'], ['phone-atelier', { width: 390, height: 844 }, 'atelier'],
] as const;
/** From this much room (57rem) the table shows whole, and Available is no longer repeated under the leave name. */
const WHOLE = 912;
const Y = Number(TODAY.slice(0, 4));
const day = (n: number) => addDays(TODAY, n);
/** Annual Leave before what is pending: 5 + 14 + 1 − 2 − 1, and the 20 days the fixture credits on APPLY_ON once that day has come (late in a year it lies in the next). */
const BEFORE_PENDING = (17 + (APPLY_ON <= TODAY ? 20 : 0)).toFixed(2);
/** What must stay where it is while a year, a date and a search are chosen and applied. */
const FRAME = 'main h1, [data-testid="leave-details-identity"], [data-testid="leave-details-form"] :is(label, select, input, button), [data-testid="leave-details-export"], [data-testid="leave-details-as-at"], [data-testid="leave-details-scroll"], [data-testid="leave-details-table"] thead th';
/** …and while View Details opens and closes: the rows too. */
const WITH_ROWS = `main h1, [data-testid="leave-details-form"], [data-testid="leave-details-scroll"], [data-testid="leave-details-table"] th, [data-testid="leave-details-available"], [data-testid="leave-details-view"], [data-testid="leave-details-footnote"]`;

/** The scroll box: its bars, what is held in place, and how much room is left between them. */
const box = (page: Page) => page.getByTestId('leave-details-scroll').evaluate((node) => {
  const el = node as HTMLElement;
  const r = el.getBoundingClientRect(), css = getComputedStyle(el), border = parseFloat(css.borderLeftWidth) + parseFloat(css.borderRightWidth);
  const head = el.querySelector('thead th')!, headBox = head.getBoundingClientRect();
  const solid = (x: Element) => { const c = getComputedStyle(x).backgroundColor; return c !== 'transparent' && !/rgba\([^)]*, ?0?\.?\d*\)$|\/ ?0?\.\d+\)$|\/ ?0\)$/.test(c); };
  const firsts = [...el.querySelectorAll('tbody th')], seen = firsts.filter((x) => { const b = x.getBoundingClientRect(); return b.top >= headBox.bottom - 1 && b.bottom <= r.top + el.clientHeight; });
  const owns = (x: Element) => { const b = x.getBoundingClientRect(); return x.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); };
  // The last column is held as well: a column that lies under it is not one that can be seen.
  const last = el.querySelector('thead th:last-child')!, lastBox = last.getBoundingClientRect(), right = r.left + el.clientWidth;
  const lasts = [...el.querySelectorAll('tbody tr > :last-child')], seenLast = lasts.filter((x) => seen.includes(x.parentElement!.firstElementChild!));
  const columns = [...el.querySelectorAll('thead th')].filter((x) => { const b = x.getBoundingClientRect(); return x === head || x === last || (b.left >= headBox.right - 1 && b.right <= lastBox.left + 1); });
  const drawn = (id: string) => { const bar = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!, b = bar.getBoundingClientRect(), h = bar.firstElementChild!.getBoundingClientRect(); return bar.hidden ? null : { thick: Math.min(b.width, b.height), inside: b.right <= r.right + 0.5 && b.bottom <= r.bottom + 0.5 && b.left >= r.left - 0.5 && b.top >= r.top - 0.5, from: Math.round(Math.max(h.left - b.left, h.top - b.top)), over: getComputedStyle(bar).pointerEvents === 'none' }; };
  return {
    bars: { down: Math.round(el.offsetWidth - el.clientWidth - border), across: Math.round(el.offsetHeight - el.clientHeight) },
    more: { down: el.scrollHeight - el.clientHeight, across: el.scrollWidth - el.clientWidth }, at: { down: el.scrollTop, across: el.scrollLeft },
    height: el.clientHeight, width: el.clientWidth, tall: el.offsetHeight, bottom: Math.round(r.bottom), screen: Math.round(el.closest('main')!.getBoundingClientRect().bottom), room: el.closest('main')!.clientHeight, headHeight: headBox.height, firstWidth: headBox.width, lastWidth: lastBox.width,
    drawn: { down: drawn('leave-details-bar-down'), across: drawn('leave-details-bar-across') },
    headHeld: [...el.querySelectorAll('thead th')].every((x) => Math.abs(x.getBoundingClientRect().top - r.top) < 1.5),
    firstHeld: Math.abs(headBox.left - r.left) < 1.5 && firsts.every((x) => Math.abs(x.getBoundingClientRect().left - r.left) < 1.5),
    lastHeld: Math.abs(lastBox.right - right) < 1.5 && lasts.length > 0 && lasts.every((x) => Math.abs(x.getBoundingClientRect().right - right) < 1.5),
    solid: [...el.querySelectorAll('thead th, tbody th, tbody tr > :last-child, [data-testid="leave-details-available"]')].every(solid),
    onTop: columns.length > 1 && columns.every(owns) && seen.length > 0 && seen.every(owns) && seenLast.length === seen.length && seenLast.every(owns), wholeRows: seen.length,
  };
});

it('shows, scrolls and explains every balance at four widths and in all three themes, and holds still', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-6c8fb705-evidence');
  mkdirSync(evidence, { recursive: true });
  await migrateTestDb();
  await resetDb();
  const f = await outsideApproverFixture();
  await setModule(f.b.tenantId, 'toil', 'active');
  const { tenantId, annualLeaveTypeId: AL } = f.b;
  const thirty = f.nurul, six = await f.hire('Aiman Hakim');
  for (const p of [thirty, six]) await owner.db.update(s.appUser).set({ onboardedAt: new Date() }).where(eq(s.appUser.id, p.ctx.userId!));

  // ── Fictional leave types: one that borrows from Annual Leave, one given per event, Replacement Leave, and enough others.
  const type = async (code: string, name: string, over: Partial<typeof s.leaveType.$inferInsert> = {}) =>
    (await owner.db.insert(s.leaveType).values({ tenantId, code, name, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over }).returning({ id: s.leaveType.id }))[0].id;
  const EL = await type('FXEL', 'Fictional Emergency Leave', { balanceSourceTypeId: AL }), ML = await type('FXML', 'Fictional Marriage Leave', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  const RL = await type('REPLACEMENT', 'Replacement Leave', { counting: 'working_days' }), SL = await type('FXSL', 'Fictional Sick Leave'), LONG = await type('FXHOSP', 'Fictional Hospitalisation Leave with a long name');
  const others: string[] = [];
  for (let i = 0; i < 24; i++) others.push(await type(`FX${String(i).padStart(2, '0')}`, `Fictional Leave ${i}`));
  const entry = (who: Person, leaveTypeId: string, days: number, effectiveOn: string, over: Partial<typeof s.leaveLedger.$inferInsert> = {}) => ({ tenantId, employmentId: who.employmentId, leaveTypeId, entryType: 'accrual' as const, days: days.toFixed(2), effectiveOn, ...over });
  const leave = async (who: Person, leaveTypeId: string, startDate: string, days: number, status: 'approved' | 'pending' = 'approved', from = leaveTypeId) => {
    const [r] = await owner.db.insert(s.leaveRequest).values({ tenantId, employmentId: who.employmentId, leaveTypeId, startDate, endDate: addDays(startDate, Math.ceil(days) - 1), days: days.toFixed(2), status, createdAt: new Date(`${addDays(startDate, -15)}T04:00:00Z`) }).returning({ id: s.leaveRequest.id });
    if (status === 'approved') await owner.db.insert(s.leaveLedger).values(entry(who, from, -days, startDate, { entryType: 'debit', sourceRequestId: r.id }));
  };
  for (const who of [thirty, six]) {
    await owner.db.insert(s.leaveLedger).values([
      entry(who, AL, 5, `${Y - 1}-01-01`), entry(who, AL, 14, `${Y}-01-01`), entry(who, AL, 1, `${Y}-01-01`, { entryType: 'adjustment', reason: 'Fictional long service day' }),
      entry(who, SL, 14, `${Y}-01-01`), entry(who, LONG, 60, `${Y}-01-01`),
    ]);
    await leave(who, AL, day(-9), 2);
    await leave(who, EL, day(-5), 1, 'approved', AL);
    await leave(who, AL, day(-2), 1, 'pending');
    await leave(who, AL, day(4), 3);
    await leave(who, SL, day(-7), 0.5);
    await leave(who, ML, day(-1), 3, 'pending');
    const lots = ([[-20, 1.25, 'active'], [-40, 0.37, 'active'], [-120, 2, 'lapsed']] as const).map(([n, days, status]) => ({ n, days, status, credit: randomUUID(), settled: status === 'lapsed' ? randomUUID() : null }));
    await owner.db.insert(s.leaveLedger).values([...lots.map((l) => ({ id: l.credit, ...entry(who, RL, l.days, day(l.n), { entryType: 'in_lieu_accrual' }) })), ...lots.flatMap((l) => (l.settled ? [{ id: l.settled, ...entry(who, RL, -l.days, day(-10), { entryType: 'debit' }) }] : []))]);
    await owner.db.insert(s.toilAccrual).values(lots.map((l) => ({ tenantId, employmentId: who.employmentId, workedDate: day(l.n), otMinutes: 480, daysCredited: l.days.toFixed(2), accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const,
      source: 'hr_manual_grant' as const, approvedOn: new Date(`${day(l.n + 1)}T04:00:00Z`), expiresOn: day(l.status === 'lapsed' ? -10 : 70), status: l.status, ledgerEntryId: l.credit, settledLedgerEntryId: l.settled })));
    await owner.db.insert(s.replacementLeaveRequest).values({ tenantId, employmentId: who.employmentId, unit: 'day', totalDays: '1.00', submittedOn: TODAY, status: 'pending' });
  }
  await owner.db.insert(s.leaveLedger).values(others.map((id, i) => entry(thirty, id, i + 1, `${Y}-01-01`)));
  // One type with more records than a list shows at first.
  await owner.db.insert(s.leaveRequest).values(Array.from({ length: 60 }, (_, i) => ({ tenantId, employmentId: thirty.employmentId, leaveTypeId: others[0], startDate: day(-20 - 5 * i), endDate: day(-20 - 5 * i), days: '1.00', status: 'approved' as const })));

  const origin = 'http://127.0.0.1:3196';
  preview = new OwnedVisualPreview(origin, join(evidence, '6c8fb705-preview.log'), signal, evidence);
  // Playwright hides every scrollbar unless told not to; here the bars are part of what is proved.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();
  const checks: Record<string, unknown> = {};
  const save = () => writeFileSync(join(evidence, '6c8fb705-rendered-results.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, checks }, null, 2));
  const shot = (page: Page, name: string) => page.screenshot({ path: join(evidence, `6c8fb705-${name}.png`) });
  const settle = async (page: Page) => { await page.getByTestId('leave-details-as-at').waitFor(); await page.waitForLoadState('networkidle'); await page.waitForTimeout(700); };
  const open = async (who: Person, viewport: { width: number; height: number }, theme: string, address = '/leave/details', locale = 'en', light = false) => {
    const context = await browser!.newContext({ viewport });
    await context.addCookies([{ name: 'dev_user', value: who.ctx.userId!, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    if (light) await context.addInitScript(() => { try { localStorage.setItem('theme', 'light'); } catch { /* blank page */ } });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    expect((await page.goto(origin + address, { waitUntil: 'domcontentloaded', timeout: 180_000 }))?.status()).toBe(200);
    await settle(page);
    return page;
  };
  /** The app scrolls inside <main>: a page that is too wide shows there, never on the document. */
  const sideways = (page: Page) => page.evaluate(() => Math.max(...[document.documentElement, document.querySelector('main')!].map((el) => el.scrollWidth - el.clientWidth)) <= 0);
  const row = (page: Page, id: string) => page.locator(`[data-testid="leave-details-row"][data-leave-type="${id}"]`);

  // Soft: one run shows everything that is wrong, at every size, not only the first thing.
  try {
    for (const [size, viewport, theme] of SIZES) for (const [who, count] of [[thirty, 30], [six, 6]] as const) {
      const label = (words: string) => `${size}, ${count} leave types: ${words}`;
      const page = await open(who, viewport, theme);
      await shot(page, `${size}-${count}-1-page`);

      // ── What is on screen.
      expect.soft(await page.getByTestId('leave-details-row').count()).toBe(count);
      const text = await page.locator('main').innerText();
      expect.soft(text).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveDetails\./);
      expect.soft(await page.getByTestId('leave-details-as-at').innerText()).toBe(`Balances as at ${spacedDate(TODAY)}`);
      expect.soft(await row(page, AL).getByTestId('leave-details-period').innerText()).toMatch(new RegExp(`01 Jan ${Y} – 31 Dec ${Y}\\s+Entitlement year ${Y}`));
      expect.soft(await row(page, ML).getByTestId('leave-details-period').innerText()).toMatch(/Per event\s+Up to 3\.00 days each/);
      expect.soft(await row(page, ML).getByTestId('leave-details-available').innerText(), 'not a balance of 0.00').toBe('—');
      expect.soft(await page.getByTestId('leave-details-booked-after').innerText()).toMatch(/3\.00 days booked after this date, not deducted yet\./);
      const available = await row(page, AL).getByTestId('leave-details-available').innerText();

      // ── The box: bars, held headings and first column, and room between them. The page itself never scrolls sideways.
      const start = await box(page);
      checks[label('box')] = start;
      save();
      expect.soft(await sideways(page), label('the page does not scroll sideways')).toBe(true);
      expect.soft(start.bars.down, label('the bar for down is always there')).toBeGreaterThanOrEqual(10);
      if (count === 30) expect.soft(start.more.down, label('there is more below')).toBeGreaterThan(100);
      expect.soft(start.drawn, label('where the browser has bars of its own none is drawn')).toEqual({ down: null, across: null });
      const fits = viewport.width > 1000;
      if (fits) expect.soft([start.more.across <= 0, start.bars.across], label('every column fits, without a bar for across')).toEqual([true, 0]);
      else {
        expect.soft(start.more.across, label('there are more columns to the side')).toBeGreaterThan(30);
        expect.soft(start.bars.across, label('the bar for across is there')).toBeGreaterThanOrEqual(10);
      }
      expect.soft(start.tall, label('the headings and the bar for across fit on one screen')).toBeLessThanOrEqual(start.room);
      // On a computer both bars are on the screen as the page opens, not after scrolling down to them.
      if (viewport.width > 1000) expect.soft(start.bottom, label('the whole box is on the screen')).toBeLessThanOrEqual(Math.min(start.screen, viewport.height));
      // Where the columns do not all fit, Available is under the leave name as well.
      const here = row(page, AL).getByTestId('leave-details-available-here');
      expect.soft(await here.isVisible(), label('Available under the name')).toBe(start.width < WHOLE);
      if (start.width < WHOLE) expect.soft(await here.innerText()).toBe(`Available: ${available}`);
      const strong = await row(page, AL).evaluate((tr) => { const css = (x: Element) => { const c = getComputedStyle(x); return { size: parseFloat(c.fontSize), weight: Number(c.fontWeight), back: c.backgroundColor }; }; const cells = [...tr.children]; const a = tr.querySelector('[data-testid="leave-details-available"]')!; return { available: css(a), beside: css(cells[cells.indexOf(a) - 1]) }; });
      expect.soft(strong.available.weight, label('Available stands out')).toBeGreaterThanOrEqual(700);
      expect.soft(strong.available.size).toBeGreaterThan(strong.beside.size);
      expect.soft(strong.available.back).not.toBe(strong.beside.back);

      // ── Keyboard: the box takes the focus and the arrow keys scroll it.
      const region = page.getByTestId('leave-details-scroll');
      await region.evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await region.focus();
      for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); }
      await page.waitForTimeout(500);
      const byKeys = await box(page);
      if (!fits) expect.soft(byKeys.at.across, label('arrow keys scroll across')).toBeGreaterThan(30);
      if (count === 30) expect.soft(byKeys.at.down, label('arrow keys scroll down')).toBeGreaterThan(50);
      // At the end of a short list the arrow keys scroll the page, as in any browser: the box is brought back before it is measured.
      await region.evaluate((el) => { el.scrollTo({ left: 420, top: 260 }); el.scrollIntoView({ block: 'end' }); });
      await page.waitForTimeout(300);
      const scrolled = await box(page);
      checks[label('scrolled')] = scrolled;
      save();
      await shot(page, `${size}-${count}-2-scrolled`);
      expect.soft([scrolled.headHeld, scrolled.firstHeld, scrolled.lastHeld, scrolled.solid, scrolled.onTop], label('headings, Leave Type and Action are held, solid and on top')).toEqual([true, true, true, true, true]);
      expect.soft(scrolled.width - scrolled.firstWidth - scrolled.lastWidth, label('Leave Type and Action leave room for the figures')).toBeGreaterThan(110);
      expect.soft(scrolled.wholeRows, label('whole rows are visible under the headings')).toBeGreaterThanOrEqual(3);
      // A button above what is seen is brought out from under the heading, and stays clear of the held columns.
      const first = page.getByTestId('leave-details-view').first();
      await region.evaluate((el) => el.scrollTo({ left: el.scrollWidth, top: el.scrollHeight }));
      await first.focus();
      await page.waitForTimeout(300);
      expect.soft(await first.evaluate((el) => { const b = el.getBoundingClientRect(), over = el.closest('table')!.querySelector('thead th')!.getBoundingClientRect(); return b.top >= over.bottom - 1 && el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); }), label('a button reached by keyboard is seen whole')).toBe(true);
      await region.evaluate((el) => el.scrollTo({ left: 0, top: 0 }));

      // ── View Details by keyboard: the focus stays inside, comes back, and the page behind does not move.
      const panels: [string, string, RegExp[]][] = [
        ['annual', AL, [/Earned \+ Brought Forward/, /Leave taken · 2\.00 days/, /Pending leave · 1\.00 day/, /Adjustments · \+1\.00 days\s/, /Fictional long service day/, /Booked after this date · 3\.00 days, not deducted yet/, /How this balance is worked out/, /Other figures/, new RegExp(`Balance before pending leave\\s+${BEFORE_PENDING.replace('.', '\\.')}`), /Shares one balance with Fictional Emergency Leave/]],
        ['replacement', RL, [/Total Approved Credits\s+3\.62/, /Credits Used\s+0\.00/, /Expired Credits\s+2\.00/, /Available[^\n]*\s+1\.62/, /1 request is waiting for approval and is not counted here/, /Rest day/i, /1\.25/, /0\.37/, /How this balance is worked out/]],
        ...(size === 'laptop' && count === 6 ? [['event', ML, [/Given per event: up to 3\.00 day\(s\) for each event/, /Pending leave · 3\.00 days/]], ['borrower', EL, [/This leave uses your .* balance/, /Leave taken · 1\.00 day/, /has no entitlement of its own/]]] as [string, string, RegExp[]][] : []),
      ];
      for (const [name, id, words] of panels) {
        const view = row(page, id).getByTestId('leave-details-view');
        await view.focus();
        await page.waitForTimeout(400);
        await watchPlaces(page, WITH_ROWS);
        await page.keyboard.press('Enter');
        const panel = page.getByRole('dialog');
        await panel.waitFor();
        await page.waitForTimeout(800);
        await shot(page, `${size}-${count}-3-panel-${name}`);
        const said = await panel.innerText();
        for (const w of words) expect.soft(said, label(name)).toMatch(w);
        expect.soft(said, label(name)).not.toMatch(/MISSING_MESSAGE|leaveDetails\.|RM ?\d/);
        if (name === 'replacement') expect.soft(await panel.getByTestId('leave-details-taken').count(), label('an expired credit is not leave taken')).toBe(0);
        // One panel that says everything: the line it ends on is the figure of the table.
        if (name !== 'event') expect.soft(await panel.getByTestId('leave-explain-available').evaluate((el) => (el.parentElement!.firstElementChild!.lastElementChild as HTMLElement).innerText), label(`${name}: the last line`)).toBe(await row(page, id).getByTestId('leave-details-available').innerText());
        expect.soft(new URL(page.url()).searchParams.get('type')).toBe(id);
        if (name === 'annual' || name === 'replacement') {
          const sum = await panel.getByTestId('leave-details-sum').evaluate((el) => [...el.querySelectorAll<HTMLElement>('[data-term]')].map((x) => ({ term: x.dataset.term, days: Number(x.innerText.replace('−', '-').replace(/[^\d.-]/g, '')) })));
          expect.soft(sum.at(-1)!.term).toBe('available');
          expect.soft(Math.round(sum.slice(0, -1).reduce((n, t) => n + t.days, 0) * 100), label(`${name}: the parts add up`)).toBe(Math.round(sum.at(-1)!.days * 100));
          expect.soft(sum.at(-1)!.days.toFixed(2)).toBe(await row(page, id).getByTestId('leave-details-available').innerText());
          expect.soft(sum.some((t) => t.term === 'other'), label(`${name}: every part is named`)).toBe(false);
        }
        // Nothing is cut off: what is wider than the panel scrolls inside its own box.
        const inside = await panel.evaluate((el) => { const r = el.getBoundingClientRect(), body = el.querySelector('[data-drawer-body]')!; return { left: r.left >= 0, right: r.right <= window.innerWidth + 0.5, body: body.scrollWidth <= body.clientWidth }; });
        expect.soft(inside, label(name)).toEqual({ left: true, right: true, body: true });
        for (let i = 0; i < 6; i++) {
          await page.keyboard.press('Tab');
          expect.soft(await panel.evaluate((el) => el.contains(document.activeElement)), label('the focus stays in the panel')).toBe(true);
        }
        await page.keyboard.press('Escape');
        await panel.waitFor({ state: 'detached' });
        await page.waitForURL((url) => !url.searchParams.has('type'));
        await page.waitForTimeout(400);
        const behind = await placesSeen(page);
        checks[label(`behind ${name}`)] = { parts: Object.keys(behind).length, moved: moved(behind) };
        save();
        expect.soft(Object.keys(behind).length).toBeGreaterThan(20);
        expect.soft(moved(behind), label(`the page behind ${name} stays`)).toEqual([]);
        expect.soft(await page.evaluate(() => document.activeElement?.id), label('the focus is back on the same button')).toBe(`leave-details-view-${id}`);
      }

      // ── The fields hold still while a year and a date are chosen, and after Apply.
      const apply = page.locator('[data-testid="leave-details-form"] button[type="submit"]');
      const allInView = async () => {
        await page.evaluate(() => { document.querySelectorAll('*').forEach((x) => { if (x.scrollTop || x.scrollLeft) x.scrollTo(0, 0); }); });
        expect.soft(await bothInView(page, '[data-testid="leave-details-year"]', '[data-testid="leave-details-form"] button[type="submit"]'), label('the fields fit on one screen')).toBe(true);
      };
      await allInView();
      const year = page.getByTestId('leave-details-year'), date = page.locator('[data-testid="leave-details-form"] input[name="asOf"]');
      await watchPlaces(page, FRAME);
      await page.waitForTimeout(100);
      await year.selectOption(String(Y - 1));
      expect.soft(await date.inputValue()).toBe(`${Y - 1}-12-31`);
      await date.fill(`${Y}-02-28`);
      expect.soft(await year.inputValue()).toBe(String(Y));
      await year.selectOption(String(Y - 1));
      await page.waitForTimeout(200);
      const using = await placesSeen(page);
      checks[label('form')] = { parts: Object.keys(using).length, moved: moved(using) };
      save();
      // The heading, who it is, the fields, the two buttons, the date, the box and its seven headings.
      expect.soft(Object.keys(using).length).toBeGreaterThanOrEqual(19);
      expect.soft(moved(using), label('nothing moves while a year and a date are chosen')).toEqual([]);
      await apply.focus();
      await page.keyboard.press('Enter');
      await page.waitForURL((url) => url.searchParams.get('asOf') === `${Y - 1}-12-31`);
      await settle(page);
      expect.soft(await page.getByTestId('leave-details-as-at').innerText()).toBe(`Balances as at 31 Dec ${Y - 1}`);
      expect.soft([await year.inputValue(), await date.inputValue()]).toEqual([String(Y - 1), `${Y - 1}-12-31`]);
      expect.soft(await row(page, AL).getByTestId('leave-details-period').innerText()).toMatch(new RegExp(`01 Jan ${Y - 1} – 31 Dec ${Y - 1}`));
      const fields = 'main h1, [data-testid="leave-details-form"] :is(label, select, input, button), [data-testid="leave-details-as-at"]';
      await allInView();
      await watchPlaces(page, fields);
      await page.waitForTimeout(150);
      const after = await placesSeen(page);
      const named = (seen: typeof after) => new Map(Object.entries(seen).map(([key, [place]]) => [key.replace(/^\d+ /, ''), place.split(' ').slice(0, 2).join(' ')] as const).filter(([name]) => name !== ''));
      const was = named(using), kept = [...named(after)].filter(([name]) => was.has(name));
      expect.soft(kept.length, label('the same fields are compared')).toBeGreaterThanOrEqual(6);
      for (const [name, place] of kept) expect.soft(place, label(`${name} is where it was after Apply`)).toBe(was.get(name));
      await shot(page, `${size}-${count}-4-last-year`);
      await page.context().close();
    }

    // ── Every other size in every other theme: both scrolls, and the page behind View Details.
    for (const [size, viewport, theme] of PAIRS) {
      const page = await open(thirty, viewport, theme), region = page.getByTestId('leave-details-scroll');
      const start = await box(page);
      expect.soft(await sideways(page), `${size}: the page does not scroll sideways`).toBe(true);
      expect.soft(start.more.down, `${size}: there is more below`).toBeGreaterThan(100);
      expect.soft(start.bars.down, `${size}: the bar for down`).toBeGreaterThanOrEqual(10);
      expect.soft([start.more.across > 30, start.bars.across >= 10], `${size}: more to the side, and its bar`).toEqual(viewport.width > 1000 ? [false, false] : [true, true]);
      await region.evaluate((el) => { el.scrollTo({ left: 420, top: 260 }); el.scrollIntoView({ block: 'end' }); });
      await page.waitForTimeout(300);
      const scrolled = await box(page);
      checks[`${size}: scrolled`] = scrolled;
      await shot(page, `${size}-scrolled`);
      expect.soft([scrolled.headHeld, scrolled.firstHeld, scrolled.lastHeld, scrolled.solid, scrolled.onTop], `${size}: held, solid and on top`).toEqual([true, true, true, true, true]);
      await region.evaluate((el) => el.scrollTo({ left: 0, top: 0 }));
      await row(page, AL).getByTestId('leave-details-view').focus();
      await page.waitForTimeout(400);
      await watchPlaces(page, WITH_ROWS);
      await page.keyboard.press('Enter');
      const opened = page.getByRole('dialog');
      await opened.waitFor();
      await page.waitForTimeout(800);
      await shot(page, `${size}-panel`);
      expect.soft(await opened.evaluate((el) => { const body = el.querySelector('[data-drawer-body]')!; return body.scrollWidth <= body.clientWidth; }), `${size}: nothing is cut off`).toBe(true);
      await page.keyboard.press('Escape');
      await opened.waitFor({ state: 'detached' });
      await page.waitForURL((url) => !url.searchParams.has('type'));
      await page.waitForTimeout(400);
      const behind = await placesSeen(page);
      checks[`${size}: behind`] = { parts: Object.keys(behind).length, moved: moved(behind) };
      save();
      expect.soft(Object.keys(behind).length).toBeGreaterThan(20);
      expect.soft(moved(behind), `${size}: the page behind stays`).toEqual([]);
      await page.context().close();
    }

    // ── A device whose bars take no room, as a phone's: here the browser's own are taken away, and the box draws its own.
    for (const [size, viewport, theme] of [['phone', { width: 390, height: 844 }, 'classic'], ['phone', { width: 390, height: 844 }, 'monolith'], ['tablet', { width: 768, height: 1024 }, 'atelier']] as const) {
      const page = await open(thirty, viewport, theme), region = page.getByTestId('leave-details-scroll');
      await page.addStyleTag({ content: '.report-scroll::-webkit-scrollbar { display: none !important; } .report-scroll { scrollbar-gutter: auto !important; }' });
      await page.waitForTimeout(400);
      const start = await box(page);
      await watchPlaces(page, '[data-testid="leave-details-table"] tr > *');
      await region.evaluate((el) => el.scrollTo({ left: el.scrollWidth, top: el.scrollHeight }));
      await page.waitForTimeout(300);
      const end = await box(page);
      await shot(page, `${size}-${theme}-drawn-bars`);
      await placesSeen(page);
      checks[`${size} ${theme}: drawn bars`] = { start: { bars: start.bars, more: start.more, drawn: start.drawn }, end: { at: end.at, drawn: end.drawn } };
      save();
      expect.soft(start.bars, `${size} ${theme}: the browser's bars take no room`).toEqual({ down: 0, across: 0 });
      for (const way of ['down', 'across'] as const) {
        expect.soft(start.drawn[way], `${size} ${theme}: a bar for ${way} is drawn, on the box, and lets touches through`).toMatchObject({ inside: true, from: 0, over: true });
        expect.soft(end.drawn[way]!.from, `${size} ${theme}: and it follows the scrolling ${way}`).toBeGreaterThan(20);
      }
      expect.soft([end.headHeld, end.firstHeld, end.lastHeld], `${size} ${theme}: held to the end`).toEqual([true, true, true]);
      await page.context().close();
    }

    // ── A long list grows in place: 50 of 60, then all, without leaving the panel or its place in it.
    const long = await open(thirty, { width: 1366, height: 768 }, 'classic', `/leave/details?type=${others[0]}`);
    const panel = long.getByRole('dialog');
    await panel.waitFor();
    expect.soft(await panel.locator('[data-record]').count()).toBe(50);
    expect.soft(await panel.innerText()).toMatch(/Showing 50 of 60/);
    const body = panel.locator('[data-drawer-body]');
    const more = long.getByTestId('leave-details-more');
    await more.scrollIntoViewIfNeeded();
    const at = await body.evaluate((el) => el.scrollTop);
    expect.soft(at).toBeGreaterThan(100);
    // The records come from the server. The answer is held here, so that the wait itself is seen however fast the server is:
    // the link says it is working, and the list keeps its records and its place. Then it is let go, and waited for as an
    // answer: within a fixed second this failed whenever the server needed 925 ms (run 51504026342).
    const longer = (address: string) => new URL(address).searchParams.get('show') === '100';
    let letGo = () => {};
    const held = new Promise<void>((done) => { letGo = done; });
    await long.route((url) => longer(url.href), async (route) => { await held; await route.continue(); });
    const answer = long.waitForResponse((response) => longer(response.url()));
    await more.click();
    await more.locator('[aria-busy="true"]').waitFor();
    expect.soft(await panel.locator('[data-record]').count(), 'the records stay while more are on their way').toBe(50);
    expect.soft(await body.evaluate((el) => el.scrollTop), 'and so does the place in them').toBe(at);
    letGo();
    expect.soft((await answer).status()).toBe(200);
    await expect.poll(() => panel.locator('[data-record]').count(), { timeout: 30_000 }).toBe(60);
    expect.soft(await body.evaluate((el) => el.scrollTop), 'the list stays where it was').toBe(at);
    expect.soft(await panel.getByTestId('leave-details-more').count()).toBe(0);
    await long.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });
    await long.context().close();

    // ── A laptop at 200%: half the width and height. The box still shows whole rows, and figures between the held columns.
    for (const theme of ['classic', 'monolith'] as const) {
      const zoomed = await open(thirty, { width: 683, height: 384 }, theme);
      await zoomed.getByTestId('leave-details-scroll').scrollIntoViewIfNeeded();
      const usable = await box(zoomed);
      checks[`200% ${theme}`] = usable;
      save();
      await shot(zoomed, `zoom-200-${theme}`);
      expect.soft(await sideways(zoomed)).toBe(true);
      expect.soft(usable.height - usable.headHeight, `${theme}: room for rows under the headings`).toBeGreaterThan(130);
      expect.soft(usable.width - usable.firstWidth - usable.lastWidth, `${theme}: room for figures between Leave Type and Action`).toBeGreaterThan(110);
      expect.soft([usable.headHeld, usable.firstHeld, usable.lastHeld]).toEqual([true, true, true]);
      await zoomed.context().close();
    }

    // ── The app opens dark, so everything above is dark: the same page and panel in light, in both themes, and in the longest language.
    for (const [name, locale, theme] of [['light-classic', 'en', 'classic'], ['light-monolith', 'en', 'monolith'], ['tamil', 'ta', 'monolith']] as const) {
      const light = name !== 'tamil';
      const other = await open(thirty, { width: 1366, height: 768 }, theme, '/leave/details', locale, light);
      expect.soft(await other.evaluate(() => document.documentElement.classList.contains('dark')), name).toBe(!light);
      expect.soft(await sideways(other), name).toBe(true);
      expect.soft(await other.locator('main').innerText(), name).not.toMatch(/MISSING_MESSAGE|INVALID_MESSAGE|leaveDetails\./);
      expect.soft((await box(other)).solid, `${name}: nothing shows through the held parts`).toBe(true);
      await shot(other, `laptop-5-${name}`);
      await row(other, RL).getByTestId('leave-details-view').click();
      await other.getByRole('dialog').waitFor();
      await other.waitForTimeout(700);
      expect.soft(await other.getByRole('dialog').innerText(), name).not.toMatch(/MISSING_MESSAGE|leaveDetails\./);
      await shot(other, `laptop-6-${name}-panel`);
      await other.context().close();
    }
    checks.complete = true;
  } finally {
    save();
  }
  await preview.stop();
}, 1_020_000);
