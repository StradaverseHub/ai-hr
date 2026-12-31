/**
 * ae9af453, fed8129b: THREE THOUSAND EMPLOYEES IN STEPS 2 TO 4. The browser holds the counts and one page of 25; the server is
 * asked for every other page. So this proves that nobody is out of reach: walking the pages meets every employee once, in both
 * lists; the search finds one by name or by Employee ID however it is written; each button shows exactly the employees it counts;
 * and every figure is the service's own.
 *
 * What one line and its fourteen columns say is in test/a4c7243d-generate-columns.dom.test.tsx; the server's own pages are in
 * test/fed8129b-generation-db.test.ts. Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { LeaveGenerationEmployee } from '../core/leave-generation';
import type { GenerationPersonStatus } from '../lib/leave-generation-status';
import {
  G, answerOf, employeeCount, inReview, line, messages, mountGenerate, openStep, peopleList, person, section, settled, statusFigures, statusFilter,
  stubServer, type User,
} from './helpers/generate-form';

const PAGE = messages.components.pagedSearch;
const MANY = 3000;
/** Of every ten: five to generate, two already granted, two not eligible, one to review. */
const STATUS: LeaveGenerationEmployee['status'][] = [
  'granted', 'granted', 'granted', 'granted', 'granted', 'already_granted', 'already_granted', 'not_granted', 'not_granted', 'not_included',
];
const everybody = Array.from({ length: MANY }, (_, i) =>
  person(i, STATUS[i % 10], {
    name: `Fictional Person ${String(i).padStart(4, '0')}`,
    employeeCode: `FP-${String(i).padStart(4, '0')}`,
    ...(i % 10 === 9 ? { notIncluded: inReview } : {}),
  }));
const answer = answerOf(everybody, {
  lines: everybody
    .filter((e) => e.status === 'not_granted')
    .map((e) => line({ employmentId: e.employmentId, employeeName: e.name, outcome: 'not_eligible', days: 0 })),
});
const idsWith = (status: GenerationPersonStatus) => everybody.filter((e) => e.person === status).map((e) => e.employmentId);

beforeEach(() => window.localStorage.clear());

const mount = async () => {
  const server = stubServer(answer);
  const view = mountGenerate(server);
  await settled();
  return { ...view, server };
};
const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('tr[data-employee]')].map((row) => row.dataset.employee!);
const rangeOf = (list: HTMLElement) => list.querySelector('p[role="status"]')!.textContent!;
const nextOf = (list: HTMLElement) => within(list).getByRole<HTMLButtonElement>('button', { name: PAGE.next });
const range = (list: () => HTMLElement, text: string | RegExp) => waitFor(() => expect(rangeOf(list())).toMatch(text));

/** Presses Next to the end, and returns everything the pages held. */
async function walk(list: () => HTMLElement, read: (list: HTMLElement) => string[]): Promise<string[]> {
  await range(list, /^1 to /);
  const met = read(list());
  for (let page = 1; !nextOf(list()).disabled; page++) {
    expect(page, 'the list never ends').toBeLessThan(MANY);
    const before = rangeOf(list());
    fireEvent.click(nextOf(list()));
    await waitFor(() => expect(rangeOf(list())).not.toBe(before), { interval: 5 });
    met.push(...read(list()));
  }
  return met;
}
const search = (list: HTMLElement, value: string) => act(() => void fireEvent.change(within(list).getByRole('searchbox'), { target: { value } }));
const openResults = async (user: User) => {
  await openStep(user, 'validate');
  await range(peopleList, /^1 to 25 of 3,000$/);
};

