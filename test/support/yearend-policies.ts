import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { owner } from '../harness';

export interface AppPolicy { table: string; policy: string; enabled: boolean; permissive: boolean; cmd: string; roles: string[]; reads: string | null; writes: string | null }

/** Every row-level policy on the Year-End tables but the calculation login's own, by policy name. */
export async function appPolicies(): Promise<AppPolicy[]> {
  const rows = [...await owner.db.execute(sql`select c.relname as "table", p.polname as policy, c.relrowsecurity as enabled, p.polpermissive as permissive, p.polcmd as cmd,
    array(select case r when 0 then 'public' else r::regrole::text end from unnest(p.polroles) r) as roles,
    pg_get_expr(p.polqual, c.oid) as reads, pg_get_expr(p.polwithcheck, c.oid) as writes
    from pg_class c join pg_policy p on p.polrelid = c.oid
    where c.relname like 'onehr\\_ye\\_%' and not 'ai_hr_ye_calc'::regrole = any(p.polroles)`)] as unknown as AppPolicy[];
  return rows.sort((a, b) => (a.policy < b.policy ? -1 : 1));
}

/** One admin policy a table, naming the tenant and the gate on reads and on writes: the super admin's for `superOnly`. */
export function expectAdminPolicies(policies: readonly AppPolicy[], tables: readonly string[], superOnly: readonly string[]): void {
  const admin = policies.filter((r) => r.policy.endsWith('_admin'));
  expect(admin.map((r) => r.table).sort()).toEqual([...tables].sort());
  for (const r of policies) expect(r.enabled, r.table).toBe(true);
  for (const r of admin) {
    for (const predicate of [r.reads, r.writes]) {
      expect(predicate, r.policy).toContain('current_tenant_id');
      expect(predicate, r.policy).toContain(superOnly.includes(r.table) ? 'onehr_ye_super' : 'onehr_admin');
    }
  }
}

/** A leader's policy (12820): the app login's, to read only, in the caller's tenant, and bounded by what their seat covers. */
export function expectLeaderReads(policies: readonly AppPolicy[]): void {
  expect(policies.length).toBeGreaterThan(0);
  for (const r of policies) {
    expect(r, r.policy).toMatchObject({ permissive: true, cmd: 'r', roles: ['ai_hr_app'], writes: null });
    expect(r.reads, r.policy).toMatch(/^\(\(tenant_id = \( SELECT app\.current_tenant_id\(\) AS current_tenant_id\)\) AND\s/);
    expect(r.reads, r.policy).toContain('app.onehr_ye_reach');
  }
}
