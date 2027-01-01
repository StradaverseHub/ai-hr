/** The new joiners list: read only, inside the reader's own admin scope, one query per fact and never one per person. */
import { eq, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { matchesPerson, readSearchField } from '../../../lib/people-search';
import { loadSeatAuthority } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { onehrEmployment } from './employment-projection';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx, peopleSearchExtras } from './people-find-service';
import { outReason, type OutReason } from './person-admin-model';
import {
  JOINER_PAGE_SIZE, inJoinerTab, isJoiner, joinerMissing, joinerTabs, newlyConfirmed, type JoinerGap, type JoinerTab,
} from './joiners-model';

export type JoinerRow = Readonly<{
  id: string; personId: string | null; name: string; code: string | null; title: string | null; grade: string | null;
  unit: string; dept: string | null; joinedOn: string; confirmedOn: string | null; newlyConfirmed: boolean;
  takingPart: boolean; why: OutReason | null; missing: readonly JoinerGap[];
}>;

export type Joiners = Readonly<{
  today: string; cycle: { id: string; name: string } | null; tab: JoinerTab; counts: Record<JoinerTab, number>;
  rows: JoinerRow[]; page: number; pages: number;
}>;

/** Whether the joiners page opens for this admin: its links ask the page's own rule. */
export async function opensJoiners(ctx: SessionContext): Promise<boolean> {
  return withPerformanceTenant(ctx, async (tx) => {
    const authority = await loadSeatAuthority(tx, ctx);
    return authority.isSuper || authority.items.has('people.joiners');
  });
}

export async function readJoiners(
  ctx: SessionContext, query: { tab?: string; q?: string; field?: string; page?: number } = {},
): Promise<Joiners | null> {
  return withPerformanceTenant(ctx, async (tx): Promise<Joiners | null> => {
    const authority = await loadSeatAuthority(tx, ctx);
    if (!authority.isSuper && !authority.items.has('people.joiners')) return null;
    const today = todayInKualaLumpur(), e = onehrEmployment;
    const cycle = (await adminHomeTx(tx)).active;
    const [dates] = cycle ? await tx.select({ openedOn: onehrCycle.participationOpenedOn, createdAt: reviewCycle.createdAt })
      .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id)).where(eq(reviewCycle.id, cycle.id)) : [];
    const openedOn = dates ? dates.openedOn ?? dates.createdAt.toISOString().slice(0, 10) : null;
    const policy = cycle ? (await assessmentAdminReadCycleTx(tx, cycle.id))?.policy ?? null : null;

    const current = (alias: string) => sql.raw(
      `${alias}.valid_from <= '${today}'::date and (${alias}.valid_to is null or ${alias}.valid_to > '${today}'::date)`);
    const found = await adminPeopleTx(tx, today, {
      joinedOn: sql<string>`${e.hiredOn}::text`,
      lm: sql<boolean>`exists(
        select 1 from reporting_line l where l.subordinate_employment_id = ${e.id} and l.manager_employment_id <> ${e.id}
          and l.line_type = 'administrative' and l.superseded_at is null and ${current('l')}
          and not exists(select 1 from app.onehr_employment m
            where m.id = l.manager_employment_id and m.terminated_on <= ${today}::date))`,
    }, sql`app.onehr_admin(${e.companyId}) and (${e.terminatedOn} is null or ${e.terminatedOn} > ${today}::date)`);

    const made = new Map([...await tx.execute<{ id: string; at: string; day: string }>(sql`
      select id, extract(epoch from created_at)::text as at, (created_at at time zone 'Asia/Kuala_Lumpur')::date::text as day
      from app.onehr_employment_made()`)].map((r) => [r.id, r]));
    const seen = new Set<string>();
    const joiners = found.filter((p) => {
      if (seen.has(p.id) || !isJoiner({ recordedOn: made.get(p.id)?.day ?? p.joinedOn, confirmedOn: p.confirmedOn }, openedOn, today)) return false;
      seen.add(p.id);
      return true;
    });
    const parts = new Map(cycle ? (await assessmentParticipantsTx(tx, cycle.id)).map((p) => [p.employmentId, p]) : []);
    const reviews = cycle ? await tx.execute<{ id: string; kpis: number; competencies: number; panel: number | null }>(sql`
      select r.employment_id as id, jsonb_array_length(r.kpis) as kpis, jsonb_array_length(r.competencies) as competencies,
        case when r.employment_id = any((select app.onehr_own_employment_ids())::uuid[]) then null else coalesce(p.places, 0) end as panel
      from performance_onehr_review r
      left join (select review_id, count(*)::int as places from app.onehr_panel_members(null, ${cycle.id}::uuid)
        where archived_at is null group by review_id) p on p.review_id = r.review_id
      where r.cycle_id = ${cycle.id}::uuid and r.tenant_id = app.current_tenant_id() and app.onehr_admin(r.company_id)`) : [];
    const work = new Map([...reviews].map((r) => [r.id, r]));

    const all: JoinerRow[] = joiners.map((p) => {
      const part = parts.get(p.id), mine = work.get(p.id), takingPart = !!part?.takingPart;
      const missing = joinerMissing({
        takingPart, rated: !!policy?.modules.tm, lm: p.lm, job: !!p.title,
        kpis: mine?.kpis ?? 0, competencies: mine?.competencies ?? 0,
        // The viewer's own panel is not listed to them, so their own record is never flagged for it.
        panel: mine ? mine.panel ?? policy?.minValid ?? 1 : 0, minRaters: policy?.minValid ?? 1,
      });
      return {
        id: p.id, personId: p.personRead, name: p.name, code: p.code, title: p.title, grade: p.grade, unit: p.unit, dept: p.dept,
        joinedOn: p.joinedOn, confirmedOn: p.confirmedOn, newlyConfirmed: newlyConfirmed(p.confirmedOn, openedOn, today),
        takingPart, why: takingPart || !cycle ? null : outReason(part?.reason ?? '') ?? 'native_rule', missing,
      };
    });
    // Newest record first.
    const madeAt = (r: JoinerRow) => Number(made.get(r.id)?.at ?? 0);
    all.sort((a, b) => madeAt(b) - madeAt(a) || a.name.localeCompare(b.name));

    const counts = Object.fromEntries(joinerTabs.map((tab) => [tab, all.filter((r) => inJoinerTab(tab, r)).length])) as Record<JoinerTab, number>;
    const tab = joinerTabs.find((x) => x === query.tab) ?? (counts.taking ? 'taking' : 'all');
    const field = readSearchField(query.field, peopleSearchExtras);
    const rows = all.filter((r) => inJoinerTab(tab, r)
      && matchesPerson({ ...r, email: null }, query.q ?? '', field, peopleSearchExtras));
    const pages = Math.max(1, Math.ceil(rows.length / JOINER_PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1) || 1));
    return {
      today, cycle: cycle ? { id: cycle.id, name: cycle.name } : null, tab, counts,
      rows: rows.slice((page - 1) * JOINER_PAGE_SIZE, page * JOINER_PAGE_SIZE), page, pages,
    };
  });
}
