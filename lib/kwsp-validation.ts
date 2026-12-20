/**
 * Board 6bffcfc9 — THE KWSP (Borang A and BBCD) VALIDATION LIST, as rows a screen can print. Pure: no database, no
 * React, no model. Deterministic wording only: every field, reason and action is an i18n key under
 * `payroll.kwspValidation` (all six catalogs), filled with the values computed here.
 *
 * ── WHAT IT IS BUILT FROM, AND WHAT IT DOES NOT DECIDE ──────────────────────────────────────────────────────────
 * Nothing here re-checks a record. It turns the lists the existing owners already produce into one list:
 *   • the form's gaps, per employee — `ReportResult.readiness[].gaps` (localization/my/borang-a.ts
 *     `borangAGapsOf`): a missing EPF member number, a missing identity number, a payroll run that recorded no EPF
 *     wage basis, runs that disagree about the EPF wage. These are MUST FIX (`error`): the PDF, the text copy and the
 *     i-Akaun file stay hidden while any is open — the loader's gate (app/payroll/borang-a/shared.ts), unchanged;
 *   • the company's gaps — `missingBorangAHeader` (no EPF employer reference, no employer name): MUST FIX;
 *   • the upload file's stricter list — `borangAFileReadiness` (lib/kwsp-borang-a-file.ts): a member number that is
 *     not digits, an identity card number that is not twelve digits, a passport-only person. These are CHECK
 *     (`warning`): the form can be downloaded, the i-Akaun file cannot. A problem the file list shares with a form
 *     gap (no member number, no identity card number, no wage basis) is shown once, as the form gap;
 *   • the people left off the form (no EPF on the cycles chosen) — listed beside, never silently dropped;
 *   • the representative block — advisory, as before.
 * The file module words its problems in English for the route's 422 text; `fileIssueCode` classifies those sentences
 * so the screen can translate them. A sentence it does not recognise is still shown, word for word (`file_other`), and
 * test/kwsp-validation-6bffcfc9.test.ts drives every branch of the file module so none falls through unnoticed.
 *
 * ── THE ACTION ──────────────────────────────────────────────────────────────────────────────────────────────────
 * A person's record gap links to that employee's Bank & Statutory tab (`/admin/personnel/[employmentId]?tab=
 * bankStatutory`), which enforces its own access. A company gap links to the company's Organization record. A wage
 * gap has NO link: it lives on a processed payroll run, and whether to reopen or reprocess one is the payroll owner's
 * decision, not settled here — the action names the payroll month and the cycles and says to contact the owner.
 */

export type KwspLevel = 'error' | 'warning';

/** Every issue the panel and the Detail Listing can name. `file_*` come from the upload file's list. */
export type KwspIssueCode =
  | 'epf_member_missing'
  | 'identity_missing'
  | 'epf_wage_not_recorded'
  | 'epf_wage_inconsistent'
  | 'employer_ref_missing'
  | 'employer_name_missing'
  | 'header_other'
  | 'file_member_blank'
  | 'file_member_not_digits'
  | 'file_member_too_long'
  | 'file_ic_missing'
  | 'file_ic_passport_only'
  | 'file_ic_length'
  | 'file_ref_not_numeric'
  | 'file_ref_too_long'
  | 'file_other';

export type KwspIssue = {
  /** Null for a company-level issue. */
  employmentId: string | null;
  /** Employee ID (`employment.employee_code`); empty for a company-level issue or when none is set. */
  staffNo: string;
  /** Employee name; empty for a company-level issue. */
  name: string;
  level: KwspLevel;
  code: KwspIssueCode;
  /** identity_missing: ic | mypr | passport | ic_or_passport. header_other: the raw header key. */
  detail?: string;
  /** Values for the reason sentence (a member number, a digit count). */
  values?: Record<string, string | number>;
  /** The owner's own sentence, kept for `file_other` so an unclassified problem is still named. */
  text?: string;
  /** Where to fix it; null when the remedy is the payroll owner's (wage issues). */
  actionHref: string | null;
};

export type KwspValidationStatus = 'ready' | 'warnings' | 'errors';

export type KwspValidation = {
  /** ready: nothing to fix; warnings: the form downloads, the i-Akaun file does not; errors: no download yet. */
  status: KwspValidationStatus;
  /** Errors first, then warnings; company-level before people; people in name order, as the form prints them. */
  issues: KwspIssue[];
  errorCount: number;
  warningCount: number;
  /** How many PEOPLE have at least one issue of each level (an employee with two gaps counts once). */
  errorPeople: number;
  warningPeople: number;
  leftOff: { employmentId: string; staffNo: string; name: string }[];
  /** Representative fields not on file. Advisory: never a status. */
  repMissing: string[];
};

