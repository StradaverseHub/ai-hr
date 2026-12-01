/** Board 343ae9cf — Reward Desk › Configuration › Cycle readiness (v42 stage 1). Pure and client-safe: no database,
 * session or pay value.
 *
 * The catalogue is the v42 prototype's RD_SEC (sections with their timing) and RD_ITEMS (34 rows: code, section, task,
 * "Done when", where the work is done, doer, checker, timing), copied word for word; the prototype's year in D03 is the
 * cycle's year. The English text here is the catalogue of record (the change log stores it); the page shows the
 * translations under the "rewardReadiness" messages namespace, which test/reward-cycle-readiness-model.test.ts holds
 * equal to this text in English.
 *
 * Of the 34 items, 17 carry a live check (v42 rdChecks). packs/rewards/readiness.ts reads their facts for the whole
 * cycle in one statement (app.reward_cycle_readiness, migration 7630); rewardReadinessChecks below turns the facts into
 * statuses. A check whose fact is absent is "manual" rather than a guessed result. The doer and checker are labels for
 * who does the work outside the system: only Group Rewards ticks. */

export const REWARD_READINESS_SECTIONS = [
  { key: 'cal', label: 'Calendar, governance and access', timing: 'T-8 to T-6 weeks' },
  { key: 'org', label: 'Organisation', timing: 'T-6 weeks' },
  { key: 'data', label: 'Employee data', timing: 'T-6 to T-3 weeks' },
  { key: 'mx', label: 'Salary structure and matrices', timing: 'T-5 to T-3 weeks' },
  { key: 'bud', label: 'Budgets and limits', timing: 'T-4 to T-2 weeks' },
  { key: 'elig', label: 'Eligibility rules', timing: 'T-4 weeks' },
  { key: 'go', label: 'Dry run and go-live', timing: 'T-2 to T-0' },
] as const;
export type RewardReadinessSection = typeof REWARD_READINESS_SECTIONS[number]['key'];

/** v42 "Where" labels. The label stays the v42 text; the address is the interim map below. */
export const REWARD_READINESS_WHERE_LABELS = {
  route: 'Organisation & route', dates: 'Eligibility & dates', matrix: 'Approval Matrix', access: 'Access', datacentre: 'Data Centre',
  matrices: 'Matrices', branchRatings: 'Branch Rating Table', limits: 'Budgets & limits', exemptions: 'Exemptions', home: 'Home',
  activity: 'Activity', payroll: 'With Payroll', briefing: 'Email · briefing',
} as const;
export type RewardReadinessWhere = keyof typeof REWARD_READINESS_WHERE_LABELS;

/** Doer and checker labels (v42 wording). */
export const REWARD_READINESS_PEOPLE = {
  analyst: 'P&R analyst', lead: 'P&R lead', head: 'Head of P&R', ctro: 'CTRO', pbp: 'PBP team', payroll: 'Payroll', financeLead: 'Finance · P&R lead',
} as const;
export type RewardReadinessPerson = keyof typeof REWARD_READINESS_PEOPLE;

export type RewardReadinessItem = {
  code: string; section: RewardReadinessSection; task: string; where: RewardReadinessWhere; doneWhen: string;
  doer: RewardReadinessPerson; checker: RewardReadinessPerson; timing: string;
};
const item = (code: string, section: RewardReadinessSection, task: string, where: RewardReadinessWhere, doneWhen: string,
  doer: RewardReadinessPerson, checker: RewardReadinessPerson, timing: string): RewardReadinessItem => ({ code, section, task, where, doneWhen, doer, checker, timing });

