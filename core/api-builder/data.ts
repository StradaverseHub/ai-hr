import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../db/client';
import { defaultMasterColumn, runEmployeeMasterProjection, type EmployeeMasterSpec, type MasterCell } from '../../lib/employee-master-report';
import { apiField, type ApiFieldSelection } from '../../lib/outbound/api-fields';
import type { PersonnelFieldDescriptor } from '../../lib/personnel-field-registry';
import { withAccessDisplayRead } from '../access-configuration-lock';
import { MasterReportAccessError, masterReportFieldsTx } from '../employee-master-access';
import { employeeMasterSubjectsTx } from '../employee-master-projection';
import { withPersonnelPresentationReadTx } from '../personnel-read-bounds';
import { ApiBuilderError } from './access';

/**
 * Board 4972accf — the employee data an action sends, read as the person who runs it.
 *
 * The same owners as Personnel's "All Employee Details" job (core/personnel-list-export-details.ts, board 5b6320fd):
 * the fields the reader may see in EVERY company of the action (masterReportFieldsTx, an intersection), then the cells
 * in slices by employment id through the employee master projection, each slice in its own short read-only snapshot.
 * The action is REFUSED, never quietly narrowed, when a chosen field is not one the reader may see in every company:
 * a receiver must not get a different set of fields depending on who pressed Run now.
 */
export const DATA_SLICE = 2_000;

export type ApiDataPlan = { fields: PersonnelFieldDescriptor[]; catalogue: PersonnelFieldDescriptor[]; spec: EmployeeMasterSpec; today: string };
export type ApiPopulation = 'current' | 'current_and_leavers';

const displayRead = <T>(ctx: SessionContext, tx: Tx, read: (tx: Tx, current: SessionContext) => Promise<T>) =>
  withAccessDisplayRead(() => withPersonnelPresentationReadTx(ctx, tx, read));
export const apiReadOnly = <T>(ctx: SessionContext, read: (tx: Tx) => Promise<T>) => withTenant(ctx, read, { readOnlySnapshot: true });

/** The fields of the selection the reader may see in every company, in the selection's order; refuses otherwise. */
export function planApiDataTx(ctx: SessionContext, companyIds: readonly string[], selection: readonly ApiFieldSelection[], today: string, tx: Tx): Promise<ApiDataPlan> {
  return displayRead(ctx, tx, async (read, current) => {
    let catalogue: PersonnelFieldDescriptor[];
    try { catalogue = await masterReportFieldsTx(read, current, companyIds); } catch (error) {
      if (error instanceof MasterReportAccessError) throw new ApiBuilderError('field_access');
      throw error;
    }
    const byId = new Map(catalogue.map(field => [field.id, field]));
    const fields = selection.map(item => byId.get(item.id));
    const missing = selection.filter((item, index) => !fields[index] || !apiField(item.id)).map(item => item.id);
    if (missing.length) throw new ApiBuilderError('field_access', missing.join(','));
    const chosen = fields as PersonnelFieldDescriptor[];
    const spec: EmployeeMasterSpec = {
      v: 2, asAt: today, companyIds: [...companyIds], includeDrafts: false, columns: chosen.map(defaultMasterColumn),
      expression: { id: 'root', type: 'group', logic: 'and', children: [] }, sorts: [], groups: [],
      pdf: { paper: 'A4', orientation: 'portrait', margins: 'normal', logo: false, pageBreakGroups: false },
    };
    return { fields: chosen, catalogue, spec, today };
  });
}

/** Which selected fields the reader may NOT see in every company (for the editor's warning; [] when all are fine). */
export async function unreadableApiFields(ctx: SessionContext, companyIds: readonly string[], selection: readonly ApiFieldSelection[], today: string): Promise<string[]> {
  try { await apiReadOnly(ctx, tx => planApiDataTx(ctx, companyIds, selection, today, tx)); return []; } catch (error) {
    if (error instanceof ApiBuilderError && error.code === 'field_access') return error.detail ? error.detail.split(',') : selection.map(item => item.id);
    throw error;
  }
}

/** Every employment of the companies the reader can see, by id: current ones, or with leavers too. One statement. */
export async function listApiEmploymentIdsTx(tx: Tx, companyIds: readonly string[], population: ApiPopulation, today: string): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select e.id from employment e
    where e.company_id = any(${`{${companyIds.join(',')}}`}::uuid[]) and e.hired_on <= ${today}::date
      and (${population === 'current_and_leavers'} or e.terminated_on is null or e.terminated_on > ${today}::date)
    order by e.id`);
  return Array.from(rows).map(row => row.id);
}

/** One slice of cells: employment id → field id → cell. */
export function readApiSliceTx(ctx: SessionContext, plan: ApiDataPlan, employmentIds: readonly string[], tx: Tx): Promise<Map<string, Map<string, MasterCell>>> {
  return displayRead(ctx, tx, async (read, current) => {
    const subjects = await employeeMasterSubjectsTx(read, current, plan.spec, plan.fields, plan.catalogue, { employmentIds: [...employmentIds] });
    const projection = runEmployeeMasterProjection(plan.spec, plan.fields, subjects, plan.today);
    const out = new Map<string, Map<string, MasterCell>>();
    for (const row of projection.sections[0]?.rows ?? []) out.set(row.subjectId, new Map(plan.fields.map((field, index) => [field.id, row.cells[index]])));
    return out;
  });
}

/** Same fields, same order: the plan a run started with is still the reader's. */
export const samePlanFields = (a: ApiDataPlan, b: ApiDataPlan) => a.fields.map(f => f.id).join('\n') === b.fields.map(f => f.id).join('\n');
