/**
 * Board ba72bef2 — the Approval section of a leave type, as an administrator uses it (approved plan, revision 2):
 *   · one field that can only choose: in every state, the one where no workflow exists included, there is no control that adds,
 *     changes or copies a workflow, a typed name is only a search, and the card posts the chosen id and nothing else;
 *   · choosing, searching and clearing by mouse and by keyboard;
 *   · what each state says: chosen, nothing chosen, none available, no longer available, read-only, Emergency Leave;
 *   · a choice that changes who approves is confirmed first, with who approves now and after by company; one that changes
 *     nobody is saved without a question; a check that fails or refuses saves nothing and says why on the card;
 *   · per-date approval stays below it, a card of its own;
 *   · on Settings > Approval Workflow an assignment of a leave type with its own workflow says "Not used" and why.
 * Mounted under the shipping catalogues in six languages with next-intl's onError collected, so a missing message fails here.
 * Where things stand on the page is test/leave-type-workflow-ba72bef2.browser.test.tsx; what is stored and who approves is
 * test/leave-type-workflow-ba72bef2-db.test.ts. Fictional names only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ApprovalAssignmentManager, type AssignmentRow, type TemplateManagerLabels } from '../app/admin/leave-approval/template-manager';
import { LeaveTypeTabs } from '../app/admin/leave-config/types/leave-type-tabs';
import type { ApprovalWorkflowFieldData, CheckLeaveTypeWorkflow } from '../app/admin/leave-config/types/approval-workflow-field';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { MANAGEMENT, STANDARD, THREE_STEP, nothingChanges, workflowField } from './helpers/approval-workflow-field';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const W = en.admin.leaveTypeWorkflow;
const LIST = '/admin/leave-config/approval-chains';
const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-0000ba72bef2';
const NAME = 'Fictional Study Leave';
const RETIRED = { id: '0ddddddd-0000-4000-8000-0000ba72bef9', name: 'Fictional Retired Approval' };

const STATES: Record<string, Partial<ApprovalWorkflowFieldData>> = {
  'nothing chosen': {},
  chosen: { chosen: { id: THREE_STEP.id, name: THREE_STEP.name } },
  'none exists': { options: [] },
  'no longer available': { chosen: RETIRED },
  'no longer available, and no other': { options: [], chosen: RETIRED },
  'read only': { chosen: { id: STANDARD.id, name: STANDARD.name }, mayChoose: false },
  'read only, nothing chosen': { mayChoose: false },
  'read only, none exists': { options: [], mayChoose: false },
  'read only, no longer available': { chosen: RETIRED, mayChoose: false },
  'Emergency Leave': { recordsOtherTypes: true },
};

const saveSpy = () => vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
function mount(over: Partial<ApprovalWorkflowFieldData> = {}, o: { locale?: Locale; saveTab?: SaveLeaveTypeTab; check?: CheckLeaveTypeWorkflow } = {}) {
  const locale = o.locale ?? 'en';
  const errors: string[] = [];
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}
      onError={(e) => { errors.push(String((e as Error).message ?? e)); }}>
      <LeaveTypeTabs
        type={replacementLeaveType({ id: LEAVE_TYPE, name: NAME, code: 'STUDY_FIC', role: null })}
        sweep={{ leaveTypeName: NAME, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        balanceSourceOptions={[]}
        approvalWorkflow={workflowField(over)}
        checkWorkflowAction={o.check ?? nothingChanges}
        openTab="approvers"
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={o.saveTab ?? saveSpy()}
      />
    </NextIntlClientProvider>,
  );
  return { errors, field: screen.getByTestId('approval-workflow-field'), section: document.querySelector<HTMLElement>('[data-step-section="approvers"]')! };
}
const trigger = () => screen.getByRole('button', { name: W.label });
const posted = (field: HTMLElement) => field.querySelector<HTMLInputElement>('input[name="approvalTemplateId"]')!.value;
const result = () => screen.getByTestId('approval-workflow-result');
/** The field's own list; the page has ordinary dropdowns with options of their own. */
const options = () => within(screen.getByRole('listbox')).queryAllByRole('option');
const save = () => within(screen.getByTestId('tab-save-bar')).getByRole<HTMLButtonElement>('button', { name: en.admin.leave.save });
async function choose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(trigger());
  await user.click(await screen.findByRole('option', { name }));
}
async function pressSave(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(save().disabled).toBe(false));
  await user.click(save());
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('ba72bef2 · the field can only choose', () => {
  it.each(Object.entries(STATES))('%s: no control adds, changes or copies a workflow, and the only link opens the list', async (_state, over) => {
    const user = userEvent.setup();
    const { field, errors } = mount(over);
    const controls = () => [...field.querySelectorAll<HTMLElement>('button, a, select, textarea, input:not([type="hidden"])')];
    const allowed = new Set([W.label, W.clear, W.search]);
    const check = () => {
      expect(controls().length, 'non-vacuous').toBeGreaterThan(0);
      for (const el of controls()) {
        if (el.tagName === 'A') expect(el.getAttribute('href')).toBe(LIST);
        else {
          const name = el.getAttribute('aria-label') ?? (el as HTMLInputElement).labels?.[0]?.textContent?.trim() ?? '';
          expect(allowed.has(name), `"${name || el.outerHTML.slice(0, 80)}" is not one of the field's three controls`).toBe(true);
        }
      }
    };
    check();
    const button = within(field).queryByRole<HTMLButtonElement>('button', { name: W.label });
    if (over.mayChoose === false) {
      expect(button, 'nothing to press').toBeNull();
      expect(field.querySelector('form, [name]'), 'and nothing to post').toBeNull();
    } else if (over.options?.length === 0 && !over.chosen) {
      expect(button!.disabled).toBe(true);
    } else {
      await user.click(button!);
      expect(await screen.findByRole('combobox', { name: W.search })).toBeTruthy();
      check();
      const names = options().map((o) => o.textContent);
      expect(names, 'only the workflows that exist').toEqual([
        ...(over.chosen === RETIRED ? [`${RETIRED.name} (not available)`] : []), ...(over.options ?? [STANDARD, MANAGEMENT, THREE_STEP]).map((o) => o.name),
      ]);
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('what is typed is only a search: "Manager and Fin" matches nothing, offers nothing, and stores nothing', async () => {
    const user = userEvent.setup();
    const { field } = mount();
    await user.click(trigger());
    const search = await screen.findByRole<HTMLInputElement>('combobox', { name: W.search });
    await user.type(search, 'Manager and Fin');
    expect(options()).toEqual([]);
    expect(within(screen.getByRole('listbox')).getByText('No matching workflow')).toBeTruthy();
    expect(within(field).queryAllByRole('button').filter((el) => el !== trigger()), 'no Add, no Create').toEqual([]);
    await user.keyboard('{Enter}');
    expect(posted(field)).toBe('');
    expect([...field.querySelectorAll('[name]')].some((el) => (el as HTMLInputElement).value === 'Manager and Fin')).toBe(false);
    await user.keyboard('{Escape}');
    expect(trigger().textContent).toContain('Not chosen');
    expect(save().disabled, 'nothing changed').toBe(true);
  });

  it('the card posts the leave type, its marker and the chosen id, and nothing about the workflow itself', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { field } = mount({}, { saveTab });
    await choose(user, MANAGEMENT.name);
    expect(posted(field)).toBe(MANAGEMENT.id);
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(saveTab.mock.calls[0][0]).toMatchObject({ leaveTypeId: LEAVE_TYPE, cards: [{ kind: 'type', entries: [
      ['id', LEAVE_TYPE], ['name', NAME], ['approvalWorkflow', '1'], ['approvalTemplateId', MANAGEMENT.id],
    ] }] });
  });
});

describe('ba72bef2 · choosing, searching and clearing', () => {
  it('by mouse: the steps of the chosen workflow in order, then cleared back to the order in Settings', async () => {
    const user = userEvent.setup();
    const { field } = mount();
    await choose(user, THREE_STEP.name);
    expect(trigger().textContent).toContain(THREE_STEP.name);
    const steps = within(result()).getByRole('list', { name: 'Approval steps' });
    expect(steps.tagName, 'numbered').toBe('OL');
    expect(within(steps).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Direct Superior', 'Department Head', 'HR']);
    await user.click(within(field).getByRole('button', { name: W.clear }));
    expect(posted(field)).toBe('');
    expect(document.activeElement, 'the focus stays on the field').toBe(trigger());
    expect(result().textContent).toBe('Applications follow the order in Settings > Approval Workflow.');
    expect(within(field).queryByRole('button', { name: W.clear }), 'nothing left to clear').toBeNull();
  });

  it('by keyboard only, with many workflows', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `0ddddddd-0000-4000-8000-0000ba72c${String(i).padStart(3, '0')}`, name: `Fictional Workflow ${i + 1}`, steps: ['HR'] }));
    const { field } = mount({ options: many });
    trigger().focus();
    await user.keyboard('{Enter}');
    const search = await screen.findByRole<HTMLInputElement>('combobox', { name: W.search });
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(options()).toHaveLength(60);
    await user.keyboard('workflow 4');
    expect(options().map((o) => o.textContent)).toEqual(['4', ...Array.from({ length: 10 }, (_, i) => `4${i}`)].map((n) => `Fictional Workflow ${n}`));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(posted(field)).toBe(many[40].id);
    expect(document.activeElement).toBe(trigger());
    await user.tab();
    expect(document.activeElement, 'the next stop is Clear').toBe(within(field).getByRole('button', { name: W.clear }));
    await user.keyboard('{Enter}');
    expect(posted(field)).toBe('');
  });
});