/** v42 RD_ITEMS, in v42 order. `{year}` in D03 is the cycle's year. */
export const REWARD_READINESS_ITEMS: readonly RewardReadinessItem[] = Object.freeze([
  item('C01', 'cal', 'Confirm the year-end approval route dates', 'route', 'Every step has a due date in order, ending on the payroll date.', 'analyst', 'head', 'T-8 wks'),
  item('C02', 'cal', 'Set the review snapshot date and the PIP / ER decision date', 'dates', 'Snapshot agreed; PIP and ER cases decided before the Company CEO due date.', 'analyst', 'head', 'T-8 wks'),
  item('C03', 'cal', 'Confirm access types for every role and process', 'matrix', 'Each role has the agreed access type for year-end, mid-year and ad hoc.', 'lead', 'ctro', 'T-7 wks'),
  item('C04', 'cal', 'Review users, roles and scopes', 'access', 'Every user active with the right companies or business units; leavers deactivated.', 'analyst', 'lead', 'T-6 wks'),
  item('C05', 'cal', 'Confirm role permissions', 'access', 'Full / At their step / View only / No access agreed for each row.', 'lead', 'head', 'T-6 wks'),
  item('O01', 'org', 'Reconcile business units and companies', 'route', 'Company list and BU mapping match Employee Core.', 'analyst', 'pbp', 'T-6 wks'),
  item('O02', 'org', 'Name the Company CEO, BU CEO and PBP for each company', 'route', 'All three picked from active employees and matching the sign-in users.', 'analyst', 'lead', 'T-6 wks'),
  item('O03', 'org', 'Set the bonus structure for each company', 'route', 'Standard everywhere except companies on branch factors (PPCH Sdn Bhd).', 'analyst', 'lead', 'T-6 wks'),
  item('O04', 'org', 'Confirm the senior leadership bonus plan list', 'route', 'Named individuals agreed with the CTRO; each still active.', 'lead', 'ctro', 'T-6 wks'),
  item('O05', 'org', 'Confirm the off-cycle Executive Chairman threshold', 'route', 'Executive Chairman approves ad hoc requests from the agreed grade (JG 22).', 'analyst', 'head', 'T-6 wks'),
  item('D01', 'data', 'Reconcile headcount per company', 'datacentre', 'Headcount equals Employee Core for each company at the snapshot date.', 'analyst', 'pbp', 'T-5 wks'),
  item('D02', 'data', 'Check mandatory employee fields', 'datacentre', 'Grade, basic, hire and confirmation dates, department, branch and cost centre filled for everyone.', 'analyst', 'pbp', 'T-5 wks'),
  item('D03', 'data', 'Load {year} talent and performance ratings', 'datacentre', 'Every eligible person has both ratings; three-year history available.', 'analyst', 'pbp', 'T-4 wks'),
  item('D04', 'data', 'Flag special cases in the staff data', 'datacentre', 'PIP, ER, working notice, BU CEO and Executive Chairman direct reports flagged.', 'pbp', 'analyst', 'T-4 wks'),
  item('D05', 'data', 'Set the bonus segment for PPCH staff', 'datacentre', 'Every eligible PPCH employee is Sales, Non-sales or Non-exec.', 'pbp', 'analyst', 'T-4 wks'),
  item('D06', 'data', 'Load promotion nominations from talent calibration', 'datacentre', 'Each nomination has a business case, and a successor from JG 16.', 'analyst', 'pbp', 'T-3 wks'),
  item('D07', 'data', 'Run and certify the data check', 'datacentre', 'Data check run for every company with no data blockers left.', 'analyst', 'lead', 'T-3 wks'),
  item('M01', 'mx', 'Upload and check the salary structure', 'datacentre', 'Min, mid and max for every grade, with agreed company or BU overrides.', 'analyst', 'lead', 'T-5 wks'),
  item('M02', 'mx', 'Approve the merit matrix', 'matrices', 'Talent × range position percentages agreed and keyed in.', 'lead', 'head', 'T-4 wks'),
  item('M03', 'mx', 'Approve the bonus months matrix', 'matrices', 'Months by grade × performance agreed and keyed in.', 'lead', 'head', 'T-4 wks'),
  item('M04', 'mx', 'Agree the PPCH branch factors', 'matrices', 'Set after the 9+3 results, agreed with the Company CEO, approved by the CTRO.', 'lead', 'ctro', 'T-3 wks'),
  item('M05', 'mx', 'Enter the PPCH branch ratings', 'branchRatings', 'Every PPCH branch has a rating supplied by the PBP.', 'pbp', 'analyst', 'T-3 wks'),
  item('B01', 'bud', 'Confirm salary increase pools', 'limits', 'Standard and JG H pools set (merit, promotion, special adjustment).', 'lead', 'head', 'T-4 wks'),
  item('B02', 'bud', 'Enter PAT target and achieved for every company', 'route', '9+3 PAT entered; achievement % checked against Finance.', 'analyst', 'financeLead', 'T-3 wks'),
  item('B03', 'bud', 'Set target bonus months', 'limits', 'Group default confirmed; company differences added and approved.', 'lead', 'head', 'T-3 wks'),
  item('B04', 'bud', 'Confirm bonus cap and under-utilisation floor', 'limits', 'Cap and floor as agreed.', 'analyst', 'lead', 'T-3 wks'),
  item('B05', 'bud', 'Confirm per-person standards and limits', 'limits', 'Promotion increment, successor grade, 10% / 30% limits and CR catch-up reminder agreed.', 'analyst', 'lead', 'T-3 wks'),
  item('B06', 'bud', 'Record budget exemptions', 'exemptions', 'Each exempt company has a reason approved by the CTRO.', 'lead', 'ctro', 'T-2 wks'),
  item('E01', 'elig', 'Set joiner and confirmation cut-offs', 'dates', 'Joiner, confirmation and confirmation-with-pay-change dates agreed.', 'analyst', 'lead', 'T-4 wks'),
  item('E02', 'elig', 'Set the off-cycle blocked window and performance year', 'dates', 'Both date ranges set; joiners inside the performance year are prorated.', 'analyst', 'lead', 'T-4 wks'),
  item('G01', 'go', 'Dry run every company', 'home', 'Each company opens with budgets computed and only expected blockers.', 'analyst', 'lead', 'T-2 wks'),
  item('G02', 'go', 'Review the configuration audit trail', 'activity', 'Every configuration change since the last cycle is expected and explained.', 'lead', 'head', 'T-1 wk'),
  item('G03', 'go', 'Agree the payroll hand-off', 'payroll', 'Format and timing of the approved pack agreed for the payroll date.', 'lead', 'payroll', 'T-1 wk'),
  item('G04', 'go', 'Brief Company CEOs and BU CEOs', 'briefing', 'Window opening, due dates, how to open the company form and what blocks submission.', 'lead', 'head', 'T-0'),
]);
export const REWARD_READINESS_CODES: readonly string[] = Object.freeze(REWARD_READINESS_ITEMS.map(i => i.code));
export const REWARD_READINESS_TOTAL = REWARD_READINESS_ITEMS.length;
export const isRewardReadinessCode = (code: unknown): code is string => typeof code === 'string' && REWARD_READINESS_CODES.includes(code);
export const rewardReadinessItem = (code: string) => REWARD_READINESS_ITEMS.find(i => i.code === code) ?? null;
/** The item's task in English with the cycle year filled in (change-log labels). */
export const rewardReadinessTask = (code: string, year: number) => (rewardReadinessItem(code)?.task ?? code).replace('{year}', String(year));

