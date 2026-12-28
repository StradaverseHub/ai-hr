/**
 * New Event and the movement edit form: what the Business Group row shows and what the form posts, for every answer of
 * Group structure. The row is always there. A Business Group is posted only while nothing is published, as before: the
 * first block passes on the form as it was before the row was always drawn, and must keep passing.
 * That the rows hold still is measured in a real browser: test/new-event-still.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { effectiveMovementFieldRules } from '../lib/movement-field-rules';
import { PERSONNEL_FIELDS } from '../lib/personnel-field-registry';
import { GROUP_ANSWERS } from './helpers/organisation-assignment';

type Question = { companyId?: string; asOf?: string; answer: (data: unknown) => void; fail: () => void };
const { group, savePage } = vi.hoisted(() => ({ group: { waiting: [] as unknown[] }, savePage: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }) }));
vi.mock('../app/admin/personnel/derived-organisation-actions', () => ({
  derivedOrganisationAction: (input: { companyId?: string; asOf?: string }) => new Promise((answer, fail) => { group.waiting.push({ ...input, answer, fail: () => fail(new Error('no answer')) }); }),
}));
vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({ createMovementEventAction: vi.fn(), editMovementEventAction: vi.fn(), saveMovementPageAction: savePage }));
import { MovementNewEvent, type MovementCurrentValues } from '../app/admin/personnel/[employmentId]/movement-new-event';

const G = en.derivedOrganisation, F = en.people.detail.movement.form;
beforeEach(() => { group.waiting = []; savePage.mockReset().mockResolvedValue(null); });
afterEach(cleanup);

const ANSWERS = { ...GROUP_ANSWERS, unavailable: 'fail' as const };
type Answer = keyof typeof ANSWERS;
const TODAY = '2026-06-15';
const current: MovementCurrentValues = {
  companyId: 'co-1', companyName: 'Fictional Harbour', departmentId: 'dp-1', positionId: null, businessUnitId: 'bg-1', locationId: null,
  employmentType: 'full_time', gradeId: null, managerEmploymentId: null, basicSalary: null, currency: null, payMode: null, paymentTerm: null,
  orgDivision: null, employmentCategory: null, orgRegion: null, orgBranch: null, orgTeam: null, orgSection: null, orgLine: null, orgBase: null,
};
const profileOptions: Record<string, { value: string; label: string }[]> = {};
for (const field of PERSONNEL_FIELDS) if (field.allowedValuesOwner?.startsWith('profile_option:')) profileOptions[field.allowedValuesOwner.slice(15)] = [];
const here = { departments: [{ id: 'dp-1', name: 'Fictional Sales' }, { id: 'dp-2', name: 'Fictional Stores' }], positions: [], locations: [], businessUnits: [{ id: 'bg-1', name: 'Fictional Group One' }, { id: 'bg-2', name: 'Fictional Group Two' }] };
const there = { departments: [{ id: 'dp-9', name: 'Fictional Yard' }], positions: [], locations: [], businessUnits: [{ id: 'bg-9', name: 'Fictional Group Nine' }] };
const controlled = effectiveMovementFieldRules('transfer', [{ field: 'businessUnitId', included: true, editable: true, mustChange: true, document: 'required' }]).rules;
const fixed = effectiveMovementFieldRules('transfer', [{ field: 'businessUnitId', included: true, editable: false, mustChange: false, document: 'none' }]).rules;
const left = effectiveMovementFieldRules('transfer', [{ field: 'businessUnitId', included: false, editable: false, mustChange: false, document: 'none' }]).rules;

type Props = Parameters<typeof MovementNewEvent>[0];
const mount = (more: Partial<Props> = {}) => render(
  <NextIntlClientProvider locale="en" messages={en} onError={(error) => { throw error; }}>
    <MovementNewEvent employmentId="fictional" today={TODAY} isBlacklisted={false} current={current} {...here} grades={[]} managers={[]}
      companies={[{ id: 'co-1', name: 'Fictional Harbour' }, { id: 'co-2', name: 'Fictional Inland' }]} orgByCompany={{ 'co-1': here, 'co-2': there }}
      employmentTypes={[{ value: 'full_time', label: 'Full time' }]} profileOptions={profileOptions} terminationReasons={[]}
      types={[{ code: 'transfer', label: null, behaviourKind: 'transfer' }]} pageContext={{}} cancelHref="/history" {...more} />
  </NextIntlClientProvider>,
);
const questions = () => group.waiting as Question[];
/** Everything that has been asked is answered: the form asks once for its own rows and once for Record history. */
const answer = (name: Answer) => act(async () => {
  for (const question of questions().splice(0)) if (name === 'unavailable') question.fail(); else question.answer({ ...(ANSWERS[name] as object), asOf: question.asOf });
});
const el = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const pick = (name: string, value: string) => fireEvent.change(el(`select[name="${name}"]`)!, { target: { value } });
const setDate = (value: string) => fireEvent.change(el('input[name="effectiveDate"]')!, { target: { value } });
/** Presses Save past a switched-off button, and gives back what the server would have received about the Business Group. */
const save = async () => {
  savePage.mockClear();
  fireEvent.submit(el('form')!);
  await waitFor(() => expect(savePage).toHaveBeenCalled());
  return [...(savePage.mock.calls[0]![1] as FormData).entries()].filter(([name]) => name.endsWith('businessUnitId')).map(([name, value]) => [name, typeof value === 'string' ? value : 'file']);
};

