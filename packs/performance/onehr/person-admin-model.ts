/**
 * The admin's page for one person, as pure rules (OneHR `_person_roles`, `_person_modules`, `_person_needs`): the roles
 * they hold, the parts that apply to them and ONE list of what they still need, each line with the place it is fixed.
 * Client-safe: no database. Words live in the messages; a line here is a key and its values.
 */
import { kpiApprovers, type KpiWork } from './model';

/** A fact with no store here. It is shown as "not available", never as zero or as nothing to do. */
export type Known<T> = { status: 'ok'; value: T } | { status: 'unavailable' };
export const known = <T>(value: T): Known<T> => ({ status: 'ok', value });
export const NOT_AVAILABLE = { status: 'unavailable' } as const;

// ---- Roles ----
export type RoleFacts = {
  reports: number; heads: number; buUnits: readonly string[]; calibrates: Known<readonly string[]>;
  bgCeo: readonly string[]; groups: readonly string[]; matrixKpis: number;
};
export type RoleChip =
  | { key: 'lm' | 'hod' | 'matrix'; n: number }
  | { key: 'buCeo' | 'calibrator' | 'bgCeo' | 'groupChief'; name: string };

/** In production's order. Nobody without a leader role gets a chip here; the page adds "Employee" for everyone. */
export function personRoles(f: RoleFacts): RoleChip[] {
  const named = (key: 'buCeo' | 'calibrator' | 'bgCeo' | 'groupChief', names: readonly string[]) => names.map((name) => ({ key, name }));
  return [
    ...(f.reports ? [{ key: 'lm' as const, n: f.reports }] : []),
    ...(f.heads ? [{ key: 'hod' as const, n: f.heads }] : []),
    ...named('buCeo', f.buUnits),
    ...named('calibrator', f.calibrates.status === 'ok' ? f.calibrates.value : []),
    ...named('bgCeo', f.bgCeo),
    ...named('groupChief', f.groups),
    ...(f.matrixKpis ? [{ key: 'matrix' as const, n: f.matrixKpis }] : []),
  ];
}

// ---- Parts ----
export type PersonPart = 'performance' | 'competency' | 'feedback' | 'plan' | 'gradeh';
export const isGradeH = (grade: string | null): boolean => (grade ?? '').replace(/^JG\s*/i, '').trim().toUpperCase() === 'H';

/** The normal review's four parts, or Grade H's own for an admin who may read it: never both. */
export function personParts(p: { grade: string | null; readsGradeH: boolean }): PersonPart[] {
  if (isGradeH(p.grade)) return p.readsGradeH ? ['gradeh'] : [];
  return ['performance', 'competency', 'feedback', 'plan'];
}

export type KpiFacts = { n: number; weight: number; weightOk: boolean; moderated: number; noModerator: number; moderatorLeft: number };
type Kpi = KpiWork & { weightBp: number };

/** The KPI lines counted, never read out: no figure, score or rating leaves here. `unmoderated` = the Executive
 * Chairman's own reports while his switch is off, whose lines have nobody on purpose. */
export function kpiFacts(kpis: readonly Kpi[], p: { unmoderated: boolean; left: ReadonlySet<string> }): KpiFacts {
  const bp = kpis.reduce((n, k) => n + k.weightBp, 0);
  const waiting = kpis.filter((k) => !k.locked && !k.hrOwned);
  const next = (k: Kpi) => (k.approvalChain?.length ? k.approvalChain.find((s) => !s.at)?.employmentId : k.moderatorEmploymentId) ?? null;
  return {
    n: kpis.length, weight: bp / 100, weightOk: Math.abs(bp - 10000) <= 1,
    moderated: kpis.filter((k) => k.locked).length,
    noModerator: p.unmoderated ? 0 : waiting.filter((k) => !kpiApprovers(k).length).length,
    moderatorLeft: waiting.filter((k) => { const id = next(k); return !!id && p.left.has(id); }).length,
  };
}

export type CompetencyState = 'none' | 'waiting' | 'submitted' | 'counts' | 'reviewed';
/** `held`: the reader's own record, where a manager's review is not theirs to learn here. */
export function competencyState(p: { n: number; status: string | null; nobodyReviews: boolean; held: boolean }): CompetencyState {
  if (p.status === 'reviewed') return p.held ? 'submitted' : 'reviewed';
  if (p.status === 'submitted') return p.nobodyReviews ? 'counts' : 'submitted';
  return p.n ? 'waiting' : 'none';
}

