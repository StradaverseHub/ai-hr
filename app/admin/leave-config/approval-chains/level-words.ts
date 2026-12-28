import { approvalSourcesOf, approversOf, isAskedTogether, type ApprovalApprover, type ApprovalLevel, type LeaveLevelKind } from '@/lib/leave-approval-kinds';

/**
 * fda51b37 — one level in words, for every place that prints a template's levels on one line: the template list, the
 * View page, and each leave type's Approval section. The same words as the level cards, so they read as one thing.
 *
 *   "Direct Superior"
 *   "Direct Superior or HR (Any One Approver)"
 *   "Direct Superior, then HR (Any One Approver, Sequential Approval)"
 *   "HR Manager, then Aina, then Daniel (Everyone Needs to Approve, Sequential Approval)"
 *   "HR Manager and Aina and Daniel (Everyone Needs to Approve, all asked at once)"
 */
export type LevelWords = { or: string; and: string; then: string; anyOne: string; all: string; sequential: string; atOnce: string };

export function levelInWords(
  level: ApprovalLevel,
  words: LevelWords,
  kindLabels: Record<LeaveLevelKind, string>,
  /** The employee's name, or null where the reader cannot see it or the list shows kinds only. */
  nameOf: (employmentId: string) => string | null,
): string {
  const label = (a: ApprovalApprover) => (a.employmentId ? nameOf(a.employmentId) : null) ?? kindLabels[a.kind];
  /** A source's approvers; people none of whom can be named are one entry with a count, not the same words repeated. */
  const inSource = (source: ApprovalApprover[]) =>
    source.length > 1 && source.every((a) => a.employmentId && nameOf(a.employmentId) === null)
      ? [`${kindLabels[source[0].kind]} (${source.length})`]
      : source.map(label);
  const sources = approvalSourcesOf(level).map(inSource);
  if (approversOf(level).length === 1) return sources[0][0];
  const either = (names: string[]) => names.join(` ${words.or} `);
  if (!level.sequentialSources) return `${either(sources.flat())} (${words.anyOne})`;
  if (isAskedTogether(level)) return `${sources.flat().join(` ${words.and} `)} (${words.all}, ${words.atOnce})`;
  const all = level.mode === 'all_required';
  const steps = all ? sources.flat() : sources.map(either);
  return `${steps.join(`, ${words.then} `)} (${all ? words.all : words.anyOne}, ${words.sequential})`;
}
