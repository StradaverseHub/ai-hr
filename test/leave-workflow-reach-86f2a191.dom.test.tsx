/**
 * Board 86f2a191 — what a workflow says when the ones above it already cover everyone: the list and the View page say the same sentence,
 * in six languages. A workflow that leave types chose is still used for them, so neither page may call it unreached. Fictional names only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const state = vi.hoisted(() => ({ locale: 'en', messageErrors: [] as string[] }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return { getTranslations: async (namespace: string) => createTranslator({ locale: state.locale, messages: await messagesForLocale(state.locale as never), namespace: namespace as never,
    onError: (error) => { state.messageErrors.push(String(error)); } }) };
});
// The View page's reads and its Preview, which asks the server; neither has a part in the sentence.
vi.mock('../packs/leave/service', () => ({ readEmployeePicks: async () => [] }));
vi.mock('../core/read', () => ({ listLeaveTypes: async () => [] }));
vi.mock('../app/admin/leave-approval/actions', () => ({ previewApprovalTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave-config/employee-picker-actions', () => ({ searchEmployeePicksAction: vi.fn() }));
vi.mock('../app/admin/leave-config/approval-chains/template-preview', () => ({ TemplatePreviewPanel: () => null }));

import { choosingLeaveTypeWords } from '../app/admin/leave-config/approval-chains/page-data';
import { WorkflowView } from '../app/admin/leave-config/approval-chains/workflow-view';
import type { LeaveWorkflow } from '../core/leave-workflow-list';
import { BRANCH, CATALOGUES, LOCALES, mountWorkflowList, rowOf, workflowRow, type Locale } from './helpers/leave-workflow-list-view';

const ABOVE = 'Standard Leave Approval';
const ANNUAL = { id: '1', name: 'Annual Leave', inactive: false }, OLD = { id: '2', name: 'Study Leave', inactive: true };
type Case = Pick<LeaveWorkflow, 'behind' | 'chosenBy'>;

async function onTheList({ behind, chosenBy }: Case, locale: Locale): Promise<string | null> {
  const { namesOf } = await choosingLeaveTypeWords();
  const { errors } = mountWorkflowList({ locale, rows: [workflowRow({ id: BRANCH, code: 'WF-002', name: 'Old Branch Approval', behind, chosenBy: chosenBy.length ? namesOf(chosenBy) : null })] });
  const said = within(rowOf(BRANCH)).queryByTestId('workflow-note')?.textContent ?? null;
  expect(errors).toEqual([]);
  cleanup();
  return said;
}
async function onTheViewPage({ behind, chosenBy }: Case, locale: Locale): Promise<string | null> {
  const workflow: LeaveWorkflow = { id: BRANCH, code: 'WF-002', name: 'Old Branch Approval', description: null, levels: [], cc: [], active: true, place: 4, allCompanies: true, companies: [], otherCompanies: false,
    eligibility: {}, mine: true, deletable: false, behind, chosenBy };
  const page = await WorkflowView({ s: {} as never, detail: { everyCompany: true, onlyCompany: null, nextCode: 'WF-003', workflow, labels: {} }, workflow });
  render(<NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>{page}</NextIntlClientProvider>);
  const priority = screen.getByText(CATALOGUES[locale].leaveApprovalTemplates.workflows.column.priority, { selector: 'dt' }).nextElementSibling!;
  expect(priority.textContent!.startsWith('4')).toBe(true);
  const said = priority.querySelector('span')?.textContent ?? null;
  cleanup();
  return said;
}

afterEach(() => { cleanup(); state.locale = 'en'; state.messageErrors.length = 0; });

describe('a workflow behind one that covers everyone', () => {
  it.each<[string, Case, string | null]>([
    ['nobody reaches it', { behind: [ABOVE], chosenBy: [] }, 'Not reached: Standard Leave Approval above covers everyone.'],
    ['leave types use it', { behind: [ABOVE], chosenBy: [ANNUAL, OLD] }, 'Used only for Annual Leave, Study Leave (inactive): Standard Leave Approval above covers everyone.'],
    ['two workflows together cover everyone', { behind: [ABOVE, 'Factory Approval'], chosenBy: [ANNUAL] }, 'Used only for Annual Leave: Standard Leave Approval, Factory Approval above cover everyone.'],
    ['it is reached', { behind: [], chosenBy: [ANNUAL] }, null],
  ])('%s', async (_name, one, words) => {
    expect([await onTheList(one, 'en'), await onTheViewPage(one, 'en')]).toEqual([words, words]);
    expect(state.messageErrors).toEqual([]);
  });

  it.each(LOCALES)('says the same on both pages: %s', async (locale) => {
    state.locale = locale;
    const said = [];
    for (const chosenBy of [[], [ANNUAL]]) {
      const [list, view] = [await onTheList({ behind: [ABOVE], chosenBy }, locale), await onTheViewPage({ behind: [ABOVE], chosenBy }, locale)];
      expect(view).toBe(list);
      expect(list).toContain(ABOVE);
      expect(list!.includes('Annual Leave')).toBe(chosenBy.length > 0);
      said.push(list);
    }
    expect(new Set(said).size).toBe(2);
    expect(state.messageErrors).toEqual([]);
  });
});
