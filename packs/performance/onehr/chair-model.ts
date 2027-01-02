/** The Executive Chairman's box: its switches, its words and the pure rules (OneHR `_chair_state`, `CHAIR_TEAM_TICKS`).
 * Client-safe. His direct reports are the people whose line manager he is; with a switch off nobody stands in for him. */
import { chairUnmoderated } from './access-leader';

export const CHAIR_TICKS = ['moderate', 'behalf', 'competency', 'plan'] as const;
export type ChairTick = (typeof CHAIR_TICKS)[number];
export const isChairTick = (key: string): key is ChairTick => (CHAIR_TICKS as readonly string[]).includes(key);

/** The filters his Talent Box may offer, in the order they show (`CHAIR_TB_FILTERS`). None until the super admin ticks them. */
export const CHAIR_FILTERS = ['dept', 'jg', 'cc', 'branch'] as const;
export type ChairFilter = (typeof CHAIR_FILTERS)[number];

export type ChairKind = 'gc' | 'senior';
export const CHAIR_KIND_LABEL: Readonly<Record<ChairKind, string>> = { gc: 'Group Chief', senior: 'Senior leader' };
export const CHAIR_PILL_LABEL: Readonly<Record<ChairKind, string>> = { gc: 'Group Chiefs', senior: 'Senior leaders' };
export const isChairKind = (kind: string): kind is ChairKind => Object.hasOwn(CHAIR_KIND_LABEL, kind);

/** The seat as every reader sees it, in employment ids. `chair` is null while nobody holds the seat or the view is off. */
export type ChairSeat = { chair: string | null; delegate: string | null } & Record<ChairTick, boolean>;
export const NO_CHAIR: ChairSeat = { chair: null, delegate: null, moderate: false, behalf: false, competency: false, plan: false };

/** `_pm_chair_unmoderated`: this person's KPIs have no moderator, because the manager is a Chairman who does not moderate. */
export const chairLeavesUnmoderated = (seat: ChairSeat, subject: string | null, manager: string | null): boolean =>
  chairUnmoderated({ managerIsChair: !!seat.chair && manager === seat.chair, subjectIsChair: subject === seat.chair, chairModerates: seat.moderate });

/** `_chair_norev_ids(db, "plan")`: nobody reviews the Career Plan of his direct reports while his plan switch is off. */
export const chairLeavesPlanUnreviewed = (seat: ChairSeat, subject: string, manager: string | null): boolean =>
  !!seat.chair && manager === seat.chair && subject !== seat.chair && !seat.plan;

/** `_pm_chair_delegate_barred`: the stored delegate may not moderate them either. */
export const chairDelegateBarred = (seat: ChairSeat, subject: string, manager: string | null, actor: string): boolean =>
  !!seat.delegate && actor === seat.delegate && chairLeavesUnmoderated(seat, subject, manager);

/** `CHAIR_TICK_ABILITIES`: the leader switches each of his own switches governs. */
const ABILITY_TICK: Readonly<Record<string, ChairTick>> = {
  'lm.moderate': 'moderate', 'lm.not_relevant': 'moderate', 'mx.moderate': 'moderate',
  'lm.behalf': 'behalf', 'mx.behalf': 'behalf', 'lm.competency': 'competency', 'lm.see_360': 'competency', 'lm.plan': 'plan',
};
/** `_chair_off_ability`: true only for the Chairman himself, with the switch behind this ability off. */
export function chairAbilityOff(seat: ChairSeat, actor: string | null, ability: string): boolean {
  const tick = ABILITY_TICK[ability];
  return !!tick && !!seat.chair && actor === seat.chair && !seat[tick];
}

/** Who may not moderate this person: the Chairman and his delegate, while he leaves them unmoderated. A matrix manager
 * named on a KPI keeps it, as in OneHR. Empty for everyone else. */
export const chairBarred = (seat: ChairSeat, subject: string, manager: string | null): string[] =>
  chairLeavesUnmoderated(seat, subject, manager) ? [seat.chair, seat.delegate].filter((id): id is string => !!id) : [];

