/**
 * The import home's reads: for each registered import the last applied run (when, who, its counts) and the signed-in
 * admin's own unfinished one. The super admin alone, like the engine.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../../db/client';
import { ADMIN_REFUSAL } from './access';
import { loadAccess } from './access-store';
import { ImportRefusal, type ImportStep } from './imports-model';

export type ImportCounts = { rows?: number; valid?: number; added?: number; changed?: number; removed?: number };
export type LastRun = { at: Date; by: string; filename: string; counts: ImportCounts };
export type OpenRun = { id: string; step: ImportStep };
export type ImportHome = { last: Map<string, LastRun>; open: Map<string, OpenRun> };

export async function isImportSuper(session: SessionContext): Promise<boolean> {
  return withTenant(session, async (tx) => (await loadAccess(tx, session)).isSuper);
}

export async function importHome(session: SessionContext): Promise<ImportHome> {
  return withTenant(session, async (tx) => {
    if (!(await loadAccess(tx, session)).isSuper) throw new ImportRefusal(ADMIN_REFUSAL);
    const applied = await tx.execute<{ kind: string; at: string; by: string | null; filename: string; counts: ImportCounts | null }>(sql`
      WITH latest AS (
        SELECT DISTINCT ON (kind) kind, tenant_id, applied_at, applied_by, filename, counts
        FROM public.onehr_import_run
        WHERE applied_at IS NOT NULL
        ORDER BY kind, applied_at DESC)
      SELECT l.kind, l.applied_at::text AS at, coalesce(actor.full_name, u.full_name) AS by, l.filename, l.counts
      FROM latest l
      LEFT JOIN app_user u ON u.id = l.applied_by AND u.tenant_id = l.tenant_id
      LEFT JOIN app.actor_display_names((SELECT array_agg(applied_by) FROM latest WHERE applied_by IS NOT NULL)) actor ON actor.id = l.applied_by`);
    const unfinished = await tx.execute<{ kind: string; id: string; qualityFp: string | null; changesFp: string | null }>(sql`
      SELECT DISTINCT ON (kind) kind, id, quality_fp AS "qualityFp", changes_fp AS "changesFp"
      FROM public.onehr_import_run
      WHERE applied_at IS NULL AND uploaded_by = ${session.userId}::uuid AND expires_at > now() AND file_rows IS NOT NULL
      ORDER BY kind, uploaded_at DESC`);
    return {
      last: new Map([...applied].map((r) => [r.kind, { at: new Date(r.at), by: r.by ?? '', filename: r.filename, counts: r.counts ?? {} }])),
      open: new Map([...unfinished].map((r) => [r.kind, { id: r.id, step: !r.qualityFp ? 'quality' as const : !r.changesFp ? 'changes' as const : 'apply' as const }])),
    };
  });
}
