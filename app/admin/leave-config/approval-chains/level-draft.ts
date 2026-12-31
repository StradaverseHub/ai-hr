import {
  MAX_APPROVAL_STEPS, SUPERIOR_LEVEL_KINDS, approvalSourcesOf, approversOf, expandApprovalChain, hasHrAlternative, isAskedTogether, isFixedLevelKind,
  isOlderSourceKind, superiorDepthOf,
  type ApprovalApprover, type ApprovalLevel, type LeaveLevelKind, type SuperiorLevelKind,
} from '@/lib/leave-approval-kinds';

/**
 * fda51b37 — THE LEVEL CARDS' WORKING COPY, and the only place it is turned into (and back from) a stored level.
 *
 * lib/leave-approval-kinds.ts owns what a level MEANS and can only hold a level that works. While somebody is editing,
 * a card may be empty and a Selected Employees source may name nobody yet. Those live here, and `levelIssue` is what keeps
 * them from being saved. Pure: no React, no labels.
 *
 * bf9cab9e — Direct Superior is ONE source type with a level, stored as five kinds (`SUPERIOR_LEVEL_KINDS`); a level may
 * hold several of them, each once. "Everyone Needs to Approve" over one Selected Employees card stores each person as a
 * source of their own, in the order shown, which is what makes every one of them approve; `draftsFromLevels` shows such a
 * level as the one card it was made from.
 *
 * Whether the approvers are asked one after another is the tick box and nothing else, with either mode. A template saved
 * before the box could be unticked for Everyone Needs to Approve opens with it ticked, and stays so until HR unticks it.
 *
 * Revision 3 — a new source is a Direct Superior or Selected Employees. A source of an older kind is a card like any other and is stored
 * as it was, but nothing here starts on one. "Direct Superior or HR" is one card with the HR box ticked (`hrAlternative`).
 */
export type LevelMode = 'any_one' | 'all_required';
export type SourceDraft = { id: string; kind: LeaveLevelKind; employmentIds: string[] };
/** `sequential` and `hrAlternative` are what the administrator ticked. What applies is `isSequential` and `isHrAlternative`. */
export type LevelDraft = { id: string; mode: LevelMode; sequential: boolean; hrAlternative: boolean; sources: SourceDraft[] };

/** Why a level cannot be saved yet. `source` is the index of the card the message belongs to. */
export type LevelIssue =
  | { code: 'no_source'; source: null }
  | { code: 'incomplete'; source: number }
  | { code: 'older_source'; source: number };

/** Stored levels as cards. Ids come from the position, so the server and the browser render the same ones. */
export function draftsFromLevels(levels: readonly ApprovalLevel[]): LevelDraft[] {
  return levels.map((level, i) => {
    const hrAlternative = hasHrAlternative(level);
    const stored = hrAlternative ? [approversOf(level).slice(0, 1)] : approvalSourcesOf(level);
    const everyoneNamed = level.mode === 'all_required' && stored.every((source) => source.length === 1 && isFixedLevelKind(source[0].kind));
    return {
      id: `level-${i}`,
      mode: level.mode ?? 'any_one',
      sequential: !!level.sequentialSources && !isAskedTogether(level),
      hrAlternative,
      sources: (everyoneNamed ? [stored.flat()] : stored).map((source, j) => ({
        id: `level-${i}-source-${j}`,
        kind: source[0].kind,
        employmentIds: source.flatMap((a) => (a.employmentId ? [a.employmentId] : [])),
      })),
    };
  });
}

/** The tick box can be used only when there is an order to choose: two sources, or, when everyone needs to approve, two
 *  employees in one source. */
export const offersSequential = (draft: LevelDraft): boolean =>
  draft.sources.length > 1 || (draft.mode === 'all_required' && (draft.sources[0]?.employmentIds.length ?? 0) > 1);
/** Whether the level's approvers are asked one after another. */
export const isSequential = (draft: LevelDraft): boolean => offersSequential(draft) && draft.sequential;

/** Attendance's rule: HR can stand beside one Direct Superior, where any one approver is enough. */
const oneSuperior = (sources: readonly SourceDraft[]): boolean => sources.length === 1 && superiorDepthOf(sources[0].kind) !== null;
export const offersHrAlternative = (draft: LevelDraft): boolean => draft.mode === 'any_one' && oneSuperior(draft.sources);
/** Whether HR can approve instead of the level's superior. */
export const isHrAlternative = (draft: LevelDraft): boolean => offersHrAlternative(draft) && draft.hrAlternative;
/** The level with these sources. Other sources than one Direct Superior take the HR tick away, and it does not come back by itself. */
export const withSources = (draft: LevelDraft, sources: SourceDraft[]): LevelDraft => ({ ...draft, sources, hrAlternative: draft.hrAlternative && oneSuperior(sources) });

