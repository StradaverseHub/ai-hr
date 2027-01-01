/**
 * Board ff39792c — LEAVE › LEAVE CALENDAR RENDERED in a real browser against the real page (Turbopack preview, test database, fictional
 * people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR, the focused evidence artifact.
 *
 *  · An employee, a manager and HR each get their own calendar, at 1280, 768 and 375 wide, in English and Tamil: the month, the List, the day
 *    panel and the details panel. Nothing slides sideways, and all six languages fit.
 *  · NOTHING MOVES while the period, the view or the leave type changes: every control is measured on every frame.
 *  · The panels work by keyboard, take the focus and give it back to what opened them.
 *  · The text of every colour HR can choose has a contrast of 4.5:1 and its marks 3:1, light and dark.
 *  · Nothing anybody does on it sends anything but a read, and the reason of a leave is not in what the server sends.
 */
import { type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import { todayInKualaLumpur } from '../lib/hr-date';
import { LEAVE_COLOR_TOKENS } from '../lib/leave-visual';
import { leaveTypeOf, storeLeave } from './helpers/leave-calendar-fixture';
import { FITS, JANUARY, LIST, PANEL_FITS, PATH, RenderedCalendar, SIZES, at, calendarStory, contrasts, cutOff, dialog, jan, moved, names, panelCutOff, soon, viewSwitch, watch } from './helpers/leave-calendar-rendered';
import { canDraw } from './helpers/script-fonts';

const rendered = new RenderedCalendar('ff39792c');
/** What the address says of the month that starts on `date`: nothing while it is the month of today, as January 2027 is all through that month. */
const dated = (date: string) => (date.slice(0, 7) === todayInKualaLumpur().slice(0, 7) ? {} : { date });
afterAll(() => rendered.close(), 30_000);

/** The focused workflow installs the pinned Noto fonts only beside a test it lists for them (test/security-center-sidebar.dom.test.tsx, for one): select this
 *  file together with it, or Tamil, Thai and Chinese are measured as empty boxes. */
it('fits, holds still, reads only, and shows each person their own calendar', async ({ signal }) => {
  const { f, b, hr, crowd, medical, half, waiting } = await calendarStory();
  // March: one leave of every colour HR can choose, and one of a type without a colour, each on a day of its own.
  const looks = [...LEAVE_COLOR_TOKENS, null];
  for (const [i, color] of looks.entries()) await storeLeave(b, crowd[i % crowd.length]!, `2027-03-${String(8 + i).padStart(2, '0')}`, undefined, { leaveTypeId: await leaveTypeOf(b, `C${i}`, `Colour ${color ?? 'none'}`, color) });

  await rendered.start(signal);
  const { checks } = rendered, save = () => rendered.save(), as: RenderedCalendar['as'] = (...who) => rendered.as(...who), open = (page: Page, query: string) => rendered.open(page, query);
  const shot = (page: Page, name: string) => rendered.shot(page, name), whole = (page: Page, name: string) => rendered.whole(page, name), settled = (page: Page) => rendered.settled(page);

  // Each person's own calendar, in pictures.
  const PEOPLE = [['hr', hr, 12], ['manager', f.manager, 4], ['employee', f.nurul, 1]] as const;
  for (const [role, who, people] of PEOPLE) for (const [size, viewport] of Object.entries(SIZES)) for (const locale of ['en', 'ta']) {
    const page = await as(who, viewport, locale), name = `${role}-${size}-${locale}`;
    await open(page, JANUARY);
    await whole(page, `${name}-1-month`);
    checks[`${name} month`] = await cutOff(page);
    expect(await viewSwitch(page), `${name}: Month is marked`).toEqual({ chosen: ['month'], marked: true, alike: true, heights: 1 });
    const more = page.locator('[data-more-day="2027-01-11"]');
    expect(await more.count(), `${name}: "+X more" on the crowded day`).toBe(role === 'employee' ? 0 : 1);
    if (role !== 'employee') expect(await more.evaluate((el) => getComputedStyle(el).textDecorationLine), `${name}: "+X more" looks like something to press`).toBe('underline');
    await open(page, LIST);
    expect(await names(page), `${name}: whose leave is listed`).toBe(people);
    await whole(page, `${name}-2-list`);
    checks[`${name} list`] = await cutOff(page);
    expect(await viewSwitch(page), `${name}: List is marked`).toEqual({ chosen: ['list'], marked: true, alike: true, heights: 1 });
    await open(page, `${JANUARY}&day=${jan(11)}`);
    await dialog(page).waitFor();
    await page.waitForTimeout(500); // its own slide-in
    await shot(page, `${name}-3-day-panel`);
    expect(Number(await page.getByTestId('leave-calendar-day').getAttribute('data-total')), `${name}: the day`).toBe({ hr: 12, manager: 4, employee: 1 }[role]);
    await open(page, `${JANUARY}&leave=${role === 'employee' ? half : waiting}`);
    await dialog(page).waitFor();
    await page.waitForTimeout(500);
    await shot(page, `${name}-4-details`);
    const words = await dialog(page).innerText();
    if (role !== 'employee') {
      for (const want of ['Muhammad Hafizuddin bin Abdul Rahman', 'CH-0103', 'Storekeeper', '11-Jan-2027', '22-Jan-2027']) expect(words, name).toContain(want);
      expect(await page.getByTestId('leave-calendar-cancelling').count(), `${name}: a request to cancel waits`).toBe(1);
    }
    expect(words).not.toMatch(/private/i);
    checks[`${name} panel`] = await panelCutOff(page);
    save();
    await page.context().close();
  }
  // A width is judged only in a language this machine has letters for (test/helpers/script-fonts.ts); the pictures are of all of them.
  const drawn = locales.filter(canDraw);
  checks['languages with a font here'] = drawn;
  save();
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const [role] of PEOPLE) for (const size of Object.keys(SIZES)) for (const locale of ['en', 'ta'].filter((l) => (drawn as readonly string[]).includes(l))) {
    for (const view of ['month', 'list']) expect(checks[`${role}-${size}-${locale} ${view}`], `${role} ${size} ${locale} ${view}`).toMatchObject(FITS);
    expect(checks[`${role}-${size}-${locale} panel`], `${role} ${size} ${locale} panel`).toEqual(PANEL_FITS);
  }

  // Nothing moves, and the panels by keyboard.
  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport);
    await open(page, JANUARY);
    const month = () => page.getByTestId('leave-calendar-month').evaluate((el) => Math.round(el.getBoundingClientRect().height));
    const height = await month();
    await watch(page);
    // January has five weeks, February four and May six.
    for (const want of ['February 2027', 'March 2027', 'April 2027', 'May 2027']) {
      await page.getByTestId('leave-calendar-next').click();
      await soon(() => page.locator('#leave-calendar-period').innerText()).toBe(want);
      await settled(page);
      expect(await month(), `${size}: ${want} is as tall as January`).toBe(height);
    }
    await page.getByTestId('leave-calendar-previous').click();
    await soon(() => at(page)).toEqual(dated('2027-04-01'));
    await page.getByTestId('leave-calendar-view-list').click();
    await soon(() => at(page)).toEqual({ view: 'list', ...dated('2027-04-01') });
    await page.getByTestId('leave-calendar-empty').waitFor();
    for (const want of ['2027-03-01', '2027-02-01', '2027-01-01']) { await page.getByTestId('leave-calendar-previous').click(); await soon(() => at(page)).toEqual({ view: 'list', ...dated(want) }); }
    await page.getByTestId('leave-calendar-list').waitFor();
    await page.getByTestId('leave-calendar-filter').getByRole('button', { name: /^Leave type/ }).click();
    await page.getByTestId('leave-calendar-filter').getByRole('option', { name: 'Medical Leave' }).click();
    await soon(() => at(page).type).toBe(medical);
    await settled(page);
    await page.getByTestId('leave-calendar-view-month').click();
    await soon(() => at(page)).toEqual({ ...dated('2027-01-01'), type: medical });
    await settled(page);
    checks[`${size} moved`] = await moved(page);
    save();
    expect(checks[`${size} moved`], `${size}: nothing moves`).toEqual({ watched: 17, moved: [] });

    // From and To open the List of those dates.
    await open(page, JANUARY);
    await page.getByLabel(/^From/).fill(jan(11));
    await soon(() => at(page)).toEqual({ view: 'list', from: jan(11), to: jan(31) });
    await settled(page);
    expect(await page.locator('#leave-calendar-period').innerText()).toBe('11 to 31 January 2027');
    await open(page, JANUARY);

    // "+X more", a person of that day, back, and close: the focus goes in and comes back.
    const more = page.locator('[data-more-day="2027-01-11"]');
    expect(await more.getAttribute('aria-label')).toBe('9 more people on leave on Mon, 11-Jan-2027. Show everyone.');
    await more.focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('leave-calendar-day').waitFor();
    expect(at(page)).toEqual({ ...dated('2027-01-01'), day: jan(11) });
    expect(await dialog(page).evaluate((el) => el.contains(document.activeElement)), 'the focus is in the panel').toBe(true);
    expect(await dialog(page).innerText()).toContain('12 people on leave');
    await dialog(page).getByRole('button', { name: /^Priya Contoh/ }).click();
    await page.getByTestId('leave-calendar-details').waitFor();
    await page.getByRole('button', { name: 'Back to Mon, 11-Jan-2027' }).click();
    await page.getByTestId('leave-calendar-day').waitFor();
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    await soon(() => at(page)).toEqual(dated('2027-01-01'));
    expect(await more.evaluate((el) => el === document.activeElement), `${size}: the focus is back on "+X more"`).toBe(true);
    // Tab goes on by date: from the 11th to an entry that starts later.
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => (document.activeElement?.closest('[data-day]') as HTMLElement | null)?.dataset.day ?? '')).toMatch(/^2027-01-1[2-9]|^2027-01-2/);
    const entry = page.locator(`[data-leave-request="${half}"]`);
    await entry.focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('leave-calendar-details').waitFor();
    expect(await dialog(page).innerText()).toMatch(/Nurul Aina[\s\S]*Medical Leave[\s\S]*20-Jan-2027[\s\S]*Half day \(PM\)[\s\S]*Approved[\s\S]*View only/);
    await page.keyboard.press('Escape');
    await dialog(page).waitFor({ state: 'detached' });
    expect(await entry.evaluate((el) => el === document.activeElement), `${size}: the focus is back on the entry`).toBe(true);
    await page.context().close();
  }

  // Every colour, light and dark.
  for (const theme of ['light', 'dark'] as const) {
    const page = await as(hr, SIZES.desktop, 'en', theme);
    await open(page, 'date=2027-03-01');
    expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
    await whole(page, `colours-${theme}`);
    const bars = await contrasts(page, '[data-testid="leave-calendar-month"] [data-leave-request]', 'text');
    const chips = await contrasts(page, '[data-testid="leave-calendar-month"] [data-leave-request] span', 'text');
    const more = await contrasts(page, '[data-testid="leave-calendar-key"] li, [data-testid="leave-calendar-key"] span:not([data-color]), [data-testid="leave-calendar-month"] th', 'text');
    const marks = await contrasts(page, '[data-testid="leave-calendar-key"] [data-color]', 'fill');
    checks[`contrast ${theme}`] = { bars, chips, more, marks };
    save();
    expect([bars.length, marks.length]).toEqual([looks.length, looks.length + 4]);
    expect(Math.min(...bars, ...chips, ...more), `${theme}: words`).toBeGreaterThanOrEqual(4.5);
    expect(Math.min(...marks), `${theme}: marks`).toBeGreaterThanOrEqual(3);
    await page.context().close();
  }

  // The other languages.
  for (const locale of locales.filter((l) => l !== 'en' && l !== 'ta')) for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await as(hr, viewport, locale);
    await open(page, JANUARY);
    await whole(page, `${locale}-${size}-month`);
    checks[`${locale} ${size} month`] = await cutOff(page);
    await open(page, `${LIST}&leave=${waiting}`);
    await page.waitForTimeout(500);
    await shot(page, `${locale}-${size}-list-details`);
    checks[`${locale} ${size} list`] = await cutOff(page);
    checks[`${locale} ${size} panel`] = await panelCutOff(page);
    save();
    await page.context().close();
  }
  for (const locale of drawn.filter((l) => l !== 'en' && l !== 'ta')) for (const size of Object.keys(SIZES)) {
    for (const view of ['month', 'list']) expect(checks[`${locale} ${size} ${view}`], `${locale} ${size} ${view}`).toMatchObject(FITS);
    expect(checks[`${locale} ${size} panel`], `${locale} ${size} panel`).toEqual(PANEL_FITS);
  }

  // What the server itself sends an employee for another person's leave holds nothing of it, and nobody is sent a reason.
  const employee = await as(f.nurul, SIZES.desktop), body = async (page: Page, query: string) => (await page.context().request.get(`${RenderedCalendar.origin}${PATH}?${query}`)).text();
  const other = await body(employee, `${JANUARY}&day=${jan(11)}&leave=${waiting}`);
  expect(other).toContain('This leave is not available to you');
  // (The menu of the app has a row "My private cases", so it is the stored reasons that are looked for.)
  expect(other).not.toMatch(/CH-0103|Storekeeper|private (reason|change)/i);
  await employee.context().close();
  const own = await as(hr, SIZES.desktop);
  expect(await body(own, `${JANUARY}&day=${jan(11)}&leave=${waiting}`)).not.toMatch(/private (reason|change)/i);
  await own.context().close();
  rendered.readOnly();
  await rendered.stop();
}, 1_100_000);