/**
 * INTERIM "Where" map (stage 1). Each item links to the CURRENT AIHR page that does the work today; the v42 pages
 * (Organisation & route, Eligibility & dates, Data Centre, Matrices, Approval Matrix, …) are built in later stages,
 * which swap these addresses here and nowhere else. Null means the work happens outside the system (v42 shows plain
 * text). The link text stays the v42 label (REWARD_READINESS_WHERE_LABELS).
 */
/** Stages 2-5: v42's "Where" for each item opens its v42 page (the export name is kept for existing callers). */
export const REWARD_READINESS_WHERE_PAGES: Readonly<Record<RewardReadinessWhere, string | null>> = Object.freeze({
  route: '/admin/rewards/organisation', dates: '/admin/rewards/eligibility', matrix: '/admin/rewards/approval-matrix',
  access: '/admin/rewards/access?tab=users', datacentre: '/admin/rewards/data-centre?tab=check', matrices: '/admin/rewards/matrices',
  branchRatings: '/admin/rewards/matrices', limits: '/admin/rewards/budgets-limits', exemptions: '/admin/rewards/exemptions', home: '/rewards',
  activity: '/rewards/activity?type=configuration', payroll: null, briefing: null,
});
export const REWARD_READINESS_WHERE_INTERIM: Readonly<Record<string, string | null>> = Object.freeze(
  Object.fromEntries(REWARD_READINESS_ITEMS.map(item => [item.code, REWARD_READINESS_WHERE_PAGES[item.where]])));

