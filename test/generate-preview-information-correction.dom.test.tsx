/**
 * Generate Entitlement — the screen side of an employee whose records had an information-only correction dated after
 * 1 January. The preview names them (reason 'information_correction_review') instead of failing; the screen must:
 *   · list the rest of the selection in step 2 (never "We could not work out who this covers");
 *   · say in step 3 who needs review and why, and give the reason on their line;
 *   · keep the run off in step 4 with the same sentence, because the run would refuse the whole selection. Since ae9af453 the
 *     button has one place on that step whatever it can do, so it is switched off there rather than left out.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import {
  L, answerOf, employeeCount, form, generateButton, line, mountGenerate, openStep, person, settled, stubServer, type StubServer,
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
      notIncluded: { reason: 'information_correction_review', hiredOn: '2020-01-01', terminatedOn: null },
    }),
  ],
  { lines: [line({ employmentId: ALICE, employeeName: 'Alice Clean' })] },
);

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  server = stubServer(answer);
});

const notice =
  '1 employee needs review before 2026 entitlement can be generated: Bob Corrected (EMP-0002). Their records were corrected with an effective date after 1 January 2026.';

describe('Generate Entitlement · an employee needing review after an information-only correction', () => {
  it('step 2 lists the selection instead of the generic failure sentence', async () => {
    const { user } = mountGenerate(server);
    await openStep(user, 'employees');
    await settled();
    expect(employeeCount()).toEqual({ matched: '2', granted: '1', already: '0', review: '1' });
    expect(within(screen.getByTestId('generate-matched')).getAllByRole('listitem').map((li) => li.querySelector('span')?.textContent)).toEqual([
      'Alice Clean', 'Bob Corrected',
    ]);
    expect(form().textContent).not.toContain(L.generateMatchedUnknown);
  });

  it('step 3 names who needs review and why; step 4 keeps the run off with the same sentence', async () => {
    const { user } = mountGenerate(server);
    await settled();
    await openStep(user, 'validate');
    expect(screen.getByTestId('generate-needs-review').textContent).toContain(notice);
    const bob = screen.getByTestId('generate-results').querySelector<HTMLElement>(`tr[data-employee="${BOB}"]`)!;
    expect(bob.dataset.status).toBe('not_included');
    expect(bob.textContent).toContain(L.generateNotIncluded_information_correction_review.replaceAll('{year}', '2026'));

    await openStep(user, 'process');
    expect(screen.getByTestId('generate-process-needs-review').textContent).toContain(notice);
    expect(generateButton()!.disabled).toBe(true);
    await user.click(generateButton()!);
    await waitFor(() => expect(server.action).not.toHaveBeenCalled());
  });
});
