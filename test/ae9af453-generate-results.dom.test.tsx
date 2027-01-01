/**
 * ae9af453, fed8129b, 470dbc9d: THREE THOUSAND EMPLOYEES IN STEP 2. The browser holds the number and one page of 25; the server is
 * asked for every other page. So this proves that nobody is out of reach: walking the pages meets every employee once, in name order,
 * and the search finds one by name or by Employee ID however it is written.
 *
 * REWRITTEN FOR 470dbc9d revision 2: the lists of the preview step went with it. What a run came to for each employee is read from the
 * run (test/fed8129b-generate-result.dom.test.tsx, test/470dbc9d-generate-result.dom.test.tsx); the server's own pages are in
 * test/470dbc9d-tables-run-db.test.ts. Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { L, choices, messages, mountGenerate, openStep, selectedBlock, selectedCount, selectedRows, settled, staff, stubServer } from './helpers/generate-form';

const PAGES = messages.pagination;
const MANY = 3000;
const everybody = staff(MANY);

beforeEach(() => window.localStorage.clear());

async function mount() {
  const server = stubServer({ all: everybody, outside: { employees: 0, leaveType: null } });
  const view = mountGenerate(server);
  await openStep(view.user, 'employees');
  await settled();
  return { ...view, server };
}
const ids = () => selectedRows().map((tr) => tr.dataset.employee!);
const range = () => [...selectedBlock().querySelectorAll('p[role="status"]')].at(-1)!.textContent!;
const next = () => within(selectedBlock()).getByRole<HTMLButtonElement>('button', { name: PAGES.nextPage });
const search = (value: string) => act(() => void fireEvent.change(within(selectedBlock()).getByRole('searchbox'), { target: { value } }));

describe('step 2 with 3,000 employees', () => {
  it('25 to a page in name order, and the pages reach every one of them once', async () => {
    const { server } = await mount();
    expect(range()).toBe('1 to 25 of 3,000');
    const met = ids();
    expect(met).toHaveLength(25);
    for (let page = 1; !next().disabled; page += 1) {
      expect(page, 'the list never ends').toBeLessThan(MANY);
      const before = range();
      fireEvent.click(next());
      await waitFor(() => expect(range()).not.toBe(before), { interval: 5 });
      met.push(...ids());
    }
    expect(range()).toBe('2,976 to 3,000 of 3,000');
    expect(met).toEqual(everybody.map((e) => e.employmentId));
    expect(server.select, 'one question for each page').toHaveBeenCalledTimes(MANY / 25);
  }, 120_000);

  it('the search finds one of them by name, or by Employee ID however it is written; the number stays', async () => {
    await mount();
    for (const typed of ['FP-2987', 'fp2987', 'person 2987']) {
      search(typed);
      await waitFor(() => expect(ids(), typed).toEqual(['e-2987']));
      expect(range()).toBe('1 to 1 of 1');
      expect(selectedCount()).toBe('3,000');
      search('');
      await waitFor(() => expect(range()).toMatch(/of 3,000$/));
    }
    search('nobody of that name');
    await waitFor(() => expect(ids()).toEqual([]));
    expect(within(selectedBlock()).getByText('No employee matches “nobody of that name”.')).toBeTruthy();
  }, 30_000);

  it('step 3 has the same number, and asks for nothing more', async () => {
    const { user, server } = await mount();
    const before = server.select.mock.calls.length;
    await openStep(user, 'process');
    expect(choices().employees).toMatch(/^3,000 employees /);
    expect(choices().employees).not.toContain(L.adjustmentsMatchedPending);
    await new Promise((r) => setTimeout(r, 350));
    expect(server.select.mock.calls.length).toBe(before);
  });
});
