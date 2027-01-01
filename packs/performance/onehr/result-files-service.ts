/**
 * Competency lines, potential and talent status (OneHR `admin_export_tc_lines`, `admin_export_potential`,
 * `admin_export_talent`): this cycle only. Who is taking part comes from the progress page's reader, scores and bands
 * from the ratings record's reader, so a band is blank here wherever it is blank there.
 */
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '@/db/client';
import { assessmentRelease, onehrReview } from '@/db/schema';
import { withPerformanceTenant } from '@/core/module-gate';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { buildXlsx } from '@/lib/spreadsheet';
import { XLSX_CONTENT_TYPE } from '@/lib/report-xlsx';
import { auditAssessmentAdminTx } from './admin-context';
import { competencySchema, talentCategory, type PMBand, type PotentialBand } from './model';
import { getAssessmentProgress } from './progress-service';
import { ratingRecordCell, ratingRecordExportRow, ratingRecordHeaders, type RatingRecord } from './rating-record-model';
import { ratingRecordsTx } from './rating-record-service';
import { reportReaderTx } from './report-access-service';
import { reportAllowed, reportRegistry, type ReportKey } from './report-registry';
import { careerPlanSheets } from './career-plans-export';
import { latePassSheets } from './late-passes-export';
import { lockStatusSheets, type Sheet } from './lock-status-export';
import { raterExtremeSheets } from './rater-extremes-export';
import { careerRouteSheets, competencyLibrarySheets, kpiLibrarySheets } from './libraries-export';
import { panelSheets, userSheets } from './people-files-export';

const kinds = ['competency-lines', 'potential', 'talent-status'] as const;
type Kind = (typeof kinds)[number];
type Value = string | number | null;

const IDENTITY = ['Business group', 'Business unit', 'Employee name', 'Employee ID', 'Job grade', 'Job title', 'Department', 'Line manager', 'Line manager employee ID'] as const;
/** The ratings record's column under each heading of the potential file. */
const POTENTIAL = [
  ['360 score', '360 score'], ['360 out of', '360 max'], ['360 raters submitted', '360 raters submitted'], ['360 counts', '360 valid'],
  ['Competency status', 'Competency status'], ['Competency own score', 'Competency self score'], ['Competency reviewed score', 'Competency reviewed score'],
  ['Competency out of', 'Competency max'], ['360 share %', 'Potential 360 share %'], ['Competency share %', 'Potential competency share %'],
  ['Potential score', 'Potential score (combined)'], ['Potential out of', 'Potential score out of'], ['Basis', 'Potential basis'],
  ['Potential band (computed)', 'Potential band (computed)'], ['Potential final band', 'Potential final band'], ['Final band decided by', 'Potential final band decided by'],
] as const;

const NOTES: Record<Kind, readonly (readonly [string, string])[]> = {
  'competency-lines': [['Their answer', 'Whether they meet the competency at that level (Yes / No), as they answered.'], ["Line manager's answer", "The line manager's call on the same question."]],
  potential: [['360 counts', 'No while too few raters have submitted for the 360 to count.'], ['Basis', 'What the score was made from.']],
  'talent-status': [['Not placed yet', 'One of the two final bands is still missing.'], ['No result yet', 'Taking part, with nothing recorded.']],
};

const KPI_LIBRARY_WHAT = 'Every KPI in the library, one row a scope: the active ones on the first sheet, sorted by business group and KPI, the retired ones on the Retired sheet. The first ten columns are headed as the library import reads them; the columns after them are for reading. A row with a list of grades or departments does not import back as itself. The library holds no numbers, so the file has none.';
const COMPETENCY_LIBRARY_WHAT = 'The competency library as the library page reads it for this cycle. Jobs: one row per competency per job, at the current and the next level. Competencies: each competency and level with its words and the jobs that use it. A role on part of the company gets only the jobs its own people hold, and counts them alone.';
const CAREER_ROUTES_WHAT = 'One row for every move offered from every active job profile in this cycle, every business group, worked out as the file is made; a move marked Hidden is never offered. A job offered no move has one row. A role on part of the company sees the holders column blank.';
const USERS_WHAT = 'The roster as it stands today, one row a person, leavers included: who leads them, their record, their user role, whether they take part in this cycle and what they lead. It never holds an identity or passport number, a password or a private display name. HOD of and Line manager of count people still here who report to them.';
const PANELS_WHAT = 'Who rates whom in the cycle’s 360: a row for each assessor on each panel. The identity columns describe the person rated.';
const LOCK_STATUS_WHAT = 'Each calibration scope in four sheets (HOD, Calibrator, BU CEO, BG CEO): who locks it, how many people, how many have their inputs in, whether performance and potential are locked, and when its part closes. Locks and inputs only, never a band. A lock is final for the people under it.';

