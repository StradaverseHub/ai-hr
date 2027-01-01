/**
 * WP-B2 — the Leaders screen's view model. Client-safe (no server imports): the page maps the service rows
 * into these shapes, and the pure helpers below group them for the HOD and unit views.
 */
import type { LeftOutView } from '@/packs/performance/onehr/leader-seat-model';
import type { ChairBox } from '@/packs/performance/onehr/chair-model';

export type LeaderSeatKind = 'bu_ceo' | 'bg_ceo' | 'group_chief';
export type LeadersPerson = { employmentId: string; name: string | null; employeeCode: string | null; companyId: string; departmentId: string | null; departmentName: string | null };
export type LeadersCompany = { id: string; name: string; parentCompanyId: string | null; isGroupNode: boolean; canWriteBuCeo: boolean; canWriteBgCeo: boolean };
export type LeadersHod = { subjectEmploymentId: string; hodEmploymentId: string; hodName: string | null };
export type LeadersSeat = { id: string; seatType: LeaderSeatKind; companyId: string | null; calibrationGroupId: string | null; holderEmploymentId: string; holderName: string | null; holderEmployeeCode: string | null };
export type LeadersGroup = { id: string; name: string; members: number; chief: { seatId: string; employmentId: string; name: string | null } | null };
/** A live calibration group inside one unit, with the people it holds. */
export type UnitGroupView = { id: string; name: string; companyId: string; unit: string; calibratorId: string; calibrator: string; people: { id: string; name: string }[] };

export type LeadersData = {
  unitGroups: UnitGroupView[];
  people: LeadersPerson[]; companies: LeadersCompany[]; hods: LeadersHod[]; seats: LeadersSeat[]; groups: LeadersGroup[];
  canWriteHod: boolean; canWriteGroupChief: boolean; canWriteLine: boolean; needsLineManager: string[]; noLineManager: string[]; unitJoins: UnitJoinCycle[];
  /** The leader switches; null for anyone but the super admin, who alone sees the tab. */
  switches: { ability: string; role: 'lm' | 'mx' | 'hod' | 'bu' | 'bg' | 'gc'; label: string; on: boolean }[] | null;
  /** The Executive Chairman's seat and box; null for anyone but the super admin, or while it is not in use. */
  chair: ChairBox | null;
  /** Companies whose people this reader may open on the person page. */
  openCompanyIds: string[];
  board: CalibrationBoardView;
};

export type CalibrationBoardView = {
  canWrite: boolean;
  units: { id: string; name: string; groupId: string | null; groupName: string | null; blocked: string | null }[];
  groups: { id: string; was: string; frozen: string | null; share: number; name: string; units: { id: string; name: string; people: number }[] }[];
};

export type HodPreviewView = {
  rows: { subjectEmploymentId: string; subjectName: string | null; subjectEmployeeCode: string | null; companyName: string | null; departmentName: string | null; currentHodName: string | null; nextHodName: string | null }[];
  unchanged: number; selfExcluded: number;
  blockers: { code: string; employmentIds: string[] }[];
  warnings: { code: string; employmentIds: string[] }[];
  fingerprint: string;
};
export type GroupMemberView = { id: string; employmentId: string; name: string | null; employeeCode: string | null };
export type ActionResult<T = null> = { ok: true; data: T } | { error: string };
export type GeneratedScopesView = { created: number; extended: number; added: number; skipped: number; people: number; leftOut: LeftOutView[] };

/**
 * Who is not covered, over the reader's own roster: each count is the length of its list. A unit (no units
 * below it) has no HOD while any of its people has none.
 */
export function leaderGaps(data: LeadersData) {
  const headed = new Set(data.hods.map((h) => h.subjectEmploymentId));
  const without = new Map<string, number>();
  for (const p of data.people) if (!headed.has(p.employmentId)) without.set(p.companyId, (without.get(p.companyId) ?? 0) + 1);
  const seated = (kind: LeaderSeatKind) => new Set(data.seats.filter((s) => s.seatType === kind).map((s) => s.companyId));
  const bu = seated('bu_ceo');
  const bg = seated('bg_ceo');
  return {
    noHod: data.companies.filter((c) => !c.isGroupNode && without.has(c.id)).map((c) => ({ company: c, people: without.get(c.id)! })),
    noBuCeo: data.companies.filter((c) => !c.isGroupNode && !bu.has(c.id)),
    noBgCeo: data.companies.filter((c) => c.isGroupNode && !bg.has(c.id)),
  };
}

/** A company filter matches the company itself and the units below it. */
export function inCompany(filter: string, companyId: string | null, companies: readonly LeadersCompany[]): boolean {
  if (!filter) return true;
  if (!companyId) return false;
  return companyId === filter || companies.find((c) => c.id === companyId)?.parentCompanyId === filter;
}

/** One card per current HOD: the people they head, in roster order. */
export function hodCards(data: LeadersData, filter: string) {
  const personOf = new Map(data.people.map((p) => [p.employmentId, p]));
  const by = new Map<string, { hodEmploymentId: string; name: string | null; employeeCode: string | null; people: string[] }>();
  for (const h of data.hods) {
    const subject = personOf.get(h.subjectEmploymentId);
    if (filter && !inCompany(filter, subject?.companyId ?? null, data.companies)) continue;
    const card = by.get(h.hodEmploymentId) ?? { hodEmploymentId: h.hodEmploymentId, name: h.hodName, employeeCode: personOf.get(h.hodEmploymentId)?.employeeCode ?? null, people: [] };
    card.people.push(h.subjectEmploymentId);
    by.set(h.hodEmploymentId, card);
  }
  return [...by.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '') || a.hodEmploymentId.localeCompare(b.hodEmploymentId));
}

/** One row per department within a company: its people and who heads them now (one HOD, several, or none). */
export function departmentRows(data: LeadersData, filter: string) {
  const hodOf = new Map(data.hods.map((h) => [h.subjectEmploymentId, h]));
  const companyName = new Map(data.companies.map((c) => [c.id, c.name]));
  const by = new Map<string, { key: string; departmentName: string | null; companyId: string; companyName: string; people: string[]; hods: Map<string, string | null>; withoutHod: number }>();
  for (const p of data.people) {
    if (!inCompany(filter, p.companyId, data.companies)) continue;
    const key = `${p.departmentId ?? 'none'}:${p.companyId}`;
    const row = by.get(key) ?? { key, departmentName: p.departmentName, companyId: p.companyId, companyName: companyName.get(p.companyId) ?? '', people: [], hods: new Map<string, string | null>(), withoutHod: 0 };
    row.people.push(p.employmentId);
    const h = hodOf.get(p.employmentId);
    if (h) row.hods.set(h.hodEmploymentId, h.hodName); else row.withoutHod++;
    by.set(key, row);
  }
  return [...by.values()].sort((a, b) => a.companyName.localeCompare(b.companyName) || (a.departmentName ?? '￿').localeCompare(b.departmentName ?? '￿'));
}

export type LineKind = 'lm' | 'matrix';
export type PersonLineView = { managerEmploymentId: string | null; name: string | null };
export type PersonLinePreviewView = { currentManagerEmploymentId: string | null; currentName: string | null; moves: string[]; stays: { cycle: string; why: 'other-reviewer' | 'assessment-started' | 'finalised' }[] };

export type UnitJoinCycle = {
  id: string; name: string;
  units: { id: string; name: string; businessGroupId: string; businessGroup: string; joined: boolean; hasCeo: boolean; blocked: string | null }[];
  joins: { leadId: string; lead: string; curve: string; units: string[]; made: boolean }[];
};