/** The 17 v42 live checks (rdChecks). */
export const REWARD_READINESS_LIVE = ['C01', 'C02', 'C04', 'O02', 'O04', 'D02', 'D03', 'D05', 'D06', 'D07', 'M01', 'M05', 'B02', 'B06', 'E01', 'E02', 'G01'] as const;
export type RewardReadinessLiveCode = typeof REWARD_READINESS_LIVE[number];

/** The facts app.reward_cycle_readiness returns for one cycle: counts and dates only. */
export type RewardReadinessFacts = {
  c01Bad: number; c01Payroll: string | null; c02Bad: number; c02CaseDue: string | null;
  c04Reviews: number; c04MissingRoles: string[]; c04Users: number; o02: number; o04Named: number; o04Inactive: number;
  d02: number; d03: number; d05: number; d06: number; d07: number; m01: number; m05: number;
  b02: number; b06: number; e01: number; e02: number; g01: number;
  /** e19d105a — the Data check owner (migration 7970): the cycle's data blockers and whether its current data is
   *  certified. When present, D07 reads these instead of d07. */
  d07Blockers?: number; d07Certified?: boolean;
};
/** One message part, a key under rewardReadiness.checks with its values. */
export type RewardReadinessMessage = { key: string; values?: Record<string, string | number> };
export type RewardReadinessCheck = { status: 'ok' | 'issue' | 'manual'; count?: number; messages: RewardReadinessMessage[] };

const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null;
const MANUAL: RewardReadinessCheck = { status: 'manual', messages: [] };
/** v42 `issue(n,t)`: a count with its message, or "No issues found". */
function counted(code: string, value: unknown, extra: Record<string, string | number> = {}): RewardReadinessCheck {
  const count = num(value);
  if (count === null) return MANUAL;
  return count > 0 ? { status: 'issue', count, messages: [{ key: `${code}.issue`, values: { count, ...extra } }] } : { status: 'ok', count: 0, messages: [{ key: 'noIssues' }] };
}

/** The live checks for one cycle. `facts` null (or a missing fact) gives "manual" for that check. */
export function rewardReadinessChecks(facts: Partial<RewardReadinessFacts> | null | undefined, year: number): Record<RewardReadinessLiveCode, RewardReadinessCheck> {
  const f = facts ?? {};
  const dated = (code: string, bad: unknown, date: string | null | undefined): RewardReadinessCheck => {
    const count = num(bad);
    if (count === null) return MANUAL;
    return count > 0 ? { status: 'issue', count, messages: [{ key: `${code}.issue`, values: { count } }] } : { status: 'ok', count: 0, messages: [{ key: `${code}.ok`, values: { date: date ?? '' } }] };
  };
  const c04 = ((): RewardReadinessCheck => {
    const reviews = num(f.c04Reviews), users = num(f.c04Users), roles = Array.isArray(f.c04MissingRoles) ? f.c04MissingRoles.filter((r): r is string => typeof r === 'string') : null;
    if (reviews === null || users === null || roles === null) return MANUAL;
    if (!reviews && !roles.length) return { status: 'ok', count: 0, messages: [{ key: 'C04.ok', values: { count: users } }] };
    return { status: 'issue', count: reviews + roles.length, messages: [
      ...(reviews ? [{ key: 'C04.issue', values: { count: reviews } }] : []),
      ...(roles.length ? [{ key: 'C04.roles', values: { roles: roles.join(',') } }] : []),
    ] };
  })();
  const o04 = ((): RewardReadinessCheck => {
    const named = num(f.o04Named), inactive = num(f.o04Inactive);
    if (named === null || inactive === null) return MANUAL;
    return inactive > 0 ? { status: 'issue', count: inactive, messages: [{ key: 'O04.issue', values: { count: inactive } }] } : { status: 'ok', count: 0, messages: [{ key: 'O04.ok', values: { count: named } }] };
  })();
  const plain = (code: string, value: unknown): RewardReadinessCheck => {
    const count = num(value);
    if (count === null) return MANUAL;
    return count > 0 ? { status: 'issue', count, messages: [{ key: `${code}.issue`, values: { count } }] } : { status: 'ok', count: 0, messages: [{ key: `${code}.ok` }] };
  };
  // e19d105a: D07 "Run and certify the data check" is done when the Data check shows no blocker and Certify was pressed
  // on the current data (a later refresh or data change clears it).
  const d07 = ((): RewardReadinessCheck => {
    const blockers = num(f.d07Blockers);
    if (blockers === null || typeof f.d07Certified !== 'boolean') return counted('D07', f.d07);
    if (blockers > 0) return { status: 'issue', count: blockers, messages: [{ key: 'D07.blockers', values: { count: blockers } }] };
    return f.d07Certified ? { status: 'ok', count: 0, messages: [{ key: 'D07.certified' }] } : { status: 'issue', count: 1, messages: [{ key: 'D07.uncertified' }] };
  })();
  return {
    C01: dated('C01', f.c01Bad, f.c01Payroll), C02: dated('C02', f.c02Bad, f.c02CaseDue), C04: c04,
    O02: counted('O02', f.o02), O04: o04,
    D02: counted('D02', f.d02), D03: counted('D03', f.d03, { year }), D05: counted('D05', f.d05), D06: counted('D06', f.d06), D07: d07,
    M01: counted('M01', f.m01), M05: counted('M05', f.m05), B02: counted('B02', f.b02), B06: counted('B06', f.b06),
    E01: plain('E01', f.e01), E02: plain('E02', f.e02), G01: counted('G01', f.g01),
  };
}

