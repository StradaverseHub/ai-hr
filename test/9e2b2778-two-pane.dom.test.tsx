/**
 * 9e2b2778 (revision 2), ae9af453: GENERATE ENTITLEMENT, PICK EMPLOYEES ONE BY ONE, rendered and driven.
 *
 * UPDATED FOR ae9af453. The two panes of step 2 are the shared employee picker now: the SERVER answers its search and reads a
 * pasted list, so no employee list is in the page (its own rules are in test/employee-picker.dom.test.tsx). What is pinned
 * here is what Generate Entitlement does with it: the same `employmentIds` and `employmentIdsRaw` post for the same choice, and the
 * same merged list is selected.
 *
 * UPDATED FOR 470dbc9d. The results by employee of the preview step went with it: who failed and why is in the result of the run
 * (test/470dbc9d-generate-result.dom.test.tsx). The server is asked only for pasted Employee IDs that somebody has.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import {
  DANIEL, IRWIN, NADIA, PICKER, generateButton, hidden, mountGenerate, openStep, pasteBox, pickMethod, section, selectedCount, settled, stubServer,
  type StubServer,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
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
    expect(selectedCount()).toBe('0');
  });

  it('a pasted list is selected with the picks, picked first; a reference nobody matches is named and not asked for', async () => {
    const { user } = await openPick();
    await user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008, ghost-ref');
    await selected().findByText(PICKER.pasted);
    expect(selectedRows()).toEqual(['Nadia Rahim', 'Irwin Tan']);
    expect(selected().queryByRole('button', { name: 'Remove Irwin Tan' }), 'a pasted employee is removed in the box').toBeNull();
    expect(screen.getByText(PICKER.pasteUnmatched.replace('{list}', 'ghost-ref'))).toBeTruthy();
    await settled();
    expect(server.last().employmentIds).toEqual([NADIA, IRWIN]);
    expect(selectedCount()).toBe('2');
  });

  it('ae9af453: a reference nobody has stops the run, as the server does, and step 3 says what to correct, not to try again', async () => {
    const { user } = await openPick();
    await user.click(pasteBox());
    await user.paste('EMP-0008, ghost-ref');
    const said = '1 pasted Employee ID is not recognised. Correct or remove it in step 2 to go on.';
    await waitFor(() => expect(selectedCount()).toBe('1'));
    await openStep(user, 'process');
    expect(within(section('process')).getByText(said)).toBeTruthy();
    expect(within(section('process')).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(generateButton()!.disabled).toBe(true);

    await openStep(user, 'employees');
    await user.clear(pasteBox());
    await user.click(pasteBox());
    await user.paste('EMP-0008');
    await openStep(user, 'process');
    await waitFor(() => expect(generateButton()!.disabled).toBe(false), { timeout: 5000 });
    expect(screen.queryByText(said)).toBeNull();
    expect(server.last().employmentIds).toEqual([IRWIN]);
  });

  it('while a pasted list is being read nobody is asked for and nothing can be started', async () => {
    const { user } = await openPick();
    server.readPasted.mockImplementationOnce(() => new Promise(() => {}));
    const before = server.select.mock.calls.length;
    await user.type(pasteBox(), 'E');
    await new Promise((r) => setTimeout(r, 900));
    expect(server.select.mock.calls.length, 'the people in the box are not known yet').toBe(before);
    await openStep(user, 'process');
    expect(generateButton()!.disabled).toBe(true);
  });
});
