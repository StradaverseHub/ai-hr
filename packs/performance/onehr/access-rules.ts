/** Who sees what, as pure rules: dates, releases, 360 privacy, own record, career words, seats. No database, so any area
 * can use them. Refusals are `string | null`; null means allowed. */
import { hasItems, type AdminItem, type AdminScopeKind } from './access-admin-items';

export interface PartDates {
  opensAt: string | null; closesAt: string | null;
  /** A live reopen: undefined = none, null = no end date. */
  reopenUntil?: string | null;
  latePassUntil?: string | null;
}
export interface PartState { state: 'before' | 'open' | 'closed'; canAct: boolean; refusal: string | null }

/** Open or locked by date. After the deadline a part is read only, unless this person's part was reopened or they hold a
 * late pass. A part with no dates has not opened. */
export function partState(p: PartDates, now: Date = new Date()): PartState {
  const t = now.getTime();
  const at = (s: string) => new Date(s).getTime();
  if (!p.opensAt || !(at(p.opensAt) <= t)) return { state: 'before', canAct: false, refusal: 'This step has not opened yet.' };
  if (p.closesAt && t < at(p.closesAt)) return { state: 'open', canAct: true, refusal: null };
  const extra = p.reopenUntil === null || (p.reopenUntil !== undefined && t < at(p.reopenUntil))
    || (!!p.latePassUntil && t < at(p.latePassUntil));
  return { state: 'closed', canAct: extra, refusal: extra ? null : 'This step is closed.' };
}

// ---- 360 ----
export type F360Hidden = 'open' | 'thin' | null;
export const F360_HIDDEN_WORDS: Record<'open' | 'thin', string> = {
  open: "360 results show here once this person's 360 has closed.",
  thin: 'Not enough raters. 360 results stay hidden.',
};
/** `admin_360_hidden`: why an admin may not see a person's 360 figures yet; null = shown. The super admin always sees. */
export function f360Hidden(p: {
  isSuper: boolean; cycleActive: boolean; windowClosed: boolean;
  /** One of this person's ratings is reopened now. */ liveReopen: boolean;
  /** Someone still to submit holds a live late pass. */ pendingLatePass: boolean;
  submitted: number; minimum: number;
}): F360Hidden {
  if (p.isSuper) return null;
  const closed = !p.cycleActive || p.windowClosed;
  if (!closed || p.liveReopen || p.pendingLatePass) return 'open';
  return p.submitted < p.minimum ? 'thin' : null;
}

/** Always blank for anyone but the super admin: they tell who answered last. */
const F360_SUPER_ONLY = ['last_event', 'last_event_by', 'updated_at', 'lastEvent', 'lastEventBy', 'updatedAt'] as const;
/** Blank while hidden. The panel, who submitted and the minimum stay. */
const F360_FIGURES = [
  'f360_avg', 'f360_max', 'pot_score', 'pot_max', 'pot_pct_360', 'pot_pct_tech', 'pot_source', 'pot_raw_band', 'pot_self_band',
  'f360Avg', 'f360Max', 'potScore', 'potMax', 'potPct360', 'potPctTech', 'potSource', 'potRawBand', 'potSelfBand',
  'score', 'band', 'adjustment', 'combined',
] as const;
export function maskF360<T extends Record<string, unknown>>(row: T, hidden: F360Hidden, isSuper: boolean): T {
  if (isSuper) return row;
  const out: Record<string, unknown> = { ...row };
  for (const k of [...F360_SUPER_ONLY, ...(hidden ? F360_FIGURES : [])]) if (k in out) out[k] = null;
  return out as T;
}

/** What each rater is called: the name for the super admin, "Rater n" for everyone else, numbered by when they submitted.
 * A rater who has not submitted has no number and no entry for a non-super reader. */
export function raterLabels(raters: readonly { id: string; name: string; submittedAt: string | null }[], isSuper: boolean): Map<string, string> {
  if (isSuper) return new Map(raters.map((x) => [x.id, x.name]));
  const done = raters.filter((x) => x.submittedAt)
    .sort((x, y) => new Date(x.submittedAt!).getTime() - new Date(y.submittedAt!).getTime() || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return new Map(done.map((x, i) => [x.id, `Rater ${i + 1}`]));
}

export const REMARK_MIN_COLLEAGUES = 3;
/** The overall 360 remarks, always without names: never the person themself; their line manager only with three or more
 * other colleagues' remarks, so none can be guessed. */
export const remarkVisible = (p: { isSelf: boolean; isLineManager: boolean; abilityOn: boolean; otherColleagues: number }): boolean =>
  !p.isSelf && p.isLineManager && p.abilityOn && p.otherColleagues >= REMARK_MIN_COLLEAGUES;

// ---- A person's own record ----
/** `own_record_held`: true = the person sees only what they entered themselves. Closing a cycle releases nothing. */
export const ownRecordHeld = (p: { hasCycle: boolean; released: boolean; cycleActive: boolean; imported: boolean }): boolean =>
  p.hasCycle && !p.released && (p.cycleActive || !p.imported);

// ---- Career plan ----
export type PlanState = 'draft' | 'shared' | 'closed' | null;
/** `plan` is this plan year's plan while a period is active, else the newest one; null = none. */
export const careerWordsVisible = (p: { isSelf: boolean; plan: PlanState }): boolean => p.isSelf || p.plan === 'shared' || p.plan === 'closed';
export const careerCommentRefusal = (p: { isSelf: boolean; plan: PlanState }): string | null =>
  p.isSelf ? "You can't comment on your own plan."
    : careerWordsVisible(p) ? null : "They haven't shared their plan yet, so there is nothing to comment on.";
/** The manager's overall remark reaches the person once the plan is closed. */
export const planRemarkVisibleToPerson = (plan: PlanState): boolean => plan === 'closed';

// ---- Bands and seats ----
export const ownBandRefusal = (viewerIds: readonly string[], subjectId: string): string | null =>
  viewerIds.includes(subjectId) ? "You can't set your own rating." : null;

export type SeatType = 'bu_ceo' | 'bg_ceo' | 'group_chief';
/** `_seat_scope_error`: Group Chiefs are the super admin's; a BU or BG CEO seat needs the tick, the seat in the admin's own
 * business group, and never a unit admin. */
export function seatChangeRefusal(
  who: { isSuper: boolean; items: ReadonlySet<AdminItem>; scopeKind: AdminScopeKind | null; inScope: boolean },
  seat: SeatType, action: 'seat' | 'unseat',
): string | null {
  if (who.isSuper) return null;
  if (seat === 'group_chief') return 'Only the super admin sets Group Chiefs.';
  if (!hasItems(false, who.items, `leaders.${action}`)) return "Your admin role can't change this seat.";
  if (who.scopeKind !== 'group') return 'Only a business group admin or the super admin can change this seat.';
  return who.inScope ? null : 'This seat is outside your business group.';
}

/** `_hod_candidate_error`: the super admin picks anyone; another admin only someone they manage, in the person's own
 * business group. */
export function hodCandidateRefusal(
  who: { isSuper: boolean; managesCandidate: boolean }, sameGroup: boolean,
): string | null {
  if (who.isSuper || (who.managesCandidate && sameGroup)) return null;
  return 'Pick someone in this business group that you manage. Someone from another business group can only be picked by the super admin.';
}
