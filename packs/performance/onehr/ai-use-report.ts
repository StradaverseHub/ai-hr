import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../../db/client';
import { USAGE_MIN_PEOPLE } from './system-usage';

/** The counts are null for a row about fewer people than the minimum. */
export type AiUseRow = { key: string; people: number | null; requests: number | null; blocked: number | null; tokens: number | null };
export type AiUseReport = {
  total: { people: number; requests: number; blocked: number; tokens: number };
  features: AiUseRow[]; days: AiUseRow[];
};

/** OneHR's use of AI from the stored model runs, as counts only, for the super administrator; null for anyone else.
 *  A connection probe is not use. Days are Malaysian. */
export function aiUseReport(ctx: SessionContext): Promise<AiUseReport | null> {
  return withTenant(ctx, async (tx) => {
    const [allowed] = await tx.execute<{ ok: boolean }>(sql`select coalesce(app.onehr_super_panel_all(), false) as ok`);
    if (!allowed?.ok) return null;
    const runs = sql`select feature_id, user_id, state, coalesce(actual_tokens, 0) as tokens,
        (started_at at time zone 'Asia/Kuala_Lumpur')::date as day,
        (now() at time zone 'Asia/Kuala_Lumpur')::date as today
      from ai_model_run
      where tenant_id = app.current_tenant_id() and feature_id like 'performance\\_%' and operation <> 'probe'`;
    const counts = sql`count(distinct user_id)::int as people, count(*)::int as requests,
      (count(*) filter (where state = 'blocked'))::int as blocked, coalesce(sum(tokens), 0)::float8 as tokens`;
    type Counts = { people: number; requests: number; blocked: number; tokens: number };
    const grouped = async (key: SQL, where: SQL, order: SQL): Promise<AiUseRow[]> => {
      const rows = await tx.execute<Counts & { key: string }>(sql`
        with r as (${runs}) select ${key} as key, ${counts} from r where ${where} group by 1 order by ${order}`);
      return Array.from(rows, (r) => r.people < USAGE_MIN_PEOPLE
        ? { key: r.key, people: null, requests: null, blocked: null, tokens: null } : r);
    };
    const [total] = await tx.execute<Counts>(sql`with r as (${runs}) select ${counts} from r`);
    return {
      total: total!,
      features: await grouped(sql`feature_id`, sql`true`, sql`1`),
      days: await grouped(sql`day::text`, sql`day > today - 30`, sql`1 desc`),
    };
  });
}
