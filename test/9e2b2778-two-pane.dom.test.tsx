/**
 * 9e2b2778 (revision 2), ae9af453 — GENERATE ENTITLEMENT, PICK INDIVIDUALLY AND RESULTS BY EMPLOYEE, rendered and driven.
 *
 * UPDATED FOR ae9af453. The two panes of step 2 are the shared employee picker now: the SERVER answers its search and reads a
 * pasted list, so no employee list is in the page (its own rules are in test/employee-picker.dom.test.tsx). What is pinned
 * here is what Generate Entitlement does with it: the same `employmentIds` and `employmentIdsRaw` post for the same choice,
 * and the same merged list is rehearsed. Step 3 shows four cards and one line for each employee; step 4 says how many will not
 * be granted.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import type { LeaveGenerationResult } from '../core/leave-generation';
import {
  DANIEL, IRWIN, L, NADIA, PICKER, answerOf, figures, generateButton, hidden, line, mountGenerate, openStep, pasteBox, person, pickMethod, section,
  settled, stubServer, type StubServer,
} from './helpers/generate-form';

/** Irwin granted (and not eligible for Maternity), Daniel no band, Nadia not included. */
const everyone: LeaveGenerationResult = answerOf(
  [
    person(1, 'granted', { employmentId: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008' }),
    person(2, 'not_granted', { employmentId: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005' }),
    person(3, 'not_included', { employmentId: NADIA, name: 'Nadia Rahim', employeeCode: null }),
  ],
  {
    lines: [
      line({ employmentId: IRWIN, employeeName: 'Irwin Tan' }),
      line({ employmentId: IRWIN, employeeName: 'Irwin Tan', leaveTypeId: 'lt-mat', leaveTypeName: 'Maternity Leave', outcome: 'not_eligible', days: 0 }),
      line({ employmentId: DANIEL, employeeName: 'Daniel Tan', outcome: 'no_entitlement', days: 0, noEntitlementDetail: 'no_band' }),
    ],
  },
);

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer(everyone);
});

async function openPick() {
  const view = mountGenerate(server);
  await openStep(view.user, 'employees');
  await pickMethod(view.user, 'individual');
  await screen.findByRole('checkbox', { name: /Irwin Tan/ });
  return view;
}
const selected = () => within(screen.getByRole('region', { name: PICKER.selectedTitle }));
const selectedRows = () => selected().getAllByRole('listitem').map((li) => li.querySelector('span > span')?.textContent);

describe('9e2b2778 r2 · step 2, Pick individually', () => {
  it('who is chosen is always listed, with a count, and removing one there unticks it in the search list', async () => {
    const { user } = await openPick();
    expect(selected().getByText(PICKER.nobodySelected)).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    await user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    expect(screen.getByTestId('employee-picker-count').textContent).toBe('2 employees');
    expect(selectedRows()).toEqual(['Irwin Tan', 'Nadia Rahim']);
    expect(hidden('employmentIds')).toEqual([IRWIN, NADIA]);

    await user.click(selected().getByRole('button', { name: 'Remove Irwin Tan' }));
    expect(selectedRows()).toEqual(['Nadia Rahim']);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Irwin Tan/ }).checked).toBe(false);
    expect(hidden('employmentIds')).toEqual([NADIA]);
    await settled();
    expect(server.last().employmentIds).toEqual([NADIA]);
  });

  it('Select all matching takes what the search found; Clear All empties the picks and the paste box', async () => {
    const { user } = await openPick();
    await user.type(screen.getByRole('searchbox', { name: PICKER.search }), 'Tan');
    await waitFor(() => expect(screen.getAllByRole('checkbox')).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: PICKER.addAll }));
    await waitFor(() => expect(hidden('employmentIds')).toEqual([DANIEL, IRWIN]));
    await user.type(pasteBox(), 'ghost-ref');
    await user.click(selected().getByRole('button', { name: PICKER.clear }));
    expect(hidden('employmentIds')).toEqual([]);
    expect(pasteBox().value).toBe('');
    await settled();
    expect(server.last().employmentIds).toEqual([]);
  });

  it('a pasted list is rehearsed with the picks, picked first; a reference nobody matches is named and stays in', async () => {
    const { user } = await openPick();
    await user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008, ghost-ref');
    await selected().findByText(PICKER.pasted);
    expect(selectedRows()).toEqual(['Nadia Rahim', 'Irwin Tan']);
    expect(selected().queryByRole('button', { name: 'Remove Irwin Tan' }), 'a pasted employee is removed in the box').toBeNull();
    expect(screen.getByText(PICKER.pasteUnmatched.replace('{list}', 'ghost-ref'))).toBeTruthy();
    await settled();
    expect(server.last().employmentIds).toEqual([NADIA, IRWIN, 'ghost-ref']);
  });

  it('ae9af453: a reference nobody has stops the run, as the engine does, and the screen says what to correct, not to try again', async () => {
    const { user } = await openPick();
    await settled();
    server.preview.mockRejectedValueOnce(new Error('invalid input syntax for type uuid: "ghost-ref"'));
    await user.click(pasteBox());
    await user.paste('EMP-0008, ghost-ref');
    const said = '1 pasted Employee ID is not recognised. Correct or remove it in step 2 to go on.';
    const count = () => within(screen.getByTestId('generate-employee-count'));
    expect(await count().findByText(said)).toBeTruthy();
    expect(count().queryByRole('button', { name: 'Try again' })).toBeNull();
    for (const key of ['validate', 'process'] as const) {
      await openStep(user, key);
      expect(within(section(key)).getByText(said), key).toBeTruthy();
    }
    expect(generateButton()!.disabled).toBe(true);

    await openStep(user, 'employees');
    await user.clear(pasteBox());
    await user.click(pasteBox());
    await user.paste('EMP-0008');
    await waitFor(() => expect(server.last().employmentIds).toEqual([IRWIN]));
    await settled();
    expect(screen.queryByText(said)).toBeNull();
  });

  it('while a pasted list is being read nothing is rehearsed and nothing can be started', async () => {
    const { user } = await openPick();
    await settled();
    server.readPasted.mockImplementationOnce(() => new Promise(() => {}));
    const before = server.preview.mock.calls.length;
    await user.type(pasteBox(), 'E');
    await new Promise((r) => setTimeout(r, 900));
    expect(server.preview.mock.calls.length, 'the people in the box are not known yet').toBe(before);
    expect(screen.getByTestId('generate-form').getAttribute('aria-busy')).toBe('true');
  });
});

