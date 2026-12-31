/**
 * acf8325b — Application Rules worked by one list of steps, on the page before the change and on the page after it.
 *
 * Every step finds its field by the name it is posted as, which did not change, and chooses Limited, or opens a section, only where
 * the page has that choice. What each list of steps made the page BEFORE the change send, and how it drew the sections this change
 * leaves alone, is test/fixtures/application-rules-before-acf8325b.json (from 6369fb05c5104031a51461b7e0f5b0e4f24a67b1).
 * Fictional data only.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { vi } from 'vitest';
import en from '../../messages/en.json';
import ms from '../../messages/ms.json';
import ta from '../../messages/ta.json';
import th from '../../messages/th.json';
import vi_ from '../../messages/vi.json';
import zh from '../../messages/zh.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../../app/admin/leave-config/types/tab-save';
import { BASES, ID, KINDS, NAME, REASONS, type Case, type Limit, type Sent, type Step } from './application-rules-posts-acf8325b';
import { nothingChanges, workflowField } from './approval-workflow-field';
import { replacementLeaveType } from './follow-rl-credit-screens';

export const CATALOGUES = { en, ms, zh, ta, th, vi: vi_ } as const;
export type Locale = keyof typeof CATALOGUES;
export const LOCALES = Object.keys(CATALOGUES) as Locale[];

export const ruleType = (over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData =>
  replacementLeaveType({ id: ID, name: NAME, code: 'FICTIONAL', role: null, reasonOptions: REASONS, ...over });

export function mountRules(data: LeaveTypeTabsData, { locale = 'en', saveTab }: { locale?: Locale; saveTab?: SaveLeaveTypeTab } = {}) {
  const errors: string[] = [];
  const save = vi.fn<SaveLeaveTypeTab>(saveTab ?? (async (input) => ({ ok: true, saved: input.cards.length })));
  const page = (type: LeaveTypeTabsData) => (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]} onError={(e) => { errors.push(e.message); }}>
      <LeaveTypeTabs
        type={type}
        sweep={{ leaveTypeName: type.name, annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        approvalWorkflow={workflowField()}
        checkWorkflowAction={nothingChanges}
        view="application"
        leaveReasonsHref="/admin/leave-config/reasons"
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={save}
      />
    </NextIntlClientProvider>
  );
  const view = render(page(data));
  /** The page as it is drawn again after a save, from what is stored then. */
  return { container: view.container, errors, save, redraw: (type: LeaveTypeTabsData) => view.rerender(page(type)) };
}

type User = ReturnType<typeof userEvent.setup>;
/** The field that is posted under a name, not a marker and not the blank that stands in for a hidden one. */
export const field = <T extends HTMLElement = HTMLInputElement>(root: ParentNode, name: string, value?: string) => {
  const found = root.querySelector<T>(`:is(input:not([type="hidden"]), select, textarea)[name="${name}"]${value === undefined ? '' : `[value="${value}"]`}`);
  if (!found) throw new Error(`no field ${name}${value === undefined ? '' : ` = ${value}`}`);
  return found;
};
const limitChoice = (root: ParentNode, testId: string, value: 'limited' | 'unlimited') => root.querySelector<HTMLInputElement>(`[data-testid="${testId}"] input[type="radio"][value="${value}"]`);

export async function fill(user: User, input: HTMLElement, text: string | null) {
  await user.clear(input);
  if (text) await user.type(input, text);
}
async function tick(user: User, box: HTMLInputElement, on: boolean) {
  if (box.checked !== on) await user.click(box);
}

