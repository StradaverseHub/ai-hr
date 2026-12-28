/**
 * Board ff39792c — LEAVE › LEAVE CALENDAR RENDERED, second part: Week, the employee search, HR's filters, the phone and the menu, in a real
 * browser against the real page (Turbopack preview, test database, fictional people). Screenshots go to AIHR_FOCUSED_EVIDENCE_DIR.
 *
 *  · Week for an employee, a manager and HR, at 1280, 768 and 375 wide, in English and Tamil, with three people chosen; every language fits.
 *  · A phone opens on the List; the same small window on a computer opens on Month.
 *  · People are searched by name and by Employee ID with the keyboard alone, chosen one after another, removed, and everybody is back at the end.
 *  · Company, Department, Team and Leave type narrow what HR sees, and the numbers of the day follow.
 *  · NOTHING MOVES while weeks pass, people are chosen and removed, and filters change.
 *  · The page is reached from its row in the Leave menu, by everybody.
 */
import { type Page } from 'playwright';
import { afterAll, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import { FITS, PANEL_FITS, RenderedCalendar, SIZES, at, calendarStory, cutOff, dialog, jan, moved, names, panelCutOff, soon, viewSwitch, watch } from './helpers/leave-calendar-rendered';
import type { Person } from './helpers/outside-approver-fixture';
import { canDraw } from './helpers/script-fonts';

const rendered = new RenderedCalendar('ff39792c-week-search');
afterAll(() => rendered.close(), 30_000);
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36';
const WEEK = 'view=week&date=2027-01-11';
/** The row of the people chosen: the first can be removed as it stands, the second is seen beside it, and "Show everyone" is there in full, on a phone too. */
const chosenRow = (page: Page) => page.getByTestId('leave-calendar-chosen').evaluate((row) => {
  const edge = row.querySelector('ul')!.getBoundingClientRect(), [first, second] = [...row.querySelectorAll('li')].map((li) => li.getBoundingClientRect()), all = row.querySelector<HTMLElement>(':scope > button')!;
  return { first: first!.left >= edge.left - 1 && first!.right <= edge.right + 1, second: edge.right - second!.left >= 24, everyone: all.scrollWidth <= all.clientWidth && all.scrollHeight <= all.clientHeight };
});
const CHOSEN_SEEN = { first: true, second: true, everyone: true };

/** Select this file together with test/security-center-sidebar.dom.test.tsx: the focused workflow installs the pinned Noto fonts beside that one. */
it('shows a week, finds and chooses people, narrows by HR\'s filters, holds still, and opens as a list on a phone', async ({ signal }) => {
  const { f, hr, aisyah, long, priya, crowd, medical, waiting } = await calendarStory();
  await rendered.start(signal);
  const { checks } = rendered, box = (page: Page) => page.getByTestId('leave-calendar-filter-people').getByRole('combobox');
  const total = async (page: Page, day: string) => Number(await page.locator(`[data-testid="leave-calendar-month"] [data-day="${day}"]`).getAttribute('data-total'));
  const chosen = (page: Page) => page.locator('[data-chosen]').evaluateAll((els) => els.map((el) => el.textContent));

  // Week, in pictures, with the choices each person has.
  const each: ['hr' | 'manager' | 'employee', Person, Person[]][] = [['hr', hr, []], ['manager', f.manager, [aisyah, long, priya]], ['employee', f.nurul, []]];
  for (const [role, who, people] of each) for (const [size, viewport] of Object.entries(SIZES)) for (const locale of ['en', 'ta']) {
    const page = await rendered.as(who, viewport, locale), name = `${role}-${size}-${locale}`;
    await rendered.open(page, `${WEEK}${people.length > 0 ? `&people=${people.map((p) => p.employmentId).join(',')}` : ''}`);
    expect(await total(page, jan(11)), `${name}: the day`).toBe({ hr: 12, manager: 3, employee: 1 }[role]);
    expect(await box(page).count(), `${name}: only somebody who sees others can search`).toBe(role === 'employee' ? 0 : 1);
    expect(await page.getByTestId('leave-calendar-filter-company').count(), `${name}: HR's filters`).toBe(role === 'hr' ? 1 : 0);
    await rendered.whole(page, `${name}-5-week`);
    checks[`${name} week`] = await cutOff(page);
    if (people.length > 0) checks[`${name} row`] = await chosenRow(page);
    expect(await viewSwitch(page), `${name}: Week is marked`).toEqual({ chosen: ['week'], marked: true, alike: true, heights: 1 });
    if (role !== 'employee') {
      await box(page).click();
      await page.locator('[data-person-choice]').first().waitFor();
      await rendered.shot(page, `${name}-6-search`);
      await page.keyboard.press('Escape');
      await rendered.open(page, `${WEEK}&leave=${waiting}`);
      await dialog(page).waitFor();
      await page.waitForTimeout(500);
      await rendered.shot(page, `${name}-7-week-details`);
      checks[`${name} panel`] = await panelCutOff(page);
    }
    rendered.save();
    await page.context().close();
  }

  // A phone opens on the List; the choice of a view is kept in the address.
  const phone = await rendered.as(f.manager, SIZES.phone, 'en', 'light', PHONE);
  await rendered.open(phone, '');
  expect(await phone.getByTestId('leave-calendar-view-list').getAttribute('aria-current'), 'a phone opens on the List').toBe('true');
  expect(await phone.getByTestId('leave-calendar-month').count()).toBe(0);
  await rendered.whole(phone, 'manager-phone-en-8-opens-on-list');
  await phone.getByTestId('leave-calendar-view-month').click();
  await soon(() => at(phone)).toEqual({ view: 'month' });
  await phone.getByTestId('leave-calendar-month').waitFor();
  await phone.context().close();
  const small = await rendered.as(f.manager, SIZES.phone);
  await rendered.open(small, '');
  expect(await small.getByTestId('leave-calendar-view-month').getAttribute('aria-current'), 'a small window on a computer is not a phone').toBe('true');
  await small.context().close();

  for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await rendered.as(hr, viewport);
    await rendered.open(page, WEEK);
    expect(await page.locator('#leave-calendar-period').innerText()).toBe('11 to 17 January 2027');
    await watch(page);
    for (const [step, want] of [['next', '18 to 24 January 2027'], ['next', '25 to 31 January 2027'], ['previous', '18 to 24 January 2027'], ['previous', '11 to 17 January 2027']] as const) {
      await page.getByTestId(`leave-calendar-${step}`).click();
      await soon(() => page.locator('#leave-calendar-period').innerText()).toBe(want);
      await rendered.settled(page);
    }
    // Pressed again before the page has answered: every press counts.
    for (const [step, want] of [['next', '1 to 7 February 2027'], ['previous', '11 to 17 January 2027']] as const) {
      for (let press = 0; press < 3; press++) await page.getByTestId(`leave-calendar-${step}`).click();
      await soon(() => page.locator('#leave-calendar-period').innerText()).toBe(want);
      await rendered.settled(page);
    }

    // By name and by Employee ID, with the keyboard alone; the second is added to the first.
    await box(page).focus();
    await page.keyboard.type('priya');
    await soon(() => page.locator('[data-person-choice]').count()).toBe(1);
    await page.keyboard.press('Enter');
    await soon(() => at(page).people).toBe(priya.employmentId);
    await rendered.settled(page);
    expect([await names(page), await total(page, jan(11))]).toEqual([1, 1]);
    await box(page).focus();
    await page.keyboard.type('ch-0103');
    await soon(() => page.locator('[data-person-choice]').evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.personChoice))).toEqual([long.employmentId]);
    await page.keyboard.press('Enter');
    await soon(() => at(page).people).toBe(`${priya.employmentId},${long.employmentId}`);
    await rendered.settled(page);
    expect(await chosen(page)).toEqual(['Priya Contoh · CH-0104', 'Muhammad Hafizuddin bin Abdul Rahman · CH-0103']);
    expect(await total(page, jan(11)), `${size}: both, and nobody else`).toBe(2);
    await rendered.whole(page, `hr-${size}-en-9-chosen`);
    checks[`${size} chosen`] = await cutOff(page);
    checks[`${size} row`] = await chosenRow(page);
    expect(await page.getByTestId('leave-calendar-chosen').evaluate((row) => [...row.querySelectorAll('button')].filter((b) => { const a = row.getBoundingClientRect(), r = b.getBoundingClientRect(); return r.top < a.top - 1 || r.bottom > a.bottom + 1; }).length), `${size}: the buttons of the row fit in it`).toBe(0);
    await page.getByRole('button', { name: 'Remove Priya Contoh · CH-0104' }).click();
    await soon(() => at(page).people).toBe(long.employmentId);
    await page.getByRole('button', { name: 'Show everyone' }).click();
    await soon(() => at(page).people).toBeUndefined();
    await rendered.settled(page);
    expect(await total(page, jan(11))).toBe(12);

    // Company, department, team and leave type: each narrows, together they narrow more.
    const choose = async (filter: string, option: string) => {
      const field = page.getByTestId(`leave-calendar-filter-${filter}`);
      await field.getByRole('button').first().click();
      await field.getByRole('option', { name: option, exact: true }).click();
    };
    await choose('team', 'Night Shift');
    await soon(() => at(page).team).toBe('Night Shift');
    await rendered.settled(page);
    expect(await total(page, jan(11)), `${size}: the team`).toBe(crowd.length - 3);
    // Two choices one right after the other: neither is lost.
    await choose('leaveType', 'Medical Leave');
    await choose('department', 'Regional Stores and Merchandising');
    await soon(() => [at(page).type, at(page).team, at(page).department !== undefined]).toEqual([medical, 'Night Shift', true]);
    await rendered.settled(page);
    expect(await total(page, jan(11)), `${size}: the team's Medical Leave`).toBe(2);
    checks[`${size} moved in week and filters`] = await moved(page);
    rendered.save();
    expect(checks[`${size} moved in week and filters`], `${size}: nothing moves`).toMatchObject({ moved: [] });
    await page.context().close();
  }

  // From the menu, whoever it is.
  for (const who of [f.nurul, hr]) {
    const page = await rendered.as(who, SIZES.desktop);
    await rendered.open(page, '');
    await page.locator('aside').getByRole('button', { name: 'Leave', exact: true }).click();
    const row = page.getByRole('navigation', { name: 'Leave', exact: true }).getByRole('link', { name: 'Leave Calendar', exact: true });
    expect([await row.getAttribute('href'), await row.getAttribute('aria-current')]).toEqual(['/leave/calendar', 'page']);
    if (who === f.nurul) { await page.waitForTimeout(400); await rendered.shot(page, 'employee-desktop-en-10-menu'); }
    await page.context().close();
  }

  // The other languages: the longest words of the filters and of Week.
  for (const locale of locales.filter((l) => l !== 'en' && l !== 'ta')) for (const [size, viewport] of Object.entries(SIZES)) {
    const page = await rendered.as(hr, viewport, locale);
    await rendered.open(page, `${WEEK}&people=${priya.employmentId},${long.employmentId}`);
    await rendered.whole(page, `${locale}-${size}-week`);
    checks[`hr-${size}-${locale} week`] = await cutOff(page);
    checks[`hr-${size}-${locale} row`] = await chosenRow(page);
    rendered.save();
    await page.context().close();
  }
  // A width is judged only in a language this machine has letters for (test/helpers/script-fonts.ts); the pictures are of all of them.
  const drawn = locales.filter(canDraw);
  checks['languages with a font here'] = drawn;
  rendered.save();
  expect(drawn).toEqual(expect.arrayContaining(['en', 'ms', 'vi']));
  for (const size of Object.keys(SIZES)) {
    for (const locale of drawn) expect(checks[`hr-${size}-${locale} week`], `hr ${size} ${locale}`).toMatchObject(FITS);
    for (const locale of drawn) { const name = locale === 'en' || locale === 'ta' ? `manager-${size}-${locale}` : `hr-${size}-${locale}`; expect(checks[`${name} row`], `${name}: the people chosen`).toEqual(CHOSEN_SEEN); }
    for (const locale of drawn.filter((l) => l === 'en' || l === 'ta')) for (const role of ['manager', 'employee']) expect(checks[`${role}-${size}-${locale} week`], `${role} ${size} ${locale}`).toMatchObject(FITS);
    for (const locale of drawn.filter((l) => l === 'en' || l === 'ta')) for (const role of ['hr', 'manager']) expect(checks[`${role}-${size}-${locale} panel`], `${role} ${size} ${locale} panel`).toEqual(PANEL_FITS);
    expect(checks[`${size} chosen`], `${size} chosen`).toMatchObject(FITS);
    expect(checks[`${size} row`], `${size}: the people chosen`).toEqual(CHOSEN_SEEN);
  }
  rendered.readOnly();
  await rendered.stop();
}, 1_100_000);
