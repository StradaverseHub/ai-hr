/**
 * Correct hire details: what stands in the two places that are always there, whatever HR chooses.
 *   · the later records a choice also changes, or the sentence that there are none;
 *   · Contract End Date and Internship End Date, of which the one the Employment Type has is entered.
 * That no field moves is measured in a real browser: test/hire-details-choices-still.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import en from '../messages/en.json';

vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({ correctHireDetailsAction: vi.fn(async () => {}), saveMovementPageAction: vi.fn(async () => null) }));
vi.mock('../components/derived-organisation-fields', () => ({ useDerivedOrganisation: () => ({ data: { status: 'legacy', managed: false }, loading: false, failed: false, last: null }), DerivedOrganisationFields: () => null }));
import { HireCorrectionForm, type HireCorrectionFormField } from '../app/admin/personnel/[employmentId]/hire-correction-form';

const H = en.people.detail.movement.hireCorrection;
const CONFIRMATION = 'Confirmation 01-Feb-2025', PROMOTION = 'Promotion 01-Mar-2025', TRANSFER = 'Transfer 01-Jun-2025', CHANGE = 'Organisation Assignment Change 01-Sep-2025';
const ON: Record<string, string> = { [CONFIRMATION]: '2025-02-01', [PROMOTION]: '2025-03-01', [TRANSFER]: '2025-06-01', [CHANGE]: '2025-09-01' };
const lines = (labels: string[]) => labels.map((label) => ({ label, on: ON[label] }));
type Props = ComponentProps<typeof HireCorrectionForm>;
afterEach(cleanup);

const field = (name: HireCorrectionFormField['field'], id: string, carriesInto: string[] = [], stoppedBy: string | null = null): HireCorrectionFormField =>
  ({ field: name, label: name, required: false, currentId: `${id}-1`, currentLabel: `${id} one`, originalLabel: null, options: [{ id: `${id}-1`, name: `${id} one` }, { id: `${id}-2`, name: `${id} two` }], carriesInto: lines(carriesInto), stoppedBy, reachesCurrent: !stoppedBy });
const mount = (props: Partial<Props>) => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={en} onError={(error) => { throw error; }}>
      <HireCorrectionForm employmentId="fictional" heading="Hired · 1 January 2025" cancelHref="/history" fields={[]} {...props} />
    </NextIntlClientProvider>,
  );
  return container.querySelector('form')!;
};
const posted = (form: HTMLFormElement, name: string) => new FormData(form).getAll(name);

describe('Correct hire details: the later records of a choice', () => {
  /** What is read in the box: the copy that only keeps its height is not. */
  const says = (form: HTMLFormElement) => {
    const box = form.querySelector<HTMLElement>('[data-later-records]')!, read = box.querySelector('[aria-live]') ?? box;
    return [...read.querySelectorAll('p, li')].map((el) => el.textContent);
  };
  const pick = (label: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });

  it('names every record once with all the fields it takes, and what stops a field', () => {
    const form = mount({ fields: [
      field('departmentId', 'dp', [PROMOTION], TRANSFER), field('positionId', 'ps', [], PROMOTION), field('costCenterId', 'cc', [PROMOTION, TRANSFER, CHANGE]), field('locationId', 'lo'),
    ] });
    expect(says(form), 'before a choice').toEqual([H.laterHint]);
    pick('Department', 'dp-2');
    expect(says(form)).toEqual([H.laterTitle, `${PROMOTION} — Department (it carried the original value forward)`, `${TRANSFER} — not changed (Department was set there)`]);
    const costCentre = within(form).getAllByRole('combobox')[2];
    fireEvent.change(costCentre, { target: { value: 'cc-2' } });
    const all = says(form).join('\n');
    expect(all).toMatch(new RegExp(`${PROMOTION} — Department, Cost Cent\\S+ \\(it carried`));
    for (const record of [PROMOTION, TRANSFER, CHANGE]) expect(all.split(`${record} — `).length - 1, record).toBe(record === TRANSFER ? 2 : 1);
    pick('Department', 'dp-1');
    fireEvent.change(costCentre, { target: { value: 'cc-1' } });
    expect(says(form), 'back to nothing chosen').toEqual([H.laterHint]);
    fireEvent.change(within(form).getAllByRole('combobox')[3], { target: { value: 'lo-2' } });
    expect(says(form), 'a field no later record has anything to do with').toEqual([H.laterNone]);
  });

  it('stay in date order when the fields name different records', () => {
    // A Confirmation is on no Cost Centre list, so the field that names it comes second.
    const form = mount({ fields: [field('costCenterId', 'cc', [PROMOTION, CHANGE]), field('managerEmploymentId', 'mg', [CONFIRMATION, PROMOTION, TRANSFER])] });
    for (const [i, value] of ['cc-2', 'mg-2'].entries()) fireEvent.change(within(form).getAllByRole('combobox')[i], { target: { value } });
    expect(says(form).slice(1).map((line) => line!.split(' — ')[0])).toEqual([CONFIRMATION, PROMOTION, TRANSFER, CHANGE]);
    fireEvent.change(form.querySelector('textarea')!, { target: { value: 'Fictional correction' } });
    fireEvent.click(screen.getByRole('button', { name: H.review }));
    const review = screen.getByRole('alertdialog').textContent!;
    expect([CONFIRMATION, PROMOTION, TRANSFER, CHANGE].map((record) => review.indexOf(record))).toEqual([CONFIRMATION, PROMOTION, TRANSFER, CHANGE].map((record) => review.indexOf(record)).sort((x, y) => x - y));
    expect(review).toContain(CONFIRMATION);
  });

  it('names them for Company and Employment Type too, in the box and in Review', () => {
    const select = (name: 'companyId' | 'employmentType', label: string, carriesInto: string[], stoppedBy: string | null) =>
      ({ field: name, label, value: 'a', display: 'a', type: 'select' as const, required: true, options: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }], carriesInto: lines(carriesInto), stoppedBy });
    const form = mount({ fields: [field('departmentId', 'dp', [], PROMOTION)], information: [select('companyId', 'Company', [PROMOTION, TRANSFER], null), select('employmentType', 'Employment Type', [PROMOTION], TRANSFER)] });
    expect(says(form)).toEqual([H.laterHint]);
    fireEvent.change(form.querySelector('#hire-information-companyId')!, { target: { value: 'b' } });
    expect(says(form)).toEqual([H.laterTitle, `${PROMOTION} — Company (it carried the original value forward)`, `${TRANSFER} — Company (it carried the original value forward)`]);
    fireEvent.change(form.querySelector('#hire-information-employmentType')!, { target: { value: 'b' } });
    expect(says(form)).toEqual([H.laterTitle, `${PROMOTION} — Company, Employment Type (it carried the original value forward)`, `${TRANSFER} — Company (it carried the original value forward)`, `${TRANSFER} — not changed (Employment Type was set there)`]);
    fireEvent.change(form.querySelector('textarea')!, { target: { value: 'Fictional correction' } });
    fireEvent.click(screen.getByRole('button', { name: H.review }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(`${PROMOTION} (Company, Employment Type); ${TRANSFER} (Company)`);
  });

  it('keeps the room for every record there can be, unread', () => {
    const form = mount({ fields: [field('departmentId', 'dp', [PROMOTION], TRANSFER), field('costCenterId', 'cc', [PROMOTION, TRANSFER])] });
    const room = form.querySelector('[data-later-records] [aria-hidden="true"]')!;
    expect(room).toHaveClass('invisible');
    const before = room.textContent;
    for (const record of [PROMOTION, TRANSFER]) expect(before).toContain(record);
    pick('Department', 'dp-2');
    expect(room.textContent, 'the same before and after a choice').toBe(before);
  });

  it('says the same sentence throughout when nothing was recorded since the hire', () => {
    const form = mount({ fields: [field('departmentId', 'dp')] });
    expect(says(form)).toEqual([H.laterNone]);
    pick('Department', 'dp-2');
    expect(says(form)).toEqual([H.laterNone]);
  });
});