type Gap = { code: string; detail?: string };

export type KwspValidationInput = {
  companyId: string;
  /** Who cannot go on a filed form (`BorangALoad.missing`), with their gap codes. */
  missing: readonly { employmentId: string; name: string; staffNo?: string; missing: readonly string[]; gaps?: readonly Gap[] }[];
  headerMissing: readonly string[];
  repMissing?: readonly string[];
  fileReadiness: {
    employer: readonly string[];
    employees: readonly { employmentId: string; name: string; problem: string }[];
  };
  leftOff?: readonly { employmentId: string; staffNo: string; name: string }[];
  /** The form's rows, for the Employee ID of a person named only by the file list. */
  rows: readonly { employmentId: string; staffNo: string; name: string }[];
};

/** A person's Bank & Statutory tab — where a member or identity number is fixed. That page enforces its own access. */
export const personStatutoryHref = (employmentId: string) =>
  `/admin/personnel/${encodeURIComponent(employmentId)}?tab=bankStatutory`;
/** The company's statutory record — where the EPF employer reference is fixed. */
export const companyStatutoryHref = (companyId: string) => `/admin/organization/${encodeURIComponent(companyId)}/statutory`;

const ERROR_GAPS = new Set(['epf_member_missing', 'identity_missing', 'epf_wage_not_recorded', 'epf_wage_inconsistent']);
const WAGE_GAPS = new Set(['epf_wage_not_recorded', 'epf_wage_inconsistent']);

/**
 * The upload file's English sentence → a code. Matched on the fixed parts of the sentences
 * `borangAFileReadiness` writes; the variable parts (the member number, the digit count) become `values`.
 */
export function fileIssueCode(problem: string): { code: KwspIssueCode; values?: Record<string, string | number> } {
  const quoted = /"([^"]*)"/.exec(problem)?.[1];
  if (problem === 'no EPF member number') return { code: 'file_member_blank' };
  if (/^EPF member number ".*" is not digits only$/.test(problem)) return { code: 'file_member_not_digits', values: { value: quoted ?? '' } };
  const long = /^EPF member number ".*" is longer than (\d+) digits$/.exec(problem);
  if (long) return { code: 'file_member_too_long', values: { value: quoted ?? '', width: Number(long[1]) } };
  if (problem.startsWith('only a passport number is on file')) return { code: 'file_ic_passport_only' };
  if (problem === 'no identity card number') return { code: 'file_ic_missing' };
  const ic = /^identity card number has (\d+) digits, not (\d+)$/.exec(problem);
  if (ic) return { code: 'file_ic_length', values: { digits: Number(ic[1]), width: Number(ic[2]) } };
  if (problem.startsWith('this payroll run recorded no EPF wage basis')) return { code: 'epf_wage_not_recorded' };
  return { code: 'file_other' };
}

/** The upload file's employer sentence → a code. A missing reference is the header gap and is not repeated. */
export function fileEmployerIssueCode(problem: string): { code: KwspIssueCode | null; values?: Record<string, string | number> } {
  if (problem.startsWith('The company has no EPF employer reference')) return { code: null };
  const quoted = /"([^"]*)"/.exec(problem)?.[1] ?? '';
  if (/ is not numeric/.test(problem)) return { code: 'file_ref_not_numeric', values: { value: quoted } };
  const long = /is (\d+) digits and the upload file's field holds (\d+)/.exec(problem);
  if (long) return { code: 'file_ref_too_long', values: { value: quoted, digits: Number(long[1]), width: Number(long[2]) } };
  return { code: 'file_other' };
}

/** The level of one person's line, from their form gaps and their upload-file problems. `ready` when neither. */
export function kwspLineLevel(p: { gaps: readonly Gap[]; fileProblems: readonly string[] }): KwspLevel | 'ready' {
  if (p.gaps.some((g) => ERROR_GAPS.has(g.code))) return 'error';
  return p.fileProblems.length > 0 ? 'warning' : 'ready';
}

/**
 * One person's issues, in a fixed order: form gaps (must fix), then upload-file problems the form gaps do not
 * already name (check). Shared by the panel and the Detail Listing, so a person reads the same on both.
 */
