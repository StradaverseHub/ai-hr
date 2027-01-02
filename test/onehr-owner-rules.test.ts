/** Every OneHR function that runs with its owner's rights names only tables whose rules show that owner the tenant's
 * rows. It reads the rules themselves, so it gives the same answer whoever owns the test database.
 * A new function or table that fails here needs a rule for the owner (20800 to 20802 show the form), or a line in
 * NARROW saying why the owner sees only part of the table. */
import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { owner } from './harness';

/** Tables whose owner sees part of the rows on purpose. */
const NARROW: Record<string, string> = {
  performance_assessment_draft: 'a draft is private to its writer; the owner reads only the kinds its functions carry over or check',
};

/** The table's rules, reduced to what each asks of the owner: an empty list means the owner sees no row. */
const unseen = (sql: postgres.Sql | postgres.TransactionSql) => sql<{ fn: string; table: string }[]>`
  WITH forced AS (
    SELECT c.oid, c.relname::text AS name, c.relowner FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity AND c.relforcerowsecurity
  ), shown AS MATERIALIZED (
    SELECT p.polrelid FROM pg_policy p JOIN forced t ON t.oid = p.polrelid
    CROSS JOIN LATERAL (SELECT regexp_replace(pg_get_expr(p.polqual, p.polrelid), '\\s+|::name|::regclass|::oid', '', 'g') AS q) e
    WHERE p.polpermissive AND p.polcmd IN ('r', '*') AND (0 = ANY (p.polroles) OR t.relowner = ANY (p.polroles))
      AND regexp_replace(replace(replace(replace(e.q,
        '(CURRENT_USER<>''ai_hr_app'')', 'true'),
        '(CURRENT_USER=pg_get_userbyid((SELECTc.relownerFROMpg_classcWHERE(c.oid=(''' || t.name || ''')))))', 'true'),
        'app.current_tenant_id()', 'tenant'), '[()]', '', 'g')
        ~ '^(trueAND)*(tenant_id=tenant|tenant_id=SELECTtenantAScurrent_tenant_id|true)(AND(trueOR.*|true))*$'
  ), named AS MATERIALIZED (
    SELECT p.proname::text AS fn, regexp_replace(regexp_replace(p.prosrc, '/\\*.*?\\*/', ' ', 'g'), '--[^\\n]*', ' ', 'g') AS body
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app' AND p.prosecdef AND p.proname ~ 'onehr'
  )
  SELECT DISTINCT f.fn, t.name AS table FROM named f JOIN forced t
    ON CASE WHEN position(t.name in f.body) > 0 THEN f.body ~ ('\\m' || t.name || '\\M') ELSE false END
  WHERE NOT EXISTS (SELECT 1 FROM shown s WHERE s.polrelid = t.oid) ORDER BY 1, 2`;

/** Writes to the same tables: a command with no rule at all for the owner is refused. An insert that updates on
 * conflict asks the UPDATE rule as well. */
async function unwritten(sql: postgres.Sql | postgres.TransactionSql): Promise<{ fn: string; table: string; command: string }[]> {
  const tables = await sql<{ name: string; allowed: string }[]>`
    SELECT c.relname::text AS name, (SELECT coalesce(string_agg(DISTINCT p.polcmd::text, ''), '') FROM pg_policy p
      WHERE p.polrelid = c.oid AND p.polpermissive AND (0 = ANY (p.polroles) OR c.relowner = ANY (p.polroles))) AS allowed
    FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relforcerowsecurity
      AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND p.polname = c.relname || '_owner_select')`;
  const functions = await sql<{ fn: string; body: string }[]>`
    SELECT p.proname::text AS fn, p.prosrc AS body FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'app' AND p.prosecdef ORDER BY 1`;
  const asks = tables.map((t) => ({ ...t, by: [
    ['insert', 'a', new RegExp(`insert\\s+into\\s+(public\\.)?${t.name}\\b`, 'i')],
    ['update', 'w', new RegExp(`update\\s+(only\\s+)?(public\\.)?${t.name}\\b|insert\\s+into\\s+(public\\.)?${t.name}\\b[^;]*do\\s+update`, 'i')],
    ['delete', 'd', new RegExp(`delete\\s+from\\s+(only\\s+)?(public\\.)?${t.name}\\b`, 'i')],
  ] as [string, string, RegExp][] }));
  return functions.flatMap(({ fn, body }) => {
    const text = body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
    return asks.filter((t) => text.includes(t.name)).flatMap((t) => t.by
      .filter(([, code, pattern]) => !t.allowed.includes('*') && !t.allowed.includes(code) && pattern.test(text))
      .map(([command]) => ({ fn, table: t.name, command })));
  });
}

describe('rules for the owner of the OneHR tables', () => {
  it('cover every command an owner-rights function writes with', async () => {
    expect((await unwritten(owner.client)).map((r) => `${r.fn}: ${r.command} ${r.table}`)).toEqual([]);
    await owner.client.begin(async (tx) => {
      await tx.unsafe('DROP POLICY performance_assessment_rating_record_owner_update ON public.performance_assessment_rating_record');
      expect((await unwritten(tx)).map((r) => r.fn)).toContain('assessment_rating_record_capture');
      throw new Error('undo');
    }).catch((e: unknown) => { if (!(e instanceof Error && e.message === 'undo')) throw e; });
  });

  it('show the tenant its rows in every table an owner-rights function names', async () => {
    const found = await unseen(owner.client);
    expect(found.filter((r) => !(r.table in NARROW)).map((r) => `${r.fn}: ${r.table}`)).toEqual([]);
    expect([...new Set(found.map((r) => r.table))].sort()).toEqual(Object.keys(NARROW).sort());
  });

  it('are found missing when a new function names a table without one', async () => {
    class RollBack extends Error {}
    let found: string[] = [];
    await owner.client.begin(async (tx) => {
      await tx.unsafe(`CREATE TABLE public.zz_owner_rule_probe (tenant_id uuid NOT NULL);
        ALTER TABLE public.zz_owner_rule_probe ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.zz_owner_rule_probe FORCE ROW LEVEL SECURITY;
        CREATE POLICY p ON public.zz_owner_rule_probe TO ai_hr_app USING (tenant_id = app.current_tenant_id());
        CREATE FUNCTION app.onehr_zz_owner_rule_probe() RETURNS bigint LANGUAGE sql SECURITY DEFINER
          SET search_path TO 'public', 'pg_temp' AS 'SELECT count(*) FROM zz_owner_rule_probe'`);
      found = (await unseen(tx)).map((r) => r.fn);
      throw new RollBack();
    }).catch((e: unknown) => { if (!(e instanceof RollBack)) throw e; });
    expect(found).toContain('onehr_zz_owner_rule_probe');
  });
});
