/**
 * Every Performance download, one row each (OneHR's Reports › Downloads; order and words as there).
 * The Downloads page lists the rows the reader is allowed, and each download route asks the SAME row here
 * (through report-access-service.ts) before it builds anything. A download not built yet has no row.
 * Every file is Excel with text cells only, so nothing typed can run as a formula.
 */

/** What the reader must hold. `cycle_admin`: administers this cycle. `report_builder`: may build a report on it, over the companies they cover. `kpi_list`: the admin KPI list download ability.
 * `f360`: reads 360 results and answers (`f360.read`). `pm_read`, `competency_read`, `people_read`: that module's read tick. `super_admin`: the tenant-wide super admin. */
export type ReportTick = 'super_admin' | 'cycle_admin' | 'report_builder' | 'kpi_list' | 'f360' | 'pm_read' | 'competency_read' | 'people_read' | 'calibration_read' | 'late_pass' | 'idp_export' | 'libraries';
/** What must be on in the cycle for the file to hold anything. `current`: the cycle is not archived. */
export type ReportNeed = 'started' | 'current' | 'pm' | 'tm' | 'calibration' | 'idp';
export type ReportSection = 'performance' | 'feedback' | 'competency' | 'calibration' | 'career' | 'cycle' | 'people';

export type ReportRow = {
  readonly section: ReportSection;
  readonly name: string;
  readonly holds: string;
  readonly tick: ReportTick;
  readonly needs: readonly ReportNeed[];
  readonly file: string;
  /** `file`: the address downloads it. `page`: the address is where its pick (group, question, filter) is made. */
  readonly opens: 'file' | 'page';
  readonly address: (cycleId: string) => string;
};

const progress = (module: string) => (cycleId: string) => `/performance/${cycleId}/progress/export?module=${module}`;

const f360 = (kind: 'results' | 'responses') => (cycleId: string) => `/performance/onehr/f360/export/${cycleId}/${kind}`;

const result = (kind: string) => (cycleId: string) => `/performance/onehr/files/${cycleId}/${kind}`;
const gap = (kind: string) => (cycleId: string) => `/performance/onehr/gaps/${cycleId}/${kind}`;