type Moderated = { moderatorEmploymentId: string | null; moderatorSource?: 'line' | 'matrix'; hrOwned?: boolean; locked: boolean; approvalChain?: { employmentId: string; at: string | null }[] };
/** The KPIs as they read under the rule: a barred person's untouched step is no step. What was already acted on stays. */
export function withoutBarred<K extends Moderated>(kpis: K[], barred: readonly string[]): K[] {
  if (!barred.length) return kpis;
  return kpis.map((k) => {
    if (k.locked) return k;
    const approvalChain = k.approvalChain?.filter((step) => step.at || !barred.includes(step.employmentId));
    const moderatorEmploymentId = k.moderatorEmploymentId && barred.includes(k.moderatorEmploymentId)
      ? approvalChain?.[0]?.employmentId ?? null : k.moderatorEmploymentId;
    return { ...k, approvalChain, moderatorEmploymentId };
  });
}

/** KPI moderators after a line manager change (`_apply_line_manager_change`): steps naming the old manager pass to the new
 * one; a move to a Chairman who does not moderate leaves them with nobody; a move away from him gives the new manager the
 * lines that had nobody, or only his delegate. */
export function followModerators<K extends Moderated>(seat: ChairSeat, subject: string, from: string | null, to: string, kpis: K[]): K[] {
  if (!from) return kpis;
  const barred = chairBarred(seat, subject, to), leaving = !!seat.chair && from === seat.chair;
  const moved = kpis.map((k) => {
    const chain = k.approvalChain ?? [], only = chain.length ? chain.map((step) => step.employmentId) : k.moderatorEmploymentId ? [k.moderatorEmploymentId] : [];
    const nobody = leaving && !k.locked && !k.hrOwned && !only.length;
    const standIn = leaving && !!seat.delegate && only.length === 1 && only[0] === seat.delegate && !chain[0]?.at;
    if (nobody || standIn) return { ...k, moderatorSource: 'line' as const, moderatorEmploymentId: to, approvalChain: [{ employmentId: to, actual: null, remark: '', at: null }] };
    return {
      ...k,
      moderatorEmploymentId: k.moderatorEmploymentId === from ? to : k.moderatorEmploymentId,
      approvalChain: k.approvalChain?.map((step) => (step.employmentId === from ? { ...step, employmentId: to } : step)),
    };
  });
  return withoutBarred(moved, barred);
}

export const CHAIR_WORDS = {
  superOnly: 'Only the super admin changes the Executive Chairman\'s seat.',
  stale: 'Someone else changed the Executive Chairman\'s seat since you opened it. Nothing was saved: look again, then make your change.',
  nothing: 'Nothing changed.',
  noChair: 'Pick the Executive Chairman first: this is his Talent Box.',
  locked: (cycle: string) => `His Talent Box is locked for ${cycle} and his decision is final, so nobody can be added, moved or taken out now.`,
  kind: 'Choose Group Chief or Senior leader.',
  ticks: 'Choose his abilities from the list.',
  filters: 'Choose his Talent Box filters from the list.',
  pick: (what: string) => `Pick the ${what} from the list.`,
  left: (name: string, what: string) => `${name} has left -- pick someone active as the ${what}.`,
  isChair: (name: string) => `${name} is the Executive Chairman: he places his leaders, not himself.`,
  direct: (name: string, roles: string) => `${name} is already in his box: they come in by themselves as ${roles}.`,
  buCeo: (name: string) => `${name} is a BU CEO, so they come into his box by themselves once their BG CEO locks their unit.`,
  already: (name: string, kind: ChairKind) => `${name} is already in his box as a ${CHAIR_KIND_LABEL[kind]}: change where they sit in the list.`,
  notIn: (name: string) => `${name} isn't in his box.`,
  added: (name: string, kind: ChairKind) => `${name} is in his Talent Box as a ${CHAIR_KIND_LABEL[kind]}.`,
  moved: (name: string, kind: ChairKind) => `${name} now sits under ${CHAIR_PILL_LABEL[kind]}.`,
  removed: (name: string) => `${name} is out of his Talent Box.`,
  saved: (parts: readonly string[]) => `Saved: ${parts.join(', ')}.`,
} as const;

/** What the super admin's page shows. */
export type ChairPerson = { employmentId: string; name: string; code: string | null; title: string | null };
export type ChairBox = {
  /** Who is saved, and whether they still hold it: someone who has left leaves the seat vacant. */
  saved: ChairPerson | null; holds: boolean;
  ticks: Record<ChairTick, boolean>;
  filters: ChairFilter[];
  direct: (ChairPerson & { bgCeo: boolean; groupChief: boolean })[];
  added: (ChairPerson & { kind: ChairKind; state: 'left' | 'in' | 'out' })[];
  cycle: string | null; locked: boolean;
  /** Fingerprint of what was read; a write made from an older page is refused. */
  was: string;
};
