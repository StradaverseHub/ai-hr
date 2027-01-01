/**
 * The Grade H "who is missing" lists (OneHR's not-on-list and no-KPI-lines downloads). The first sheet holds the import's own
 * headings with only the Employee ID filled; the "Reference:" columns beside it are ignored by the import, and a row left as it
 * is is skipped. The super admin's, and a role with the Grade H download tick's for its own group or units; running the import
 * stays the super admin's.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext } from '@/db/client';
import { withPerformanceTenant } from '@/core/module-gate';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { buildXlsx } from '@/lib/spreadsheet';
import { auditAssessmentAdminTx } from './admin-context';
import { peopleTx, type Person } from './gap-export-service';
import { gradehCycle } from './gradeh-list-import';
import { open } from './gradeh-people-service';
import { ImportRefusal } from './imports-model';
import { importSpec } from './imports-registry';
import { ratingRecordCell } from './rating-record-model';

const TAIL = [
  'Columns headed "Reference:" are there to help you; they aren\'t imported.',
  'A row you leave as it is (only its Employee ID) is skipped on import, so you can import what you\'ve filled in and come back for the rest.',
];
const LISTS = {
  gradeh_list: {
    export: 'NotOnList', title: 'Grade H people not on the list',
    how: [
      'Route: KPI or Line manager. Appraiser Employee ID: leave blank to use their line manager on OneHR. HOD Employee ID: leave blank to use their HOD on OneHR.',
      'Private company: Yes skips the row (counted, not loaded).',
    ],
  },
  gradeh_kpi_lines: {
    export: 'NoKpiLines', title: 'KPI-route people with no KPI lines',
    how: [
      'One row is one KPI line. For a person\'s second line and more, copy their row and keep the Employee ID.',
      'Weight %: a number; each person\'s weights must total 100.',
    ],
  },
} as const;
export type GradehGapKind = keyof typeof LISTS;
export const isGradehGapKind = (kind: string): kind is GradehGapKind => Object.hasOwn(LISTS, kind);

export async function exportGradehGapList(ctx: SessionContext, kind: GradehGapKind): Promise<{ bytes: Uint8Array; filename: string }> {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.admin('gradeh.download')) throw new ImportRefusal('Only the super admin, or an admin whose role includes Grade H downloads, takes this list.');
    const cycle = await gradehCycle(tx);
    const list = LISTS[kind], spec = importSpec(kind)!, today = todayInKualaLumpur();
    // Who is missing, already cut to the reader's own group or units by the database.
    const grades = new Map([...await tx.execute<{ id: string; grade: string | null }>(sql`
      SELECT employment_id::text AS id, grade FROM app.onehr_gradeh_missing(${cycle.cycleId}::uuid, ${kind})`)].map((r) => [r.id, r.grade]));
    const people = (await peopleTx(tx, today, [...grades.keys()])).filter((p) => p.code && !a.adminRefusal('gradeh.download', p.id));
    const reference: [string, (p: Person) => string][] = [
      ['name', (p) => p.name ?? ''], ['business group', (p) => p.group], ['business unit', (p) => p.unit ?? ''],
      ['department', (p) => p.dept ?? ''], ['job title', (p) => p.title ?? ''], ['job grade', (p) => grades.get(p.id) ?? ''], ['line manager', (p) => p.managerName],
    ];
    const cell = (value: string) => String(ratingRecordCell(value));
    const columns = spec.columns.map((c) => c.label);
    const bytes = await buildXlsx(
      [...columns, ...reference.map(([heading]) => `Reference: ${heading}`)],
      people.map((p) => [...spec.columns.map((c) => (c.key === 'eid' ? cell(p.code!) : '')), ...reference.map(([, of]) => cell(of(p)))]),
      {
        sheetName: `${spec.title} import`.slice(0, 31),
        textColumns: [spec.columns.findIndex((c) => c.key === 'eid')],
        extraSheets: [
          { name: 'How to fill', rows: [...list.how, ...TAIL].map((line) => [line]) },
          { name: 'About', rows: [['Report', list.title], ['Cycle', cell(cycle.name)], ['Scope', a.isSuper ? 'All business groups and units' : 'Your business group or units'],
            ['Generated (MYT)', today], ['Rows', String(people.length)], ['What this is', `${list.title}, in the columns of the import that fills them in. Never share it with staff.`]] },
        ],
      });
    await auditAssessmentAdminTx(tx, ctx, cycle.cycleId, 'gap-list-exported', { kind, people: people.length });
    return { bytes, filename: `AI+OneHR_${a.isSuper ? 'AllBGs_AllBUs' : 'MyScope'}_GradeH_${list.export}_${today}.xlsx` };
  });
}