export type PanelFacts = { n: number; submitted: number; target: number | null; minimum: number };
/** The fewest answers that score: the cycle's minimum for a number grade, one for a letter grade. */
export const panelMinimum = (grade: string | null, minValid: number): number =>
  /^\d+$/.test((grade ?? '').replace(/^JG\s*/i, '').trim()) ? minValid : 1;

// ---- What they still need ----
export type OutReason = 'removed' | 'not_confirmed' | 'confirmed_after_open' | 'left' | 'unit_out' | 'native_rule';
const OUT_REASONS: readonly string[] = ['removed', 'not_confirmed', 'confirmed_after_open', 'left', 'unit_out', 'native_rule'];
export const outReason = (reason: string): OutReason | null => (OUT_REASONS.includes(reason) ? (reason as OutReason) : null);

/** Where a line is fixed. The page turns each into its address, or names it where that screen is not here yet. */
export type NeedPlace = 'participants' | 'lines' | 'hod' | 'buSeat' | 'bgSeat' | 'jobDetails' | 'kpis' | 'panel' | 'competency' | 'plan';
export type NeedArea = 'cycle' | 'reporting' | 'performance' | 'feedback' | 'competency' | 'plan';
export type NeedKey =
  | 'notTaking' | 'noLm' | 'lmLeft' | 'noHod' | 'hodLeft' | 'noBuCeo' | 'noGroup' | 'noBgCeo'
  | 'noKpis' | 'kpiFileGone' | 'kpisHeld' | 'noModerator' | 'moderatorLeft' | 'weights'
  | 'panelTarget' | 'panelMinimum' | 'raterReopened' | 'partReopened';
export type Need = {
  key: NeedKey; area: NeedArea; place: NeedPlace; go: 'set' | 'change' | 'add' | 'see' | 'open' | 'leaders' | 'jobDetails' | 'takingPart';
  values: Record<string, string | number>;
};

export type HeldKpis = { n: number; group: string; framework: string };
export type Reopened = { id: string; part: 'performance' | 'competency' | 'feedback' | 'plan'; since: string; who: string; rated?: string; follows?: boolean };
export type LeaderFact = { id: string; name: string | null; left: boolean } | null;
export type NeedFacts = {
  /** The cycle on screen is the active one: only then is there anything to fix. */ editable: boolean;
  gradeH: boolean; cycle: string | null; takingPart: boolean; why: OutReason | null; offline: boolean;
  unit: string | null; group: string | null;
  lm: LeaderFact; hod: LeaderFact; buCeo: LeaderFact; bgCeo: LeaderFact;
  modules: { performance: boolean; feedback: boolean };
  mayAddKpi: boolean; maySeeFiles: boolean; isSuper: boolean;
  kpis: KpiFacts | null; panel: PanelFacts;
  /** KPI names whose last supporting file was removed. */ filesGone: Known<readonly string[]>;
  held: Known<HeldKpis | null>; reopened: Known<readonly Reopened[]>;
};

