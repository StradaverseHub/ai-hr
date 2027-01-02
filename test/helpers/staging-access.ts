/** The access configuration staging runs, pinned for a file that measures time, and put back afterwards exactly as it was
 *  (test/entitlement-selection-10040-policy-timing.test.ts explains what each step does). */
import { expect } from 'vitest';
import { publishWorkforceCapabilities } from '../../deploy/access/publish-workforce-capabilities';
import { owner } from '../harness';

const STEPS: Record<string, 'legacy' | 'shadow' | 'precomputed'> = {
  p1_tax_reader_guards: 'precomputed', p2_admin_companies: 'precomputed', p3_own_payslips: 'precomputed', p4_history_filter: 'precomputed',
  f_history_summary: 'precomputed', employment_admin_companies: 'precomputed', person_admin_companies: 'precomputed',
  audit_filter_anchors: 'precomputed', workforce_company_access: 'precomputed', admin_scope_memo: 'shadow',
};
const CAPABILITIES = ['workforce.view', 'workforce.maintain', 'profile.review'];
type Trust = { tenant_id: string; step: string; trusted: boolean; last_compared_at: Date | null; last_users: number; last_difference_count: string };

/** Returns what puts everything back, so later files in this worker are unaffected. */
export async function pinStagingAccess(tenantId: string): Promise<() => Promise<void>> {
  const capabilities = await owner.client<{ id: string; supported: boolean; bindings: unknown }[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`;
  const steps = await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`;
  const [{ mode: precompute }] = await owner.client<{ mode: string }[]>`select mode from access_precompute_control where singleton`;
  const trust = await owner.client<Trust[]>`select tenant_id::text,step,trusted,last_compared_at,last_users,last_difference_count from payroll_read_access_tenant where tenant_id=${tenantId}::uuid`;
  const restore = async () => {
    for (const c of capabilities) await owner.client`update access_capability set supported=${c.supported},bindings=${JSON.stringify(c.bindings)}::text::jsonb where id=${c.id}`;
    for (const s of steps) await owner.client`select app.payroll_read_access_set_mode(${s.step},${s.mode})`;
    await owner.client`select app.access_precompute_set_mode(${precompute})`;
    await owner.client`delete from payroll_read_access_tenant where tenant_id=${tenantId}::uuid`;
    for (const t of trust)
      await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
        values(${t.tenant_id}::uuid,${t.step},${t.trusted},${t.last_compared_at},${t.last_users},${t.last_difference_count})`;
  };
  try {
    await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id=any(${CAPABILITIES}::text[])`;
    await publishWorkforceCapabilities(owner.client);
    await owner.client`select app.access_precompute_set_mode('precomputed')`;
    const [verified] = await owner.client<Record<string, unknown>[]>`select * from app.access_effective_company_verify(${tenantId}::uuid)`;
    expect(verified, 'the stored company access is clean').toMatchObject({ closure_missing: 0, closure_extra: 0, rows_missing: 0, rows_extra: 0, trusted: true });
    for (const [step, mode] of Object.entries(STEPS)) await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;
    const [compared] = await owner.client<{ r: Record<string, unknown> }[]>`select app.payroll_read_access_compare('workforce_company_access',${tenantId}::uuid) as r`;
    expect(compared!.r, 'workforce_company_access compares clean, so it serves the tenant').toMatchObject({ valuesDiffer: 0, raisesDiffer: 0, storedDiffer: 0, trusted: true });
    const now = await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`;
    expect(Object.fromEntries(now.map((r) => [r.step, r.mode])), 'every read step in its staging mode').toEqual(STEPS);
  } catch (error) {
    await restore();
    throw error;
  }
  return restore;
}
