/**
 * Correct hire details: what the Business Group row shows and what the form posts, for every answer of Group structure.
 * The row is always there. A Business Group is posted only when HR chose another one while nothing is published, as before.
 * That the row and everything under it hold still is measured in a real browser: test/hire-details-still.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import type { DerivedOrganisationDisplay } from '../core/derived-organisation-display';
import { GROUP_ANSWERS } from './helpers/organisation-assignment';

const group = vi.hoisted(() => ({ waiting: [] as { asOf?: string; companyId?: string; answer: (data: unknown) => void; fail: () => void }[] }));
vi.mock('../app/admin/personnel/derived-organisation-actions', () => ({
  derivedOrganisationAction: (input: { asOf?: string; companyId?: string }) => new Promise((answer, fail) => { group.waiting.push({ asOf: input.asOf, companyId: input.companyId, answer, fail: () => fail(new Error('no answer')) }); }),
}));
vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({ correctHireDetailsAction: vi.fn(async () => {}), saveMovementPageAction: vi.fn(async () => null) }));
import { HireCorrectionForm } from '../app/admin/personnel/[employmentId]/hire-correction-form';

const G = en.derivedOrganisation, H = en.people.detail.movement.hireCorrection;
beforeEach(() => { group.waiting = []; });
afterEach(cleanup);

const field = (name: 'departmentId' | 'businessUnitId', label: string, currentId: string | null, currentLabel: string | null, options: { id: string; name: string }[]) =>
  ({ field: name, label, required: name === 'departmentId', currentId, currentLabel, originalLabel: currentLabel, options, carriesInto: [], stoppedBy: null, reachesCurrent: true });
const mount = (stored: string | null = 'Fictional Group One') => render(
  <NextIntlClientProvider locale="en" messages={en} onError={(error) => { throw error; }}>
    <HireCorrectionForm employmentId="fictional" heading="Hired · 1 January 2026" cancelHref="/history"
      information={[
        { field: 'companyId', label: 'Company', value: 'acme', display: 'Fictional Acme', type: 'select', required: true, options: [{ id: 'acme', name: 'Fictional Acme' }, { id: 'harbour', name: 'Fictional Harbour' }] },
        { field: 'hiredOn', label: 'Group Join Date', value: '2026-01-01', display: '1 January 2026', type: 'date', required: true },
      ]}
      fields={[
        field('departmentId', 'Department', 'dp-1', 'Fictional Sales', [{ id: 'dp-1', name: 'Fictional Sales' }, { id: 'dp-2', name: 'Fictional Stores' }]),
        field('businessUnitId', 'Business Group', stored ? 'bg-1' : null, stored, [{ id: 'bg-1', name: 'Fictional Group One' }, { id: 'bg-2', name: 'Fictional Group Two' }]),
      ]} />
  </NextIntlClientProvider>,
);
const answer = (data: DerivedOrganisationDisplay | 'fail') => act(async () => { const last = group.waiting.at(-1)!; if (data === 'fail') last.fail(); else last.answer(data); });
const row = () => screen.getByText('Business Group', { selector: 'span' }).closest<HTMLElement>('.grid')!;
const box = () => row().querySelector('[data-business-group]');
const list = () => within(row()).queryByRole('combobox', { name: 'Business Group' });
const posted = () => [...new FormData(document.querySelector('form')!).entries()].filter(([name]) => name === 'businessUnitId').map(([, value]) => value);
/** The folded part at the foot of the form: the parent company, the group and the mapping version. */
const details = () => screen.getByText(G.title, { selector: 'summary' }).closest('details')!;
/** What the box and its line say: a caption that is only keeping its place is not read. */
const says = () => [box()?.textContent ?? null, ...[...row().querySelectorAll('.col-start-1')].filter((el) => !el.classList.contains('invisible')).map((el) => el.textContent)];