export type RewardReadinessFilter = 'all' | 'issues' | 'open' | 'done';
export const REWARD_READINESS_FILTERS: readonly RewardReadinessFilter[] = ['all', 'issues', 'open', 'done'];
export const rewardReadinessFilter = (raw: unknown): RewardReadinessFilter => REWARD_READINESS_FILTERS.includes(raw as RewardReadinessFilter) ? raw as RewardReadinessFilter : 'all';

/** v42 rdSummary: signed off of 34, live checks with issues, open items. */
export function rewardReadinessSummary(signed: ReadonlySet<string>, checks: Partial<Record<string, RewardReadinessCheck>>) {
  const total = REWARD_READINESS_TOTAL, signedOff = REWARD_READINESS_CODES.filter(code => signed.has(code)).length;
  const liveIssues = REWARD_READINESS_CODES.filter(code => checks[code]?.status === 'issue').length;
  return { total, signedOff, open: total - signedOff, liveIssues };
}
/** v42 cfgReady's filter: which items a filter shows. */
export function rewardReadinessShows(filter: RewardReadinessFilter, code: string, signed: ReadonlySet<string>, checks: Partial<Record<string, RewardReadinessCheck>>) {
  return filter === 'all' || (filter === 'open' ? !signed.has(code) : filter === 'issues' ? checks[code]?.status === 'issue' : signed.has(code));
}

/** Boards 3d3b46d4 + 7662ab33 — Cycle readiness › Companies. One row per company review of the cycle, read in one
 * statement from the per-company readiness owner (app.reward_cycle_company_facts, migration 8010), which the
 * Checklist's B02, O02 and C04 counts also come from. The nine checks, in display order: */
export const REWARD_COMPANY_CHECKS = ['pat', 'salaryStructure', 'bonusMatrix', 'companyCeo', 'buCeo', 'pbp', 'approvalRoles', 'dataCertified', 'dataBlockers'] as const;
export type RewardCompanyCheck = typeof REWARD_COMPANY_CHECKS[number];
export const isRewardCompanyCheck = (value: unknown): value is RewardCompanyCheck => typeof value === 'string' && (REWARD_COMPANY_CHECKS as readonly string[]).includes(value);
/** Where each failing check is fixed (a cross links here). Salary structure and bonus matrix are chosen and reviewed
 *  per company on Review Plans, which is the source of those two checks. */
