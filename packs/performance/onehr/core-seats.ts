/**
 * Performance Core slice A — the seat model: BU CEO and BG CEO seats, calibration groups, Group Chief groups and HOD
 * links, and a pure resolver for the roles they give.
 *
 * Ports OneHR at cc994df2: `_hod_seat_kinds` (app.py 13270), `hod_has_role` (13300), `gradeh_hod_has_role` (13307),
 * `calibration_tier_of` (13230) and `_review_bg_leader` (62745). Held to the seat cases of
 * `scripts/onehr-parity/fixtures/slice-a-cc994df2.json`.
 *
 * Rules:
 *   - A calibrator holds no HOD role in the normal review (OneHR rule, 2026-10-30): a BU CEO seat, a BG CEO seat, an active
 *     BU calibration group or a Group Chief group takes it away, whoever's HOD link points at them.
 *   - Grade H (OneHR rule, 2026-11-03): only a CEO seat (BU CEO or BG CEO) takes the HOD role away; a calibrator stays a
 *     Grade H HOD.
 *   - A person may hold several seats: a BG CEO who is also a BU CEO keeps both tiers.
 *   - An HOD tier also needs at least one non-admin person whose HOD link names them; an admin login holds no tier.
 */

export type SeatPerson = {
  id: string;
  isAdmin: boolean;
  /** HR's HOD link: the person's HOD. */
  hodId: string | null;
  /** The business group whose BG CEO seat they hold. */
  bgCeoOf: string | null;
  /** OneHR's legacy BU CEO columns on the person (a seat row is the source; the columns stand in when no row names them). */
  buCeoBg: string | null;
  buCeoCompany: string | null;
};
export type BuCeoSeat = { businessGroup: string; company: string; holderId: string };
export type BuCalibrationGroup = { id: string; name: string; businessGroup: string; company: string; calibratorId: string | null; active: boolean };
export type GroupChiefGroup = { id: string; calibratorId: string | null };
export type SeatWorld = {
  people: readonly SeatPerson[];
  buCeoSeats: readonly BuCeoSeat[];
  buCalibrationGroups: readonly BuCalibrationGroup[];
  groupChiefGroups: readonly GroupChiefGroup[];
};

export type SeatKind = 'ceo' | 'calibrator';
export type SeatRules = { hodBlockedBy: readonly SeatKind[]; gradeHHodBlockedBy: readonly SeatKind[] };
export const SEAT_RULES: SeatRules = { hodBlockedBy: ['ceo', 'calibrator'], gradeHHodBlockedBy: ['ceo'] };

/** OneHR `_hod_seat_kinds`: who holds a CEO seat, and who calibrates (an active BU group, or any Group Chief group). */
export function seatKinds(w: SeatWorld): Record<SeatKind, ReadonlySet<string>> {
  const ceo = new Set<string>(w.buCeoSeats.map((s) => s.holderId));
  for (const p of w.people) if ((p.bgCeoOf ?? '') !== '' || (p.buCeoCompany ?? '') !== '') ceo.add(p.id);
  const calibrator = new Set<string>();
  for (const g of w.buCalibrationGroups) if (g.active && g.calibratorId) calibrator.add(g.calibratorId);
  for (const g of w.groupChiefGroups) if (g.calibratorId) calibrator.add(g.calibratorId);
  return { ceo, calibrator };
}

function blocked(w: SeatWorld, id: string, kinds: readonly SeatKind[]): boolean {
  const k = seatKinds(w);
  return kinds.some((kind) => k[kind].has(id));
}

/** OneHR `hod_has_role`: someone, and not a calibrator or CEO. The normal review only. */
export function hodHasRole(w: SeatWorld, hodId: string | null, rules: SeatRules = SEAT_RULES): boolean {
  return !!hodId && !blocked(w, hodId, rules.hodBlockedBy);
}

/** OneHR `gradeh_hod_has_role`: someone, and not a BU CEO or BG CEO. Every Grade H HOD reader asks this. */
export function gradeHHodHasRole(w: SeatWorld, hodId: string | null, rules: SeatRules = SEAT_RULES): boolean {
  return !!hodId && !blocked(w, hodId, rules.gradeHHodBlockedBy);
}

export type CalibrationTier =
  | { kind: 'hod'; hodId: string }
  | { kind: 'buceo'; businessGroup: string; company: string }
  | { kind: 'bugrp'; businessGroup: string; company: string; groupId: string }
  | { kind: 'bgceo'; businessGroup: string };

/** OneHR `calibration_tier_of`: every tier this person holds. Order: HOD, BU seats and groups, BG CEO. */
export function calibrationTiers(w: SeatWorld, personId: string, rules: SeatRules = SEAT_RULES): CalibrationTier[] {
  const me = w.people.find((p) => p.id === personId);
  if (!me || me.isAdmin) return [];
  const tiers: CalibrationTier[] = [];
  if (hodHasRole(w, me.id, rules) && w.people.some((p) => p.hodId === me.id && !p.isAdmin)) tiers.push({ kind: 'hod', hodId: me.id });
  const rows = w.buCeoSeats.filter((s) => s.holderId === me.id)
    .map((s) => ({ businessGroup: s.businessGroup, company: s.company }))
    .sort((a, b) => a.businessGroup.localeCompare(b.businessGroup) || a.company.localeCompare(b.company));
  const seats = rows.length ? rows : (me.buCeoBg && me.buCeoCompany ? [{ businessGroup: me.buCeoBg, company: me.buCeoCompany }] : []);
  for (const s of seats) tiers.push({ kind: 'buceo', ...s });
  const groups = w.buCalibrationGroups.filter((g) => g.active && g.calibratorId === me.id)
    .sort((a, b) => a.company.localeCompare(b.company) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));
  for (const g of groups) tiers.push({ kind: 'bugrp', businessGroup: g.businessGroup, company: g.company, groupId: g.id });
  if (me.bgCeoOf) tiers.push({ kind: 'bgceo', businessGroup: me.bgCeoOf });
  return tiers;
}

/** OneHR `_review_bg_leader`: a BG CEO or a Group Chief — no KPI, competency or plan of their own in the review. */
export function isBgLeader(w: SeatWorld, personId: string, rules: SeatRules = SEAT_RULES): boolean {
  return calibrationTiers(w, personId, rules).some((t) => t.kind === 'bgceo') || w.groupChiefGroups.some((g) => g.calibratorId === personId);
}

/** The leader roles a person's seats and links give, for the permission table (`core-permissions.ts`). A BU calibration
 * group's calibrator is OneHR's "Calibrator (CG)", a role of its own, not a BU CEO. */
export type LeaderRole = 'hod' | 'bu_ceo' | 'calibrator' | 'bg_ceo' | 'group_chief';
export function leaderRolesOf(w: SeatWorld, personId: string, rules: SeatRules = SEAT_RULES): LeaderRole[] {
  const kinds = new Set(calibrationTiers(w, personId, rules).map((t) => t.kind));
  const out: LeaderRole[] = [];
  if (kinds.has('hod')) out.push('hod');
  if (kinds.has('buceo')) out.push('bu_ceo');
  if (kinds.has('bugrp')) out.push('calibrator');
  if (kinds.has('bgceo')) out.push('bg_ceo');
  if (w.groupChiefGroups.some((g) => g.calibratorId === personId)) out.push('group_chief');
  return out;
}