const LATE_PASSES_WHAT = 'Every late pass of the cycle, one row each: who has it, which part, until when, who gave it and why, and whether it is open, used or ended.';

const CAREER_PLANS_WHAT = "Every Career Plan of the cycle's plan year: one row a plan on Plans, a row a goal on Goals, a row a dated check-in on Check-ins, and each person's career direction as it stands today. Drafts are in, marked Draft. For Group People only, never to send to the employee: it holds line managers' remarks that are not visible to them yet (Remark visible to them: Not yet) and other people's plans.";

const RATER_EXTREMES_WHAT = 'Raters whose whole submitted panel is one answer, a row for each person they rated. The identity columns describe the rater.';

/** A file of one or more sheets read in one transaction, with its About sheet; null when this reader may not have it. */
async function exportSheetFile(ctx: SessionContext, cycleId: string, kind: ReportKey, read: (tx: Tx, ctx: SessionContext, cycleId: string) => Promise<Sheet[]>, what: string) {
  if (!z.uuid().safeParse(cycleId).success) return null;
  const row = reportRegistry[kind];
  if (!reportAllowed(kind, await withPerformanceTenant(ctx, (tx) => reportReaderTx(tx, ctx, cycleId)))) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const [first, ...rest] = await read(tx, ctx, cycleId);
    const rows = [first!, ...rest].reduce((n, sheet) => n + sheet.rows.length, 0);
    const bytes = await buildXlsx(first!.head, first!.rows, {
      sheetName: first!.name,
      extraSheets: [...rest.map((sheet) => ({ name: sheet.name, rows: [sheet.head, ...sheet.rows] })),
        { name: 'About', rows: [[row.name], [what], [`Downloaded ${todayInKualaLumpur()} (Malaysian time)`], [`Rows: ${rows}`]] }],
    });
    await auditAssessmentAdminTx(tx, ctx, cycleId, 'result-file-exported', { kind, rows });
    return { bytes, contentType: XLSX_CONTENT_TYPE, filename: row.file };
  });
}

