/**
 * Board 59c30760: the Work email field with Generate Email, drawn: the new-employee form, a draft and an existing employee.
 *
 * WHAT ONLY A DRAWN FORM CAN SHOW: an address HR typed is never replaced unless they press the button; an answer that comes late
 * is dropped, whatever changed since; the address follows the company and the name on the new-employee form only; what the server
 * refused stays on the form with the next free address or a mark on the field; and with the generator off nothing is different.
 *
 * Time is held still and moved by the test, so "late" is exact. jsdom applies no CSS: that nothing moves is measured in a real
 * browser (test/work-email-rendered-59c30760.test.ts). All names are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams('') }));
vi.mock('../components/derived-organisation-fields', () => ({ useDerivedOrganisation: () => ({ data: { status: 'legacy' }, loading: false, failed: false }), DerivedOrganisationFields: () => null }));
const actions = vi.hoisted(() => ({ createDraftAction: vi.fn(), checkEmployeeCodeAction: vi.fn(), saveDraftAction: vi.fn(), discardDraftAction: vi.fn(), createEmployeeAction: vi.fn(), suggestWorkEmailAction: vi.fn() }));
vi.mock('../app/admin/personnel/new/actions', () => actions);

import { CreateEmployeeFields } from '../app/admin/personnel/new/create-form';
import { EmployeeWizard } from '../app/admin/personnel/new/wizard';
import { WorkEmailRecordField } from '../app/admin/personnel/[employmentId]/work-email-record-field';
import type { WorkEmailSuggestion } from '../core/work-email-generator';
import { WORK_EMAIL_GENERATED_FIELD } from '../lib/work-email-rule';
import messages from '../messages/en.json';
import { pickOption } from './helpers/choice-select';

const M = messages.people.workEmail, W = messages.people.wizard;
const HARBOUR = 'co-harbour', LANTERN = 'co-lantern', MEADOW = 'co-meadow';
const intl = (node: ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const text = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_, key: string) => values[key]);
const found = (email: string, over: Partial<Extract<WorkEmailSuggestion, { ok: true }>> = {}): WorkEmailSuggestion => ({ ok: true, email, template: 'Fictional rule', taken: null, ...over });

/** Every question that was asked, answered by the test when it wants. */
type Question = { asked: Record<string, unknown>; answer: (a: WorkEmailSuggestion) => Promise<void>; fail: () => Promise<void> };
let questions: Question[] = [];
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const box = () => document.querySelector<HTMLInputElement>('input[data-personnel-field="profile.contact_and_permanent_address.primaryemail"]')!;
const nameBox = () => document.querySelector<HTMLInputElement>('input[data-personnel-field="profile.personal_details.fullname"]')!;
const line = () => document.querySelector<HTMLElement>('[data-work-email-line]')!;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const button = () => screen.getByRole<HTMLButtonElement>('button', { name: M.generate, hidden: true });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  questions = [];
  actions.suggestWorkEmailAction.mockImplementation((asked: Record<string, unknown>) => new Promise<WorkEmailSuggestion>((resolve, reject) => {
    questions.push({ asked, answer: (a) => act(async () => { resolve(a); }), fail: () => act(async () => { reject(new Error('fictional network failure')); }) });
  }));
  actions.createDraftAction.mockResolvedValue({ id: 'draft-1', employeeCode: 'HARB0007' });
  actions.saveDraftAction.mockResolvedValue({ id: 'draft-1' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Create New Employee', () => {
  const rule = { hasConfig: true, scope: 'company' as const, prefix: 'HARB', suffix: '', numberLength: 4, nextNumber: 7, sampleCode: 'HARB0007', allowManualOverride: false };
  const onCreated = vi.fn();
  const draw = (over: Partial<Parameters<typeof CreateEmployeeFields>[0]> = {}) => render(intl(
    <CreateEmployeeFields companies={[{ id: HARBOUR, label: 'Fictional Harbour' }, { id: LANTERN, label: 'Fictional Lantern' }, { id: MEADOW, label: 'Fictional Meadow' }]}
      employeeIdRules={{ [HARBOUR]: rule, [LANTERN]: rule, [MEADOW]: rule }} onCreated={onCreated} workEmailCompanyIds={[HARBOUR, LANTERN]} {...over} />));
  const choose = (label: string) => pickOption(document.querySelector('[data-personnel-field="employment.organisation_assignment.companyname"]')!, label);
  const createButton = () => screen.getByRole<HTMLButtonElement>('button', { name: W.createDraft });
  const sent = () => actions.createDraftAction.mock.calls.at(-1)![0] as Record<string, unknown>;

  it('with the generator off, or no template for any company, the form is what it was', async () => {
    const without = draw({ workEmailCompanyIds: undefined }).container.innerHTML;
    cleanup();
    const { container } = draw({ workEmailCompanyIds: null });
    const ids = (html: string) => html.replace(/(?:_r_|:r|«r)[0-9a-z]+(?:_|:|»)/g, 'id');
    expect(ids(container.innerHTML)).toBe(ids(without));
    expect(screen.queryByRole('button', { name: M.generate, hidden: true })).toBeNull();
    expect(document.querySelector('[data-work-email], [data-work-email-line]')).toBeNull();
    expect(box().placeholder).toBe('');
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    type(box(), 'somebody@example.com');
    await pass(5000);
    expect(questions).toEqual([]);
    await press(W.createDraft);
    expect(sent()).toMatchObject({ companyId: HARBOUR, primaryEmail: 'somebody@example.com' });
    expect('workEmailGenerated' in sent()).toBe(false);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('fills the address in once there is a company and a name, says where it comes from, and sends that it was generated', async () => {
    draw();
    expect(line().textContent).toBe(M.start);
    expect(box().getAttribute('aria-describedby')).toBe(line().id);
    expect(button().disabled).toBe(true);
    choose('Fictional Harbour');
    await pass(1000);
    expect([questions.length, button().disabled]).toEqual([0, true]);
    type(nameBox(), 'Law');
    await pass(200);
    type(nameBox(), 'Law Yi Wei');
    await pass(399);
    expect(questions, 'it waits until HR stops typing').toEqual([]);
    await pass(1);
    expect(questions.map((q) => q.asked)).toEqual([{ companyId: HARBOUR, fullName: 'Law Yi Wei' }]);
    expect(createButton().disabled, 'an answer is still to come').toBe(true);
    await questions[0].answer(found('lyw@example.com'));
    expect(box().value).toBe('lyw@example.com');
    expect(line().textContent).toBe(text(M.fromTemplate, { template: 'Fictional rule' }));
    expect(createButton().disabled).toBe(false);
    await pass(5000);
    expect(questions, 'asked once for one company and name').toHaveLength(1);
    await press(W.createDraft);
    expect(sent()).toMatchObject({ companyId: HARBOUR, fullName: 'Law Yi Wei', primaryEmail: 'lyw@example.com', workEmailGenerated: true });
  });

  it('follows a changed name and a changed company, and drops the answers to the old ones', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    type(nameBox(), 'Tan Mei Ling');
    await questions[0].answer(found('lyw@example.com'));
    expect(box().value, 'the answer for the name before').toBe('');
    await pass(400);
    choose('Fictional Lantern');
    await pass(400);
    expect(questions.map((q) => q.asked)).toEqual([{ companyId: HARBOUR, fullName: 'Law Yi Wei' }, { companyId: HARBOUR, fullName: 'Tan Mei Ling' }, { companyId: LANTERN, fullName: 'Tan Mei Ling' }]);
    await questions[2].answer(found('tml1@example.org', { taken: 'tml@example.org' }));
    await questions[1].answer(found('tml@example.com'));
    expect(box().value).toBe('tml1@example.org');
    expect(line().textContent).toBe(text(M.fromTemplateTaken, { template: 'Fictional rule', taken: 'tml@example.org' }));
  });

  it('an address HR typed stays, whatever changes and whatever comes late; only the button replaces it', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    type(box(), 'yiwei@example.com');
    await questions[0].answer(found('lyw@example.com'));
    expect(box().value, 'a late answer').toBe('yiwei@example.com');
    type(nameBox(), 'Law Yi Wei Alex');
    choose('Fictional Lantern');
    await pass(5000);
    expect([box().value, questions.length]).toEqual(['yiwei@example.com', 1]);
    expect(createButton().disabled).toBe(false);
    await press(W.createDraft);
    expect('workEmailGenerated' in sent()).toBe(false);
    await press(M.generate);
    expect([button().disabled, button().getAttribute('aria-busy'), box().value]).toEqual([true, 'true', 'yiwei@example.com']);
    await questions[1].answer(found('lywa@example.org'));
    expect([box().value, button().disabled]).toEqual(['lywa@example.org', false]);
    type(nameBox(), 'Law Yi');
    await pass(400);
    expect(questions[2].asked, 'after the button, it follows again').toEqual({ companyId: LANTERN, fullName: 'Law Yi' });
    await questions[2].answer(found('ly@example.org'));
    expect(box().value).toBe('ly@example.org');
  });

  it('typing while the button is waiting for its answer keeps what is typed', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    await questions[0].answer(found('lyw@example.com'));
    await press(M.generate);
    type(box(), 'yiwei@example.com');
    expect(button().disabled).toBe(false);
    await questions[1].answer(found('lyw@example.com'));
    expect(box().value).toBe('yiwei@example.com');
  });

  it('a company without a template takes a generated address out and leaves a typed one; the button and the line keep their place', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    await questions[0].answer(found('lyw@example.com'));
    choose('Fictional Meadow');
    await pass(400);
    expect([box().value, line().textContent, questions.length]).toEqual(['', '', 1]);
    expect(button().className).toContain('invisible');
    expect(button().disabled).toBe(true);
    type(box(), 'yiwei@example.net');
    choose('Fictional Harbour');
    await pass(5000);
    expect([box().value, questions.length]).toEqual(['yiwei@example.net', 1]);
    expect(button().className).not.toContain('invisible');
  });

  it('a name the rule cannot use is said, and HR types the address', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    await questions[0].answer(found('lyw@example.com'));
    for (const [reason, message] of [['needs_two_names', M.needsTwoNames], ['no_letters', M.noLetters], ['no_free', M.noFree], ['none', M.noTemplate], ['permission', M.notAllowed]] as const) {
      type(nameBox(), `Name for ${reason}`);
      await pass(400);
      await questions.at(-1)!.answer({ ok: false, reason });
      expect([box().value, line().textContent]).toEqual(['', message]);
    }
    type(nameBox(), 'Somebody Else');
    await pass(400);
    await questions.at(-1)!.fail();
    expect([box().value, line().textContent, createButton().disabled]).toEqual(['', M.failed, true]);
    type(box(), 'somebody@example.com');
    expect([line().textContent, createButton().disabled]).toEqual([M.start, false]);
    // After a press, an address that is there stays when no new one can be made.
    await press(M.generate);
    await questions.at(-1)!.answer({ ok: false, reason: 'no_free' });
    expect([box().value, line().textContent]).toEqual(['somebody@example.com', M.noFree]);
  });

  it('a new hire from Recruitment keeps the address the candidate gave until HR presses the button', async () => {
    draw({ initial: { companyId: HARBOUR, fullName: 'Law Yi Wei', primaryEmail: 'candidate@example.net' } });
    await pass(5000);
    type(nameBox(), 'Law Yi Wei Alex');
    await pass(5000);
    expect([box().value, questions.length]).toEqual(['candidate@example.net', 0]);
    await press(M.generate);
    await questions[0].answer(found('lywa@example.com'));
    expect(box().value).toBe('lywa@example.com');
  });

  it('one that was taken in the meantime: the next free one is on the form, and pressing again sends it', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    await pass(400);
    await questions[0].answer(found('lyw@example.com'));
    actions.createDraftAction.mockResolvedValueOnce({ workEmail: { email: 'lyw@example.com', suggestion: 'lyw1@example.com' } });
    await press(W.createDraft);
    expect(box().value).toBe('lyw1@example.com');
    expect(line().textContent).toBe(text(M.replaced, { email: 'lyw@example.com', button: W.createDraft }));
    expect(onCreated).not.toHaveBeenCalled();
    await pass(5000);
    expect(questions, 'no further question').toHaveLength(1);
    await press(W.createDraft);
    expect(sent()).toMatchObject({ primaryEmail: 'lyw1@example.com', workEmailGenerated: true });
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('one HR typed that somebody has: it stays, marked, with the reason', async () => {
    draw();
    choose('Fictional Harbour');
    type(nameBox(), 'Law Yi Wei');
    type(box(), 'taken@example.com');
    actions.createDraftAction.mockResolvedValueOnce({ workEmail: { email: 'taken@example.com', suggestion: null } });
    await press(W.createDraft);
    expect([box().value, box().getAttribute('aria-invalid'), line().textContent]).toEqual(['taken@example.com', 'true', M.taken]);
    expect(onCreated).not.toHaveBeenCalled();
    type(box(), 'other@example.com');
    expect([box().getAttribute('aria-invalid'), line().textContent]).toEqual([null, M.start]);
  });
});

