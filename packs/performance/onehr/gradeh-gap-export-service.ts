/**
 * The Grade H "who is missing" lists (OneHR's not-on-list and no-KPI-lines downloads). The first sheet holds the import's own
 * headings with only the Employee ID filled; the "Reference:" columns beside it are ignored by the import, and a row left as it
 * is is skipped. Only who may run the import gets it.
 */
import { eq, sql } from 'drizzle-orm';
import type { SessionContext } from '@/db/client';
import { onehrGradehKpiLine as KL, onehrGradehPerson as P } from '@/db/onehr-gradeh-schema';
import { withPerformanceTenant } from '@/core/module-gate';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { buildXlsx } from '@/lib/spreadsheet';
import { auditAssessmentAdminTx } from './admin-context';
import { peopleTx, type Person } from './gap-export-service';
import { gradehImportCycle } from './gradeh-list-import';
import { isGradeH } from './gradeh-people-model';
import { offlineIds } from './gradeh-people-service';
import { importSpec } from './imports-registry';
import { offlinePeople } from './offline-result-service';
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
    const { cycle } = await gradehImportCycle(tx, ctx);
    const list = LISTS[kind], spec = importSpec(kind)!, today = todayInKualaLumpur();
    const listed = await tx.select({ id: P.employmentId, route: P.route }).from(P).where(eq(P.cycleId, cycle.cycleId));
    const offline = await offlineIds(tx, cycle.cycleId);
    const everyone = (await peopleTx(tx, today)).filter((p) => p.code);
    // The grade as the import itself reads it.
    const grades = new Map((await offlinePeople(tx, ctx.tenantId, cycle.cycleId, { ids: everyone.map((p) => p.id) })).map((r) => [r.employmentId, r.grade]));
    let keep: (p: Person) => boolean;
    if (kind === 'gradeh_list') {
      const on = new Set(listed.map((r) => r.id));
      keep = (p) => isGradeH(grades.get(p.id)) && !on.has(p.id) && !offline.has(p.id);
    } else {
      const held = new Set([...await tx.execute<{ id: string }>(sql`SELECT employment_id::text AS id FROM onehr_gradeh_held WHERE cycle_id = ${cycle.cycleId}`)].map((r) => r.id));
      const lined = new Set((await tx.select({ id: KL.employmentId }).from(KL).where(eq(KL.cycleId, cycle.cycleId))).map((r) => r.id));
      const wanted = new Set(listed.filter((r) => r.route === 'A' && !held.has(r.id) && !lined.has(r.id) && !offline.has(r.id)).map((r) => r.id));
      keep = (p) => wanted.has(p.id);
    }
    const people = everyone.filter(keep);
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
          { name: 'About', rows: [['Report', list.title], ['Cycle', cell(cycle.name)], ['Scope', 'All business groups and units'],
            ['Generated (MYT)', today], ['Rows', String(people.length)], ['What this is', `${list.title}, in the columns of the import that fills them in. Never share it with staff.`]] },
        ],
      });
    await auditAssessmentAdminTx(tx, ctx, cycle.cycleId, 'gap-list-exported', { kind, people: people.length });
    return { bytes, filename: `AI+OneHR_AllBGs_AllBUs_GradeH_${list.export}_${today}.xlsx` };
  });
}
