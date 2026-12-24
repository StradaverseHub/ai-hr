/**
 * ae9af453: THREE THOUSAND EMPLOYEES IN STEPS 2 TO 4. A rehearsal names everybody in one answer, and the screen shows 25 at a
 * time, so this proves that nobody is out of reach: walking the pages meets every employee once, in both lists; the search finds
 * one by name or by Employee ID however it is written; each card shows exactly the employees it counts; and every figure is the
 * engine's own.
 *
 * What one line and its fourteen columns say is in test/a4c7243d-generate-columns.dom.test.tsx. Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { LeaveGenerationEmployee } from '../core/leave-generation';
import { G, answerOf, employeeCount, figures, line, messages, mountGenerate, openStep, person, section, settled, stubServer, type User } from './helpers/generate-form';

const PAGE = messages.components.pagedSearch;
const MANY = 3000;
/** Of every ten: five granted, two already granted, two not granted, one not included. */
const STATUS: LeaveGenerationEmployee['status'][] = [
  'granted', 'granted', 'granted', 'granted', 'granted', 'already_granted', 'already_granted', 'not_granted', 'not_granted', 'not_included',
];
const everybody = Array.from({ length: MANY }, (_, i) =>
  person(i, STATUS[i % 10], { name: `Fictional Person ${String(i).padStart(4, '0')}`, employeeCode: `FP-${String(i).padStart(4, '0')}` }));
const answer = answerOf(everybody, {
  lines: everybody
    .filter((e) => e.status === 'not_granted')
    .map((e) => line({ employmentId: e.employmentId, employeeName: e.name, outcome: 'not_eligible', days: 0 })),
});
const idsWith = (...statuses: LeaveGenerationEmployee['status'][]) =>
  everybody.filter((e) => statuses.includes(e.status)).map((e) => e.employmentId);

beforeEach(() => window.localStorage.clear());

const mount = async () => {
  const view = mountGenerate(stubServer(answer));
  await settled();
  return view;
};
const results = () => screen.getByTestId('generate-results');
const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('tr[data-employee]')].map((row) => row.dataset.employee!);
const rangeOf = (list: HTMLElement) => within(list).getByText(/ of [\d,]+$/).textContent;
const nextOf = (list: HTMLElement) => within(list).getByRole<HTMLButtonElement>('button', { name: PAGE.next });

/** Presses Next to the end, and returns everything the pages held. */
function walk(list: () => HTMLElement, read: (list: HTMLElement) => string[]): string[] {
  const met = read(list());
  for (let page = 1; !nextOf(list()).disabled; page++) {
    expect(page, 'the list never ends').toBeLessThan(MANY);
    fireEvent.click(nextOf(list()));
    met.push(...read(list()));
  }
  return met;
}
/** user-event types a letter at a time, and each letter filters three thousand rows. */
const search = (list: HTMLElement, value: string) => act(() => void fireEvent.change(within(list).getByRole('searchbox'), { target: { value } }));
const openResults = async (user: User) => {
  await openStep(user, 'validate');
  await screen.findByTestId('generate-results');
};