describe('Correct hire details: the end date of the Employment Type', () => {
  const types = ['full_time', 'part_time', 'contract', 'intern'];
  const type = (value: string): NonNullable<Props['information']> => [{ field: 'employmentType', label: 'Employment Type', value, display: value, type: 'select', required: true, options: types.map((id) => ({ id, name: id })) }];
  const contextFields = [{ field: 'contractEndDate', label: 'Contract End Date', value: null }, { field: 'internshipEndDate', label: 'Internship End Date', value: 'Not recorded' }];
  const change = (value: string) => fireEvent.change(document.querySelector('#hire-information-employmentType')!, { target: { value } });
  /** The two rows as [caption, before, the date field or the text of the last cell]. */
  const rows = (form: HTMLFormElement) => [...form.querySelectorAll('div.grid')].map((row) => [...row.children])
    .filter(([caption]) => /End Date$/.test(caption?.textContent ?? ''))
    .map(([caption, before, after]) => [caption.textContent, before.textContent, after.querySelector('input') ? 'input' : after.textContent]);
  const date = (form: HTMLFormElement) => form.querySelector<HTMLInputElement>('input[id^="hire-end-"]')!;

  it('both rows stay for every type, and only the one the type has can be entered', () => {
    const form = mount({ information: type('full_time'), contextFields });
    const none = [['Contract End Date', '—', '—'], ['Internship End Date', 'Not recorded', 'Not recorded']];
    expect(rows(form)).toEqual(none);
    change('contract');
    expect(rows(form)).toEqual([['Contract End Date', '—', 'input'], none[1]]);
    change('intern');
    expect(rows(form)).toEqual([none[0], ['Internship End Date', 'Not recorded', 'input']]);
    change('part_time');
    expect(rows(form)).toEqual(none);
  });

  it('posts the date of the chosen type only, once it is changed', () => {
    const form = mount({ information: type('contract'), contextFields, endDate: { field: 'contractEndDate', value: '2026-12-31' } });
    expect(rows(form)[0]).toEqual(['Contract End Date', '31-Dec-2026', 'input']);
    expect(date(form)).toHaveValue('2026-12-31');
    expect(posted(form, 'contractEndDate'), 'unchanged').toEqual([]);
    fireEvent.change(date(form), { target: { value: '2027-01-31' } });
    expect(posted(form, 'contractEndDate')).toEqual(['2027-01-31']);

    change('intern');
    expect(rows(form)[0], 'the contract keeps what was recorded').toEqual(['Contract End Date', '31-Dec-2026', '31-Dec-2026']);
    expect(date(form)).toHaveValue('');
    fireEvent.change(date(form), { target: { value: '2026-06-30' } });
    expect([posted(form, 'contractEndDate'), posted(form, 'internshipEndDate')]).toEqual([[], ['2026-06-30']]);

    change('contract');
    expect(posted(form, 'contractEndDate'), 'what HR entered is still there').toEqual(['2027-01-31']);
    expect(posted(form, 'internshipEndDate')).toEqual([]);
  });

  it('names the date field by its row', () => {
    const form = mount({ information: type('contract'), contextFields, endDate: { field: 'contractEndDate', value: '2026-12-31' } });
    expect(within(form).getByLabelText(/^Contract End Date/)).toBe(date(form));
    expect(date(form)).toHaveAttribute('data-personnel-field', 'employment.employment_dates_and_service.contractenddate');
  });
});
