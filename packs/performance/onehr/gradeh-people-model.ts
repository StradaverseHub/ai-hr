/** Grade H people: who may be on the list, the words shown and the list's filter and search. No database. */
export type GradehRoute = 'A' | 'B';
export const ROUTE_LABEL: Record<GradehRoute, string> = { A: 'KPI', B: 'Line manager' };
export const GRADEH_REASON_MAX_WORDS = 300;
export const PERSON_NOT_FOUND = 'Grade H person not found.';

/** Grade H is a real grade that is not a number. GM is a separate grade and does not count. */
export const isGradeH = (grade: string | null | undefined): boolean => (grade ?? '').trim().toUpperCase() === 'H';

export interface AddFacts {
  name: string;
  grade: string | null;
  confirmedOn: string | null;
  openedOn: string | null;
  listed: boolean;
}
/** Why this person cannot be added, or null. An unconfirmed person, or one confirmed after participation opened, is refused. */
export function addRefusal(f: AddFacts): string | null {
  if (!isGradeH(f.grade)) return `${f.name} isn't Grade H (their grade is ${f.grade?.trim() || 'empty'}). Only Grade H people take the Grade H appraisal.`;
  if (f.listed) return `${f.name} is already on this year's Grade H list.`;
  if (!f.openedOn) return "This year's participation isn't open yet.";
  if (!f.confirmedOn || f.confirmedOn > f.openedOn) return `${f.name} wasn't confirmed by the cut-off, so they can't be added.`;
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
  route: GradehRoute;
  appraiser: string | null;
  hod: string | null;
}
export const SEARCH_FIELDS = { name: 'Name', employeeNo: 'Employee ID', company: 'Company', department: 'Department', appraiser: 'Appraiser', hod: 'HOD' } as const;
export type SearchField = keyof typeof SEARCH_FIELDS;
export interface GradehFilter { q?: string; in?: SearchField | 'all'; route?: GradehRoute; company?: string }

export function filterRows(rows: readonly GradehRow[], f: GradehFilter): GradehRow[] {
  const q = (f.q ?? '').trim().toLowerCase();
  const fields = f.in && f.in !== 'all' ? [f.in] : (Object.keys(SEARCH_FIELDS) as SearchField[]);
  return rows.filter((r) => (!f.route || r.route === f.route) && (!f.company || r.company === f.company)
    && (!q || fields.some((k) => (r[k] ?? '').toLowerCase().includes(q))))
    .sort((a, b) => a.name.localeCompare(b.name) || a.employeeNo.localeCompare(b.employeeNo));
}
