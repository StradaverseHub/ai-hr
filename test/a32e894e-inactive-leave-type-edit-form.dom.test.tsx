/**
 * Board a32e894e revision 4, plan point 12 — the Edit form of a waiting application whose leave type HR has made
 * inactive, rendered: it opens on the application's own type, and saving it untouched posts that type.
 *
 * The second case is why the page hands the form that type at all: a select whose value is not among its options shows,
 * and posts, the first one. test/a32e894e-inactive-leave-type-refused.test.ts §4 checks the options the page hands over.
 * Fictional data only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import { EditLeaveDialog, type EditLeaveTypeOption } from '../components/leave/edit-leave-dialog';

const ACTIVE = { id: '11111111-1111-4111-8111-111111111111', label: 'Aaa Fictional Active', durations: null };
const OWN = { id: '22222222-2222-4222-8222-222222222222', label: 'Fictional Own', durations: null };

afterEach(cleanup);

/** Open the form and touch nothing: the type it shows, and the type saving would post. */
async function untouched(types: EditLeaveTypeOption[]) {
  render(
    <NextIntlClientProvider locale="en" messages={en} onError={(e) => { throw e; }}>
      <EditLeaveDialog
        leaveRequestId="33333333-3333-4333-8333-333333333333"
        types={types}
        current={{ leaveTypeId: OWN.id, durationType: 'full_day', startDate: '2027-01-13', endDate: '2027-01-13', reason: 'Fictional reason' }}
        submitAction={() => {}}
        returnContext=""
      />
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: en.leave.editButton }));
  const form = screen.getByRole('dialog').querySelector('form')!;
  const select = form.querySelector<HTMLSelectElement>('select[name="leaveTypeId"]')!;
  return { shown: select.selectedOptions[0].textContent, posted: new FormData(form).get('leaveTypeId') };
}

describe('the Edit form of an application of an inactive leave type', () => {
  it('opens on the application’s own type, and saving it untouched keeps that type', async () => {
    expect(await untouched([ACTIVE, OWN])).toEqual({ shown: OWN.label, posted: OWN.id });
  });

  it('without that type among its options it would show and post the first one', async () => {
    expect(await untouched([ACTIVE])).toEqual({ shown: ACTIVE.label, posted: ACTIVE.id });
  });
});
