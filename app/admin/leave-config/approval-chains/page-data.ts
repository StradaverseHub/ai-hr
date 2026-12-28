import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { listLeaveTypes } from '@/core/read';
import type { ApprovalTemplate } from '@/core/leave-approval-template';
import type { ChoosingLeaveType } from '@/core/leave-type-workflow';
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

/** The most leave types one sentence names; a refusal travels in the page's address. */
const NAMED_LEAVE_TYPES = 10;

/** ba72bef2 — the leave types that chose a workflow themselves, in words: one of them, and all of them for a sentence. */
export async function choosingLeaveTypeWords() {
  const t = await getTranslations('leaveApprovalTemplates.chosen');
  const nameOf = (type: ChoosingLeaveType) => (type.inactive ? t('inactiveType', { name: type.name }) : type.name);
  return {
    nameOf,
    namesOf: (types: readonly ChoosingLeaveType[]) => {
      const names = types.slice(0, NAMED_LEAVE_TYPES).map(nameOf).join(', ');
      const more = types.length - NAMED_LEAVE_TYPES;
      return more > 0 ? t('andMore', { names, count: more }) : names;
    },
  };
}