describe('step 3 with 3,000 employees', () => {
  it('its cards are the engine’s own counts, and add up', async () => {
    const { user } = await mount();
    await openResults(user);
    const cards = figures(screen.getByTestId('generate-cards'));
    expect(cards).toEqual({
      all: String(answer.employees.length),
      granted: String(answer.employeesPassed),
      not_granted: String(answer.employeesFailed),
      not_included: String(answer.employeesNotIncluded),
    });
    expect(cards).toEqual({ all: '3000', granted: '2100', not_granted: '600', not_included: '300' });
    expect(Number(cards.granted) + Number(cards.not_granted) + Number(cards.not_included)).toBe(Number(cards.all));
  });

  it('25 to a page, one line for each employee, and the pages reach every one of them once', async () => {
    const { user } = await mount();
    await openResults(user);
    expect(rowsOf(results())).toHaveLength(25);
    expect(rangeOf(results())).toBe('1 to 25 of 3,000');
    const met = walk(results, rowsOf);
    expect(rangeOf(results())).toBe('2,976 to 3,000 of 3,000');
    expect(met).toHaveLength(MANY);
    expect([...met].sort()).toEqual(everybody.map((e) => e.employmentId).sort());
  }, 120_000);

  it('what needs reading comes first: not granted, then not included, then the rest', async () => {
    const { user } = await mount();
    await openResults(user);
    const met = walk(results, (list) => [...list.querySelectorAll<HTMLElement>('tr[data-employee]')].map((row) => row.dataset.status!));
    expect(met.slice(0, 600).every((s) => s === 'not_granted')).toBe(true);
    expect(met.slice(600, 900).every((s) => s === 'not_included')).toBe(true);
    expect(met.slice(900).some((s) => s === 'not_granted' || s === 'not_included')).toBe(false);
  }, 120_000);

  it('the search finds one of them by name, or by Employee ID however it is written', async () => {
    const { user } = await mount();
    await openResults(user);
    for (const typed of ['FP-2987', 'fp2987', 'person 2987']) {
      await search(results(), typed);
      expect(rowsOf(results()), typed).toEqual(['e-2987']);
      expect(rangeOf(results())).toBe('1 to 1 of 1');
    }
    await search(results(), 'nobody of that name');
    expect(rowsOf(results())).toEqual([]);
    expect(within(results()).getByText('No employee matches “nobody of that name”.')).toBeTruthy();
  });

  it.each([
    ['granted', ['granted', 'already_granted']],
    ['not_granted', ['not_granted']],
    ['not_included', ['not_included']],
  ] as const)('the %s card shows exactly the employees it counts, from the first page', async (card, statuses) => {
    const { user } = await mount();
    await openResults(user);
    fireEvent.click(nextOf(results()));
    await user.click(screen.getByTestId('generate-cards').querySelector<HTMLButtonElement>(`button[data-filter="${card}"]`)!);
    expect(rangeOf(results())).toMatch(/^1 to 25 of /);
    const expected = idsWith(...statuses);
    expect(figures(screen.getByTestId('generate-cards'))[card]).toBe(String(expected.length));
    expect(walk(results, rowsOf).sort()).toEqual([...expected].sort());
  }, 120_000);

  it('“Show them” on the last step opens the two that need reading, together', async () => {
    const { user } = await mount();
    await openStep(user, 'process');
    const warning = await screen.findByTestId('generate-process-not-granted');
    expect(warning.textContent).toContain('900 employees will not be granted');
    await user.click(within(warning).getByRole('button', { name: G.confirm.showThem }));
    await waitFor(() => expect(rangeOf(results())).toBe('1 to 25 of 900'));
    expect(walk(results, rowsOf).sort()).toEqual(idsWith('not_granted', 'not_included').sort());
  }, 120_000);
});

describe('step 2 with 3,000 employees', () => {
  it('the four figures add up, and are the ones step 3 shows', async () => {
    const { user } = await mount();
    await openStep(user, 'employees');
    const count = employeeCount();
    expect(count).toEqual({ matched: '3000', granted: '1500', already: '600', review: '900' });
    expect(Number(count.granted) + Number(count.already) + Number(count.review)).toBe(Number(count.matched));
  });

  it('the matched employees are all reachable by page, in name order, and by search', async () => {
    const { user } = await mount();
    await openStep(user, 'employees');
    const matched = () => screen.getByTestId('generate-matched');
    expect(within(matched()).getByText('Matched employees (3000)')).toBeTruthy();
    const names = (list: HTMLElement) => [...list.querySelectorAll('ul[tabindex="0"] li > span:first-child')].map((el) => el.textContent!);
    expect(names(matched())).toHaveLength(25);
    expect(walk(matched, names)).toEqual(everybody.map((e) => e.name));
    await search(matched(), 'fp2999');
    expect(names(matched())).toEqual(['Fictional Person 2999']);
    expect(matched().textContent).toContain('FP-2999 · Technician');
  }, 120_000);

  it('the lists hold no field: nothing in them is posted', async () => {
    await mount();
    for (const [key, list] of [['employees', 'generate-matched'], ['validate', 'generate-results']] as const) {
      const held = section(key).querySelector(`[data-testid="${list}"]`)!;
      expect(held.querySelectorAll('input').length, list).toBeGreaterThan(0);
      expect(held.querySelectorAll('[name]').length, list).toBe(0);
    }
  });
});
