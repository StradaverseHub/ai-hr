/** Grade H people: who may be on the list, the words shown and the list's filter and search. No database. */
export type GradehRoute = 'A' | 'B';
export const ROUTE_LABEL: Record<GradehRoute, string> = { A: 'KPI', B: 'Line manager' };
export const GRADEH_REASON_MAX_WORDS = 300;
export const PERSON_NOT_FOUND = 'Grade H person not found.';

/** Grade H is a real grade that is not a number. GM is a separate grade and does not count. */
export const isGradeH = (grade: string | null | undefined): boolean => (grade ?? '').trim().toUpperCase() === 'H';

export const CUT_TICK = 'Bring them in despite the cut-off';
export const NOT_ON_CYCLE = 'Grade H Appraisal is not running on the active cycle.';
export const NO_CYCLE = "There's no active cycle to load Grade H Appraisal people into.";
export const ADD_NOT_ALLOWED = 'Only the super admin, or an admin whose role includes Grade H people, adds a person to Grade H Appraisal.';
export const OVERRIDE_SUPER_ONLY = 'Only the super admin brings someone in despite the confirmation cut-off.';
export const CHOOSE_ROUTE = 'Choose the route: KPI or Line manager.';
export const REASON_SCREENED = 'Reword the reason: it reads like an instruction rather than a reason.';

export interface AddFacts {
  name: string;
  cycleName: string;
  grade: string | null;
  leftOn: string | null;
  confirmedOn: string | null;
  /** The cycle's confirmation cut-off; with none, nobody is held for confirmation. */
  cutoff: string | null;
  listed: boolean;
  /** The super admin's "Bring them in despite the cut-off" tick. */
  bringIn: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** Whether the confirmation cut-off holds this person back. */
export const heldByCutoff = (confirmedOn: string | null, cutoff: string | null): boolean => !!cutoff && !(confirmedOn && confirmedOn <= cutoff);

/** Why this person cannot be added, or null, in the order they are asked. */
export function addRefusal(f: AddFacts): string | null {
  if (f.leftOn) return `${f.name} has left (${f.leftOn}), so they can't be added.`;
  if (!isGradeH(f.grade)) return `${f.name} isn't Grade H in OneHR (their grade is ${f.grade?.trim() || 'empty'}). Only Grade H people take the Grade H appraisal.`;
  if (f.listed) return `${f.name} is already on the ${f.cycleName} Grade H list. Open their row to change the appraiser.`;
  if (heldByCutoff(f.confirmedOn, f.cutoff) && !f.bringIn) {
    return f.confirmedOn
      ? `${f.name} was confirmed ${day(f.confirmedOn)}, after the cut-off (${day(f.cutoff!)}). Tick "${CUT_TICK}" to add them.`
      : `${f.name} has no confirmation date, so isn't confirmed by the cut-off (${day(f.cutoff!)}). Tick "${CUT_TICK}" to add them.`;
  }
  return null;
}

export function reasonRefusal(reason: string): string | null {
  const words = reason.trim().split(/\s+/).filter(Boolean).length;
  if (!words) return 'Say why they are added. It goes in the audit log.';
  if (words > GRADEH_REASON_MAX_WORDS) return `Keep the reason to ${GRADEH_REASON_MAX_WORDS} words.`;
  return null;
}

export interface GradehRow {
  employmentId: string;
  employeeNo: string;
  name: string;
  businessGroup: string | null;
  company: string | null;
  department: string | null;
  /** Null: rated on paper, so never on the list. */
  route: GradehRoute | null;
  appraiser: string | null;
  hod: string | null;
  hodId: string | null; seenHod: string | null;
  hod2Id: string | null;
  hod2: string | null;
  /** The first HOD's share, when there are two. */
  split: number | null;
  /** Who acts as HOD now, each with their share, wherever they sit: the names the page shows. Empty: the BU CEO covers. */
  leads?: { who: string; share: number }[];
}
/** A row of someone on the list, who always has a route. */
export interface GradehListedRow extends GradehRow { route: GradehRoute }
export const routeWords = (route: GradehRoute | null): string => (route ? ROUTE_LABEL[route] : 'Offline');
export const SEARCH_FIELDS = { name: 'Name', employeeNo: 'Employee ID', company: 'Company', department: 'Department', appraiser: 'Appraiser', hod: 'HOD' } as const;
export type SearchField = keyof typeof SEARCH_FIELDS;
export interface GradehFilter { q?: string; in?: SearchField | 'all'; route?: GradehRoute | 'offline'; company?: string }

/** A row's HOD column: one name, or both with their shares. */
export const hodWords = (r: Pick<GradehRow, 'hod' | 'hod2' | 'split' | 'leads'>): string | null =>
  r.leads ? r.leads.map((l) => (r.leads!.length > 1 ? `${l.who} ${l.share}%` : l.who)).join(' · ') || 'No HOD (BU CEO covers)'
  : (r.hod && r.hod2 && r.split !== null ? `${r.hod} ${r.split}% · ${r.hod2} ${100 - r.split}%` : r.hod);
/** By name, those rated on paper after everyone else. */
export function filterRows<R extends GradehRow>(rows: readonly R[], f: GradehFilter): R[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const fields = f.in && f.in !== 'all' ? [f.in] : (Object.keys(SEARCH_FIELDS) as SearchField[]);
  return rows.filter((r) => (!f.route || (f.route === 'offline' ? !r.route : r.route === f.route)) && (!f.company || r.company === f.company)
    && (!q || fields.some((k) => ((k === 'hod' ? `${r.hod ?? ''} ${r.hod2 ?? ''} ${r.leads?.map((l) => l.who).join(' ') ?? ''}` : r[k]) ?? '').toLowerCase().includes(q))))
    .sort((a, b) => Number(!a.route) - Number(!b.route) || a.name.localeCompare(b.name) || a.employeeNo.localeCompare(b.employeeNo));
}