export const reportRegistry = {
  'pm-status': { section: 'performance', name: 'Submission status', holds: "Each person's KPI check-in: where they are and how much is done.", tick: 'cycle_admin', needs: ['started', 'pm'], file: 'pm-progress.xlsx', opens: 'file', address: progress('pm') },
  'kpi-lines': { section: 'performance', name: 'KPI lines', holds: 'The KPI lines on the admin KPI list, for the people in your own scope.', tick: 'kpi_list', needs: [], file: 'KPI list.xlsx', opens: 'file', address: () => '/performance/core/kpi-list/download' },
  'gap-no-kpi': { section: 'performance', name: 'People with no KPI line', holds: "Everyone taking part with no KPI line, in the KPI import columns.", tick: 'pm_read', needs: ['started', 'pm'], file: 'no-kpi-lines.xlsx', opens: 'file', address: gap('no-kpi') },
  'feedback-status': { section: 'feedback', name: '360 progress', holds: "Each person's own 360: where it is and how much is done.", tick: 'cycle_admin', needs: ['started', 'tm'], file: 'feedback-progress.xlsx', opens: 'file', address: progress('feedback') },
  'assessor-progress': { section: 'feedback', name: 'Assessor progress', holds: 'Who still owes an assessment.', tick: 'cycle_admin', needs: ['started', 'tm'], file: 'assessor-progress.xlsx', opens: 'file', address: (c) => `/performance/${c}/progress/export?kind=assessors` },
  'f360-results': { section: 'feedback', name: '360 results', holds: "Each person's 360: panel size, how many submitted and, once it may be read, the result and the remarks.", tick: 'f360', needs: ['started', 'tm'], file: '360-results.xlsx', opens: 'file', address: f360('results') },
  'f360-responses': { section: 'feedback', name: '360 responses', holds: 'Every submitted answer on a 360 that may be read, one row a rater.', tick: 'f360', needs: ['started', 'tm'], file: '360-responses.xlsx', opens: 'file', address: f360('responses') },
  'gap-no-panel': { section: 'feedback', name: 'People with no 360 panel', holds: "Everyone taking part with no rater, in the panel import columns.", tick: 'f360', needs: ['started', 'tm'], file: 'no-360-panel.xlsx', opens: 'file', address: gap('no-panel') },
  'gap-short-panel': { section: 'feedback', name: 'People short of a full 360 panel', holds: "Everyone with fewer raters than the panel target, their raters now beside them, in the panel import columns.", tick: 'f360', needs: ['started', 'tm'], file: 'short-360-panel.xlsx', opens: 'file', address: gap('short-panel') },
  'competency-lines': { section: 'competency', name: 'Competency lines', holds: "Each competency set for each person, with their answer and their line manager's.", tick: 'competency_read', needs: ['started', 'tm'], file: 'competency-lines.xlsx', opens: 'file', address: result('competency-lines') },
  'potential': { section: 'competency', name: 'Potential (360 + competency)', holds: "Each half of potential, the combined score, the band it gives and the final band.", tick: 'competency_read', needs: ['started', 'tm'], file: 'potential.xlsx', opens: 'file', address: result('potential') },
  'competency-status': { section: 'competency', name: 'Submission status', holds: "Each person's self-assessment: where they are, submitted and reviewed.", tick: 'cycle_admin', needs: ['started', 'tm'], file: 'competency-progress.xlsx', opens: 'file', address: progress('competency') },
  'gap-no-competencies': { section: 'competency', name: 'People with no competencies', holds: "Everyone taking part with no competencies in this cycle.", tick: 'competency_read', needs: ['started', 'tm'], file: 'no-competencies.xlsx', opens: 'file', address: gap('no-competencies') },
  'talent-status': { section: 'calibration', name: 'Talent status', holds: "Where each person's final performance and potential bands place them this cycle.", tick: 'calibration_read', needs: ['started', 'current', 'calibration'], file: 'talent-status.xlsx', opens: 'file', address: result('talent-status') },
  'calibration-progress': { section: 'calibration', name: 'Calibration progress', holds: "Each person taking part: where their calibration is and what's waiting.", tick: 'cycle_admin', needs: ['started', 'calibration'], file: 'calibration-progress.xlsx', opens: 'file', address: progress('calibration') },
  'lock-status': { section: 'calibration', name: 'Lock status', holds: "Each calibration scope: who locks it, how many people, whose inputs are in, what's locked and when it closes.", tick: 'calibration_read', needs: ['started', 'calibration'], file: 'calibration-submission-progress.xlsx', opens: 'file', address: result('lock-status') },
  'final-bands': { section: 'calibration', name: 'Final bands', holds: "Every Group Chief scope: the calls, the suggestion, the final band and its remark, on both axes.", tick: 'super_admin', needs: ['started', 'calibration'], file: 'performance-final-bands.xlsx', opens: 'file', address: (c) => `/performance/${c}/final-bands/export` },
  'bgceo-report': { section: 'calibration', name: 'BG CEO report', holds: 'One A4 page per business group.', tick: 'super_admin', needs: ['started', 'calibration'], file: 'BG CEO report', opens: 'page', address: (c) => `/performance/${c}/bgceo-report` },
  'rating-records': { section: 'calibration', name: 'Ratings record', holds: 'Self, line manager and final bands per person, as recorded.', tick: 'cycle_admin', needs: [], file: 'performance-rating-records.xlsx', opens: 'file', address: (c) => `/performance/${c}/records/export` },
  'plan-progress': { section: 'career', name: 'Plan progress', holds: "Each person: where their Career Plan is (not started, drafted, shared, closed) and when it last changed.", tick: 'cycle_admin', needs: ['started', 'idp'], file: 'career-progress.xlsx', opens: 'file', address: progress('career') },
  'career-plans': { section: 'career', name: 'Career Plans', holds: "Every Career Plan of the cycle's plan year in full, drafts included: plans, goals, check-ins and career direction. Never for the employee.", tick: 'idp_export', needs: ['started', 'idp'], file: 'career-plans.xlsx', opens: 'file', address: result('career-plans') },
  'kpi-library': { section: 'performance', name: 'KPI library', holds: 'Every KPI in the library: definition, scope, unit and method. No targets, rates or weights.', tick: 'libraries', needs: [], file: 'kpi-library.xlsx', opens: 'file', address: result('kpi-library') },
  'competency-library': { section: 'competency', name: 'Competency library', holds: 'Every job profile with its competencies, current and next level, and every competency with its words.', tick: 'libraries', needs: [], file: 'competency-library.xlsx', opens: 'file', address: result('competency-library') },
  'career-routes': { section: 'career', name: 'Career routes', holds: 'Every move offered from each active job profile, and the ones pinned or hidden.', tick: 'libraries', needs: [], file: 'career-routes.xlsx', opens: 'file', address: result('career-routes') },
  'panels': { section: 'feedback', name: '360 panels', holds: 'Who rates whom.', tick: 'f360', needs: ['started', 'tm'], file: '360-panels.xlsx', opens: 'file', address: result('panels') },
  'leadership-principles': { section: 'feedback', name: 'Leadership Principle report', holds: "Each person's 360 score by Leadership Principle, once it may be read, and the strongest and weakest principles.", tick: 'f360', needs: ['started', 'tm'], file: 'leadership-principle-report.pdf', opens: 'page', address: (c) => `/performance/${c}/leadership-principles` },
  'rater-extremes': { section: 'feedback', name: 'Rater extremes', holds: "Raters whose whole submitted panel is one answer, a row for each person they rated. Names the rater and the person.", tick: 'super_admin', needs: ['started', 'tm'], file: 'rater-extremes.xlsx', opens: 'file', address: result('rater-extremes') },
  'late-passes': { section: 'cycle', name: 'Late passes', holds: "Every late pass of the cycle: who has it, which part, until when, who gave it and why, and whether it's open, used or ended.", tick: 'late_pass', needs: ['started'], file: 'late-passes.xlsx', opens: 'file', address: result('late-passes') },
  'built-by-agent': { section: 'cycle', name: 'Built by the agent', holds: "A report you asked the assistant for, built again from today's data when you open it.", tick: 'report_builder', needs: [], file: 'performance-report.xlsx', opens: 'page', address: (c) => `/performance/${c}/reports` },
  'guide-questions': { section: 'cycle', name: 'Ask OneHR questions', holds: "What people asked that the guide couldn't answer, over the last 90 days. Never a name.", tick: 'super_admin', needs: [], file: 'ask-onehr-questions.xlsx', opens: 'page', address: () => '/performance' },
  'gap-no-line-manager': { section: 'people', name: 'People with no line manager', holds: "Everyone still here with no line manager who is.", tick: 'people_read', needs: [], file: 'no-line-manager.xlsx', opens: 'file', address: gap('no-line-manager') },
  'gap-no-hod': { section: 'people', name: 'People with no HOD', holds: "Everyone still here with no HOD who is.", tick: 'people_read', needs: [], file: 'no-hod.xlsx', opens: 'file', address: gap('no-hod') },
  'gap-no-confirmation-date': { section: 'people', name: 'People with no confirmation date', holds: "Everyone still here with no confirmation date.", tick: 'people_read', needs: [], file: 'no-confirmation-date.xlsx', opens: 'file', address: gap('no-confirmation-date') },
  'gap-missing-details': { section: 'people', name: 'People with missing profile details', holds: "Everyone still here with a gap in their profile, and what it is.", tick: 'people_read', needs: [], file: 'missing-profile-details.xlsx', opens: 'file', address: gap('missing-details') },
  'users': { section: 'people', name: 'Users', holds: 'The roster as it stands today, one row a person: who leads them, their record, their user role and what they lead.', tick: 'people_read', needs: [], file: 'users.xlsx', opens: 'file', address: result('users') },
} as const satisfies Record<string, ReportRow>;

export type ReportKey = keyof typeof reportRegistry;
export const reportKeys = Object.keys(reportRegistry) as ReportKey[];

/** The row behind a progress export of one module, or null for a module that has none. */
export function progressReportKey(module: string): ReportKey | null {
  const keys: Record<string, ReportKey> = { pm: 'pm-status', feedback: 'feedback-status', competency: 'competency-status', calibration: 'calibration-progress', career: 'plan-progress' };
  return Object.hasOwn(keys, module) ? keys[module]! : null;
}

export type ReportReader = { readonly ticks: ReadonlySet<ReportTick>; readonly on: ReadonlySet<ReportNeed> };

export function reportAllowed(key: ReportKey, reader: ReportReader): boolean {
  const row: ReportRow = reportRegistry[key];
  return reader.ticks.has(row.tick) && row.needs.every((need) => reader.on.has(need));
}