/** The one list, in production's order. Empty for a past cycle: nothing there can be changed. */
export function personNeeds(f: NeedFacts): Need[] {
  if (!f.editable) return [];
  const out: Need[] = [];
  const add = (key: NeedKey, area: NeedArea, place: NeedPlace, go: Need['go'], values: Need['values'] = {}) => out.push({ key, area, place, go, values });
  const leaders = () => {
    if (f.unit && !f.buCeo) add('noBuCeo', 'reporting', f.group ? 'buSeat' : 'jobDetails', f.group ? 'leaders' : 'jobDetails', { unit: f.unit });
    if (!f.group) add('noGroup', 'reporting', 'jobDetails', 'set');
    else if (!f.bgCeo) add('noBgCeo', 'reporting', 'bgSeat', 'leaders', { group: f.group });
  };
  if (f.gradeH) { leaders(); return out; }

  if (f.cycle && !f.takingPart && !f.offline) add('notTaking', 'cycle', 'participants', 'takingPart', { cycle: f.cycle, why: f.why ?? 'native_rule' });
  if (!f.lm) add('noLm', 'reporting', 'lines', 'set');
  else if (f.lm.left) add('lmLeft', 'reporting', 'lines', 'change');
  if (!f.hod) add('noHod', 'reporting', 'hod', 'set');
  else if (f.hod.left) add('hodLeft', 'reporting', 'hod', 'change');
  leaders();

  const k = f.kpis;
  if (f.takingPart && f.modules.performance && !k?.n && f.mayAddKpi) add('noKpis', 'performance', 'kpis', 'add');
  if (f.takingPart && f.maySeeFiles && f.filesGone.status === 'ok') {
    for (const kpi of f.filesGone.value) add('kpiFileGone', 'performance', 'kpis', 'see', { kpi });
  }
  if (f.held.status === 'ok' && f.held.value) add('kpisHeld', 'performance', 'kpis', f.isSuper ? 'set' : 'see', { ...f.held.value });
  if (k?.noModerator) add('noModerator', 'performance', 'kpis', 'see', { n: k.noModerator });
  if (k?.moderatorLeft) add('moderatorLeft', 'performance', 'kpis', 'see', { n: k.moderatorLeft });
  if (k?.n && !k.weightOk) add('weights', 'performance', 'kpis', 'see', { weight: k.weight });

  if (f.takingPart && f.modules.feedback) {
    const { n, target, minimum } = f.panel;
    if (target !== null && n < target) add('panelTarget', 'feedback', 'panel', 'open', { n, target });
    else if (target === null && n < minimum) add('panelMinimum', 'feedback', 'panel', 'open', { n, minimum });
  }
  if (f.reopened.status === 'ok') {
    const seen = new Set<string>();
    for (const r of f.reopened.value) {
      if (r.follows || seen.has(r.id)) continue;
      seen.add(r.id);
      const place: NeedPlace = r.part === 'feedback' ? 'panel' : r.part === 'performance' ? 'kpis' : r.part;
      if (r.part === 'feedback') add('raterReopened', 'feedback', place, 'open', { who: r.who, rated: r.rated ?? '', since: r.since });
      else add('partReopened', r.part, place, 'open', { who: r.who, since: r.since });
    }
  }
  return out;
}

/** What the list could not check, so an empty list is never read as "nothing to do". */
export function uncheckedNeeds(f: Pick<NeedFacts, 'editable' | 'gradeH' | 'maySeeFiles' | 'filesGone' | 'held' | 'reopened'>): ('files' | 'held' | 'reopened' | 'gradeh')[] {
  if (!f.editable) return [];
  if (f.gradeH) return ['gradeh'];
  return [
    ...(f.maySeeFiles && f.filesGone.status === 'unavailable' ? ['files' as const] : []),
    ...(f.held.status === 'unavailable' ? ['held' as const] : []),
    ...(f.reopened.status === 'unavailable' ? ['reopened' as const] : []),
  ];
}

// ---- What changed ----
/** The changes the page may name. Anything else recorded about a person (pay, health, a rating) is not on this list, so
 * it is not on the page. */
export const PERSON_CHANGES = {
  'onehr.person-line-changed': 'line', 'performance.hod.assigned': 'hodSet', 'performance.hod.ended': 'hodEnded',
  'performance.leader-seat.appointed': 'seatSet', 'performance.leader-seat.ended': 'seatEnded',
  'review-cycle.participation-changed': 'takingPart', 'onehr.competency-added': 'competencyAdded',
  'onehr.kpi-added': 'kpiAdded', 'onehr.kpi-removed': 'kpiRemoved',
  'onehr.result-released': 'released', 'onehr.result-revoked': 'revoked',
  'onehr.result-released-to-leaders': 'releasedLeaders', 'onehr.result-revoked-from-leaders': 'revokedLeaders',
  'onehr.email-optout-set': 'emailStopped', 'onehr.email-optout-ended': 'emailBack',
} as const;
export type PersonChange = (typeof PERSON_CHANGES)[keyof typeof PERSON_CHANGES];
export type PersonLogRow = { id: string; at: string; who: string | null; change: PersonChange };
export const PERSON_LOG_LIMIT = 8;