describe('9e2b2778 r2 · step 3 results by employee, step 4 the not-granted line', () => {
  const rows = () => [...screen.getByTestId('generate-results').querySelectorAll<HTMLElement>('tr[data-employee]')];
  const card = (key: string) => screen.getByTestId('generate-cards').querySelector<HTMLButtonElement>(`button[data-filter="${key}"]`)!;

  it('the cards add up and filter; not granted and not included come first; each reason names the type, says why and links the fix', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'validate');
    expect(figures(screen.getByTestId('generate-cards'))).toEqual({ all: '3', granted: '1', not_granted: '1', not_included: '1' });
    expect(card('all').getAttribute('aria-pressed')).toBe('true');

    expect(rows().map((r) => r.dataset.status)).toEqual(['not_granted', 'not_included', 'granted']);
    const [daniel, nadia, irwin] = rows();
    expect(daniel.textContent).toContain(`Annual Leave: ${L.generateReason_no_band}`);
    expect(within(daniel).getByRole('link', { name: L.generateResultFix }).getAttribute('href')).toBe('/admin/leave-config/entitlement-tables');
    // Not included: the date in the house format and the year.
    expect(nadia.textContent).toContain(L.generateNotIncluded_joined_after_year.replace('{date}', '01-Feb-2027').replace('{year}', '2026'));
    expect(within(nadia).queryByRole('button'), 'nothing was calculated for them').toBeNull();
    // Granted 12 days, with the reason of the type that did not pass.
    expect(irwin.textContent).toContain('12.00');
    expect(irwin.textContent).toContain(`Maternity Leave: ${L.generateOutcome_not_eligible}`);

    await user.click(card('not_included'));
    expect(rows().map((r) => r.dataset.status)).toEqual(['not_included']);
    expect(card('not_included').getAttribute('aria-pressed')).toBe('true');
    expect(card('all').getAttribute('aria-pressed')).toBe('false');
    await user.click(card('granted'));
    expect(rows().map((r) => r.dataset.status)).toEqual(['granted']);

    await openStep(user, 'process');
    expect(screen.getByTestId('generate-process-not-granted').textContent).toContain('2 employees will not be granted');
  });

  it('when everybody is granted, step 3 says so and step 4 adds no warning', async () => {
    server.answerWith(answerOf([person(1, 'granted')], { lines: [line()] }));
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'validate');
    expect(within(section('validate')).getByText(L.generateIssuesNone)).toBeTruthy();
    await openStep(user, 'process');
    expect(screen.queryByTestId('generate-process-not-granted')).toBeNull();
  });
});