describe('ba72bef2 · what each state says', () => {
  it('nothing chosen, none exists, no longer available, Emergency Leave', () => {
    mount();
    expect(trigger().textContent).toContain('Not chosen');
    expect(result().textContent).toBe('Applications follow the order in Settings > Approval Workflow.');
    expect(within(result()).getByRole('link', { name: 'Settings > Approval Workflow' }).getAttribute('href')).toBe(LIST);
    expect(screen.queryByTestId('approval-workflow-emergency')).toBeNull();
    cleanup();

    mount(STATES['none exists']);
    expect(trigger()).toHaveProperty('disabled', true);
    expect(trigger().textContent).toContain('No workflow available');
    expect(result().textContent).toBe('Approval workflows are managed in Settings > Approval Workflow.');
    expect(within(result()).getByRole('link').getAttribute('href'), 'the list, not the page that adds one').toBe(LIST);
    cleanup();

    const { field } = mount(STATES['no longer available']);
    expect(trigger().textContent).toContain('Fictional Retired Approval (not available)');
    expect(trigger().getAttribute('aria-invalid')).toBe('true');
    expect(result().textContent).toBe('This workflow is no longer available. Choose another one.');
    expect(posted(field), 'opening the page changes nothing').toBe(RETIRED.id);
    expect(save().disabled).toBe(true);
    cleanup();

    mount(STATES['Emergency Leave']);
    expect(screen.getByTestId('approval-workflow-emergency').textContent).toBe(W.emergencyNote);
  });

  it('an administrator of some companies reads the choice and its steps, and still changes per-date approval on the same tab', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { field, section } = mount(STATES['read only'], { saveTab });
    const box = within(field).getByRole<HTMLInputElement>('textbox', { name: W.label });
    expect(box.readOnly).toBe(true);
    expect(box.value).toBe(STANDARD.name);
    expect(field.textContent).toContain('Only an administrator of every company can change this.');
    expect(within(result()).getAllByRole('listitem').map((li) => li.textContent)).toEqual(STANDARD.steps);
    await user.click(within(section).getByRole('checkbox', { name: en.admin.leave.perDateApprovalLabel }));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    const { cards } = saveTab.mock.calls[0][0];
    expect(cards, 'the workflow is not among what is sent').toHaveLength(1);
    expect('entries' in cards[0] && Object.fromEntries(cards[0].entries)).toMatchObject({ partialApproval: '1', perDateApproval: 'on' });
  });

  it('per-date approval stays on the section, below the field, as a card of its own', () => {
    const { field, section } = mount();
    const perDate = within(section).getByRole('checkbox', { name: en.admin.leave.perDateApprovalLabel });
    expect(field.compareDocumentPosition(perDate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(perDate.closest('form')).not.toBe(field.querySelector('form'));
    expect(within(section).getByText(en.admin.leaveConfigTypes.tab.approvers), 'the section is called Approval').toBeTruthy();
    expect(en.admin.leaveConfigTypes.tab.approvers).toBe('Approval');
  });

  it.each(LOCALES)('%s — every state and the confirmation are worded, none missing', async (locale) => {
    const m = CATALOGUES[locale].admin.leaveTypeWorkflow;
    for (const [state, over] of Object.entries(STATES)) {
      const { errors, field } = mount(over, { locale });
      expect(field.textContent, state).toContain(m.label);
      expect(field.textContent, `${state}: no unfilled word`).not.toMatch(/\[\[|\{[a-z]+\}/i);
      expect(errors, `${state}\n${errors.join('\n')}`).toEqual([]);
      cleanup();
    }
    const user = userEvent.setup();
    const { errors } = mount({ chosen: { id: STANDARD.id, name: STANDARD.name } }, { locale, check: twoCompaniesChange });
    await user.click(screen.getByRole('button', { name: m.clear }));
    const bar = within(screen.getByTestId('tab-save-bar'));
    const saveButton = bar.getByRole<HTMLButtonElement>('button', { name: CATALOGUES[locale].admin.leave.save });
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    await user.click(saveButton);
    const dialog = await screen.findByRole('alertdialog', { name: m.confirm.title });
    for (const words of [m.confirm.body, m.confirm.now, m.confirm.after, m.confirm.depends]) expect(dialog.textContent).toContain(words);
    expect(dialog.textContent).not.toMatch(/\[\[|\{[a-z]+\}/i);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

const twoCompaniesChange: CheckLeaveTypeWorkflow = async () => ({
  ok: true,
  changed: [
    { companies: ['Fictional First Sdn Bhd', 'Fictional Second Sdn Bhd'],
      now: [{ workflow: STANDARD.name, steps: 'Direct Superior → HR', cc: null }],
      after: [{ workflow: THREE_STEP.name, steps: 'Direct Superior → Department Head → HR', cc: 'Fictional Aina' }] },
    { companies: ['Fictional Third Sdn Bhd'],
      now: [{ workflow: null, steps: 'HR', cc: null }, { workflow: MANAGEMENT.name, steps: 'Direct Superior → Business Unit Head', cc: null }],
      after: [{ workflow: THREE_STEP.name, steps: 'Direct Superior → Department Head → HR', cc: 'Fictional Aina' }] },
  ],
  unchanged: 2,
});

describe('ba72bef2 · a choice that changes who approves is confirmed first', () => {
  it('shows who approves now and after, by company; Cancel saves nothing, Save saves', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const check = vi.fn<CheckLeaveTypeWorkflow>(twoCompaniesChange);
    const { field } = mount({}, { saveTab, check });
    await choose(user, THREE_STEP.name);
    expect(check, 'nothing is asked while HR is choosing').not.toHaveBeenCalled();
    await pressSave(user);
    const dialog = await screen.findByRole('alertdialog', { name: 'Change who approves?' });
    expect(check.mock.calls).toEqual([[LEAVE_TYPE, THREE_STEP.id]]);
    expect(dialog.textContent).toContain('New applications follow the new approvers. Applications already submitted keep theirs.');
    const rows = within(within(dialog).getByTestId('approval-workflow-change')).getAllByRole('listitem').filter((li) => li.querySelector('dl'));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toBe('Fictional First Sdn Bhd, Fictional Second Sdn BhdNowStandard Leave Approval: Direct Superior → HR'
      + 'AfterThree-Step Approval: Direct Superior → Department Head → HRCC: Fictional Aina');
    expect(rows[1].textContent, 'more than one answer today').toContain('Depending on the employee or the number of days:HRManagement Approval: Direct Superior → Business Unit Head');
    expect(dialog.textContent).toContain('No change in 2 other companies.');
    expect(saveTab).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(saveTab).not.toHaveBeenCalled();
    expect(posted(field), 'the choice is still there to save or discard').toBe(THREE_STEP.id);
    expect(document.activeElement).toBe(save());

    await pressSave(user);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: W.confirm.save }));
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('tab-save-bar').textContent).toContain(en.admin.leaveConfigTypes.saveBar.saved));
  });

  it('asks about clearing too, and asks nothing when nobody\'s approver changes or when only another card changed', async () => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const check = vi.fn<CheckLeaveTypeWorkflow>(nothingChanges);
    const { field, section } = mount({ chosen: { id: STANDARD.id, name: STANDARD.name } }, { saveTab, check });
    await user.click(within(section).getByRole('checkbox', { name: en.admin.leave.perDateApprovalLabel }));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(check).not.toHaveBeenCalled();
    await user.click(within(field).getByRole('button', { name: W.clear }));
    await pressSave(user);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(2));
    expect(check.mock.calls).toEqual([[LEAVE_TYPE, null]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each<[string, CheckLeaveTypeWorkflow, string]>([
    ['the server refuses the workflow', async () => ({ ok: false, error: W.refused.unavailable }), W.refused.unavailable],
    ['the check cannot be made', async () => { throw new Error('offline'); }, W.confirm.failed],
  ])('%s: nothing is saved, and the card says why', async (_when, check, words) => {
    const user = userEvent.setup();
    const saveTab = saveSpy();
    const { field } = mount({}, { saveTab, check });
    await choose(user, STANDARD.name);
    await pressSave(user);
    await waitFor(() => expect(within(field).getByRole('alert').textContent).toBe(words));
    expect(screen.getByTestId('step-marker-failed-approvers')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(saveTab).not.toHaveBeenCalled();
  });
});

describe('ba72bef2 · Settings > Approval Workflow marks the assignments a leave type\'s own workflow replaces', () => {
  it.each(LOCALES)('%s — "Not used" with the reason, on those assignments only, and they can still be removed', (locale) => {
    const chosen = CATALOGUES[locale].leaveApprovalTemplates.chosen;
    const errors: string[] = [];
    // Every other label of the card is its own key, so only the words under test can match.
    const labels = new Proxy({ assignmentNotUsed: chosen.assignmentNotUsed, assignmentNotUsedHelp: chosen.assignmentNotUsedHelp } as Record<string, string>, {
      get: (own, key) => own[key as string] ?? String(key),
    }) as unknown as TemplateManagerLabels;
    const row = (n: number, notUsed: boolean): AssignmentRow => ({
      ruleId: `rule-${n}`, templateId: STANDARD.id, companyId: 'first', leaveTypeId: `type-${n}`, gradeId: null, gradeGroupId: null, employmentType: null, minDays: null, maxDays: null, notUsed,
    });
    const { container } = render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never} onError={(e) => { errors.push(String((e as Error).message ?? e)); }}>
        <ApprovalAssignmentManager
          templates={[]}
          assignments={[row(1, true), row(2, false)]}
          companies={[{ id: 'first', label: 'Fictional First Sdn Bhd' }]}
          leaveTypes={[{ id: 'type-1', label: 'Fictional Study Leave' }, { id: 'type-2', label: 'Fictional Sick Leave' }]}
          grades={[]}
          eligibilityRules={[]}
          actions={{ assign: async () => {}, unassign: async () => {} }}
          labels={labels}
        />
      </NextIntlClientProvider>,
    );
    const rows = [...container.querySelectorAll<HTMLElement>('details li')];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain(chosen.assignmentNotUsed);
    expect(rows[0].textContent).toContain(chosen.assignmentNotUsedHelp);
    expect(rows[1].textContent, 'an assignment that decides has no mark').not.toContain(chosen.assignmentNotUsed);
    for (const li of rows) expect(within(li).getByText('unassign'), 'still there to remove').toBeTruthy();
    expect(container.querySelector('summary')!.textContent, 'and on the closed line').toContain(chosen.assignmentNotUsed);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