export async function doStep(user: User, root: HTMLElement, step: Step) {
  const limit = async (testId: string, max: string, counted: string, to: Limit) => {
    const choice = limitChoice(root, testId, to ? 'limited' : 'unlimited');
    if (choice) await user.click(choice);
    if (to || !choice) await fill(user, field(root, max), to?.max ?? null);
    if (to?.counts) await user.selectOptions(field(root, counted), to.counts);
  };
  switch (step[0]) {
    case 'minimum': return fill(user, field(root, 'minDaysPerApplication'), step[1]);
    case 'minimumMessage': return fill(user, field(root, 'customMessageMinDays'), step[1]);
    case 'consecutive': return limit('limit-consecutive', 'maxConsecutiveDays', 'maxConsecutiveUnit', step[1]);
    case 'year': return limit('limit-year', 'maxDaysPerLeaveYear', 'maxDaysPeriod', step[1]);
    case 'attachment': return user.click(field(root, 'requiresDocumentValue', step[1]));
    case 'document': {
      const { after, size, types, hrRemark } = step[1];
      if (after !== undefined) await fill(user, field(root, 'mandatoryAfterDays'), after);
      if (size !== undefined) await fill(user, field(root, 'maxFileSizeMb'), size);
      if (types) for (const box of root.querySelectorAll<HTMLInputElement>('input[name="allowedMimeType"]')) await tick(user, box, types.includes(box.value));
      if (hrRemark !== undefined) await tick(user, field(root, 'hrRemarkRequired'), hrRemark);
      return;
    }
    case 'reason': return user.click(field(root, 'leaveReasonSetting', step[1]));
    case 'apply':
      await tick(user, field(root, 'enableApplyNotice'), step[1] !== null);
      if (typeof step[1] === 'string') await fill(user, field(root, 'customMessageApplyNotice'), step[1]);
      return;
    case 'cancel':
      await tick(user, field(root, 'employeeCancelApproved'), step[1] !== null);
      if (step[1]?.notice !== undefined) await fill(user, field(root, 'cancelNoticeDays'), step[1].notice);
      if (step[1]?.approval) await user.selectOptions(field(root, 'cancelApproval'), step[1].approval);
      if (step[1]?.notify !== undefined) await tick(user, field(root, 'cancelNotify'), step[1].notify);
      return;
    case 'notice':
      await fill(user, field(root, 'minAdvanceDays'), step[1].days);
      if (step[1].counts) await user.selectOptions(field(root, 'minAdvanceDayType'), step[1].counts);
      return;
    case 'backdating': return fill(user, field(root, 'backdatingLimitDays'), step[1]);
    case 'counting': return void (await user.selectOptions(field(root, 'countingValue'), step[1]));
    case 'dayType': return user.click(field(root, `dayType_${step[1]}`));
  }
}

export const barButton = (name: string) => within(screen.getByTestId('tab-save-bar')).getByRole('button', { name }) as HTMLButtonElement;

export async function pressSave(user: User, save: ReturnType<typeof mountRules>['save']): Promise<Sent> {
  const before = save.mock.calls.length;
  const button = barButton(en.admin.leave.save);
  await waitFor(() => { if (button.disabled) throw new Error('nothing to save'); });
  await user.click(button);
  await waitFor(() => { if (save.mock.calls.length !== before + 1) throw new Error('nothing was sent'); });
  return save.mock.calls[before][0].cards.map((card) => ({ kind: card.kind, entries: ('entries' in card ? card.entries : []) as [string, string][] }));
}
export async function sentFor(c: Case): Promise<{ sent: Sent; errors: string[] }> {
  const user = userEvent.setup();
  const { container, save, errors } = mountRules(ruleType({ ...BASES[c.base], ...(c.kind ? KINDS[c.kind] : {}) }));
  for (const step of c.steps) await doStep(user, container, step);
  return { sent: await pressSave(user, save), errors };
}

/** The sections acf8325b leaves as they were, and the leave types they are drawn for. Leave Duration Calculation was one of them until
 *  54667f1a (revision 2) took its company line and its help lines away (test/half-shift-deduction-card-c3d7050f.dom.test.tsx). */
export const UNTOUCHED = ['step1-minimum-notice', 'step1-emergency-timing', 'step1-backdated-leave'] as const;
export const DRAWN_FOR: Record<string, Partial<LeaveTypeTabsData>> = {
  'nothing set': { offersEmergencyLeave: false },
  'everything set': { ...BASES.on, offersEmergencyLeave: true },
  'calendar days, with ticks': { ...BASES.on, counting: 'calendar_days' },
  'with applications': { ...BASES.on, hasApplications: true },
  'Annual Leave': { ...BASES.on, ...KINDS.annual },
  'Emergency Leave': { ...BASES.on, ...KINDS.emergency },
  'Replacement Leave': { ...BASES.on, ...KINDS.replacement },
};
/** The markup of those sections. The ids React makes up are counted anew, so another component above them changes nothing. 10581fd1: a
 *  card's form leaves the browser's own field messages to the one Save (`novalidate`), which draws nothing. */
export function untouchedMarkup(over: Partial<LeaveTypeTabsData>, locale: Locale): Record<string, string> {
  const { container } = mountRules(ruleType(over), { locale });
  const out: Record<string, string> = {};
  for (const testId of UNTOUCHED) {
    const section = container.querySelector(`[data-testid="${testId}"]`);
    if (!section) continue;
    const seen = new Map<string, string>();
    out[testId] = section.outerHTML.replaceAll(' novalidate=""', '').replace(/_[rR]_[0-9a-z]+_|«[rR][0-9a-z]+»|:[rR][0-9a-z]+:/g, (id) => seen.get(id) ?? (seen.set(id, `id${seen.size + 1}`), seen.get(id)!));
  }
  return out;
}
