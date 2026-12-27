/**
 * Board 9f7e15ef, stage 2 — THE FORM HOLDS STILL, measured in a real engine (jsdom computes no layout).
 *
 * Ticking a date, opening and editing its times, a warning, another range and a refused Submit change words inside places that
 * are already there. Every field, every row and every cell is measured before and after each step, in all six languages, on a
 * phone, a tablet and three desktop widths; `moved` names what is somewhere else or has another size. The last cases take a
 * reserved height away and expect `moved` to say so, which proves the measurement can fail.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { router } = vi.hoisted(() => ({ router: { replace: (_href: string): void => {}, push: () => {}, refresh: () => {} } }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/attendance/plan-ot', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', async () => { const { createElement } = await import('react'); return { default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) => createElement('a', props) }; });
vi.mock('../components/shell-approval-facts', () => ({ useShellApprovalFacts: () => undefined }));
vi.mock('../components/ui/toast-trigger', () => ({ useActionFeedbackToast: () => () => false }));

import '../app/globals.css';
// The theme file holds the shell's margins and field rules; without it this is not the layout people see.
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { AttendanceSubmissionAction } from '../components/attendance-submission-form';
import { FROM, OvertimeApplicationFormPage, createServer, rowOf, rowsOf, type Server } from './helpers/overtime-application-form';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
/** The page column: the whole screen on a phone and a tablet, the room beside the 248 px sidebar from 1024 px on. Each stands at
 *  the narrow end of one of the form's layouts, where words have the least room. */
const SCREENS = {
  phone: { width: 375, column: 375, side: 16 },
  tablet: { width: 768, column: 768, side: 24 },
  laptop: { width: 1024, column: 776, side: 32 },
  desktop: { width: 1280, column: 1032, side: 32 },
  wide: { width: 1440, column: 1192, side: 32 },
} as const;
type Screen = keyof typeof SCREENS;
const CASES = (Object.keys(SCREENS) as Screen[]).flatMap((size) => LOCALES.map((locale) => [size, locale] as const));

let server: Server, answer: Awaited<ReturnType<AttendanceSubmissionAction>>;
async function mount(size: Screen, locale: Locale, over: { server?: Partial<Server>; from?: string; to?: string; onBehalf?: boolean } = {}) {
  const { width, column, side } = SCREENS[size];
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  server = createServer(over.server);
  render(
    <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `0 ${side}px` }}>
      <OvertimeApplicationFormPage server={server} action={async () => answer} messages={CATALOGUES[locale]} locale={locale} from={over.from} to={over.to} onBehalf={over.onBehalf} />
    </main>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