describe('a draft', () => {
  const data = { profile: { fullName: 'Law Yi Wei', primaryEmail: 'yiwei@example.com', employeeCode: 'HARB0007' }, employment: { companyId: HARBOUR, departmentId: 'dept-1', employmentType: 'full_time', hiredOn: '2026-12-29' }, payroll: { basicSalary: '2000', paymentMethod: 'cash' } };
  const draw = (offered = true) => render(intl(<EmployeeWizard today="2026-12-29" draftId="draft-1" reservedEmployeeCode="HARB0007" initialStep={1} initialData={data} workEmailOffered={offered}
    companies={[{ id: HARBOUR, label: 'Fictional Harbour' }]} departments={[{ id: 'dept-1', label: 'Fictional Department', companies: HARBOUR }]} businessUnits={[]} positions={[]} costCenters={[]} grades={[]} managers={[]}
    nationalityOptions={[]} profileOptions={{ salutation: [], religion: [], race: [] }} relationshipOptions={[]} countryOptions={[]} stateOptions={[]} />));
  const saved = () => actions.saveDraftAction.mock.calls.at(-1)!;

  it('without a template for its company it has no button and saves as before', async () => {
    draw(false);
    expect(screen.queryByRole('button', { name: M.generate, hidden: true })).toBeNull();
    type(box(), 'other@example.com');
    await press(W.saveDraft);
    expect(saved()).toHaveLength(3);
    expect(saved()[1]).toMatchObject({ profile: { primaryEmail: 'other@example.com' } });
  });

  it('changes the address only when HR presses the button, and says so', async () => {
    draw();
    expect(line().textContent).toBe(M.onlyWhenPressed);
    type(nameBox(), 'Tan Mei Ling');
    await pass(5000);
    expect([box().value, questions.length]).toEqual(['yiwei@example.com', 0]);
    await press(W.saveDraft);
    expect(saved()).toHaveLength(3);
    await press(M.generate);
    expect(questions[0].asked).toEqual({ companyId: HARBOUR, fullName: 'Tan Mei Ling', draftId: 'draft-1' });
    await questions[0].answer(found('tml@example.com'));
    expect(box().value).toBe('tml@example.com');
    await press(W.saveDraft);
    expect(saved().slice(2)).toEqual([1, true]);
    expect(saved()[1]).toMatchObject({ profile: { primaryEmail: 'tml@example.com' } });
  });

  it('a name changed while the button waits asks again for the name that is there now', async () => {
    draw();
    await press(M.generate);
    type(nameBox(), 'Tan Mei Ling');
    await questions[0].answer(found('lyw@example.com'));
    expect(box().value).toBe('yiwei@example.com');
    expect(questions[1].asked).toMatchObject({ fullName: 'Tan Mei Ling' });
    await questions[1].answer(found('tml@example.com'));
    expect(box().value).toBe('tml@example.com');
  });

  it('a save that finds the address taken puts the next free one on the form, or marks the typed one, and saves nothing', async () => {
    draw();
    await press(M.generate);
    await questions[0].answer(found('lyw@example.com'));
    actions.saveDraftAction.mockResolvedValueOnce({ workEmail: { email: 'lyw@example.com', suggestion: 'lyw1@example.com' } });
    await press(W.saveDraft);
    const words = text(M.replaced, { email: 'lyw@example.com', button: W.saveDraft });
    expect([box().value, line().textContent]).toEqual(['lyw1@example.com', words]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(document.body.textContent!.split(words)).toHaveLength(3);
    type(box(), 'taken@example.com');
    actions.saveDraftAction.mockResolvedValueOnce({ workEmail: { email: 'taken@example.com', suggestion: null } });
    await press(W.saveDraft);
    expect([box().value, box().getAttribute('aria-invalid'), line().textContent]).toEqual(['taken@example.com', 'true', M.taken]);
  });

  it('Activate does the same: the next free address when it was generated, a mark when it was typed', async () => {
    draw();
    const refusal = { ok: false, kind: 'validation', code: 'work_email_taken', fields: [{ tab: 'profile', field: 'primaryEmail' }] };
    actions.createEmployeeAction.mockResolvedValue(refusal);
    await press(W.activate);
    expect([box().value, box().getAttribute('aria-invalid'), questions.length]).toEqual(['yiwei@example.com', 'true', 0]);
    await press(M.generate);
    await questions[0].answer(found('lyw@example.com'));
    await press(W.activate);
    expect(questions[1].asked).toMatchObject({ draftId: 'draft-1' });
    await questions[1].answer(found('lyw1@example.com'));
    expect([box().value, line().textContent]).toEqual(['lyw1@example.com', text(M.replaced, { email: 'lyw@example.com', button: W.activate })]);
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('an existing employee', () => {
  const suggest = vi.fn();
  const draw = () => {
    suggest.mockImplementation((asked: Record<string, unknown>) => actions.suggestWorkEmailAction(asked));
    const heard = vi.fn();
    render(intl(
      <div>
        <form data-save-section="person"><input name="fullName" defaultValue="Law Yi Wei" aria-label="name" /></form>
        <form data-testid="contact" onInput={heard}><WorkEmailRecordField employmentId="emp-1" value="shared@example.com" suggest={suggest} /></form>
      </div>));
    return heard;
  };
  const posted = () => new FormData(screen.getByTestId<HTMLFormElement>('contact'));
  const field = () => document.querySelector<HTMLInputElement>('[data-testid="contact"] input:not([type="hidden"])')!;

  it('keeps its address until HR presses the button; the card hears of the change and the mark goes with the save', async () => {
    const heard = draw();
    expect([field().value, line().textContent, posted().get(WORK_EMAIL_GENERATED_FIELD)]).toEqual(['shared@example.com', M.onlyWhenPressed, '']);
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Tan Mei Ling' } });
    await pass(5000);
    expect(questions).toEqual([]);
    await press(M.generate);
    expect(questions[0].asked).toEqual({ employmentId: 'emp-1', fullName: 'Tan Mei Ling' });
    await questions[0].answer(found('tml@example.com'));
    expect(field().value).toBe('tml@example.com');
    expect(heard, 'so the page knows there is something to save').toHaveBeenCalled();
    expect([posted().get(field().name), posted().get(WORK_EMAIL_GENERATED_FIELD)]).toEqual(['tml@example.com', '1']);
    type(field(), 'meiling@example.com');
    expect([posted().get(WORK_EMAIL_GENERATED_FIELD), line().textContent]).toEqual(['', M.onlyWhenPressed]);
  });

  it('a late answer does not replace what was typed since', async () => {
    draw();
    await press(M.generate);
    type(field(), 'yiwei@example.com');
    await questions[0].answer(found('lyw@example.com'));
    expect([field().value, posted().get(WORK_EMAIL_GENERATED_FIELD)]).toEqual(['yiwei@example.com', '']);
  });
});
