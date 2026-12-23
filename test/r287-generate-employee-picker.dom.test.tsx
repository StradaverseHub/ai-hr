/**
 * r287 (ff1c935f) — "FIX THE PICK INDIVIDUALLY EMPLOYEE SELECTION", RENDERED AND DRIVEN.
 *
 * The reporter picked "Pick individually", typed a name, and the screen sat on "Working it out…" with no result: the typed text
 * reached `employment.id IN (…)`, a uuid column, the statement was REJECTED, and the failure was drawn as still pending. The
 * screen has a picker since r287, and since ae9af453 it is the shared one (components/employee-picker.tsx): the SERVER searches
 * and reads a pasted list, so no name ever reaches that column.
 *
 * What the picker itself does (its pages, its late answers, what it posts) is in test/employee-picker.dom.test.tsx, and the rule
 * that turns a pasted list into employees in test/employee-pick.test.ts and test/r287-employment-selection.test.ts. Pinned here:
 * the three endings a search can have on THIS screen, that nobody chosen stops HR from going on, and that both ways in give the
 * rehearsal ONE list. A rehearsal that fails says so: test/30c294cc-generate-live-count.dom.test.tsx.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import {
  DANIEL, IRWIN, L, NADIA, PICKER, answerOf, hidden, mountGenerate, nextButton, openStep, pasteBox, person, pickMethod, settled, stubServer,
  type StubServer,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer((question) => answerOf(question.employmentIds.map((id, i) => person(i, 'granted', { employmentId: id }))));
});

async function openPick() {
  const view = mountGenerate(server);
  await openStep(view.user, 'employees');
  await pickMethod(view.user, 'individual');
  await screen.findByRole('checkbox', { name: /Irwin Tan/ });
  return view;
}
const choosing = () => within(screen.getByRole('region', { name: PICKER.chooseTitle }));
const searchBox = () => choosing().getByRole<HTMLInputElement>('searchbox');
const offered = () => choosing().queryAllByRole('checkbox').map((box) => box.closest('label')!.querySelector('span > span')?.textContent);

describe('r287 §A · how a search can end', () => {
  it('1. with matches: exactly the matching employees, by name or by Employee ID however it is written', async () => {
    const { user } = await openPick();
    expect(offered()).toEqual(['Daniel Tan', 'Irwin Tan', 'Nadia Rahim']);
    await user.type(searchBox(), 'Irwin');
    await waitFor(() => expect(offered()).toEqual(['Irwin Tan']));
    await user.clear(searchBox());
    await waitFor(() => expect(offered()).toHaveLength(3));
    await user.type(searchBox(), 'emp0008');
    await waitFor(() => expect(offered()).toEqual(['Irwin Tan']));
  });

  it('2. with none: it says so, and names what was searched', async () => {
    const { user } = await openPick();
    await user.type(searchBox(), 'Zoltan');
    expect(await choosing().findByText('No employee matches “Zoltan”.')).toBeTruthy();
    expect(offered()).toEqual([]);
  });

  it('3. nobody chosen: Next is off and the reason is beside it; one pick, or one pasted Employee ID, turns it on', async () => {
    const { user } = await openPick();
    const foot = within(screen.getByTestId('generate-footer'));
    expect(nextButton()!.disabled).toBe(true);
    expect(foot.getByText(L.generateEmployeeNonePicked)).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    expect(nextButton()!.disabled).toBe(false);
    expect(foot.queryByText(L.generateEmployeeNonePicked)).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    expect(nextButton()!.disabled).toBe(true);
    await user.type(pasteBox(), IRWIN);
    await waitFor(() => expect(nextButton()!.disabled).toBe(false), { timeout: 5000 });
  });

  it('BY CRITERIA is NOT stopped: no filter means everyone, and the warning covers it', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    expect(nextButton()!.disabled).toBe(false);
    expect(screen.getByText(L.generateEveryoneWarning)).toBeTruthy();
  });
});

describe('r287 §B · pick, keep typing, remove, without leaving the screen', () => {
  it('the search stays after a pick, so a second person needs no reopening', async () => {
    const { user } = await openPick();
    await user.type(searchBox(), 'Tan');
    await waitFor(() => expect(offered()).toEqual(['Daniel Tan', 'Irwin Tan']));
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    expect(searchBox().value).toBe('Tan');
    expect(offered()).toEqual(['Daniel Tan', 'Irwin Tan']);
    await user.click(screen.getByRole('checkbox', { name: /Daniel Tan/ }));
    expect(hidden('employmentIds')).toEqual([IRWIN, DANIEL]);
  });

  it('THE SAME PERSON CANNOT BE ADDED TWICE, by either way in or by both at once', async () => {
    const { user } = await openPick();
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    expect(hidden('employmentIds')).toEqual([]);
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    expect(hidden('employmentIds')).toEqual([IRWIN]);
    await user.type(pasteBox(), `${IRWIN}, ${NADIA}`);
    await settled();
    expect(server.last().employmentIds).toEqual([IRWIN, NADIA]);
  });
});

describe('r287 §C · two ways in, ONE list out', () => {
  it('picking two people and pasting the same two rehearse an IDENTICAL list', async () => {
    const picked = await openPick();
    await picked.user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    await picked.user.click(screen.getByRole('checkbox', { name: /Nadia Rahim/ }));
    await settled();
    const fromPicker = server.last().employmentIds;
    expect(fromPicker).toEqual([IRWIN, NADIA]);
    picked.unmount();

    const { user } = await openPick();
    await user.type(pasteBox(), `${IRWIN},  ${NADIA}`);
    await settled();
    expect(server.last().employmentIds).toEqual(fromPicker);
  });

  it('CRITERIA mode sends no employment ids at all: the two methods are alternatives', async () => {
    const { user } = await openPick();
    await user.click(screen.getByRole('checkbox', { name: /Irwin Tan/ }));
    await pickMethod(user, 'criteria');
    await settled();
    expect(server.last()).toMatchObject({ targetMode: 'criteria', employmentIds: [] });
  });
});
