import 'server-only';

import type { SessionContext, Tx } from '../db/client';
import { defaultMasterColumn, runEmployeeMasterProjection, type EmployeeMasterSpec, type MasterCell } from '../lib/employee-master-report';
import type { PersonnelFieldDescriptor } from '../lib/personnel-field-registry';
import { MasterReportAccessError, masterReportFieldsTx } from './employee-master-access';
import { employeeMasterSubjectsTx } from './employee-master-projection';
import { withPersonnelPresentationReadTx } from './personnel-read-bounds';
import { withAccessDisplayRead } from './access-configuration-lock';

const DETAILS_BATCH_SIZE = 1000;
const MAX_DETAIL_CELLS = 500_000;
const detailTabs = new Set(['Profile', 'Employment', 'Bank & Statutory', 'Payroll']);

export class PersonnelExportSizeError extends Error {}

/** What the details columns are for one file: the report fields the reader may see in EVERY company of the file
 * (masterReportFieldsTx is an intersection), and the projection spec over them. Null: no detail columns at all (no
 * company, no personnel report access in one of them, or no field), exactly as the file has always behaved. */
export type PersonnelExportDetailPlan = {
  fields: PersonnelFieldDescriptor[]; catalogue: PersonnelFieldDescriptor[]; spec: EmployeeMasterSpec; today: string;
};

async function planTx(tx: Tx, current: SessionContext, companyIds: readonly string[], today: string): Promise<PersonnelExportDetailPlan | null> {
  if (!companyIds.length) return null;
  let catalogue: PersonnelFieldDescriptor[];
  try {
    catalogue = await masterReportFieldsTx(tx, current, companyIds);
  } catch (error) {
    if (error instanceof MasterReportAccessError) return null;
    throw error;
  }
  const fields = catalogue.filter(field => field.report.enabled && field.grain === 'single' &&
    field.scope !== 'draft' && detailTabs.has(field.tab) && field.sensitivity !== 'documents');
  if (!fields.length) return null;
  const spec: EmployeeMasterSpec = {
    v: 2, asAt: today, companyIds: [...companyIds], includeDrafts: false,
    columns: fields.map(defaultMasterColumn),
    expression: { id: 'root', type: 'group', logic: 'and', children: [] },
    sorts: [], groups: [],
    pdf: { paper: 'A4', orientation: 'portrait', margins: 'normal', logo: false, pageBreakGroups: false },
  };
  return { fields, catalogue, spec, today };
}

async function cellsTx(
  tx: Tx, current: SessionContext, plan: PersonnelExportDetailPlan, employmentIds: readonly string[],
): Promise<Map<string, MasterCell[]>> {
  const cells = new Map<string, MasterCell[]>();
  // One set-wise subject read for every row, so the statements do not grow with the rows. It keeps the
  // bounds of the DETAILS_BATCH_SIZE slices this export used to read one call each (`bulk`), and each
  // slice is still projected on its own, in the same order, exactly as those calls projected it.
  const subjects = await employeeMasterSubjectsTx(tx, current, plan.spec, plan.fields, plan.catalogue, {
    employmentIds: [...employmentIds], bulk: { batchSize: DETAILS_BATCH_SIZE },
  });
  for (let offset = 0; offset < employmentIds.length; offset += DETAILS_BATCH_SIZE) {
    if (offset) await new Promise<void>(resolve => setImmediate(resolve));
    const slice = new Set(employmentIds.slice(offset, offset + DETAILS_BATCH_SIZE));
    const projection = runEmployeeMasterProjection(plan.spec, plan.fields, subjects.filter(subject => slice.has(subject.id)), plan.today);
    for (const row of projection.sections[0]?.rows ?? []) cells.set(row.subjectId, row.cells);
  }
  return cells;
}

// The export's employee-master projection reads every listed employment: an owner Workforce check inside joins the
// Access lock shared instead of taking it exclusively for the export (staging, 11 November 2026). Without such a
// field the snapshot still reads behind no Access writer.
const displayRead = <T>(ctx: SessionContext, tx: Tx, read: (tx: Tx, current: SessionContext) => Promise<T>) =>
  withAccessDisplayRead(() => withPersonnelPresentationReadTx(ctx, tx, read));

/** The synchronous download's details (Current Page Information, and an identity-search All Employee Details): one
 * call, bounded by MAX_DETAIL_CELLS. The full All Employee Details file is the background job's (5b6320fd), which plans
 * once and reads slices through the two functions below instead. */
export async function readPersonnelListExportDetails(
  ctx: SessionContext,
  rows: readonly { employmentId: string; companyId: string }[],
  today: string,
  existingTx: Tx,
): Promise<{ fields: PersonnelFieldDescriptor[]; cells: Map<string, MasterCell[]> }> {
  const companyIds = [...new Set(rows.map(row => row.companyId))];
  if (!companyIds.length) return { fields: [], cells: new Map() };
  return displayRead(ctx, existingTx, async (tx, current) => {
    const plan = await planTx(tx, current, companyIds, today);
    if (!plan) return { fields: [], cells: new Map() };
    if (rows.length * plan.fields.length > MAX_DETAIL_CELLS) throw new PersonnelExportSizeError();
    return { fields: plan.fields, cells: await cellsTx(tx, current, plan, rows.map(row => row.employmentId)) };
  });
}

/** 5b6320fd — the background file's detail columns, decided ONCE for the companies its employees belong to. */
export function planPersonnelExportDetailsTx(
  ctx: SessionContext, companyIds: readonly string[], today: string, tx: Tx,
): Promise<PersonnelExportDetailPlan | null> {
  return displayRead(ctx, tx, (read, current) => planTx(read, current, companyIds, today));
}

/** 5b6320fd — one slice of the background file's detail cells, by employment id, under the plan's fields. A slice of
 * DETAILS_BATCH_SIZE multiples keeps each call's subject read bounded; there is no overall cap. */
export function readPersonnelExportDetailSliceTx(
  ctx: SessionContext, plan: PersonnelExportDetailPlan, employmentIds: readonly string[], tx: Tx,
): Promise<Map<string, MasterCell[]>> {
  return displayRead(ctx, tx, (read, current) => cellsTx(read, current, plan, employmentIds));
}
