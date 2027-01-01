/**
 * 9e2b2778, ae9af453 — Generate Entitlement: WHAT THE FORM POSTS does not change when the screen does.
 *
 * `openLeaveYearAction` is the one route from a browser to the grant sweep and it reads the posted fields by name
 * (app/admin/actions.ts: `year`, `leaveTypeIds`, `targetMode`, the criteria fields, `employmentIds`, `employmentIdsRaw`).
 * So this file fills the steps the way an administrator would, submits, and compares the FormData the action receives,
 * entry by entry and in order, with a list WRITTEN OUT BY HAND. The expected lists are not derived from the component: a new
 * field, a renamed field or a dropped field fails here.
 *
 * THE LISTS ARE THE ONES OF 18 DECEMBER 2026, written against the five-step screen and unchanged since: ae9af453 rebuilt the
 * page and changed only how this file walks it (a step is opened before its fields are used, and the employees come from the
 * server). The two lists after it, new with ae9af453, say what posts after a change of selection method. 470dbc9d adds the third
 * method, "All employees in the entitlement tables", which the page opens with: it posts its name and nobody.
 *
 * Fictional data only.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import {
  G, NADIA, box, choose, generateButton, mountGenerate, openStep, pasteBox, pickMethod, posted, settled, stubServer,
  type StubServer, type User,
} from './helpers/generate-form';

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer();
});

/** Walk to Process, press its button, and return what the action got. */
async function generate(user: User): Promise<[string, string][]> {
  await settled();
  await openStep(user, 'process');
  await user.click(generateButton()!);
  await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
  return posted(server.action.mock.calls[0][0]);
}

describe('9e2b2778 · the posted form is the same fields, values and order as before', () => {
  it('BY CRITERIA: year, two leave types, a department and a hire date post exactly these entries', async () => {
    const { user } = mountGenerate(server);
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await choose(user, G.types.label, 'Annual Leave', 'Sick Leave');
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await choose(user, 'Department', 'Finance');
    fireEvent.change(box('hiredFrom'), { target: { value: '2020-01-01' } });

    expect(await generate(user)).toEqual([
      ['year', '2025'],
      ['leaveTypeIds', 'lt-annual'],
      ['leaveTypeIds', 'lt-sick'],
      ['targetMode', 'criteria'],
      ['targetModeRadio', 'on'],
      ['departmentIds', 'd1'],
      ['hiredFrom', '2020-01-01'],
      ['minYearsOfService', ''],
    ]);
  });

  it('PICK INDIVIDUALLY: one picked employee and one pasted Employee ID post exactly these entries', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
    await user.type(pasteBox(), 'EMP-0008');

    // No leave type picked and the default year: the unscoped run the old bare Generate button made.
    expect(await generate(user)).toEqual([
      ['year', '2026'],
      ['targetMode', 'individual'],
      ['targetModeRadio', 'on'],
      ['employmentIds', NADIA],
      ['employmentIdsRaw', 'EMP-0008'],
    ]);
  });
});

describe('ae9af453 · the selection method that is not chosen is kept, and posts nothing', () => {
  /** Two departments, then one employee picked individually. */
  async function fillBoth(user: User) {
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await choose(user, 'Department', 'Finance', 'Warehouse');
    await pickMethod(user, 'individual');
    await user.click(await screen.findByRole('checkbox', { name: /Nadia Rahim/ }));
  }

  it('Pick individually after filters: no filter posts', async () => {
    const { user } = mountGenerate(server);
    await fillBoth(user);
    expect(await generate(user)).toEqual([
      ['year', '2026'],
      ['targetMode', 'individual'],
      ['targetModeRadio', 'on'],
      ['employmentIds', NADIA],
      ['employmentIdsRaw', ''],
    ]);
  });

  it('and back to By criteria: every filter posts, and nobody picked', async () => {
    const { user } = mountGenerate(server);
    await fillBoth(user);
    await pickMethod(user, 'criteria');
    expect(await generate(user)).toEqual([
      ['year', '2026'],
      ['targetMode', 'criteria'],
      ['targetModeRadio', 'on'],
      ['departmentIds', 'd1'],
      ['departmentIds', 'd2'],
      ['hiredFrom', ''],
      ['minYearsOfService', ''],
    ]);
  });

  it('470dbc9d: ALL EMPLOYEES IN THE TABLES posts neither a filter nor an employee, also after both were used', async () => {
    const { user } = mountGenerate(server);
    await fillBoth(user);
    await pickMethod(user, 'tables');
    expect(await generate(user)).toEqual([
      ['year', '2026'],
      ['targetMode', 'tables'],
      ['targetModeRadio', 'on'],
    ]);
  });
});
