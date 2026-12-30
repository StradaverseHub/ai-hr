/**
 * Board 86f2a191 — the ordered list of approval workflows on the screen, for the tests that use it as a person does: fictional rows as
 * the page hands them over, and stand-ins for its six server actions. A test file that uses it must mock `next/navigation` and
 * `sonner`. Used by a rendered test in a real browser too, so it does not import @testing-library/user-event. All names are invented.
 */
import * as React from 'react';
import { vi, type Mock } from 'vitest';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import ms from '../../messages/ms.json';
import ta from '../../messages/ta.json';
import th from '../../messages/th.json';
import vi_ from '../../messages/vi.json';
import zh from '../../messages/zh.json';
import { LeaveWorkflowList, type WorkflowListActions, type WorkflowRow } from '../../app/admin/leave-config/approval-chains/workflow-list';
import type { LeaveWorkflowEmployeeMatch } from '../../core/leave-workflow-list';

export const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
export type Locale = keyof typeof CATALOGUES;
export const LOCALES = Object.keys(CATALOGUES) as Locale[];
export const W = en.leaveApprovalTemplates.workflows;
export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));

const id = (n: number) => `0aaaaaaa-0000-4000-8000-0086f2a191${String(n).padStart(2, '0')}`;
export const RETAIL = id(1), MANAGEMENT = id(2), STANDARD = id(3), BRANCH = id(4), FACTORY = id(5);
export const workflowRow = (over: Partial<WorkflowRow> & Pick<WorkflowRow, 'id' | 'code' | 'name'>): WorkflowRow => ({
  active: true, levels: 2, companies: { all: false, first: ['Cendana Retail'], more: 0, others: false }, reach: { allCompanies: false, companyIds: ['0'], everyone: true },
  behind: [], mine: true, deletable: false, chosenBy: null, ...over });
/** Four active workflows and an archived one, for an administrator of every company. The last active one can never be reached. */
export const ROWS: WorkflowRow[] = [
  workflowRow({ id: RETAIL, code: 'RT-01', name: 'Retail Approval', reach: { allCompanies: false, companyIds: ['0'], everyone: false } }),
  workflowRow({ id: MANAGEMENT, code: 'MG-01', name: 'Management Approval', levels: 3, companies: { all: false, first: ['Cendana Retail', 'Cendana Foods'], more: 3, others: false },
    reach: { allCompanies: false, companyIds: ['0', '1', '2', '3', '4'], everyone: false }, chosenBy: 'Annual Leave' }),
  workflowRow({ id: STANDARD, code: 'WF-001', name: 'Standard Leave Approval', companies: { all: true, first: [], more: 0, others: false }, reach: { allCompanies: true, companyIds: [], everyone: true } }),
  workflowRow({ id: BRANCH, code: 'WF-002', name: 'Old Branch Approval', deletable: true, reach: { allCompanies: false, companyIds: ['1'], everyone: true }, behind: ['Standard Leave Approval'] }),
  workflowRow({ id: FACTORY, code: 'FM-01', name: 'Factory Approval', active: false, reach: null }),
];
export const AINA: LeaveWorkflowEmployeeMatch = { name: 'Aina Rahman', employeeCode: 'CHCE0067', workflowId: RETAIL, leaveTypes: [] };

export type Actions = { [K in keyof WorkflowListActions]: Mock<WorkflowListActions[K]> };
export function listActions(over: Partial<WorkflowListActions> = {}): Actions {
  const named = async (workflow: string) => ({ ok: true as const, value: { name: ROWS.find((row) => row.id === workflow)?.name ?? '' } });
  return {
    saveOrder: vi.fn<WorkflowListActions['saveOrder']>(over.saveOrder ?? (async ({ version }) => ({ ok: true, version: version + 1 }))),
    searchEmployees: vi.fn<WorkflowListActions['searchEmployees']>(over.searchEmployees ?? (async () => ({ ok: true, value: { tooMany: false, employees: [] } }))),
    checkArchive: vi.fn<WorkflowListActions['checkArchive']>(over.checkArchive ?? (async () => ({ ok: true, value: { uncovered: 0 } }))),
    archive: vi.fn<WorkflowListActions['archive']>(over.archive ?? named),
    restore: vi.fn<WorkflowListActions['restore']>(over.restore ?? named),
    remove: vi.fn<WorkflowListActions['remove']>(over.remove ?? named),
  };
}

export function mountWorkflowList(o: { rows?: WorkflowRow[]; version?: number; locale?: Locale; actions?: Partial<WorkflowListActions>; frame?: (list: React.ReactNode) => React.ReactNode } = {}) {
  const locale = o.locale ?? 'en', errors: string[] = [], actions = listActions(o.actions), frame = o.frame ?? ((list: React.ReactNode) => list);
  const tree = (rows: WorkflowRow[], version: number) => (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never} onError={(e) => { errors.push(String((e as Error).message ?? e)); }}>
      {frame(<LeaveWorkflowList rows={rows} version={version} actions={actions} />)}
    </NextIntlClientProvider>
  );
  const view = render(tree(o.rows ?? ROWS, o.version ?? 7));
  return { ...view, errors, actions, /** What the page draws after it has read the list again. */ reread: (rows: WorkflowRow[], version: number) => view.rerender(tree(rows, version)) };
}

export const rowOf = (workflow: string) => document.querySelector<HTMLElement>(`[data-workflow="${workflow}"]`)!;
export const orderShown = () => [...document.querySelectorAll('[data-workflow]')].map((row) => row.getAttribute('data-workflow'));
export const handleOf = (workflow: string) => rowOf(workflow).querySelector<HTMLButtonElement>('button')!;
export const bar = () => document.querySelector<HTMLElement>('[data-testid="workflow-order-bar"]')!;
