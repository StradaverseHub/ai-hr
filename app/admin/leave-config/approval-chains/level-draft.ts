import {
  LEVEL_KINDS, MAX_APPROVAL_STEPS, approvalSourcesOf, expandApprovalChain, isFixedLevelKind,
  type ApprovalApprover, type ApprovalLevel, type LeaveLevelKind,
} from '@/lib/leave-approval-kinds';

/**
 * fda51b37 — THE LEVEL CARDS' WORKING COPY, and the only place it is turned into (and back from) a stored level.
 *
 * lib/leave-approval-kinds.ts owns what a level MEANS and can only hold a level that works. While somebody is editing,
 * a card may be empty, a Selected Employees source may name nobody yet, and "All Approvers" may sit over one source.
 * Those live here, and `levelIssue` is what keeps them from being saved. Pure: no React, no labels.
 */
export type LevelMode = 'any_one' | 'all_required';
export type SourceDraft = { id: string; kind: LeaveLevelKind; employmentIds: string[] };
/** `sequential` is what the administrator ticked. What applies is `isSequential`. */
export type LevelDraft = { id: string; mode: LevelMode; sequential: boolean; sources: SourceDraft[] };

/** Why a level cannot be saved yet. `source` is the index of the card the message belongs to. */
export type LevelIssue =
  | { code: 'no_source'; source: null }
  | { code: 'incomplete'; source: number }
  | { code: 'all_needs_sources'; source: number };

/** Stored levels as cards. Ids come from the position, so the server and the browser render the same ones. */
export function draftsFromLevels(levels: readonly ApprovalLevel[]): LevelDraft[] {
  return levels.map((level, i) => ({
    id: `level-${i}`,
    mode: level.mode ?? 'any_one',
    sequential: !!level.sequentialSources,
    sources: approvalSourcesOf(level).map((source, j) => ({
      id: `level-${i}-source-${j}`,
      kind: source[0].kind,
      employmentIds: source.flatMap((a) => (a.employmentId ? [a.employmentId] : [])),
    })),
  }));
}

/** The tick box is offered only when there is an order to choose. */
export const offersSequential = (draft: LevelDraft): boolean => draft.sources.length > 1;
/** Whether the level's sources are asked one after another: ticked, or All Approvers, which for leave always is. */
export const isSequential = (draft: LevelDraft): boolean => offersSequential(draft) && (draft.sequential || draft.mode === 'all_required');

const approversOfSource = (source: SourceDraft): ApprovalApprover[] =>
  isFixedLevelKind(source.kind)
    ? source.employmentIds.map((employmentId) => ({ kind: source.kind, employmentId }))
    : [{ kind: source.kind, employmentId: null }];

/** The level this card stores, or null while it names nobody. The flags appear only when they apply, so a card opened
 *  from an existing template and left alone gives back exactly the level it was opened from. */
export function levelFromDraft(draft: LevelDraft): ApprovalLevel | null {
  const sources = draft.sources.map(approversOfSource).filter((approvers) => approvers.length > 0);
  if (sources.length === 0) return null;
  if (sources.length < 2 || !isSequential(draft)) {
    const [first, ...others] = sources.flat();
    return { ...first, alternates: others };
  }
  const [first, ...others] = sources.flatMap((approvers, i) => approvers.map((a) => ({ ...a, source: i + 1 })));
  return { ...first, alternates: others, sequentialSources: true, ...(draft.mode === 'all_required' ? { mode: 'all_required' as const } : {}) };
}

export function levelsFromDrafts(drafts: readonly LevelDraft[]): ApprovalLevel[] {
  return drafts.flatMap((draft) => levelFromDraft(draft) ?? []);
}

/** The first thing that stops this level from being saved, or null. */
export function levelIssue(draft: LevelDraft): LevelIssue | null {
  if (draft.sources.length === 0) return { code: 'no_source', source: null };
  const incomplete = draft.sources.findIndex((source) => approversOfSource(source).length === 0);
  if (incomplete >= 0) return { code: 'incomplete', source: incomplete };
  // One source has no order to run by, so its people would be "any one of these" whatever the mode says.
  if (draft.mode === 'all_required' && draft.sources.length === 1 && draft.sources[0].employmentIds.length > 1) {
    return { code: 'all_needs_sources', source: 0 };
  }
  return null;
}

/** The number of steps the levels add to a request when that is more than a request can carry, else null. Only a level
 *  that runs in order can reach it by surprise; a long list of plain levels is accepted as it always was. */
export function tooManySteps(drafts: readonly LevelDraft[]): number | null {
  const levels = levelsFromDrafts(drafts);
  const steps = expandApprovalChain(levels).length;
  return levels.some((level) => level.sequentialSources) && steps > MAX_APPROVAL_STEPS ? steps : null;
}

/** The kind a new source starts on: HR as before, else the first kind this level does not use yet. */
export function nextSourceKind(draft: LevelDraft | null, offered: readonly LeaveLevelKind[] = LEVEL_KINDS): LeaveLevelKind {
  const used = new Set(draft?.sources.map((source) => source.kind));
  const order: LeaveLevelKind[] = ['hr_admin', ...offered];
  return order.find((kind) => !used.has(kind)) ?? offered[offered.length - 1] ?? 'hr_admin';
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