const edit = { movementId: 'mv-1', kind: 'transfer', effectiveDate: '2026-05-01', endDate: null, remarks: null, allowedKinds: ['transfer'], payrollWarning: false };
const CLOSED: Answer[] = ['published', 'pending', 'kept', 'unavailable'];

describe('what is posted about the Business Group, for every answer', () => {
  /** Each form: how it is opened, the field, what an untouched list posts, and another choice. */
  const forms: [string, () => void | Promise<void>, string, string, string][] = [
    ['New Event', () => { mount(); }, 'businessUnitId', 'bg-1', 'bg-2'],
    ['the edit form', () => { mount({ edit }); }, 'businessUnitId', 'bg-1', 'bg-2'],
    ['the edit form of a scheduled movement', () => { mount({ edit: { ...edit, pendingInput: { departmentId: 'dp-2' } } }); }, 'businessUnitId', 'bg-1', 'bg-2'],
    ['Record history', () => { mount(); fireEvent.click(el('input[name="recordHistory"]')!); }, 'history.businessUnitId', '', 'bg-2'],
    ['Entity Transfer to another company', async () => {
      mount({ types: [{ code: 'entityTransfer', label: null, behaviourKind: 'entityTransfer' }] });
      await answer('none');
      pick('companyId', 'co-2');
    }, 'businessUnitId', '', 'bg-9'],
  ];
  it.each(forms)('%s: the list, when nothing is published', async (_name, open, field, untouched, other) => {
    await open();
    await answer('none');
    expect(await save()).toEqual([[field, untouched]]);
    pick(field, other);
    expect(await save()).toEqual([[field, other]]);
  });
  it.each(forms.flatMap(([name, open]) => CLOSED.map((result) => [name, result, open] as const)))('%s, %s: nothing', async (_name, result, open) => {
    await open();
    await answer(result);
    expect(await save()).toEqual([]);
  });
  it.each(forms)('%s: nothing before the first answer', async (_name, open) => {
    await open();
    expect(await save()).toEqual([]);
  });
  it.each(CLOSED)('a choice is dropped when the answer for another date is %s', async (result) => {
    mount();
    await answer('none');
    pick('businessUnitId', 'bg-2');
    setDate('2026-07-01');
    await answer(result);
    expect(await save()).toEqual([]);
  });

  it('a type that asks for the change and a document: both only while HR chooses', async () => {
    mount({ types: [{ code: 'redeployment', label: 'Redeployment', behaviourKind: 'transfer', rules: controlled }] });
    await answer('none');
    fireEvent.submit(el('form')!);
    expect(savePage, 'an unchanged group is refused').not.toHaveBeenCalled();
    pick('businessUnitId', 'bg-2');
    expect(await save()).toEqual([['businessUnitId', 'bg-2'], ['document.businessUnitId', 'file']]);
  });
  it.each(CLOSED)('a type that asks for the change and a document, %s: neither is asked', async (result) => {
    mount({ types: [{ code: 'redeployment', label: 'Redeployment', behaviourKind: 'transfer', rules: controlled }] });
    await answer(result);
    expect(await save()).toEqual([]);
  });
  it.each(['none', ...CLOSED] as Answer[])('a type that shows the group and does not change it, a type without it, and Resignation, %s: nothing', async (result) => {
    for (const type of [
      { code: 'shown', label: 'Shown', behaviourKind: 'transfer', rules: fixed }, { code: 'left', label: 'Left out', behaviourKind: 'transfer', rules: left },
      { code: 'resignation', label: null, behaviourKind: 'resignation' },
    ]) {
      mount({ types: [type] });
      await answer(result);
      expect(await save(), type.code).toEqual([]);
      cleanup();
    }
  });
});

