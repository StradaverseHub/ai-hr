import 'server-only';
import type { SessionContext } from '@/db/client';
import { listLeaveTypes } from '@/core/read';
import type { ApprovalTemplate } from '@/core/leave-approval-template';
import { approversOf, type LeaveLevelKind } from '@/lib/leave-approval-kinds';
import { levelInWords, type LevelWords } from './level-words';

/**
 * d2736b4c — the reads the Approval Workflow pages share.
 *
 * bf9cab9e — the employees these templates name, as approvers of a level or as CC people: what a page asks names for
 * (`readEmployeePicks`). Nobody else is loaded; a person is found through searchEmployeePicksAction.
 */
export function namedInTemplates(templates: readonly Pick<ApprovalTemplate, 'levels' | 'cc'>[]): string[] {
  return [...new Set(templates.flatMap((template) => [
    ...template.levels.flatMap((level) => approversOf(level).flatMap((a) => (a.employmentId ? [a.employmentId] : []))),
    ...template.cc.flatMap((c) => (c.kind === 'specific_employee' ? [c.employmentId] : [])),
  ]))];
}

/** "Direct Superior → HR"; a level with several approvers also says how they decide (level-words.ts). */
export function levelsSummary(
  template: Pick<ApprovalTemplate, 'levels'>,
  kindLabels: Record<LeaveLevelKind, string>,
  words: LevelWords,
  nameOf: (employmentId: string) => string | null,
): string {
  return template.levels
    .map((l) => levelInWords(l, words, kindLabels, nameOf))
    .join(' → ');
}

/** The leave type names a template is used by, for the list and the edit warning. */
export async function leaveTypeNames(s: SessionContext) {
  const types = await listLeaveTypes(s);
  return new Map(types.map((t) => [t.id, t.name]));
}
