// A 5g case's world written into the onehr_ye_* tables (shared by the overalls loader and ports tests).
import { load, type WorldRow } from './yearend-release-db';
import type { Case } from './yearend-5g-world';

/** The case's world in OneHR's column shapes. Two things the tables cannot hold are written as what they mean: a result
 *  carrying `removed_at` is hidden (OneHR's pm_kpi_results has no such column; the case is synthetic), and the oracle's
 *  'approve' action is any action but 'adjust'. A rule's NULL department is the table's ''. A variant other than
 *  the two Python's CHECK allows scores as 'base'; a cycle's text half is left out (the loader reads no cycle). */
export async function seed(tenantId: string, world: Case['world']): Promise<void> {
  const ruleCycle = new Map((world.pm_cycle_band_rules ?? []).map((r) => [r.id, r.cycle_id]));
  for (const [name, rows] of Object.entries(world)) {
    let out: WorldRow[] = rows;
    if (name === 'cycles') out = rows.map((r) => ({ ...r, half: typeof r.half === 'number' ? r.half : null }));
    if (name === 'pm_bg_config') out = rows.map((r) => ({ ...r, variant: r.variant === 'excellence' || r.variant == null ? r.variant : 'base' }));
    if (name === 'pm_kpi_results') out = rows.filter((r) => !r.removed_at && r.actual_value !== null && r.actual_value !== undefined);
    if (name === 'pm_kpi_approvals') out = rows.map((r) => ({ ...r, action: r.action === 'adjust' ? 'adjust' : 'confirm' }));
    if (/band_rule_depts$/.test(name)) out = rows.map((r) => ({ ...r, department: r.department ?? '', cycle_id: r.cycle_id ?? ruleCycle.get(r.rule_id) }));
    if (name === 'pm_cycle_band_rule_people') out = rows.map((r) => ({ ...r, cycle_id: r.cycle_id ?? ruleCycle.get(r.rule_id) }));
    await load(tenantId, name, out);
  }
}
