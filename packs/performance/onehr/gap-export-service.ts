/**
 * The gap lists (OneHR `_missing_export`): who is missing something, in the columns that fill it. The first sheet holds the
 * import's headings with only the Employee ID filled, so it can be completed and sent back; "Reference:" columns beside it are
 * ignored by the import. Who counts is read from the reader the matching page uses: the progress page for KPI lines and
 * competencies, the panel membership for 360 panels, the line rule for "No line manager".
 */
import { and, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '@/db/client';
import { company, hodAssignment } from '@/db/schema';
import { withPerformanceTenant } from '@/core/module-gate';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { buildXlsx } from '@/lib/spreadsheet';
import { XLSX_CONTENT_TYPE } from '@/lib/report-xlsx';
import { auditAssessmentAdminTx } from './admin-context';
import { onehrEmployment } from './employment-projection';
import { KPI_TARGETS_IMPORT_COLUMNS } from './midyear-kpi-import-columns';
import { panelSizeFor } from './panel-limits';
import { panelMembers } from './panel-membership';
import { panelRulesTx } from './panel-rules';
import { adminPeopleTx } from './people-find-service';
import { lineProblemsTx } from './person-line-service';
import { onehrLabel } from './person-labels';
import { getAssessmentProgress } from './progress-service';
import { ratingRecordCell } from './rating-record-model';
import { reportReaderTx } from './report-access-service';
import { reportAllowed, reportRegistry } from './report-registry';

export const gapKinds = ['no-kpi', 'no-competencies', 'no-panel', 'short-panel', 'no-confirmation-date', 'no-hod', 'no-line-manager', 'missing-details'] as const;
export type GapKind = (typeof gapKinds)[number];

const AGAIN = 'Only the headings the import knows are read, so the "Reference:" columns can stay.';
const HOW: Record<GapKind, readonly string[]> = {
  'no-kpi': ['One row is one KPI line. For a second line and more, copy the person’s row and keep the Employee ID.', 'Import it as KPI targets.'],
  'no-competencies': ['These people have no competencies in this cycle. Give them competencies under Job architecture.'],
  'no-panel': ['One row is one rater. For each, copy the person’s row and keep the Subject Employee ID.', 'Assessor Employee ID: who rates them. Relationship: their role towards the person.', 'Import it as 360 panels. Adding never removes anyone already on a panel.'],
  'short-panel': ['One row is one rater to add. For each, copy the person’s row and keep the Subject Employee ID.', 'Assessor Employee ID: who rates them. Relationship: their role towards the person.', 'Import it as 360 panels. Adding never removes anyone already on a panel.'],
  'no-confirmation-date': ['Confirmation dates are kept in Personnel. Add each one there.'],
  'no-hod': ['Set each person’s HOD under Leaders.'],
  'no-line-manager': ['Line managers are kept in Personnel. Set each one there.'],
  'missing-details': ['These details are kept in Personnel. Fill in what "Reference: missing" names.'],
};

export interface Person {
  id: string; code: string | null; name: string | null; group: string; unit: string | null; dept: string | null; title: string | null;
  grade: string | null; managerName: string; managerCode: string; joined: string; personRead: string | null; email: string | null;
  confirmed: string | null; managerId: string; left: boolean; leftOn: string;
}

/** Everyone still here in the reader's own scope (or the named ones among them), with the reference columns, in one read. `withLeft` adds leavers. */
export async function peopleTx(tx: Tx, today: string, ids?: readonly string[], withLeft = false): Promise<Person[]> {
  const e = onehrEmployment;
  const manager = sql`(select l.manager_employment_id from reporting_line l where l.subordinate_employment_id=${e.id} and l.line_type='administrative' and l.superseded_at is null and l.manager_employment_id<>${e.id} and l.valid_from<=${today}::date and (l.valid_to is null or l.valid_to>${today}::date) limit 1)`;
  if (ids && !ids.length) return [];
  const rows = await adminPeopleTx(tx, today, {
    group: sql<string>`coalesce((select c.legal_name from company c where c.id=${company.parentCompanyId} and c.tenant_id=${company.tenantId}),'')`,
    managerName: sql<string>`coalesce(${onehrLabel.fullName(manager)},'')`,
    managerCode: sql<string>`coalesce(${onehrLabel.employeeCode(manager)},'')`,
    joined: sql<string>`coalesce(${e.hiredOn}::text,'')`,
    managerId: sql<string>`coalesce(${manager}::text,'')`,
    leftOn: sql<string>`coalesce(${e.terminatedOn}::text,'')`,
  }, ids ? and(inArray(e.id, [...ids]), sql`app.onehr_admin(${e.companyId})`)! : sql`app.onehr_admin(${e.companyId})`);
  return rows.filter((r) => withLeft || !r.left).map((r) => ({ ...r, confirmed: r.confirmedOn }) as Person)
    .sort((a, b) => [a.group, a.unit ?? '', a.name ?? ''].join('\u0000').localeCompare([b.group, b.unit ?? '', b.name ?? ''].join('\u0000')));
}

type Extra = readonly (readonly [string, (p: Person) => string])[];
interface Picked { ids?: readonly string[]; extra: Extra; keep?: (p: Person) => boolean }

async function pickTx(tx: Tx, kind: GapKind, cycleId: string, today: string, progressIds: readonly { reviewId: string; employmentId: string; grade: string | null; has: boolean }[]): Promise<Picked> {
  if (kind === 'no-kpi' || kind === 'no-competencies') return { ids: progressIds.filter((p) => !p.has).map((p) => p.employmentId), extra: [] };
  if (kind === 'no-panel' || kind === 'short-panel') {
    const members = panelMembers(tx, { cycleId });
    const rows = await tx.select({ reviewId: members.reviewId, relationship: members.relationship, name: sql<string>`coalesce(${onehrLabel.fullName(sql`${members.peerEmploymentId}`)},'')` })
      .from(members).where(isNull(members.archivedAt));
    const on = new Map<string, string[]>();
    for (const r of rows) on.set(r.reviewId, [...(on.get(r.reviewId) ?? []), `${r.name} (${r.relationship})`]);
    const { size } = await panelRulesTx(tx, cycleId);
    const target = new Map<string, number | null>(), raters = new Map<string, string[]>();
    for (const p of progressIds) {
      // The panel build's own target: a lettered grade has one rater; "No maximum" leaves nobody short.
      const want = panelSizeFor(p.grade ?? 'H', size), have = on.get(p.reviewId) ?? [];
      if (kind === 'no-panel' ? have.length : want === null || have.length >= want) continue;
      target.set(p.employmentId, want);
      raters.set(p.employmentId, [...have].sort());
    }
    const extra: Extra = kind === 'no-panel' ? [] : [
      ['Reference: raters now', (p) => String(raters.get(p.id)?.length ?? 0)],
      ['Reference: raters', (p) => (raters.get(p.id) ?? []).join('; ')],
      ['Reference: panel target', (p) => String(target.get(p.id) ?? '')],
    ];
    return { ids: [...target.keys()], extra };
  }
  if (kind === 'no-confirmation-date') return { keep: (p) => !p.confirmed, extra: [['Reference: joined date', (p) => p.joined]] };
  const everyone = await peopleTx(tx, today), ids = everyone.map((p) => p.id);
  if (kind === 'no-hod') {
    const rows = ids.length ? await tx.select({
      subject: hodAssignment.subjectEmploymentId, hod: hodAssignment.hodEmploymentId,
      name: sql<string>`coalesce(${onehrLabel.fullName(hodAssignment.hodEmploymentId)},'')`,
      left: sql<boolean>`exists(select 1 from app.onehr_employment h where h.id=${hodAssignment.hodEmploymentId} and h.terminated_on<=${today}::date)`,
    }).from(hodAssignment).where(and(inArray(hodAssignment.subjectEmploymentId, ids), isNull(hodAssignment.endedAt),
      sql`${hodAssignment.validFrom}<=${today}::date and (${hodAssignment.validTo} is null or ${hodAssignment.validTo}>${today}::date)`)) : [];
    const good = new Set(rows.filter((r) => r.hod !== r.subject && !r.left).map((r) => r.subject));
    const why = new Map(rows.map((r) => [r.subject, r.hod === r.subject ? 'themselves' : `${r.name} (left)`]));
    return { keep: (p) => !good.has(p.id), extra: [['Reference: HOD now', (p) => why.get(p.id) ?? 'none on file']] };
  }
  const line = await lineProblemsTx(tx, today, ids);
  if (kind === 'no-line-manager') {
    const words = { noManager: 'none on file', ownManager: 'themselves', managerLeft: 'has left', managerMissing: 'not in the records' } as const;
    return { keep: (p) => line.has(p.id), extra: [['Reference: line manager now', (p) => words[line.get(p.id)!]]] };
  }
  const gaps = (p: Person) => [
    ...(p.dept ? [] : ['Department']),
    // A reader who may not read the person's record sees no email, so none is called missing.
    ...(p.personRead && !p.email?.includes('@') ? ['Work email'] : []),
    ...(p.title ? [] : ['Job title']),
    ...(p.grade ? [] : ['Job grade']),
    ...(line.has(p.id) ? ['Line manager'] : []),
  ];
  return { keep: (p) => gaps(p).length > 0, extra: [['Reference: missing', (p) => gaps(p).join(', ')]] };
}

/** The file, or null when this reader may not have it. */
export async function exportGapList(ctx: SessionContext, cycleId: string, rawKind: string): Promise<{ bytes: Uint8Array; contentType: string; filename: string } | null> {
  const kind = z.enum(gapKinds).safeParse(rawKind);
  if (!kind.success || !z.uuid().safeParse(cycleId).success) return null;
  const key = `gap-${kind.data}` as const, row = reportRegistry[key];
  const reader = await withPerformanceTenant(ctx, (tx) => reportReaderTx(tx, ctx, cycleId));
  if (!reportAllowed(key, reader)) return null;
  // Who is taking part, and what each holds, as the progress page reads it.
  const module = kind.data === 'no-kpi' ? 'pm' as const : 'competency' as const;
  const progress = ['no-kpi', 'no-competencies', 'no-panel', 'short-panel'].includes(kind.data)
    ? await getAssessmentProgress(ctx, cycleId, { module }) : null;
  return withPerformanceTenant(ctx, async (tx) => {
    const today = todayInKualaLumpur();
    const taking = progress?.rows ?? [];
    const found = taking.length ? await tx.execute<{ review: string; employment: string }>(sql`select review_id as review, employment_id as employment from performance_onehr_review where review_id=any(${sql.param(`{${taking.map((r) => r.reviewId).join(',')}}`)}::uuid[])`) : [];
    const employment = new Map([...found].map((r) => [r.review, r.employment]));
    const progressIds = taking.flatMap((r) => {
      const employmentId = employment.get(r.reviewId);
      return employmentId ? [{ reviewId: r.reviewId, employmentId, grade: r.grade ?? null, has: !!r.cells[module]?.count }] : [];
    });
    const picked = await pickTx(tx, kind.data, cycleId, today, progressIds);
    const people = (await peopleTx(tx, today, picked.ids)).filter(picked.keep ?? (() => true));
    const columns: readonly string[] = kind.data === 'no-kpi' ? KPI_TARGETS_IMPORT_COLUMNS
      : kind.data === 'no-panel' || kind.data === 'short-panel' ? ['Subject Employee ID', 'Assessor Employee ID', 'Relationship']
      : ['Employee ID'];
    const reference: Extra = [
      ['Reference: name', (p) => p.name ?? ''], ['Reference: business group', (p) => p.group], ['Reference: business unit', (p) => p.unit ?? ''],
      ['Reference: department', (p) => p.dept ?? ''], ['Reference: job title', (p) => p.title ?? ''], ['Reference: job grade', (p) => p.grade ?? ''],
      ['Reference: line manager', (p) => p.managerName], ['Reference: line manager employee ID', (p) => p.managerCode],
      ...picked.extra,
    ];
    const cell = (value: string) => String(ratingRecordCell(value));
    const rows = people.map((p) => [cell(p.code ?? ''), ...columns.slice(1).map(() => ''), ...reference.map(([, of]) => cell(of(p)))]);
    const bytes = await buildXlsx([...columns, ...reference.map(([heading]) => heading)], rows, {
      sheetName: kind.data === 'no-kpi' ? 'KPI targets import' : kind.data === 'no-panel' || kind.data === 'short-panel' ? 'Panel import' : 'People',
      textColumns: [0],
      extraSheets: [
        { name: 'How to fill', rows: [...HOW[kind.data], AGAIN].map((line) => [line]) },
        { name: 'About', rows: [[row.name], [`Downloaded ${today} (Malaysian time)`], [`People: ${people.length}`]] },
      ],
    });
    await auditAssessmentAdminTx(tx, ctx, cycleId, 'gap-list-exported', { kind: kind.data, people: people.length });
    return { bytes, contentType: XLSX_CONTENT_TYPE, filename: row.file };
  });
}