export function kwspLineIssues(p: {
  employmentId: string;
  staffNo: string;
  name: string;
  gaps: readonly Gap[];
  fileProblems: readonly string[];
}): KwspIssue[] {
  const out: KwspIssue[] = [];
  const has = new Set(p.gaps.map((g) => g.code));
  for (const g of p.gaps) {
    if (!ERROR_GAPS.has(g.code)) continue;
    out.push({
      employmentId: p.employmentId,
      staffNo: p.staffNo,
      name: p.name,
      level: 'error',
      code: g.code as KwspIssueCode,
      ...(g.detail ? { detail: g.detail } : {}),
      actionHref: WAGE_GAPS.has(g.code) ? null : personStatutoryHref(p.employmentId),
    });
  }
  for (const problem of p.fileProblems) {
    const { code, values } = fileIssueCode(problem);
    // Already named as a form gap: one line, not two.
    if (code === 'file_member_blank' && has.has('epf_member_missing')) continue;
    if (code === 'file_ic_missing' && has.has('identity_missing')) continue;
    if (code === 'epf_wage_not_recorded') continue; // the form gap of the same name always accompanies it
    out.push({
      employmentId: p.employmentId,
      staffNo: p.staffNo,
      name: p.name,
      level: 'warning',
      code,
      ...(values ? { values } : {}),
      ...(code === 'file_other' ? { text: problem } : {}),
      actionHref: personStatutoryHref(p.employmentId),
    });
  }
  return out;
}

const HEADER_CODE: Record<string, KwspIssueCode> = { employerRef: 'employer_ref_missing', employerName: 'employer_name_missing' };

/** The whole selection's validation: overall status, every issue, the people left off, the advisory list. */
export function kwspValidationRows(input: KwspValidationInput): KwspValidation {
  const staffOf = new Map(input.rows.map((r) => [r.employmentId, r.staffNo]));
  const order = new Map(input.rows.map((r, i) => [r.employmentId, i]));

  const company: KwspIssue[] = [];
  for (const h of input.headerMissing) {
    const code = HEADER_CODE[h] ?? 'header_other';
    company.push({
      employmentId: null,
      staffNo: '',
      name: '',
      level: 'error',
      code,
      ...(code === 'header_other' ? { detail: h } : {}),
      actionHref: companyStatutoryHref(input.companyId),
    });
  }
  for (const e of input.fileReadiness.employer) {
    const { code, values } = fileEmployerIssueCode(e);
    if (!code) continue;
    company.push({
      employmentId: null,
      staffNo: '',
      name: '',
      level: 'warning',
      code,
      ...(values ? { values } : {}),
      ...(code === 'file_other' ? { text: e } : {}),
      actionHref: companyStatutoryHref(input.companyId),
    });
  }

  // People: gaps from the form's readiness list, problems from the file's list, grouped by employment.
  const people = new Map<string, { staffNo: string; name: string; gaps: Gap[]; fileProblems: string[] }>();
  const person = (id: string, name: string, staffNo?: string) => {
    let p = people.get(id);
    if (!p) {
      p = { staffNo: staffNo ?? staffOf.get(id) ?? '', name, gaps: [], fileProblems: [] };
      people.set(id, p);
    }
    return p;
  };
  for (const m of input.missing) person(m.employmentId, m.name, m.staffNo).gaps.push(...(m.gaps ?? []));
  for (const f of input.fileReadiness.employees) person(f.employmentId, f.name).fileProblems.push(f.problem);

  const lines = [...people.entries()]
    .sort(([a, pa], [b, pb]) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || pa.name.localeCompare(pb.name))
    .flatMap(([employmentId, p]) => kwspLineIssues({ employmentId, ...p }));

  const issues = [
    ...company.filter((i) => i.level === 'error'),
    ...lines.filter((i) => i.level === 'error'),
    ...company.filter((i) => i.level === 'warning'),
    ...lines.filter((i) => i.level === 'warning'),
  ];
  const errorCount = issues.filter((i) => i.level === 'error').length;
  const warningCount = issues.length - errorCount;
  const peopleAt = (level: KwspLevel) => new Set(lines.filter((i) => i.level === level).map((i) => i.employmentId)).size;
  return {
    status: errorCount > 0 ? 'errors' : warningCount > 0 ? 'warnings' : 'ready',
    issues,
    errorCount,
    warningCount,
    errorPeople: peopleAt('error'),
    warningPeople: peopleAt('warning'),
    leftOff: [...(input.leftOff ?? [])],
    repMissing: [...(input.repMissing ?? [])],
  };
}

/** The Detail Listing's quick filters. `all` is everyone on the form; `off` is the people left off it. */
export const KWSP_LISTING_FILTERS = ['all', 'error', 'warning', 'ready', 'off'] as const;
export type KwspListingFilter = (typeof KWSP_LISTING_FILTERS)[number];
export function parseKwspListingFilter(raw: string | undefined | null): KwspListingFilter {
  return (KWSP_LISTING_FILTERS as readonly string[]).includes(raw ?? '') ? (raw as KwspListingFilter) : 'all';
}