describe('Correct hire details: the Business Group row', () => {
  it('is there before the answer, and becomes the list with its note when nothing is published', async () => {
    mount();
    expect(says()).toEqual([G.loading]);
    expect(details().open, 'folded, and there before the answer').toBe(false);
    expect(list()).toBeNull();
    await answer(GROUP_ANSWERS.none);
    expect(says()).toEqual([null, G.preparation]);
    expect(list()).toHaveValue('bg-1');
    expect(posted(), 'an untouched list posts nothing').toEqual([]);
    fireEvent.change(list()!, { target: { value: 'bg-2' } });
    expect(posted()).toEqual(['bg-2']);
    expect(details().querySelector('section'), 'no mapping, no details').toBeNull();
  });

  it.each([
    ['published', GROUP_ANSWERS.published, [GROUP_ANSWERS.published.businessUnitName, G.derived], 1],
    ['a company outside the mapping', GROUP_ANSWERS.pending, [G.pending, G.derived], 1],
    ['no mapping for the date', GROUP_ANSWERS.kept, ['Fictional Group One'], 1],
    ['no answer', 'fail' as const, ['Fictional Group One', G.unavailable], 0],
  ])('%s: nobody can choose, and nothing is posted', async (_name, data, words, tags) => {
    mount();
    await answer(data);
    expect(says()).toEqual(words);
    expect(list()).toBeNull();
    expect(posted()).toEqual([]);
    expect(details().querySelectorAll('section')).toHaveLength(tags);
  });

  it('an employee without a Business Group is told so when no mapping covers the date', async () => {
    mount(null);
    await answer(GROUP_ANSWERS.kept);
    expect(says()).toEqual([G.missingBusinessUnit, G.derived]);
  });

  it('keeps the list and the choice while another join date is read, and waits for that answer before Review', async () => {
    mount();
    await answer(GROUP_ANSWERS.none);
    fireEvent.change(list()!, { target: { value: 'bg-2' } });
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Fictional correction' } });
    const review = screen.getByRole('button', { name: H.review });
    expect(review).toBeEnabled();

    fireEvent.change(document.querySelector('#hire-information-hiredOn')!, { target: { value: '2026-02-01' } });
    expect(group.waiting.at(-1)!.asOf).toBe('2026-02-01');
    expect(list()).toHaveValue('bg-2');
    expect(says()).toEqual([null, G.preparation]);
    expect(review).toBeDisabled();
    await answer(GROUP_ANSWERS.none);
    expect(review).toBeEnabled();
    expect(posted()).toEqual(['bg-2']);

    // On this date a mapping counts: the choice is not saved, the changed date still is.
    fireEvent.change(document.querySelector('#hire-information-hiredOn')!, { target: { value: '2026-03-01' } });
    await answer(GROUP_ANSWERS.published);
    expect(list()).toBeNull();
    expect(posted()).toEqual([]);
    expect(review).toBeEnabled();
  });

  it('does not hold Review back for another field while the answer is awaited', () => {
    mount();
    fireEvent.change(screen.getByRole('combobox', { name: 'Department' }), { target: { value: 'dp-2' } });
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Fictional correction' } });
    expect(screen.getByRole('button', { name: H.review })).toBeEnabled();
  });
});

describe('Correct hire details: another company is chosen', () => {
  const company = () => document.querySelector('#hire-information-companyId')!;
  const choose = (id: string) => fireEvent.change(company(), { target: { value: id } });
  const mapped = { ...GROUP_ANSWERS.published, businessUnitName: 'Fictional Harbour Group' };

  it('asks for that company, and shows nothing of the recorded one while it is answered', async () => {
    mount();
    expect(group.waiting.at(-1)!.companyId).toBe('acme');
    await answer(GROUP_ANSWERS.published);
    choose('harbour');
    expect(group.waiting.at(-1)!.companyId).toBe('harbour');
    expect(says()).toEqual([G.loading]);
    expect(details().querySelector('section'), 'nor in the folded details').toBeNull();
    await answer(mapped);
    expect(says()).toEqual(['Fictional Harbour Group', G.derived]);
    expect(posted()).toEqual([]);
  });

  it.each([
    ['no mapping for the date', GROUP_ANSWERS.kept, [G.missingBusinessUnit, G.derived]],
    ['the one the employee had there before', { ...GROUP_ANSWERS.kept, businessUnitId: 'bg-3', businessUnitName: 'Fictional Former Group' }, ['Fictional Former Group']],
    ['no answer', 'fail' as const, ['—', G.unavailable]],
  ])('%s: never the Business Group stored for the recorded company', async (_name, data, words) => {
    mount();
    await answer(GROUP_ANSWERS.kept);
    expect(says(), 'the recorded company').toEqual(['Fictional Group One']);
    choose('harbour');
    await answer(data);
    expect(says()).toEqual(words);
    choose('acme');
    await answer(GROUP_ANSWERS.kept);
    expect(says(), 'and back').toEqual(['Fictional Group One']);
  });

  it('keeps a Business Group HR chose, and waits for the answer before Review', async () => {
    mount();
    await answer(GROUP_ANSWERS.none);
    fireEvent.change(list()!, { target: { value: 'bg-2' } });
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Fictional correction' } });
    choose('harbour');
    const review = screen.getByRole('button', { name: H.review });
    expect(list(), 'not yet known whether HR chooses there').toBeNull();
    expect(review, 'or the choice would be lost').toBeDisabled();
    await answer(GROUP_ANSWERS.none);
    expect(list()).toHaveValue('bg-2');
    expect(posted()).toEqual(['bg-2']);
    expect(review).toBeEnabled();
  });
});