const COMPARISON = '[data-field="businessUnitId"]', HISTORY = '[data-field="history.businessUnitId"]';
/** What the box and its line say: a caption that is only keeping its place is not read. */
const says = (row = COMPARISON) => [
  el(`${row} [data-business-group]`)?.textContent ?? null,
  ...[...document.querySelectorAll(`${row} .col-start-1`)].filter((caption) => !caption.classList.contains('invisible')).map((caption) => caption.textContent),
];
const list = (row = COMPARISON) => el<HTMLSelectElement>(`${row} select`);
const saveButton = () => screen.getByRole('button', { name: F.save });
/** The folded part at the foot of the form: the parent company, the group and the mapping version. */
const details = () => screen.getByText(G.title, { selector: 'summary' }).closest('details')!;
const words: Record<Answer, string[]> = {
  none: [], published: [GROUP_ANSWERS.published.businessUnitName!, G.derived], pending: [G.pending, G.derived],
  kept: ['Fictional Group One'], unavailable: ['Fictional Group One', G.unavailable],
};

describe('the Business Group row', () => {
  it('is there before the answer, and becomes the list with its note when nothing is published', async () => {
    mount();
    expect(says()).toEqual([G.loading]);
    expect(list()).toBeNull();
    expect(details().open, 'folded, and there before the answer').toBe(false);
    expect(el('form')!.lastElementChild, 'at the foot of the form').toBe(details());
    await answer('none');
    expect(says()).toEqual([null, G.preparation]);
    expect(list()).toHaveValue('bg-1');
    expect(details().querySelector('section'), 'no mapping, no details').toBeNull();
  });

  it.each([['New Event', {}], ['the edit form', { edit }]] as [string, Partial<Props>][])('%s: every other answer stands in the same box, and nobody can choose', async (_name, props) => {
    for (const result of CLOSED) {
      mount(props);
      await answer(result);
      expect(says(), result).toEqual(words[result]);
      expect(list(), result).toBeNull();
      expect(details().querySelectorAll('section'), result).toHaveLength(result === 'unavailable' ? 0 : 1);
      cleanup();
    }
  });

  it('Record history: the row is there before the answer, and says that nothing is recorded when there is no value', async () => {
    const said: Record<string, unknown> = {};
    for (const result of ['none', ...CLOSED] as Answer[]) {
      mount();
      fireEvent.click(el('input[name="recordHistory"]')!);
      expect(says(HISTORY), result).toEqual([G.loading]);
      await answer(result);
      said[result] = says(HISTORY);
      expect(!!list(HISTORY), result).toBe(result === 'none');
      cleanup();
    }
    expect(said).toEqual({ none: [null, G.preparation], published: words.published, pending: words.pending, kept: [F.historyUnchanged], unavailable: [F.historyUnchanged, G.unavailable] });
  });

  it('keeps the list and the choice while another date is read, and waits for that answer before Save', async () => {
    mount();
    await answer('none');
    pick('businessUnitId', 'bg-2');
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByTestId('movement-record-only'), 'the group changes').toBeNull();
    setDate('2026-07-01');
    expect(questions().map((question) => question.asOf)).toEqual(['2026-07-01', '2026-07-01']);
    expect(list()).toHaveValue('bg-2');
    expect(says()).toEqual([null, G.preparation]);
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByTestId('movement-record-only'), 'not offered while the choice is on screen').toBeNull();
    await answer('none');
    expect(saveButton()).toBeEnabled();
    expect(await save()).toEqual([['businessUnitId', 'bg-2']]);

    // On this date a mapping counts: the choice is dropped, so nothing changes any more.
    setDate('2026-08-01');
    await answer('published');
    expect(says()).toEqual(words.published);
    expect(screen.getByTestId('movement-record-only')).toBeTruthy();
  });

  it('does not hold Save back for a group nobody touched, and posts nothing about it until the answer is there', async () => {
    mount();
    await answer('none');
    pick('departmentId', 'dp-2');
    setDate('2026-07-01');
    expect(list()).toHaveValue('bg-1');
    expect(saveButton()).toBeEnabled();
    expect(await save()).toEqual([]);
    await answer('none');
    expect(await save()).toEqual([['businessUnitId', 'bg-1']]);
  });

  it('Record history: keeps the choice while another date is read, and waits for that answer before Save', async () => {
    mount();
    fireEvent.click(el('input[name="recordHistory"]')!);
    await answer('none');
    pick('history.businessUnitId', 'bg-2');
    setDate('2026-05-01');
    expect(list(HISTORY)).toHaveValue('bg-2');
    expect(saveButton()).toBeDisabled();
    await answer('none');
    expect(saveButton()).toBeEnabled();
    expect(await save()).toEqual([['history.businessUnitId', 'bg-2']]);
  });

  it.each([['Entity Transfer', '', 'companyId'], ['Record history', 'history.', 'history.companyId']])('%s: a choice made in one company waits for the answer when HR goes to another company and comes back', async (_name, prefix, company) => {
    const field = `${prefix}businessUnitId`;
    mount({ types: [{ code: 'entityTransfer', label: null, behaviourKind: 'entityTransfer' }], companies: [{ id: 'co-1', name: 'Fictional Harbour' }, { id: 'co-2', name: 'Fictional Inland' }, { id: 'co-3', name: 'Fictional Coast' }] });
    if (prefix) fireEvent.click(el('input[name="recordHistory"]')!);
    await answer('none');
    pick(company, 'co-2');
    await answer('none');
    pick(field, 'bg-9');
    pick(company, 'co-3');
    expect(saveButton(), 'nothing is chosen in this company').toBeEnabled();
    await answer('none');
    pick(company, 'co-2');
    expect(saveButton()).toBeDisabled();
    await answer('none');
    expect(saveButton()).toBeEnabled();
    expect(await save()).toEqual([[field, 'bg-9']]);
  });

  it('Entity Transfer: the group of the company the employee leaves is never shown as kept', async () => {
    mount({ types: [{ code: 'entityTransfer', label: null, behaviourKind: 'entityTransfer' }] });
    await answer('kept');
    expect(says()).toEqual(words.kept);
    pick('companyId', 'co-2');
    expect(questions().map((question) => question.companyId), 'only the company that changed is read').toEqual(['co-2']);
    expect(says().join(), 'the old value is gone at once').not.toContain('Fictional Group One');
    await answer('unavailable');
    expect(says()).toEqual(['—', G.unavailable]);
  });

  it('a type that asks for the change and a document: the note and the file keep their room and are off while nobody can choose', async () => {
    mount({ types: [{ code: 'redeployment', label: 'Redeployment', behaviourKind: 'transfer', rules: controlled }] });
    const note = () => screen.getByText(F.mustChange), file = () => el<HTMLInputElement>(`${COMPARISON} input[type="file"]`)!;
    const off = () => [note().classList.contains('invisible'), file().closest('label')!.classList.contains('invisible'), file().disabled, !el(`${COMPARISON}[data-must-change]`)];
    expect(off()).toEqual([true, true, true, true]);
    await answer('none');
    expect(off()).toEqual([false, false, false, false]);
    setDate('2026-07-01');
    await answer('published');
    expect(off()).toEqual([true, true, true, true]);
  });

  it('Resignation and a type that only shows the group: the same box, and no list', async () => {
    for (const type of [{ code: 'resignation', label: null, behaviourKind: 'resignation' }, { code: 'shown', label: 'Shown', behaviourKind: 'transfer', rules: fixed }]) {
      mount({ types: [type] });
      expect(says(), type.code).toEqual([G.loading]);
      await answer('none');
      expect(screen.getByTestId('readonly-businessUnitId').textContent).toBe('Fictional Group One');
      expect(says(), type.code).toEqual([null, G.preparation]);
      expect(list(), type.code).toBeNull();
      cleanup();
    }
  });

  it('a type without the Business Group never draws the row', async () => {
    mount({ types: [{ code: 'left', label: 'Left out', behaviourKind: 'transfer', rules: left }] });
    expect(el(COMPARISON)).toBeNull();
    await answer('none');
    expect(el(COMPARISON)).toBeNull();
  });
});