export const REWARD_COMPANY_CHECK_PAGES: Readonly<Record<RewardCompanyCheck, string>> = Object.freeze({
  pat: '/admin/rewards/pat-inputs', salaryStructure: '/admin/rewards/review-plans', bonusMatrix: '/admin/rewards/review-plans',
  companyCeo: '/admin/rewards/organisation', buCeo: '/admin/rewards/organisation', pbp: '/admin/rewards/organisation',
  approvalRoles: '/admin/rewards/access?tab=users', dataCertified: '/admin/rewards/data-centre?tab=check', dataBlockers: '/admin/rewards/data-centre?tab=check',
});
/** Approval roles the check covers (the roles a review needs before its Company CEO can submit, beyond the Company
 *  CEO and BU CEO checks of their own). */
export const REWARD_COMPANY_APPROVAL_ROLES = ['gr', 'ctro', 'ec', 'payroll'] as const;
export type RewardCompanyRow = {
  unitId: string; companyId: string; company: string; businessUnitCode: string | null; businessUnitName: string | null;
  planType: string; snapshotDate: string | null; opened: boolean; openedAt: string | null; openedByName: string | null; openReason: string | null;
  failing: RewardCompanyCheck[]; missingRoles: string[]; dataBlockers: number; canOpen: boolean;
};
export type RewardCompanyStatus = 'notReady' | 'ready' | 'opened';
export const REWARD_COMPANY_STATUSES: readonly RewardCompanyStatus[] = ['notReady', 'ready', 'opened'];
/** Opened (a real opening, or past draft before tracking), else Ready when every check passes, else Not ready. */
export const rewardCompanyStatus = (row: Pick<RewardCompanyRow, 'opened' | 'failing'>): RewardCompanyStatus => row.opened ? 'opened' : row.failing.length ? 'notReady' : 'ready';
/** The rows Open selected / Open all Ready act on: not opened, and the viewer configures the company. */
export const rewardCompanyOpenable = (row: Pick<RewardCompanyRow, 'opened' | 'canOpen'>) => !row.opened && row.canOpen;
/** The instant filters (no Filter button): business unit code, status and a company-name search. */
export function rewardCompanyRowsShown<T extends Pick<RewardCompanyRow, 'company' | 'businessUnitCode' | 'opened' | 'failing'>>(rows: readonly T[],
  filter: { businessUnit?: string | null; status?: RewardCompanyStatus | 'all' | null; query?: string | null }): T[] {
  const query = (filter.query ?? '').trim().toLocaleLowerCase();
  return rows.filter(row => (!filter.businessUnit || row.businessUnitCode === filter.businessUnit)
    && (!filter.status || filter.status === 'all' || rewardCompanyStatus(row) === filter.status)
    && (!query || row.company.toLocaleLowerCase().includes(query)));
}
/** Shapes the database rows: unknown check codes are dropped, counts are numbers. */
export function rewardCompanyRows(raw: unknown): RewardCompanyRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): RewardCompanyRow[] => {
    if (!r || typeof r !== 'object') return [];
    const x = r as Record<string, unknown>, text = (v: unknown) => typeof v === 'string' ? v : null;
    if (typeof x.unitId !== 'string' || typeof x.companyId !== 'string') return [];
    return [{
      unitId: x.unitId, companyId: x.companyId, company: text(x.company) ?? '', businessUnitCode: text(x.businessUnitCode), businessUnitName: text(x.businessUnitName),
      planType: text(x.planType) ?? 'standard', snapshotDate: text(x.snapshotDate), opened: x.opened === true, openedAt: text(x.openedAt), openedByName: text(x.openedByName),
      openReason: text(x.openReason), failing: Array.isArray(x.failing) ? x.failing.filter(isRewardCompanyCheck) : [],
      missingRoles: Array.isArray(x.missingRoles) ? x.missingRoles.filter((v): v is string => typeof v === 'string') : [],
      dataBlockers: typeof x.dataBlockers === 'number' ? x.dataBlockers : Number(x.dataBlockers) || 0, canOpen: x.canOpen === true,
    }];
  });
}