describe('step 3 with 3,000 employees', () => {
  it('its figures are the service’s own counts, add up, and stay whatever is shown', async () => {
    const { user } = await mount();
    await openResults(user);
    const all = { ready: '1,500', granted: '600', not_eligible: '600', needs_review: '300', total: '3,000' };
    expect(statusFigures()).toEqual(all);
    expect(answer.people).toEqual({ total: 3000, ready: 1500, granted: 600, notEligible: 600, needsReview: 300 });
    await user.click(statusFilter('needs_review'));
    await range(peopleList, /^1 to 25 of 300$/);
    expect(statusFigures()).toEqual(all);
    await search(peopleList(), 'nobody of that name');
    await range(peopleList, PAGE.none);
    expect(statusFigures()).toEqual(all);
    expect(statusFilter('granted').textContent).toBe('Already Granted 600');
  }, 30_000);

  it('25 to a page in name order, one line for each employee, and the pages reach every one of them once', async () => {
    const { user, server } = await mount();
    await openResults(user);
    expect(rowsOf(peopleList())).toHaveLength(25);
    expect(server.previewPage, 'the first page came with the figures').not.toHaveBeenCalled();
    const met = await walk(peopleList, rowsOf);
    expect(rangeOf(peopleList())).toBe('2,976 to 3,000 of 3,000');
    expect(met).toEqual(everybody.map((e) => e.employmentId));
    expect(server.previewPage).toHaveBeenCalledTimes(MANY / 25 - 1);
    expect(server.preview, 'and the whole check was made once').toHaveBeenCalledTimes(1);
  }, 120_000);

  it('the search finds one of them by name, or by Employee ID however it is written', async () => {
    const { user } = await mount();
    await openResults(user);
    for (const typed of ['FP-2987', 'fp2987', 'person 2987']) {
      await search(peopleList(), typed);
      await waitFor(() => expect(rowsOf(peopleList()), typed).toEqual(['e-2987']));
      expect(rangeOf(peopleList())).toBe('1 to 1 of 1');
      await search(peopleList(), '');
      await range(peopleList, /of 3,000$/);
    }
    await search(peopleList(), 'nobody of that name');
    await waitFor(() => expect(rowsOf(peopleList())).toEqual([]));
    expect(within(peopleList()).getByText('No employee matches “nobody of that name”.')).toBeTruthy();
  }, 30_000);

  it.each(['ready', 'granted', 'not_eligible', 'needs_review'] as const)('the %s button shows exactly the employees it counts, from the first page', async (status) => {
    const { user } = await mount();
    await openResults(user);
    fireEvent.click(nextOf(peopleList()));
    await range(peopleList, /^26 to 50 /);
    await user.click(statusFilter(status));
    const expected = idsWith(status);
    await range(peopleList, new RegExp(`^1 to 25 of ${expected.length.toLocaleString('en')}$`));
    expect(statusFigures()[status]).toBe(expected.length.toLocaleString('en'));
    expect(await walk(peopleList, rowsOf)).toEqual(expected);
  }, 120_000);

  it('a page that no longer agrees with the figures makes the whole check again', async () => {
    const { user, server } = await mount();
    await openResults(user);
    // Somebody was given their leave by another run in the meantime.
    server.answerWith(answerOf(everybody.map((e) => (e.employmentId === 'e-0' ? person(0, 'already_granted', { name: e.name, employeeCode: e.employeeCode }) : e)), { lines: answer.lines }));
    fireEvent.click(nextOf(peopleList()));
    await waitFor(() => expect(server.preview).toHaveBeenCalledTimes(2));
    await settled();
    expect(statusFigures()).toMatchObject({ ready: '1,499', granted: '601', total: '3,000' });
    await range(peopleList, /^1 to 25 of 3,000$/);
  }, 30_000);

  it('“Show them” on the last step opens the ones who need review', async () => {
    const { user } = await mount();
    await openStep(user, 'process');
    const who = await screen.findByTestId('generate-confirm-who');
    expect(who.textContent).toContain('Needs Review300');
    await user.click(within(who).getByRole('button', { name: G.confirm.showThem }));
    await range(peopleList, /^1 to 25 of 300$/);
    expect(await walk(peopleList, rowsOf)).toEqual(idsWith('needs_review'));
  }, 120_000);
});

describe('step 2 with 3,000 employees', () => {
  it('the figures add up, and are the ones step 3 shows', async () => {
    const { user } = await mount();
    await openStep(user, 'employees');
    const count = employeeCount();
    expect(count).toEqual({ matched: '3000', ready: '1500', granted: '600', not_eligible: '600', needs_review: '300' });
    expect(Number(count.ready) + Number(count.granted) + Number(count.not_eligible) + Number(count.needs_review)).toBe(Number(count.matched));
  });

  it('the matched employees are all reachable by page, in name order, and by search', async () => {
    const { user } = await mount();
    await openStep(user, 'employees');
    const matched = () => screen.getByTestId('generate-matched');
    expect(within(matched()).getByText('Matched employees (3000)')).toBeTruthy();
    const names = (list: HTMLElement) => [...list.querySelectorAll('ul[tabindex="0"] li > span:first-child')].map((el) => el.textContent!);
    expect(names(matched())).toHaveLength(25);
    expect(await walk(matched, names)).toEqual(everybody.map((e) => e.name));
    await search(matched(), 'fp2999');
    await waitFor(() => expect(names(matched())).toEqual(['Fictional Person 2999']));
    expect(matched().textContent).toContain('FP-2999 · Technician');
  }, 120_000);

  it('the lists hold no field: nothing in them is posted', async () => {
    await mount();
    for (const [key, list] of [['employees', 'generate-matched'], ['validate', 'generate-people']] as const) {
      const held = section(key).querySelector(`[data-testid="${list}"]`)!;
      expect(held.querySelectorAll('input').length, list).toBeGreaterThan(0);
      expect(held.querySelectorAll('[name]').length, list).toBe(0);
    }
  });
});