const approversOfSource = (source: SourceDraft): ApprovalApprover[] =>
  isFixedLevelKind(source.kind)
    ? source.employmentIds.map((employmentId) => ({ kind: source.kind, employmentId }))
    : [{ kind: source.kind, employmentId: null }];

/** The level this card stores, or null while it names nobody. The flags appear only when they apply, so a card opened
 *  from an existing template and left alone gives back exactly the level it was opened from. */
export function levelFromDraft(draft: LevelDraft): ApprovalLevel | null {
  const cards = draft.sources.map(approversOfSource).filter((approvers) => approvers.length > 0);
  if (cards.length === 0) return null;
  const everyone = draft.mode === 'all_required';
  const sources = everyone && draft.sources.length === 1 ? cards[0].map((approver) => [approver]) : cards;
  if (sources.length < 2 || !(everyone || isSequential(draft))) {
    const [first, ...others] = sources.flat();
    return { ...first, alternates: isHrAlternative(draft) ? [{ kind: 'hr_admin', employmentId: null }] : others };
  }
  const [first, ...others] = sources.flatMap((approvers, i) => approvers.map((a) => ({ ...a, source: i + 1 })));
  return {
    ...first, alternates: others, sequentialSources: true,
    ...(everyone ? { mode: 'all_required' as const, ...(isSequential(draft) ? {} : { askTogether: true as const }) } : {}),
  };
}

export function levelsFromDrafts(drafts: readonly LevelDraft[]): ApprovalLevel[] {
  return drafts.flatMap((draft) => levelFromDraft(draft) ?? []);
}

/** The first thing that stops this level from being saved, or null. `keepsOlder`: the form changes a stored workflow, so the older sources
 *  it opened with may stay. A new workflow and a copy have none to keep; the server holds to the same (olderSourcesAdded). */
export function levelIssue(draft: LevelDraft, keepsOlder: boolean): LevelIssue | null {
  if (draft.sources.length === 0) return { code: 'no_source', source: null };
  const incomplete = draft.sources.findIndex((source) => approversOfSource(source).length === 0);
  if (incomplete >= 0) return { code: 'incomplete', source: incomplete };
  const older = keepsOlder ? -1 : draft.sources.findIndex((source) => isOlderSourceKind(source.kind));
  return older >= 0 ? { code: 'older_source', source: older } : null;
}

/** The number of steps the levels add to a request when that is more than a request can carry, else null. Only a level
 *  that writes a step for each source can reach it by surprise; a long list of plain levels is accepted as it always was. */
export function tooManySteps(drafts: readonly LevelDraft[]): number | null {
  const levels = levelsFromDrafts(drafts);
  const steps = expandApprovalChain(levels).length;
  return levels.some((level) => level.sequentialSources) && steps > MAX_APPROVAL_STEPS ? steps : null;
}

/** The superior levels the other sources of this level use. The same level twice would ask the same person twice. */
export const usedSuperiorKinds = (draft: LevelDraft, exceptId: string | null = null): ReadonlySet<LeaveLevelKind> =>
  new Set(draft.sources.filter((source) => source.id !== exceptId && superiorDepthOf(source.kind) !== null).map((source) => source.kind));
/** The lowest superior level this source can take, or null when the others use all five. */
export function nextSuperiorKind(draft: LevelDraft, exceptId: string | null = null): SuperiorLevelKind | null {
  const used = usedSuperiorKinds(draft, exceptId);
  return SUPERIOR_LEVEL_KINDS.find((kind) => !used.has(kind)) ?? null;
}

/** The kind a new source of this level starts on: the lowest superior level the others do not ask. */
export const nextSourceKind = (draft: LevelDraft): LeaveLevelKind => nextSuperiorKind(draft) ?? 'specific_employee';
/** The kind a new level starts on: the lowest superior level that no level asks yet. */
export function nextLevelKind(drafts: readonly LevelDraft[]): LeaveLevelKind {
  const used = new Set(drafts.flatMap((draft) => draft.sources.map((source) => source.kind)));
  return SUPERIOR_LEVEL_KINDS.find((kind) => !used.has(kind)) ?? 'specific_employee';
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