beforeEach(() => { answer = undefined; router.replace = (href) => server.open(href); });
afterEach(async () => {
  cleanup();
  document.head.querySelectorAll('[data-test-style]').forEach((node) => node.remove());
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const row = (date: string) => document.querySelector<HTMLElement>(`[data-date-row="${date}"]`)!;
const tick = (date: string) => act(() => row(date).querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
const type = (input: HTMLInputElement, value: string) => { fireEvent.change(input, { target: { value } }); };
const button = (date: string, index: number) => act(() => row(date).querySelectorAll('button')[index].click());
const times = (date: string) => [...row(date).querySelectorAll<HTMLInputElement>('input[type="time"]')];
const submit = () => act(async () => { fireEvent.submit(field('reason').form!); });
/** The form asks the page a third of a second after the last change. */
const answered = (rows: number) => vi.waitFor(() => {
  expect(document.querySelectorAll('[data-date-row]')).toHaveLength(rows);
  expect(document.querySelector('[data-overtime-dates]')!.getAttribute('aria-busy')).toBe('false');
}, 5000);

type Places = Map<string, readonly number[]>;
/** Where everything stands: every field, the table, each row and each of its cells, the messages and the buttons. */
function places(): Places {
  const out: Places = new Map();
  const add = (label: string, element: Element | null, only?: 'left') => {
    if (!element) throw new Error(`${label} is not on the page`);
    const box = element.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return;
    const at = [box.left, box.top + window.scrollY, box.width, box.height].map((n) => Math.round(n * 2) / 2);
    out.set(label, only ? at.slice(0, 2) : at);
  };
  for (const name of ['date', 'dateTo', 'plannedStart', 'plannedEnd', 'reason', 'remark']) add(name, field(name));
  for (const place of ['data-time-note', 'data-apply-count', 'data-apply-message', 'data-apply-bar', 'data-apply-cancel']) add(place, document.querySelector(`[${place}]`));
  add('table', document.querySelector('[role="table"]'));
  add('submit', document.querySelector('[data-apply-bar] button[type="submit"]'), 'left');
  for (const element of document.querySelectorAll<HTMLElement>('[data-date-row]')) {
    const date = element.dataset.dateRow!;
    add(date, element);
    [...element.querySelectorAll('[role="cell"]')].forEach((cell, index) => add(`${date} cell ${index + 1}`, cell));
    add(`${date} note`, element.querySelector('[data-date-note]'));
    add(`${date} box`, element.querySelector('input[type="checkbox"]'));
  }
  return out;
}
/** What stands somewhere else, or has another size, than before. `among`: only these labels are compared. */
const moved = (before: Places, among: (label: string) => boolean = () => true) => {
  const after = places();
  return [...before].filter(([label]) => among(label)).flatMap(([label, was]) => {
    const is = after.get(label);
    return is && is.every((n, i) => Math.abs(n - was[i]) <= 0.5) ? [] : [`${label}: ${was.join(' ')} -> ${is?.join(' ') ?? 'gone'}`];
  });
};
/** Words that do not fit the place kept for them. */
const tooBig = () => {
  const fits = (element: Element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1;
  const kept = [...document.querySelectorAll('[data-time-note], [data-apply-count], [data-date-time], [data-date-time] > span, [data-date-pill], [data-date-row]')];
  return kept.filter((element) => element.clientWidth > 0 && !fits(element))
    .map((element) => `${element.closest('[data-date-row]')?.getAttribute('data-date-row') ?? 'form'} "${element.textContent}": ${element.scrollWidth}x${element.scrollHeight} in ${element.clientWidth}x${element.clientHeight}`);
};

describe('several dates', () => {
  it.each(CASES)('%s, %s: ticking, times, warnings and a range that is not taken move nothing', async (size, locale) => {
    // 100 of the 104 hours are already recorded in both months, so the limit warning comes and goes while times are typed.
    const main = await mount(size, locale, { server: { recorded: 6000 } });
    const start = places(), steps: Record<string, string[]> = {}, words: Record<string, string[]> = {};
    const step = (name: string) => { steps[name] = moved(start); words[name] = tooBig(); };
    expect([...start.keys()].filter((label) => / cell 1$/.test(label))).toHaveLength(14);
    step('nothing done');
    tick('2027-01-19');step('a working day unticked');
    tick('2027-01-24');step('a rest day ticked');
    tick('2027-01-19');tick('2027-01-24');
    type(field('plannedEnd'), '21:45');step('an end time, over the limit in both months');
    expect(document.querySelectorAll('[data-time-note] span.block')).toHaveLength(3);
    type(field('plannedEnd'), '17:45');step('an end time under the limit');
    type(field('plannedStart'), '17:00');step('a start time for every date');
    act(() => document.querySelector<HTMLButtonElement>('[data-time-note] button')!.click());step('back to each shift');
    button('2027-01-20', 0);step('the times of one date opened');
    expect(times('2027-01-20')).toHaveLength(2);
    type(times('2027-01-20')[1], '11:00');step('an end time into the next shift');
    type(times('2027-01-20')[1], times('2027-01-20')[0].value);step('an end time that is no window');
    type(times('2027-01-20')[1], '22:00');button('2027-01-20', 0);step('the times closed');
    button('2027-01-20', 1);step('the times reset');
    type(field('dateTo'), '2027-02-09');step('too many dates');
    type(field('dateTo'), '2027-01-02');step('the last date before the first');
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));
    expect(words).toEqual(Object.fromEntries(Object.keys(words).map((name) => [name, []])));
    expect(main.scrollWidth, 'nothing is wider than the screen').toBeLessThanOrEqual(main.clientWidth);
  });

  it.each(CASES)('%s, %s: a refused Submit changes the words of the dates and of the message, and nothing moves', async (size, locale) => {
    await mount(size, locale);
    type(field('plannedEnd'), '20:30');type(field('reason'), 'Fictional stock count');
    const before = places(), t = CATALOGUES[locale].me;
    const now = rowsOf(FROM, '2027-02-01').map((r) => r.date === '2027-01-20'
      ? rowOf(r.date, { kind: 'rest_day', shiftCode: null, shiftName: null, shiftStart: null, shiftEnd: null, check: { state: 'optional', reason: 'restDay' } })
      : r.date === '2027-01-29' ? rowOf(r.date, { check: { state: 'blocked', reason: 'creditRequested' } })
        : r.date === '2027-01-30' ? rowOf(r.date, { onLeave: true, check: { state: 'optional', reason: 'leave' } }) : r);
    answer = { error: `${t.otRangeDayChanged} 20-Jan-2027, 29-Jan-2027, 30-Jan-2027`, dates: { changed: ['2027-01-20', '2027-01-29', '2027-01-30'], rows: now } };
    await submit();
    expect(screen.getByRole('alert').textContent).toContain('20-Jan-2027');
    expect(['2027-01-20', '2027-01-29', '2027-01-30'].map((date) => row(date).dataset.check)).toEqual(['changed', 'changed', 'changed']);
    expect(moved(before)).toEqual([]);
    expect(tooBig()).toEqual([]);
  });

  it.each(CASES)('%s, %s: another first or last date keeps the fields and the dates still shown where they are', async (size, locale) => {
    await mount(size, locale);
    const all = places(), below = /^(reason|remark|data-apply-(message|bar|cancel)|submit|table)$/;
    // Asked for and not answered yet: the table dims and stays.
    type(field('dateTo'), '2027-01-24');
    expect(document.querySelector('[data-overtime-dates]')!.getAttribute('aria-busy')).toBe('true');
    expect(moved(all)).toEqual([]);
    await answered(6);
    const kept = (label: string) => !below.test(label) && !(label.slice(0, 10) > '2027-01-24' && /^2027/.test(label));
    expect([...all.keys()].filter(kept).length).toBeGreaterThan(40);
    expect(moved(all, kept)).toEqual([]);
    // One more day first: the fields and the top of the table stay.
    const top = places(), fields = (label: string) => !/^2027/.test(label) && !below.test(label);
    type(field('date'), '2027-01-18');
    await answered(7);
    expect(moved(top, fields)).toEqual([]);
    expect(row('2027-01-18').getBoundingClientRect().top + window.scrollY).toBeCloseTo(top.get('2027-01-19')![1], 0);
  });

  it.each(CASES)('%s, %s: from one date to several, the fields and the first line stay', async (size, locale) => {
    await mount(size, locale, { to: FROM });
    const one = places(), kept = (label: string) => /^(date|dateTo|plannedStart|plannedEnd|data-time-note|data-apply-count|2027-01-19.*)$/.test(label);
    expect([...one.keys()].filter(kept).length).toBeGreaterThanOrEqual(12);
    type(field('dateTo'), '2027-01-21');
    await answered(3);
    expect(moved(one, kept)).toEqual([]);
  });
});

/** Board b0cdd1da — a date that OT Claimable Condition does not let the employee claim says so inside the places that are there. */
describe('OT Claimable Condition', () => {
  const claim = (reason: 'notClaimable' | 'leaveOnly', dates: 'every date' | 'one date') => (from: string, to: string) =>
    rowsOf(from, to).map((r) => (dates === 'every date' || r.date === '2027-01-20' ? rowOf(r.date, { kind: 'workday', onLeave: false, check: { state: 'blocked', reason } }) : r));
  it.each(CASES)('%s, %s: a refused date, or every date refused, leaves every field, row and button where it is', async (size, locale) => {
    const main = await mount(size, locale), free = places(), steps: Record<string, string[]> = {}, words: Record<string, string[]> = {};
    for (const onBehalf of [false, true]) for (const reason of ['notClaimable', 'leaveOnly'] as const) for (const dates of ['one date', 'every date'] as const) {
      cleanup();
      await mount(size, locale, { onBehalf, server: { rows: claim(reason, dates) } });
      expect(row('2027-01-20').dataset.check).toBe('notClaimable');
      expect(!!document.querySelector('[data-claim-message]'), 'the sentence above Submit is for a range without any date').toBe(dates === 'every date');
      const name = `${reason}, ${dates}${onBehalf ? ', on behalf' : ''}`;
      steps[name] = moved(free);words[name] = tooBig();
    }
    expect(steps).toEqual(Object.fromEntries(Object.keys(steps).map((name) => [name, []])));
    expect(words).toEqual(Object.fromEntries(Object.keys(words).map((name) => [name, []])));
    expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  });
  it.each(CASES)('%s, %s: a template switched on while the form is open refuses Submit, and nothing moves', async (size, locale) => {
    await mount(size, locale);
    type(field('plannedEnd'), '20:30');type(field('reason'), 'Fictional stock count');
    const before = places(), rows = claim('notClaimable', 'every date')(FROM, '2027-02-01');
    answer = { error: `${CATALOGUES[locale].me.otRangeDayChanged} 20-Jan-2027`, dates: { changed: ['2027-01-20'], rows } };
    await submit();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(row('2027-01-20').dataset.check).toBe('changed');expect(row('2027-01-19').dataset.check).toBe('notClaimable');
    expect(moved(before)).toEqual([]);expect(tooBig()).toEqual([]);
  });
});

describe('the measurement itself', () => {
  const without = (css: string) => { const style = document.createElement('style'); style.dataset.testStyle = ''; style.textContent = css; document.head.append(style); };
  it('says so when the place for the note of a date follows its words', async () => {
    without('[data-date-note] { min-height: 0 !important; }');
    await mount('phone', 'en');
    const before = places();
    tick('2027-01-19');
    expect(moved(before).join('\n')).toMatch(/^2027-01-19: /m);
    expect(moved(before).join('\n')).toMatch(/^reason: /m);
  });
  it('says so when the place under the times follows its words', async () => {
    without('[data-time-note] { height: auto !important; }');
    await mount('desktop', 'en', { server: { recorded: 6000 } });
    const before = places();
    type(field('plannedEnd'), '21:30');
    expect(moved(before).join('\n')).toMatch(/^table: /m);
  });
});
