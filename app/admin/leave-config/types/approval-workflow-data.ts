import 'server-only';
import type { SessionContext } from '@/db/client';
import type { ApprovalTemplate } from '@/core/leave-approval-template-fields';
import { leaveTypeRecordsOtherTypes, mayChooseLeaveTypeWorkflow } from '@/core/leave-type-workflow';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { readEmployeePicks } from '@/packs/leave/service';
import { approvalTemplateLabels } from '../approval-chains/labels';
import { levelInWords } from '../approval-chains/level-words';
import { namedInTemplates } from '../approval-chains/page-data';
import type { ApprovalWorkflowFieldData } from './approval-workflow-field';

/**
 * ba72bef2 — what the Approval Workflow field of one leave type shows: the organisation's workflows, which the page has read
 * (core/leave-type-screen.ts), and one read for the names of the people their levels name, whatever the number of companies,
 * workflows or employees. The levels are in the words of the Approval Workflow page.
 */
export async function approvalWorkflowOf(
  s: SessionContext,
  type: { role: string | null; code: string; balanceSourceTypeId: string | null },
  chosenId: string | null,
  workflows: readonly ApprovalTemplate[],
): Promise<ApprovalWorkflowFieldData> {
  const available = workflows.filter((w) => w.active && w.levels.length > 0);
  const [people, { kindLabels, words }] = await Promise.all([
    readEmployeePicks(s, namedInTemplates(available.map(({ levels }) => ({ levels, cc: [] })))),
    approvalTemplateLabels(),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const chosen = chosenId === null ? undefined : workflows.find((w) => w.id === chosenId);
  return {
    options: available.map((w) => ({ id: w.id, name: w.name, steps: w.levels.map((level) => levelInWords(level, words, kindLabels, (id) => names.get(id) ?? null)) })),
    chosen: chosen ? { id: chosen.id, name: chosen.name } : null,
    mayChoose: mayChooseLeaveTypeWorkflow(s),
    settingsHref: leaveConfigScreenHref('approvalChain'),
    recordsOtherTypes: leaveTypeRecordsOtherTypes(type),
  };
}
