/**
 * Board 598a34e2 — GENERATE ENTITLEMENT: THE EMPLOYEE LIST SCROLLS IN ITS OWN BOX, AND BACK AND NEXT STAY IN VIEW, in a real browser
 * on the real page (Turbopack preview, test database, a fictional company of 32 employees and one of a single employee). Pictures and
 * measurements go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · The bar with Back and Next stands at the bottom of the window on all three steps, in one place, before anything is scrolled, half
 *    way down the page and at its end: in every look, from a large screen to a phone and at 200 percent zoom (a window of 720 by 450).
 *  · With everybody in the entitlement tables the box takes exactly the height that is left: the page does not scroll, unless the box
 *    is at its least height. What stands around it (`around`) and how many whole employees are seen is noted for every look and language.
 *    At 1366x768 in Atelier and Classic, and at 1440x900 in Monolith, the page buttons stand above the bar before anything is scrolled.
 *    With the filters the page scrolls, and at its end the number, the list, its page buttons and Next are seen together.
 *  · It is the one thing of the step that scrolls. Its column names stay, and nothing shows through them; at its end the last employee
 *    and the page buttons stand above the bar. Another page, another search and another way of choosing start at the first employee.
 *  · One employee and twenty-five give a box of one height, and nothing moves on the way, in any frame.
 *  · From the keyboard: Tab reaches the box, the arrows scroll it, the next Tab goes on; no field stops under the bar; an open list of
 *    the filters ends above it.
 *  · Add Adjustment, which has the same filters and the same picking list, and two pages with the same title and menu parts are drawn
 *    first: their pictures and the places of everything in them are compared with those of the code before this change.
 *
 * Everything is noted before anything is judged, so one failure leaves the whole account and its pictures.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import * as s from '../db/schema';
import { LOCALE_COOKIE, locales } from '../i18n/config';
import { ADJUSTMENTS_NEW_HREF } from '../lib/leave-adjustment-list';
import { GENERATE_HREF, GENERATION_RUNS_HREF } from '../lib/leave-generation-results';
import { UI_THEME_COOKIE, UI_THEMES, type UiTheme } from '../lib/ui-theme';
import en from '../messages/en.json';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement } from './harness';
import { OwnedVisualPreview } from './helpers/owned-visual-preview';

const G = en.admin.leaveGenerate;
const L = en.admin.leave;
let preview: OwnedVisualPreview | undefined;
let browser: Browser | undefined;
afterAll(async () => {
  const results = await Promise.allSettled([browser?.close(), preview?.close()]);
  await closeAll();
  const failures = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (failures.length) throw new AggregateError(failures, '598a34e2 rendered cleanup failed');
}, 30_000);

type Size = readonly [width: number, height: number];
const STEPS = ['types', 'employees', 'process'] as const;
type StepKey = (typeof STEPS)[number];
/** The windows HR works in, and the small ones: a tablet, two phones, and a laptop at 200 percent zoom. */
const SCREENS: Size[] = [[1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
const SMALL: Size[] = [[768, 1024], [390, 844], [375, 667], [720, 450]];
/** What a browser leaves of a laptop screen of 768 pixels. Measured and photographed, not judged: HR scrolls a little there to reach the
 *  page buttons. */
const SMALL_LAPTOP: Size = [1366, 650];
const named = ([width, height]: Size) => `${width}x${height}`;
/** The least height of the box on a computer: 11.5rem. On a tablet and a phone it is 14rem. */
const LEAST = 184, LEAST_SMALL = 224;
/** Common laptops on which everything of step 2 is seen without scrolling, and the least number of employees in view there. Monolith at 1366x768 is
 *  not one of them: its frame, with its own search, takes 130 pixels more. */
const AT_ONCE: [UiTheme, Size, number][] = [['atelier', [1366, 768], 3], ['classic', [1366, 768], 2], ['monolith', [1440, 900], 2]];
const HEADINGS: [Size, UiTheme][] = [[[1440, 900], 'atelier'], [[390, 844], 'atelier'], [[375, 667], 'atelier'], ...UI_THEMES.map((theme): [Size, UiTheme] => [[720, 450], theme])];

/** Where every language is looked at: two computers, a tablet and two phones. The bar may be higher on all but the first while it says why Next is off. */
const LANGUAGE_SCREENS: Size[] = [[1280, 1080], [1024, 768], [768, 1024], [390, 844], [375, 667]];
/** And the widths between them, for the line with the number of employees: on both sides of every width at which the page changes. */
const WIDTHS_BETWEEN = [640, 700, 900, 1023, 1024, 1100, 1279, 1280];
/** Where nothing may move: a computer, a tablet and a phone. */
const STILL: Size[] = [[1440, 900], [768, 1024], [390, 844]];
/** The line with the three steps stands over the heading. Monolith's frame leaves the page 112 pixels in the low window: the heading has them. */
const roomForTheSteps = ([, height]: Size, theme: UiTheme) => height >= 600 || theme !== 'monolith';

/** What is on the screen of Generate Entitlement now, in whole pixels of the window. */
const look = (page: Page) =>
  page.evaluate(() => {
    const rect = (el: Element) => el.getBoundingClientRect();
    const main = document.querySelector<HTMLElement>('main')!;
    const form = document.querySelector<HTMLElement>('[data-testid="generate-form"]')!;
    const bar = form.querySelector<HTMLElement>('[data-testid="generate-footer"]')!;
    const title = document.querySelector<HTMLElement>('[data-page-header]')!;
    const buttons = [...bar.querySelectorAll('button')], go = buttons.at(-1)!, back = buttons.length > 1 ? buttons[0] : null;
    /** What passes the right edge of the window, or of a narrower <main>, and is in no box that scrolls by itself. */
    const names = (inside: Element) => [...inside.querySelectorAll<HTMLElement>('*')]
      .filter((el) => el.getClientRects().length > 0 && !el.closest('[data-testid="generate-selected-list"], table') && rect(el).right > Math.min(innerWidth, rect(inside).left + inside.clientWidth) + 1)
      .map((el) => `${el.tagName.toLowerCase()} ${el.dataset.testid ?? el.textContent?.trim().slice(0, 30) ?? ''} ${Math.round(rect(el).right)}`).slice(-6);
    /** A button that is off lets the mouse through, to the bar it stands in. */
    const isHit = (el: HTMLButtonElement) => (el.disabled ? bar : el).contains(document.elementFromPoint(rect(el).left + rect(el).width / 2, rect(el).top + rect(el).height / 2));
    /** The page is seen between the pinned title and the bar. */
    const from = Math.max(rect(main).top, getComputedStyle(title).position === 'sticky' ? rect(title).bottom : 0);
    const to = Math.min(rect(bar).top, rect(main).bottom, innerHeight);
    const table = form.querySelector('[data-testid="generate-selected"] table');
    const box = table?.parentElement as HTMLElement | undefined;
    const drawn = Boolean(box && box.getClientRects().length);
    const head = table?.querySelector('th');
    const number = form.querySelector('[data-testid="generate-selected"] [role="status"]')!;
    const inner = drawn ? { top: rect(box!).top + box!.clientTop, bottom: rect(box!).top + box!.clientTop + box!.clientHeight } : { top: 0, bottom: 0 };
    return {
      goIsHit: isHit(go),
      backIsHit: back ? isHit(back) : null,
      bar: [rect(bar).left, rect(bar).top, rect(bar).width, rect(bar).height].map(Math.round),
      barToTheEdge: Math.round(rect(main).bottom - rect(bar).bottom),
      /** Where the thumb goes: the end and the foot of Next, the start and the foot of Back. */
      buttons: [Math.round(rect(go).right), Math.round(rect(go).bottom), ...(back ? [Math.round(rect(back).left), Math.round(rect(back).bottom)] : [])],
      pageLongerBy: main.scrollHeight - main.clientHeight,
      pageScrolledBy: Math.round(main.scrollTop),
      /** The page slides in <main>, and what makes it do so. */
      sideways: main.scrollWidth - main.clientWidth,
      sidewaysBy: main.scrollWidth > main.clientWidth ? names(main) : [],
      /** The same of the frame around the page, as people have it: without the sign "dev" and the switch of person in the top line, which
       *  only a development server draws (app/layout.tsx). `frameWider`: by how much the frame is too wide with the two. */
      frameWider: Math.max(0, document.documentElement.scrollWidth - innerWidth),
      frameBy: (() => {
        const only = [document.querySelector<HTMLElement>('select[name="userId"]')?.closest('form'), document.querySelector<HTMLElement>('[title="Dev session"]')].flatMap((el) => el ?? []);
        for (const el of only) el.style.display = 'none';
        const cut = document.documentElement.scrollWidth > innerWidth ? [`wider by ${document.documentElement.scrollWidth - innerWidth}`, ...names(document.body)] : [];
        for (const el of only) el.style.removeProperty('display');
        return cut;
      })(),
      box: drawn ? [rect(box!).left, rect(box!).top, rect(box!).width, rect(box!).height].map(Math.round) : null,
      /** Everything of the window that is not the box, if the page were exactly as long as it needs to be. */
      around: drawn ? Math.round(innerHeight - main.clientHeight + main.scrollHeight - rect(box!).height) : null,
      /** At the end of the page: the height of a window in which the number, the names of the columns and Next are seen together, less
       *  the box. This is what `--around` has to be at least. */
      together: drawn ? Math.ceil(from + rect(box!).top - rect(number).top + innerHeight - rect(box!).bottom) : null,
      boxSideways: drawn ? box!.scrollWidth - box!.clientWidth : null,
      boxScrolledBy: drawn ? Math.round(box!.scrollTop) : null,
      headFromTheTop: drawn ? Math.round(rect(head!).top - inner.top) : null,
      wholeRows: drawn ? [...table!.querySelectorAll('tr[data-employee]')].filter((row) => rect(row).top >= Math.max(rect(head!).bottom, from) - 1 && rect(row).bottom <= Math.min(inner.bottom, to) + 1).length : null,
      headSeen: drawn && rect(head!).top >= from - 1 && rect(head!).bottom <= to + 1,
      pagerAboveTheBar: drawn && rect(box!.nextElementSibling!).bottom <= to + 1,
      numberSeen: drawn && rect(number).top >= from - 1,
    };
  });
type Look = Awaited<ReturnType<typeof look>>;

it('the list scrolls in its box, and Back and Next stay in view', async ({ signal }) => {
  const database = new URL(process.env.TEST_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost'].includes(database.hostname)).toBe(true);
  expect(database.pathname).toMatch(/test/);
  const evidence = resolve(process.env.AIHR_FOCUSED_EVIDENCE_DIR ?? '/tmp/aihr-598a34e2-evidence');
  mkdirSync(evidence, { recursive: true });

  // ── 32 employees of a company whose table covers them, and one of another company, who is in no table. ──
  await migrateTestDb();
  await resetDb();
  const b = await seedBase();
  const ctx = await entitledCtx(b);
  const [second] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Services Sdn Bhd' }).returning({ id: s.company.id });
  const [secondDept] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: second.id, name: 'Fictional Services' }).returning({ id: s.department.id });
  const people: { personId: string }[] = [];
  for (let i = 1; i <= 33; i++) {
    const alone = i === 33;
    people.push(await hireEmployee(ctx, {
      person: { fullName: `Fictional Person ${String(i).padStart(2, '0')}`, primaryEmail: `box${i}@fixture.invalid` },
      companyId: alone ? second.id : b.companyId, departmentId: alone ? secondDept.id : b.deptA, positionId: alone ? undefined : b.positionId,
      employmentType: 'full_time', hiredOn: '2024-01-01',
    }));
  }
  await owner.db.update(s.appUser).set({ personId: people[0].personId, onboardedAt: new Date() }).where(eq(s.appUser.id, b.adminUserId));
  const [annual] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'FICT1', name: 'Fictional Annual Leave', paid: true }).returning({ id: s.leaveType.id });
  await seedEntitlement(ctx, { leaveTypeId: annual.id, annualDays: 12, companyId: b.companyId, validFrom: '2020-01-01' });

  const origin = 'http://127.0.0.1:3232';
  const errors: string[] = [];
  preview = new OwnedVisualPreview(origin, join(evidence, '598a34e2-preview.log'), signal, evidence);
  // The bars are drawn, as on a computer with a mouse: they take room in the box.
  browser = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--hide-scrollbars'] });
  await preview.start();

  const session = async ([width, height]: Size, { theme = 'atelier', dark = false, locale = 'en' }: { theme?: UiTheme; dark?: boolean; locale?: string } = {}) => {
    const context = await browser!.newContext({ viewport: { width, height } });
    await context.addCookies([{ name: 'dev_user', value: b.adminUserId, url: origin }, { name: LOCALE_COOKIE, value: locale, url: origin }, { name: UI_THEME_COOKIE, value: theme, url: origin }]);
    await context.addInitScript((colour) => { try { localStorage.setItem('theme', colour); } catch { /* blank page */ } }, dark ? 'dark' : 'light');
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 400)));
    return page;
  };
  const open = async (page: Page, path: string) => {
    expect((await preview!.goto(page, path, { waitUntil: 'domcontentloaded' }))?.status(), path).toBe(200);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
  };
  /** Drawn, and without the sign of the development server, which says "Rendering" over the button Back now and then. */
  const drawn = (page: Page) => page.evaluate(() => new Promise((done) => {
    for (const sign of document.querySelectorAll<HTMLElement>('nextjs-portal')) sign.style.display = 'none';
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
  const shot = async (page: Page, name: string) => { await drawn(page); await page.screenshot({ path: join(evidence, `598a34e2-${name}.png`) }); };
  const answered = async (page: Page) => {
    await page.waitForFunction(() => document.querySelector('[data-testid="generate-form"]')?.getAttribute('aria-busy') === 'false');
    await drawn(page);
  };
  const at = (page: Page, key: StepKey) => page.locator(`[data-step="${key}"][data-state="current"]`).waitFor();
  const goTo = async (page: Page, key: StepKey) => { await page.locator(`[data-step="${key}"] button`).click(); await at(page, key); await answered(page); };
  const list = (page: Page) => page.getByTestId('generate-selected');
  const box = (page: Page) => list(page).locator('table').locator('xpath=..');
  const rows = (page: Page) => list(page).locator('tr[data-employee]');
  const method = async (page: Page, n: 0 | 1 | 2) => { await page.locator('input[name="targetModeRadio"]').nth(n).click(); await answered(page); };
  const SCROLLED = { start: 0, 'half way': 0.5, end: 1 } as const;
  const scrollPage = async (page: Page, to: keyof typeof SCROLLED) => {
    await page.locator('main').evaluate((el, part) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * part; }, SCROLLED[to]);
    await drawn(page);
  };
  const resize = async (page: Page, [width, height]: Size) => { await page.setViewportSize({ width, height }); await scrollPage(page, 'start'); };

  const places: Record<string, unknown> = {};
  const steps: Record<string, Look> = {};
  const screens: Record<string, { wholeRows: number | null; around: number | null; box: number; pageLongerBy: number }> = {};
  const ends: Record<string, Pick<Look, 'wholeRows' | 'together' | 'numberSeen' | 'headSeen' | 'pagerAboveTheBar' | 'goIsHit'> & { box: number }> = {};
  const atTheEndOf = (seen: Look) => ({ wholeRows: seen.wholeRows, together: seen.together, box: seen.box?.[3] ?? 0, numberSeen: seen.numberSeen, headSeen: seen.headSeen, pagerAboveTheBar: seen.pagerAboveTheBar, goIsHit: seen.goIsHit });
  const languages: Record<string, { around: number | null; box: number; pageLongerBy: number; sideways: number; sidewaysBy: string[]; frameWider: number; frameBy: string[]; barHeights: number[]; buttons: number[][]; barWordsCut: number }> = {};
  const bars: Record<string, { hit: boolean; barToTheEdge: number }> = {};
  /** The bar before anything is scrolled, half way down and at the end of the page. */
  const noteTheBar = async (page: Page, name: string) => {
    for (const to of ['start', 'half way', 'end'] as const) {
      await scrollPage(page, to);
      const seen = await look(page);
      bars[`${name}, ${to}`] = { hit: seen.goIsHit && seen.backIsHit !== false, barToTheEdge: seen.barToTheEdge };
    }
  };
  const wording: Record<string, string[]> = {};
  const moved: Record<string, string[]> = {};
  const scrolled: Record<string, number> = {};
  const smallLaptop: Record<string, Look> = {};
  const other: Record<string, unknown> = {};
  const note = () => writeFileSync(join(evidence, '598a34e2-checks.json'), JSON.stringify({ source: process.env.AIHR_CI_HEAD, browser: `Chrome ${browser!.version()}`, screens, ends, bars, languages, wording, moved, scrolled, smallLaptop, other, steps, errors }, null, 1));
  /** One thing that is looked at. What cannot be done on a page that is not right is noted, and the rest goes on. */
  const part = async (name: string, what: () => Promise<void>) => {
    try { await what(); } catch (e) { errors.push(`${name}: ${String(e).split('\n')[0].slice(0, 300)}`); }
    note();
  };

  // ── Add Adjustment, before anything else: its filters and its picking list. Then the page after this one and the History Log. ──
  const placesIn = (block: Locator) => block.evaluate((el) => [...el.querySelectorAll<HTMLElement>('*')].filter((x) => x.getClientRects().length > 0)
    .map((x) => { const r = x.getBoundingClientRect(); return `${x.tagName.toLowerCase()} ${[r.left, r.top, r.width, r.height].map((v) => Math.round(v * 2) / 2).join(' ')}`; }));
  for (const [name, size, options] of [
    ['1440-atelier', [1440, 1000], {}], ['1440-atelier-dark', [1440, 1000], { dark: true }], ['1440-classic', [1440, 1000], { theme: 'classic' }],
    ['1440-monolith', [1440, 1000], { theme: 'monolith' }], ['390-atelier', [390, 844], {}],
  ] as const) {
    await part(`Add Adjustment ${name}`, async () => {
      const page = await session(size, options);
      await open(page, ADJUSTMENTS_NEW_HREF);
      const form = page.getByTestId('adjustment-form');
      const types = form.locator('[data-problem-field="leaveTypes"]');
      await types.locator('button').first().click();
      await types.getByRole('checkbox', { name: 'Fictional Annual Leave', exact: true }).click();
      await page.keyboard.press('Escape');
      await page.getByTestId('adjustment-actions').getByRole('button', { name: L.adjustmentsNext, exact: true }).click();
      await form.locator('[data-step="employees"][data-state="current"]').waitFor();
      const radios = form.getByRole('radio');
      expect(await radios.count(), 'the ways to choose').toBeGreaterThan(1);
      for (let n = 0; n < (await radios.count()); n++) {
        await radios.nth(n).click();
        await page.waitForLoadState('networkidle');
        // The pointer rests on nothing, and no box holds the focus.
        await page.mouse.move(0, 0);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.waitForTimeout(700);
        await shot(page, `adjustment-${name}-${n}`);
        places[`${name} ${n}`] = await placesIn(form);
      }
      writeFileSync(join(evidence, '598a34e2-adjustment-places.json'), JSON.stringify(places));
      await page.context().close();
    });
  }

  for (const theme of UI_THEMES) for (const [name, path] of [['earned-accrual', '/admin/leave-config/earned-accrual'], ['history-log', GENERATION_RUNS_HREF]] as const) {
    await part(`${name} ${theme}`, async () => {
      const page = await session([1440, 1000], { theme });
      await open(page, path);
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await shot(page, `other-${name}-${theme}`);
      places[`${name} ${theme}`] = await placesIn(page.locator('main'));
      writeFileSync(join(evidence, '598a34e2-adjustment-places.json'), JSON.stringify(places));
      await page.context().close();
    });
  }

  // ── The bar on the three steps and the height of the box, in every look and every window. ──
  for (const theme of UI_THEMES) for (const dark of [false, true]) {
    await part(`${theme} ${dark ? 'dark' : 'light'}`, async () => {
      const page = await session(SCREENS[0], { theme, dark });
      await open(page, GENERATE_HREF);
      await answered(page);
      const where = (size: Size) => `${theme}-${dark ? 'dark' : 'light'} ${named(size)}`;
      for (const size of dark ? [SCREENS[2]] : [...SCREENS, ...SMALL]) {
        await resize(page, size);
        for (const key of STEPS) {
          await goTo(page, key);
          if (key === 'employees') await rows(page).first().waitFor();
          await scrollPage(page, 'start');
          const seen = (steps[`${where(size)} ${key}`] = await look(page));
          if (key === 'employees') {
            screens[where(size)] = { wholeRows: seen.wholeRows, around: seen.around, box: seen.box![3], pageLongerBy: seen.pageLongerBy };
          }
          if (theme === 'atelier' || size[1] === 450 || ([1366, 1440, 390].includes(size[0]) && key === 'employees')) await shot(page, `${where(size).replace(' ', '-')}-${key}`);
          await noteTheBar(page, `${where(size)} ${key}`);
        }
        // At the end of the page, where a small window has to go: the number, the list, its page buttons and Next together.
        await goTo(page, 'employees');
        await scrollPage(page, 'end');
        const end = (steps[`${where(size)} employees, at the end of the page`] = await look(page));
        if (theme === 'atelier' && end.pageLongerBy > 0) await shot(page, `${where(size).replace(' ', '-')}-employees-end`);
        // With the list at the top of what is seen, in the lowest window too: its names, some employees, and Next.
        await box(page).evaluate((el) => {
          const main = document.querySelector('main')!, title = document.querySelector('[data-page-header]')!;
          const from = Math.max(main.getBoundingClientRect().top, getComputedStyle(title).position === 'sticky' ? title.getBoundingClientRect().bottom : 0);
          main.scrollTop += el.getBoundingClientRect().top - from;
        });
        await drawn(page);
        ends[`${where(size)}, the list in view`] = atTheEndOf(await look(page));
        // By filters, whose page is longer than any window.
        await method(page, 1);
        await rows(page).first().waitFor();
        await scrollPage(page, 'end');
        ends[`${where(size)}, by filters`] = atTheEndOf(await look(page));
        if (theme === 'atelier' || size[0] === 1440) await shot(page, `${where(size).replace(' ', '-')}-filters-end`);
        await noteTheBar(page, `${where(size)} employees by filters`);
        // One by one: nobody is picked yet, and the bar says so.
        await method(page, 2);
        await noteTheBar(page, `${where(size)} employees one by one`);
        await method(page, 0);
        await rows(page).first().waitFor();
      }
      if (theme === 'atelier' && !dark) {
        await resize(page, SMALL_LAPTOP);
        for (const to of ['start', 'end'] as const) {
          await scrollPage(page, to);
          smallLaptop[to] = await look(page);
          await shot(page, `${where(SMALL_LAPTOP).replace(' ', '-')}-employees${to === 'end' ? '-end' : ''}`);
        }
      }
      // The column names: nothing shows through them, and they are what is hit where a row has passed under them.
      await resize(page, [1440, 800]);
      await box(page).evaluate((el) => { el.scrollTop = 130; });
      await drawn(page);
      other[`${theme}-${dark ? 'dark' : 'light'} column names`] = await list(page).locator('th').evaluateAll((all) => all.map((th) => {
        const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')!;
        pen.fillStyle = getComputedStyle(th).backgroundColor;
        pen.fillRect(0, 0, 1, 1);
        const r = th.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return pen.getImageData(0, 0, 1, 1).data[3] === 255 && th.contains(hit);
      }));
      await shot(page, `${theme}-${dark ? 'dark' : 'light'}-rows-under-the-names`);
      await page.context().close();
    });
  }

  // ── Every language in every look: what stands around the box, and the bar with the longest reasons beside Next. ──
  for (const theme of UI_THEMES) for (const locale of locales) {
    await part(`${theme} ${locale}`, async () => {
      const page = await session([1280, 1080], { theme, locale });
      await open(page, GENERATE_HREF);
      await answered(page);
      // "33 employees, with no filter chosen" and "1 employee, by these filters" take the same room in every language.
      const below = () => box(page).evaluate((el) => Math.round(el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top));
      const tick = async (n: string) => {
        const company = page.locator('[data-criteria-field="companyIds"]');
        await company.locator('button').first().click();
        await company.getByRole('checkbox', { name: 'Fictional Services Sdn Bhd', exact: true }).click();
        await page.keyboard.press('Escape');
        await expect.poll(() => list(page).locator('[data-figure="selected"]').innerText(), { timeout: 30_000 }).toBe(n);
      };
      for (const size of LANGUAGE_SCREENS) {
        const small = size[0] < 1024;
        await resize(page, size);
        await goTo(page, 'employees');
        await method(page, 0);
        await rows(page).first().waitFor();
        await scrollPage(page, 'start');
        const seen = await look(page);
        if (theme === 'atelier') await shot(page, `language-${locale}-${size[0]}`);
        if (small) {
          await scrollPage(page, 'end');
          ends[`${theme} ${locale} ${named(size)}`] = atTheEndOf(await look(page));
        }
        await method(page, 1);
        await rows(page).first().waitFor();
        await scrollPage(page, 'end');
        ends[`${theme} ${locale} ${named(size)}, by filters`] = atTheEndOf(await look(page));
        if (theme === 'atelier') {
          await shot(page, `language-${locale}-${size[0]}-filters-end`);
          const before = await below();
          await tick('1');
          wording[`${locale} ${named(size)}`] = [`${before}`, `${await below()}`];
          await tick('33');
        }
        // Nobody is picked yet: the bar says so, and at the end of the page the page buttons stand above it. Then a pasted Employee ID
        // nobody has, which step 3 names.
        await method(page, 2);
        const nobody = await look(page);
        if (theme === 'atelier') await shot(page, `language-${locale}-${size[0]}-nobody`);
        if (small) {
          await scrollPage(page, 'end');
          ends[`${theme} ${locale} ${named(size)}, nobody is picked`] = atTheEndOf(await look(page));
          if (theme === 'atelier') await shot(page, `language-${locale}-${size[0]}-nobody-end`);
        }
        await page.locator('textarea[name="employmentIdsRaw"]').fill('NOBODY-1');
        await page.waitForTimeout(600);
        await answered(page);
        await goTo(page, 'process');
        const last = await look(page);
        const barWordsCut = await page.getByTestId('generate-footer').evaluate((bar) => Math.max(...[bar, ...bar.querySelectorAll<HTMLElement>('*')].filter((el) => el.clientWidth > 1).map((el) => el.scrollWidth - el.clientWidth)));
        if (theme === 'atelier') await shot(page, `language-${locale}-${size[0]}-reason`);
        const all = [seen, nobody, last];
        languages[`${theme} ${locale} ${named(size)}`] = {
          around: seen.around, box: seen.box![3], pageLongerBy: seen.pageLongerBy, sideways: Math.max(...all.map((l) => l.sideways)),
          sidewaysBy: [...new Set(all.flatMap((l) => l.sidewaysBy))], frameWider: Math.max(...all.map((l) => l.frameWider)), frameBy: [...new Set(all.flatMap((l) => l.frameBy))],
          barHeights: all.map((l) => l.bar[3]), buttons: all.map((l) => l.buttons), barWordsCut,
        };
        await goTo(page, 'employees');
        await page.locator('textarea[name="employmentIdsRaw"]').fill('');
      }
      if (theme === 'atelier') {
        await method(page, 1);
        await rows(page).first().waitFor();
        const tops = async () => {
          const all: string[] = [];
          for (const wide of WIDTHS_BETWEEN) { await resize(page, [wide, 900]); all.push(`${await below()}`); }
          return all;
        };
        const everybody = await tops();
        await tick('1');
        const one = await tops();
        WIDTHS_BETWEEN.forEach((wide, i) => { wording[`${locale} ${wide} wide`] = [everybody[i], one[i]]; });
      }
      await page.context().close();
    });
  }

  // ── It holds still: one employee and twenty-five, a search, another page. ──
  for (const size of STILL) {
    await part(`holds still ${named(size)}`, async () => {
      const page = await session(size);
      await open(page, GENERATE_HREF);
      await goTo(page, 'employees');
      await rows(page).first().waitFor();
      /** What moved while HR did one thing, in any frame: the box, its names, the lines around it, and the bar, which stays in the window.
       *  And whether the page itself scrolled. `from` holds the focus first, as HR would: bringing it into view is not part of what is done. */
      const still = async (label: string, from: Locator, act: () => Promise<unknown>, n: number) => {
        await from.focus();
        await drawn(page);
        const scrolledTo = () => page.locator('main').evaluate((el) => Math.round(el.scrollTop));
        const startedAt = await scrolledTo();
        await page.evaluate(() => {
          const win = window as unknown as { watched: { on: boolean; worst: Record<string, number> } };
          const seen = (): Record<string, number[]> => {
            const form = document.querySelector('[data-testid="generate-form"]')!, selected = form.querySelector('[data-testid="generate-selected"]')!;
            // The form has no box of its own, and its first child may be a hidden field: its steps stand at its corner.
            const from = (form.querySelector('[data-action-region]') ?? form).getBoundingClientRect(), table = selected.querySelector('table')!;
            const of = (el: Element, x = from.left, y = from.top) => { const r = el.getBoundingClientRect(); return [r.left - x, r.top - y, r.width, r.height]; };
            return {
              box: of(table.parentElement!), 'page buttons': of(table.parentElement!.nextElementSibling!), search: of(selected.querySelector('input[type="search"]')!),
              ...Object.fromEntries([...table.querySelectorAll('th')].map((th) => [`column ${th.textContent}`, of(th)])), 'number line': of(selected.firstElementChild!),
              bar: of(form.querySelector('[data-testid="generate-footer"]')!, 0, 0),
            };
          };
          const base = seen(), watched: { on: boolean; worst: Record<string, number> } = (win.watched = { on: true, worst: {} });
          const frame = () => {
            if (!watched.on) return;
            for (const [key, now] of Object.entries(seen())) {
              const by = Math.max(...now.map((v, i) => Math.abs(v - base[key][i])));
              if (by > 0.5) watched.worst[key] = Math.max(watched.worst[key] ?? 0, by);
            }
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        await act();
        await expect.poll(() => rows(page).count(), { timeout: 30_000, message: label }).toBe(n);
        await answered(page);
        moved[`${named(size)}: ${label}`] = await page.evaluate(() => {
          const { watched } = window as unknown as { watched: { on: boolean; worst: Record<string, number> } };
          watched.on = false;
          return Object.entries(watched.worst).map(([key, by]) => `${key} by ${by.toFixed(1)}`);
        });
        scrolled[`${named(size)}: ${label}`] = (await scrolledTo()) - startedAt;
      };
      const search = list(page).getByRole('searchbox');
      await still('one employee by name', search, () => search.fill('Person 07'), 1);
      if (size[0] === 1440) await shot(page, 'one-employee');
      await still('a name nobody has', search, () => search.fill('Nobody of this name'), 0);
      await still('everybody again', search, () => search.fill(''), 25);
      const next = list(page).getByRole('button', { name: en.pagination.nextPage, exact: true });
      await still('the next page', next, () => next.click(), 7);
      await method(page, 1);
      await rows(page).first().waitFor();
      const company = page.locator('[data-criteria-field="companyIds"]');
      const tick = async (name: string) => {
        await company.locator('button').first().click();
        await company.getByRole('checkbox', { name, exact: true }).click();
        await page.keyboard.press('Escape');
      };
      await still('by filters, a company of one', company.locator('button').first(), () => tick('Fictional Services Sdn Bhd'), 1);
      await shot(page, `one-by-filters-${size[0]}`);
      await still('and the other company', company.locator('button').first(), () => tick('Acme Sdn Bhd'), 25);
      // The three ways of choosing stand where they are, whatever comes under them and however long the page is then.
      await scrollPage(page, 'start');
      const ways = () => page.locator('input[name="targetModeRadio"]').evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top].map(Math.round).join(','); }).join(' '));
      const seen = [await ways()];
      for (const n of [2, 0, 1] as const) { await method(page, n); await scrollPage(page, 'start'); seen.push(await ways()); }
      other[`${named(size)}: places of the ways to choose`] = new Set(seen).size;
      await page.context().close();
    });
  }

  // ── The box scrolls: the mouse, the last employee, and the start of every new list. ──
  await part('the box scrolls', async () => {
    const page = await session([1280, 800]);
    await open(page, GENERATE_HREF);
    await goTo(page, 'employees');
    await rows(page).first().waitFor();
    const scrolledBy = async () => (await look(page)).boxScrolledBy;
    const down = async () => { await box(page).evaluate((el) => { el.scrollTop = 150; }); await drawn(page); expect(await scrolledBy(), 'the list is longer than its box').toBe(150); };
    await scrollPage(page, 'end');
    other['what scrolls in the step'] = await page.locator('section[data-generate-step="employees"]').evaluate((section) =>
      [...section.querySelectorAll<HTMLElement>('*')].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflow) && el.getClientRects().length > 0 && el.scrollHeight - el.clientHeight > 1).length);
    await box(page).hover();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(300);
    const wheel = await look(page);
    other['the wheel scrolls the box and not the page'] = [wheel.boxScrolledBy! > 0, wheel.pageLongerBy - wheel.pageScrolledBy];
    await box(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await drawn(page);
    other['at the end of the list'] = await rows(page).last().evaluate((row) => {
      const r = row.getBoundingClientRect(), bar = document.querySelector('[data-testid="generate-footer"]')!.getBoundingClientRect();
      return { name: row.querySelector('span')!.textContent, aboveTheBar: r.bottom <= bar.top, hit: row.contains(document.elementFromPoint(r.left + 40, r.top + r.height / 2)) };
    });
    const end = await look(page);
    other['and then'] = { names: end.headFromTheTop, pageButtonsAboveTheBar: end.pagerAboveTheBar };
    await shot(page, 'end-of-the-list');
    await down();
    await list(page).getByRole('button', { name: en.pagination.nextPage, exact: true }).click();
    await expect.poll(() => rows(page).count(), { timeout: 30_000 }).toBe(7);
    other['another page starts at its first employee'] = await scrolledBy();
    await down();
    await list(page).getByRole('searchbox').fill('Person 1');
    await expect.poll(() => rows(page).count(), { timeout: 30_000 }).toBe(10);
    other['so does another search'] = await scrolledBy();
    await list(page).getByRole('searchbox').fill('');
    await expect.poll(() => rows(page).count(), { timeout: 30_000 }).toBe(25);
    await down();
    await method(page, 1);
    await expect.poll(() => list(page).locator('[data-figure="selected"]').innerText(), { timeout: 30_000 }).toBe('33');
    other['and another way of choosing'] = await scrolledBy();
    await page.context().close();
  });

  // ── The keyboard, and the lists of the filters, with a page longer than the window. ──
  await part('the keyboard', async () => {
    const page = await session([1440, 900]);
    await open(page, GENERATE_HREF);
    await goTo(page, 'employees');
    await rows(page).first().waitFor();
    await list(page).getByRole('searchbox').focus();
    const onTheBox = () => box(page).evaluate((el) => document.activeElement === el);
    for (let i = 0; i < 3 && !(await onTheBox()); i++) await page.keyboard.press('Tab');
    other['Tab reaches the box'] = await box(page).evaluate((el) => ({ here: document.activeElement === el, role: el.getAttribute('role'), name: el.getAttribute('aria-label'), outline: getComputedStyle(el).outlineStyle !== 'none' }));
    await shot(page, 'the-box-has-the-focus');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(500);
    other['the arrows scroll it'] = (await look(page)).boxScrolledBy! > 0;
    await page.keyboard.press('Tab');
    other['the next stop'] = await page.evaluate(() => document.activeElement?.textContent);

    await method(page, 1);
    await page.locator('input[name="targetModeRadio"]').nth(1).focus();
    const under: string[] = [];
    let stops = 0;
    for (; stops < 60; stops++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const el = document.activeElement!, bar = document.querySelector('[data-testid="generate-footer"]')!;
        if (bar.contains(el) || !el.closest('[data-testid="generate-form"]')) return null;
        const r = el.getBoundingClientRect();
        return { name: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? '', by: Math.round(r.bottom - bar.getBoundingClientRect().top) };
      });
      if (!stop) break;
      if (stop.by > 0) under.push(`${stop.name} by ${stop.by}`);
    }
    other['stops before the bar'] = stops > 5 && stops < 60;
    other['stops under the bar'] = under;

    // The Company list, opened a little above the bar.
    const company = page.locator('[data-criteria-field="companyIds"] button').first();
    await company.evaluate((el) => {
      const main = document.querySelector('main')!, bar = document.querySelector('[data-testid="generate-footer"]')!;
      main.scrollTop += el.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 60;
    });
    await drawn(page);
    await company.click();
    await page.locator('[data-criteria-field="companyIds"]').getByRole('checkbox').first().waitFor({ timeout: 10_000 });
    await drawn(page);
    other['an open list and the bar'] = await company.evaluate((el) => {
      const r = el.closest('[data-criteria-field]')!.querySelector('[role="checkbox"]')!.closest('.absolute')!.getBoundingClientRect(), bar = document.querySelector('[data-testid="generate-footer"]')!.getBoundingClientRect();
      return { open: r.height > 60, aboveTheBar: r.bottom <= bar.top + 1 };
    });
    await shot(page, 'an-open-list');
    await page.keyboard.press('Escape');
    await page.context().close();
  });

  // ── The heading of a step is seen after Next and after Back, also from the end of a long page. ──
  for (const [size, theme] of HEADINGS) {
    await part(`headings ${theme} ${named(size)}`, async () => {
      const page = await session(size, { theme });
      await open(page, GENERATE_HREF);
      await answered(page);
      const bar = page.getByTestId('generate-footer');
      for (const [name, key] of [[L.adjustmentsNext, 'employees'], [L.adjustmentsNext, 'process'], [L.adjustmentsBack, 'employees'], [L.adjustmentsBack, 'types']] as const) {
        if (key === 'process') await method(page, 1);
        await scrollPage(page, 'end');
        await bar.getByRole('button', { name, exact: true }).click();
        await at(page, key);
        await answered(page);
        await page.waitForTimeout(300);
        other[`${theme} ${named(size)}: the heading after ${name}, ${key}`] = await page.getByTestId('generate-form').evaluate((form) => {
          const sees = (el: Element) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2)); };
          const heading = form.querySelector('h2')!;
          return [sees(heading), document.activeElement === heading, sees(form.querySelector('[data-step][data-state="current"]')!)];
        }).then((seen) => (roomForTheSteps(size, theme) ? seen : seen.slice(0, 2)));
      }
      await page.context().close();
    });
  }

  // ── Judged now. ──
  const wrong = <T,>(all: Record<string, T>, isWrong: (value: T, key: string) => boolean) => Object.fromEntries(Object.entries(all).filter(([key, value]) => isWrong(value, key)));
  expect.soft(errors, 'every part was looked at, and the page reported no error').toEqual([]);
  expect.soft(Object.keys(places), 'Add Adjustment and two other pages were drawn').toHaveLength(5 * 2 + UI_THEMES.length * 2);

  expect.soft(Object.keys(steps)).toHaveLength(3 * (8 + 1) * 4);
  expect.soft(wrong(steps, (l) => !l.goIsHit), 'Next, or Generate Entitlement, is what the mouse hits').toEqual({});
  expect.soft(wrong(steps, (l) => Math.abs(l.barToTheEdge) > 1), 'the bar stands on the edge of the page').toEqual({});
  expect.soft(wrong(steps, (l) => l.sideways > 0), 'the page never slides sideways').toEqual({});
  expect.soft(Object.keys(bars)).toHaveLength(3 * (8 + 1) * 5 * 3);
  expect.soft(wrong(bars, (l) => !l.hit || Math.abs(l.barToTheEdge) > 1), 'and it stands there before the page is scrolled, half way and at its end, whichever way employees are chosen').toEqual({});
  const firsts = Object.entries(steps).filter(([key]) => key.endsWith(' types'));
  expect.soft(firsts.flatMap(([key, l]) => STEPS.filter((to) => String(steps[key.replace(/types$/, to)]?.bar) !== String(l.bar)).map((to) => `${key} and ${to}`)), 'the bar has one place on the three steps').toEqual([]);

  const atTheEnd = wrong(steps, (_, key) => key.endsWith('at the end of the page'));
  expect.soft(wrong(atTheEnd, (l) => !l.pagerAboveTheBar), 'at the end of the page the page buttons stand above the bar').toEqual({});
  const low = (key: string) => /(375x667|720x450)/.test(key);
  /** On a phone and in the low window the plan promises Next and the list ("the page itself may scroll a little"). The number of employees is
   *  seen together with them from a tablet up, and step 3 says it again before anything is generated. */
  const phone = (key: string) => low(key) || key.includes('390x844');
  expect.soft(wrong(atTheEnd, (l, key) => !low(key) && (!l.headSeen || l.wholeRows! < 3)), 'with the names of the columns and three employees').toEqual({});
  expect.soft(wrong(atTheEnd, (l, key) => !phone(key) && !l.numberSeen), 'and the number of employees').toEqual({});
  const listInView = wrong(ends, (_, key) => key.endsWith('the list in view'));
  expect.soft(Object.keys(listInView)).toHaveLength(3 * (8 + 1));
  // Monolith's own frame takes 273 of the 450 pixels: its top lines, search and last line. With Next 112 are left, for the names of the
  // columns and one employee. The box is as high there as anywhere, and the page scrolls to the rest of it.
  const rowsIn = (key: string) => (key.startsWith('monolith') && key.includes('720x450') ? 1 : 2);
  expect.soft(wrong(listInView, (l, key) => !l.goIsHit || !l.headSeen || l.wholeRows! < rowsIn(key)), 'the names, two employees and Next are seen together in the lowest window too').toEqual({});
  const nobodyPicked = wrong(ends, (_, key) => key.endsWith('nobody is picked'));
  expect.soft(Object.keys(nobodyPicked)).toHaveLength(UI_THEMES.length * locales.length * 3);
  expect.soft(wrong(nobodyPicked, (l) => !l.goIsHit || !l.pagerAboveTheBar), 'the higher bar, which says why Next is off, covers nothing at the end of the page').toEqual({});
  // A low tablet on its side, in Monolith: its frame, and the longer title in Tamil and Vietnamese, leave less than the number needs as
  // well. The list, its page buttons and Next are in view together, and the number is right above them.
  const lowTablet = (key: string) => /^monolith (ta|vi) 1024x768/.test(key);
  const others = wrong(ends, (_, key) => !/(the list in view|nobody is picked)$/.test(key));
  expect.soft(Object.keys(others)).toHaveLength(3 * (8 + 1) + UI_THEMES.length * locales.length * (LANGUAGE_SCREENS.length + 3));
  expect.soft(wrong(others, (l, key) => !low(key) && !(l.goIsHit && l.pagerAboveTheBar && l.headSeen && (l.numberSeen || phone(key) || lowTablet(key)) && l.wholeRows! >= 3)), 'by filters, and on a tablet or phone, all of it is seen at the end of the page').toEqual({});
  expect.soft(AT_ONCE.map(([theme, size, rows]) => {
    const l = steps[`${theme}-light ${named(size)} employees`];
    return [theme, named(size), l?.pagerAboveTheBar, l?.goIsHit, l?.numberSeen, l?.headSeen, (l?.wholeRows ?? 0) >= rows];
  }), 'on these computers the number, the names, the employees, the page buttons and Next are seen together before anything is scrolled').toEqual(
    AT_ONCE.map(([theme, size]) => [theme, named(size), true, true, true, true, true]));
  expect.soft(wrong(screens, (l, key) => l.box < (SMALL.some((size) => key.endsWith(named(size))) ? LEAST_SMALL : LEAST) - 1), 'the box is never lower than it may be').toEqual({});
  // The box takes what is left. Where the page is longer than the window, the box is at its least height.
  expect.soft(wrong(screens, (l, key) => !SMALL.some((size) => key.endsWith(named(size))) && l.pageLongerBy > 0 && l.box > LEAST + 1), 'the page scrolls only when the box cannot be lower').toEqual({});
  expect.soft(wrong(screens, (l, key) => key.endsWith('1920x1080') && (l.pageLongerBy > 0 || l.wholeRows! < 5)), 'a large screen shows all of it at once').toEqual({});
  expect.soft(wrong(steps, (l, key) => /employees$/.test(key) && SCREENS.some((size) => key.includes(` ${named(size)} `)) && l.boxSideways! > 0), 'every column is in view from 1280 pixels').toEqual({});
  expect.soft(wrong(steps, (l, key) => /(768x1024|390x844|375x667|720x450) employees$/.test(key) && l.boxSideways! <= 0), 'a narrow window slides the box sideways').toEqual({});

  expect.soft(Object.keys(languages)).toHaveLength(UI_THEMES.length * locales.length * LANGUAGE_SCREENS.length);
  expect.soft(wrong(languages, (l) => l.sideways > 0 || l.barWordsCut > 0), 'no language is wider than its place').toEqual({});
  expect.soft(wrong(languages, (l) => l.frameBy.length > 0), 'and neither is the frame, as people have it').toEqual({});
  expect.soft(wrong(languages, (l, key) => key.endsWith('1280x1080') && l.pageLongerBy > 0), 'and none needs more height than it is given').toEqual({});
  // The room kept when a field is reached with Tab is as high as the bar: 4.5rem, and below 1280 pixels, with words above the buttons, 10rem.
  const css = readFileSync(resolve('app/globals.css'), 'utf8');
  expect.soft([...css.matchAll(/data-generate-form\]\) \{[^}]*scroll-padding-bottom: ([\d.]+)rem/g)].map((m) => Number(m[1]))).toEqual([4.5, 10]);
  expect.soft(wrong(languages, (l, key) => Math.max(...l.barHeights) > (key.endsWith('1280x1080') ? 72 : 160)), 'and the bar is no higher than that').toEqual({});
  expect.soft(wrong(languages, (l, key) => key.endsWith('1280x1080') && new Set(l.barHeights).size > 1), 'from 1280 pixels the bar has one height whatever it says').toEqual({});
  expect.soft(wrong(languages, (l) => new Set(l.buttons.map(String)).size > 1), 'its buttons stay where they are at every width').toEqual({});

  expect.soft(Object.keys(wording)).toHaveLength(locales.length * (LANGUAGE_SCREENS.length + WIDTHS_BETWEEN.length));
  expect.soft(wrong(wording, ([before, after]) => before !== after), 'the list stands where it is whatever the line above it says, in every language').toEqual({});

  expect.soft(Object.keys(moved)).toHaveLength(STILL.length * 6);
  expect.soft(wrong(moved, (what) => what.length > 0), 'nothing moved').toEqual({});
  expect.soft(wrong(scrolled, (by, key) => !key.includes('company') && by !== 0), 'and the page did not scroll by itself: HR keeps the place').toEqual({});
  const names = Object.fromEntries(UI_THEMES.flatMap((theme) => ['light', 'dark'].map((colours) => [`${theme}-${colours} column names`, [true, true, true, true]])));
  const headings = Object.fromEntries(HEADINGS.flatMap(([size, theme]) => [['Next', 'employees'], ['Next', 'process'], ['Back', 'employees'], ['Back', 'types']].map(([name, key]) => [`${theme} ${named(size)}: the heading after ${name}, ${key}`, roomForTheSteps(size, theme) ? [true, true, true] : [true, true]])));
  expect.soft(other).toEqual({
    ...names,
    ...headings,
    ...Object.fromEntries(STILL.map((size) => [`${named(size)}: places of the ways to choose`, 1])),
    'what scrolls in the step': 1,
    'the wheel scrolls the box and not the page': [true, 0],
    'at the end of the list': { name: 'Fictional Person 25', aboveTheBar: true, hit: true },
    'and then': { names: 0, pageButtonsAboveTheBar: true },
    'another page starts at its first employee': 0,
    'so does another search': 0,
    'and another way of choosing': 0,
    'Tab reaches the box': { here: true, role: 'region', name: G.selected.title, outline: true },
    'the arrows scroll it': true,
    'the next stop': en.pagination.nextPage,
    'stops before the bar': true,
    'stops under the bar': [],
    'an open list and the bar': { open: true, aboveTheBar: true },
  });
}, 900_000);
