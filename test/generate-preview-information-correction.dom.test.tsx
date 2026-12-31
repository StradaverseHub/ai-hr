/**
 * Generate Entitlement — the screen side of an employee whose records had an information-only correction dated after
 * 1 January. The preview names them (reason 'information_correction_review') instead of failing; the screen must:
 *   · list the rest of the selection in step 2 (never "We could not work out who this covers");
 *   · say in step 3 who needs review and why, on their line, with the way to put it right;
 *   · fed8129b, UPDATED ON PURPOSE: keep the run ON for everybody else, and say in step 4 how many are left out. It was
 *     switched off for the whole selection before.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import {
  G, L, answerOf, beside, employeeCount, form, generateButton, inReview, line, mountGenerate, openStep, peopleList, person, personRows, settled,
  statusFigures, statusFilter, stubServer, type StubServer,
} from './helpers/generate-form';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const answer = answerOf(
  [
    person(1, 'granted', { employmentId: ALICE, name: 'Alice Clean', employeeCode: 'EMP-0001' }),
    person(2, 'not_included', {
      employmentId: BOB,
      name: 'Bob Corrected',
      employeeCode: 'EMP-0002',
      notIncluded: inReview,
    }),
  ],
  { lines: [line({ employmentId: ALICE, employeeName: 'Alice Clean' })] },
);

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer(answer);
});

describe('Generate Entitlement · an employee needing review after an information-only correction', () => {
  it('step 2 lists the selection instead of the generic failure sentence', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await settled();
    expect(employeeCount()).toEqual({ matched: '2', ready: '1', granted: '0', not_eligible: '0', needs_review: '1' });
    expect(within(screen.getByTestId('generate-matched')).getAllByRole('listitem').map((li) => li.querySelector('span')?.textContent)).toEqual([
      'Alice Clean', 'Bob Corrected',
    ]);
    expect(form().textContent).not.toContain(L.generateMatchedUnknown);
  });

  it('step 3 names who needs review and why, and the run goes on without them', async () => {
    server.knowing({ corrected: new Map([[BOB, { on: '2026-03-01', fields: ['gradeId'] }]]) });
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'validate');
    expect(statusFigures()).toEqual({ ready: '1', granted: '0', not_eligible: '0', needs_review: '1', total: '2' });
    await user.click(statusFilter('needs_review'));
    await waitFor(() => expect(personRows().map((r) => r.dataset.employee)).toEqual([BOB]));
    const [bob] = personRows();
    expect(bob.dataset.status).toBe('needs_review');
    expect(bob.textContent).toContain('Job Grade was corrected from 01-Mar-2026. Check the days, then add them in Leave Adjustments.');
    expect(within(bob).getByRole('link', { name: L.generateResultFix }).getAttribute('href')).toBe('/admin/leave-config/adjustments/new');
    expect(beside()).toBe('1 employee will receive entitlement');

    await openStep(user, 'process');
    expect(screen.getByTestId('generate-confirm-who').textContent).toContain('Needs Review1');
    await user.click(within(screen.getByTestId('generate-confirm-who')).getByRole('button', { name: G.confirm.showThem }));
    await waitFor(() => expect(within(peopleList()).getByText('Bob Corrected')).toBeTruthy());
    expect(statusFilter('needs_review').getAttribute('aria-pressed')).toBe('true');

    await openStep(user, 'process');
    expect(generateButton()!.disabled).toBe(false);
    await user.click(generateButton()!);
    await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
  });

  it('when everybody needs review the button is off, and says why beside it', async () => {
    server.answerWith(answerOf([person(2, 'not_included', { employmentId: BOB, name: 'Bob Corrected', notIncluded: inReview })]));
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'process');
    expect(generateButton()!.disabled).toBe(true);
    expect(beside()).toBe(G.people.nobody);
    await user.click(generateButton()!);
    expect(server.action).not.toHaveBeenCalled();
  });
});