/** The file, or null when this reader may not have it. */
export async function exportResultFile(ctx: SessionContext, cycleId: string, rawKind: string): Promise<{ bytes: Uint8Array; contentType: string; filename: string } | null> {
  if (rawKind === 'lock-status') return exportSheetFile(ctx, cycleId, rawKind, lockStatusSheets, LOCK_STATUS_WHAT);
  if (rawKind === 'career-plans') return exportSheetFile(ctx, cycleId, rawKind, careerPlanSheets, CAREER_PLANS_WHAT);
  if (rawKind === 'rater-extremes') return exportSheetFile(ctx, cycleId, rawKind, raterExtremeSheets, RATER_EXTREMES_WHAT);
  if (rawKind === 'kpi-library') return exportSheetFile(ctx, cycleId, rawKind, kpiLibrarySheets, KPI_LIBRARY_WHAT);
  if (rawKind === 'competency-library') return exportSheetFile(ctx, cycleId, rawKind, competencyLibrarySheets, COMPETENCY_LIBRARY_WHAT);
  if (rawKind === 'career-routes') return exportSheetFile(ctx, cycleId, rawKind, careerRouteSheets, CAREER_ROUTES_WHAT);
  if (rawKind === 'users') return exportSheetFile(ctx, cycleId, rawKind, userSheets, USERS_WHAT);
  if (rawKind === 'panels') return exportSheetFile(ctx, cycleId, rawKind, panelSheets, PANELS_WHAT);
  if (rawKind === 'late-passes') return exportSheetFile(ctx, cycleId, rawKind, latePassSheets, LATE_PASSES_WHAT);
  const parsed = z.enum(kinds).safeParse(rawKind);
  if (!parsed.success || !z.uuid().safeParse(cycleId).success) return null;
  const kind = parsed.data, row = reportRegistry[kind];
  if (!reportAllowed(kind, await withPerformanceTenant(ctx, (tx) => reportReaderTx(tx, ctx, cycleId)))) return null;
  const progress = await getAssessmentProgress(ctx, cycleId, { module: kind === 'talent-status' ? 'calibration' : 'competency' });
  return withPerformanceTenant(ctx, async (tx) => {
    const { records, managers, omit } = await ratingRecordsTx(tx, cycleId);
    const keep = IDENTITY.map((h) => !omit.includes(h));
    const only = <T,>(cells: readonly T[]) => cells.filter((_, i) => keep[i]);
    const recorded = new Map(records.map((r) => [r.reviewId, r]));
    const fields = (record: RatingRecord | undefined) => {
      const values = record ? ratingRecordExportRow(record) : [];
      return (heading: (typeof ratingRecordHeaders)[number]): Value => values[ratingRecordHeaders.indexOf(heading)] ?? null;
    };
    const taking = progress.rows.map((p) => {
      const manager = managers.get(p.reviewId);
      return { reviewId: p.reviewId, identity: [p.group, p.company, p.name, p.code, p.grade, p.jobTitle, p.department, manager?.name ?? p.manager, manager?.code ?? null] as Value[] };
    });
    // Then anyone with a record for the cycle who is no longer taking part.
    const listed = new Set(taking.map((p) => p.reviewId));
    const others = records.filter((r) => !listed.has(r.reviewId)).map((r) => { const of = fields(r); return { reviewId: r.reviewId, identity: IDENTITY.map(of) }; });
    const people = (kind === 'competency-lines' ? taking : [...taking, ...others])
      .sort((a, b) => String(a.identity[2] ?? '').localeCompare(String(b.identity[2] ?? '')));
    const ids = people.map((p) => p.reviewId);
    let headings: readonly string[], rows: Value[][];
    if (kind === 'competency-lines') {
      const held = ids.length ? await tx.select({ id: onehrReview.reviewId, competencies: onehrReview.competencies, status: onehrReview.competencyStatus }).from(onehrReview).where(inArray(onehrReview.reviewId, ids)) : [];
      const of = new Map(held.map((r) => [r.id, r]));
      const yn = { yes: 'Yes', no: 'No' } as const;
      headings = ['Competency code', 'Competency', 'Category', 'Level', 'Current or next level', 'Their answer', "Line manager's answer", 'Assessment'];
      rows = people.flatMap((p) => {
        const r = of.get(p.reviewId);
        const list = z.array(competencySchema).parse(r?.competencies ?? []);
        const status = r?.status === 'reviewed' ? 'Reviewed' : r?.status === 'submitted' ? 'Submitted' : list.some((c) => c.self) ? 'Started' : 'Not started';
        return list.map((c) => [...only(p.identity), c.skillCode ?? '', c.skillTitle ?? c.principle, c.skillType ?? '', c.skillLevel ?? null,
          c.future ? 'Next level' : 'Current', c.self ? yn[c.self] : '', c.manager ? yn[c.manager] : '', status]);
      });
    } else {
      const released = ids.length ? await tx.select().from(assessmentRelease).where(inArray(assessmentRelease.reviewId, ids)) : [];
      const release = new Map(released.map((r) => [r.reviewId, r]));
      const said = (at: Date | null | undefined) => at ? 'Yes' : 'No';
      headings = kind === 'potential' ? [...POTENTIAL.map(([heading]) => heading), 'Released to them', 'Recorded at (UTC)']
        : ['Final performance band', 'Final potential band', 'Talent status', 'Released to leaders', 'Released to them'];
      rows = people.map((p) => {
        const record = recorded.get(p.reviewId), of = fields(record), r = release.get(p.reviewId);
        if (kind === 'potential') return [...only(p.identity), ...POTENTIAL.map(([, from]) => of(from)), said(r?.potentialReleasedAt), record ? of('Recorded at (UTC)') : 'No result yet'];
        const performance = record?.snapshot.performance ?? null, potential = record?.snapshot.potential ?? null;
        const talent = talentCategory(performance as PMBand | null, potential as PotentialBand | null);
        return [...only(p.identity), performance, potential, talent ?? (record ? 'Not placed yet' : 'No result yet'), said(r?.talentLeaderReleasedAt), said(r?.talentReleasedAt)];
      });
    }
    const today = todayInKualaLumpur();
    const bytes = await buildXlsx([...only<string>(IDENTITY), ...headings], rows.map((cells) => cells.map((v) => String(ratingRecordCell(v) ?? ''))), {
      sheetName: row.name.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '),
      extraSheets: [{ name: 'About', rows: [[row.name], [row.holds], [`Downloaded ${today} (Malaysian time)`], [`Rows: ${rows.length}`], ...NOTES[kind].map(([item, detail]) => [`${item}: ${detail}`])] }],
    });
    await auditAssessmentAdminTx(tx, ctx, cycleId, 'result-file-exported', { kind, rows: rows.length });
    return { bytes, contentType: XLSX_CONTENT_TYPE, filename: row.file };
  });
}
