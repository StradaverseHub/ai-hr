/**
 * The admin's read of the feedback card, its Excel sheet, and where the card is asked. The tenant-wide super admin reads
 * every row; an admin whose role ticks reports.feedback reads the people in their own OneHR admin scope; both see names.
 * Nobody else reads anything. The rows' database policy decides the same; this adds no rule of its own.
 */
import { and, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { assignment, position } from '../../../db/schema';
import { isModuleEnabled } from '../../../core/entitlements';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { matchesPerson, type PeopleSearchField } from '../../../lib/people-search';
import { loadAdminItems } from './access-store';
import { buildAssessmentAdminWorkbook } from './admin-report-xlsx';
import { feedbackWhere, reviewFeedbackPersonas, type FeedbackPersona } from './journey-feedback-model';
import { peopleSearchExtras } from './people-find-service';
import { peopleLink } from './people-link';

export interface FeedbackRow {
  persona: FeedbackPersona; rating: number | null; comment: string;
  askedAt: Date; ratedAt: Date | null; commentedAt: Date | null;
  employeeNo: string; name: string; businessGroup: string; company: string; department: string; jobTitle: string;
}
export interface FeedbackPicks { cycle?: string; persona?: string; group?: string; q?: string; in?: PeopleSearchField }

async function readerTx(tx: Tx, ctx: SessionContext): Promise<{ isSuper: boolean } | null> {
  const [row] = await tx.execute<{ ok: boolean }>(sql`select coalesce(app.onehr_super_panel_all(), false) as ok`);
  if (row?.ok) return { isSuper: true };
  return (await loadAdminItems(tx, ctx)).has('reports.feedback') ? { isSuper: false } : null;
}

export async function mayReadFeedback(ctx: SessionContext): Promise<boolean> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return false;
  return withPerformanceTenant(ctx, async (tx) => (await readerTx(tx, ctx)) !== null);
}

/** Newest first. A scoped admin's own row is included when their own company is in their scope. */
async function rowsTx(tx: Tx, ctx: SessionContext, isSuper: boolean, cycleId: string): Promise<FeedbackRow[]> {
  const raw = await tx.execute<{
    persona: FeedbackPersona; rating: number | null; comment: string | null;
    askedAt: string; ratedAt: string | null; commentedAt: string | null; employmentId: string | null;
  }>(sql`
    select f.persona, f.rating, f.comment, f.asked_at as "askedAt", f.rated_at as "ratedAt", f.commented_at as "commentedAt",
      e.id as "employmentId"
    from public.onehr_journey_feedback f
    join public.app_user u on u.tenant_id = f.tenant_id and u.id = f.user_id
    left join lateral (select x.id from public.employment x
      where x.tenant_id = u.tenant_id and x.person_id = u.person_id
        and (${isSuper}::boolean or x.company_id in (select c from app.onehr_my_scope() as c))
      order by x.terminated_on is not null, x.terminated_on desc, x.id limit 1) e on true
    where f.tenant_id = ${ctx.tenantId}::uuid and f.cycle_id = ${cycleId}::uuid
      and (${isSuper}::boolean or app.onehr_feedback_admin_reads(f.user_id) or (f.user_id = ${ctx.userId}::uuid and e.id is not null))
    order by coalesce(f.commented_at, f.rated_at, f.asked_at) desc, f.id desc`);
  if (!raw.length) return [];
  const link = await peopleLink(tx, ctx);
  const today = todayInKualaLumpur();
  const ids = [...new Set(raw.flatMap((r) => r.employmentId ? [r.employmentId] : []))];
  const titles = ids.length ? await tx.select({ id: assignment.employmentId, title: position.title })
    .from(assignment).innerJoin(position, eq(position.id, assignment.positionId))
    .where(and(eq(assignment.tenantId, ctx.tenantId), inArray(assignment.employmentId, ids), isNull(assignment.supersededAt),
      lte(assignment.validFrom, today), or(isNull(assignment.validTo), gt(assignment.validTo, today)))) : [];
  const titleOf = new Map(titles.map((t) => [t.id, t.title]));
  const date = (v: string | null) => v === null ? null : new Date(v);
  return Array.from(raw, (r) => {
    const p = r.employmentId ? link.person(r.employmentId) : null;
    return {
      persona: r.persona, rating: r.rating, comment: (r.comment ?? '').trim(),
      askedAt: new Date(r.askedAt), ratedAt: date(r.ratedAt), commentedAt: date(r.commentedAt),
      employeeNo: p?.employeeNo ?? '', name: p?.name ?? '', businessGroup: p?.businessGroup ?? '', company: p?.company ?? '',
      department: p?.department ?? '', jobTitle: (r.employmentId && titleOf.get(r.employmentId)) || '',
    };
  });
}

export function feedbackStats(rows: readonly FeedbackRow[]) {
  const dist = [1, 2, 3, 4, 5].map((n) => rows.filter((r) => r.rating === n).length);
  const answered = dist.reduce((a, b) => a + b, 0);
  return {
    asked: rows.length, answered, dist, written: rows.filter((r) => r.comment).length,
    average: answered ? dist.reduce((a, n, i) => a + n * (i + 1), 0) / answered : null,
  };
}

/** The search narrows the written lines and the download, never the counts. */
export const searchFeedback = (rows: readonly FeedbackRow[], q: string, field: PeopleSearchField) =>
  rows.filter((r) => matchesPerson(
    { name: r.name, code: r.employeeNo, title: r.jobTitle, unit: r.company, dept: r.department }, q, field, peopleSearchExtras,
  ) || (field === 'all' && r.comment.toLowerCase().includes(q.trim().toLowerCase())));

async function reportTx(tx: Tx, ctx: SessionContext, picks: FeedbackPicks) {
  const reader = await readerTx(tx, ctx);
  if (!reader) return null;
  const cycles = Array.from(await tx.execute<{ id: string; name: string; status: string }>(sql`
    select c.id, c.name, c.status::text as status from public.review_cycle c
    where c.tenant_id = ${ctx.tenantId}::uuid and (c.id in (select cycle_id from public.onehr_journey_feedback)
      or c.id in (select cycle_id from public.performance_onehr_cycle))
    order by c.period_end desc, c.name`));
  const cycle = cycles.find((c) => c.id === picks.cycle) ?? cycles.find((c) => c.status !== 'closed') ?? cycles[0] ?? null;
  const every = cycle ? await rowsTx(tx, ctx, reader.isSuper, cycle.id) : [];
  const persona = reviewFeedbackPersonas.find((p) => p === picks.persona) ?? null;
  const group = picks.group ?? '';
  const inGroup = every.filter((r) => !group || r.businessGroup === group);
  const rows = inGroup.filter((r) => !persona || r.persona === persona);
  return { isSuper: reader.isSuper, cycles, cycle, every, persona, group, inGroup, rows };
}

/** Null for anyone who reads none of it. */
export async function feedbackReport(ctx: SessionContext, picks: FeedbackPicks) {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, (tx) => reportTx(tx, ctx, picks));
}

const SHEET_PERSONAS: Record<FeedbackPersona, string> = {
  employee: 'Employee', lm: 'Line manager', hod: 'HOD', buceo: 'BU CEO / calibrator', bgceo: 'BG CEO', group: 'Group Chief',
  gh_employee: 'Grade H · Employee', gh_lm: 'Grade H · Line manager', gh_hod: 'Grade H · HOD', gh_buceo: 'Grade H · BU CEO',
};
const SHEET_FACES = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Great'];
const SHEET_HEAD = ['Asked (MYT)', 'Answered (MYT)', 'Written (MYT)', 'Persona', 'Face (1 to 5)', 'Face', 'What they wrote',
  'Employee ID', 'Name', 'Business group', 'Business unit', 'Department', 'Job title'];
const sheetTime = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'short', timeStyle: 'short' });
const stamp = (at: Date | null) => at ? sheetTime.format(at) : '';

/** The page's picks and search as Excel, logged as an export. */
export async function exportFeedback(ctx: SessionContext, picks: FeedbackPicks): Promise<Buffer | null> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const report = await reportTx(tx, ctx, picks);
    if (!report) return null;
    const rows = picks.q?.trim() ? searchFeedback(report.rows, picks.q, picks.in ?? 'all') : report.rows;
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: report.cycle?.id ?? ctx.tenantId,
      eventType: 'onehr.feedback-exported', actor: actorOf(ctx), payload: { rows: rows.length },
    });
    return buildAssessmentAdminWorkbook({
      title: report.cycle ? `AI+ feedback · ${report.cycle.name}` : 'AI+ feedback',
      columns: SHEET_HEAD,
      rows: rows.map((r) => [stamp(r.askedAt), stamp(r.ratedAt), stamp(r.commentedAt), SHEET_PERSONAS[r.persona], r.rating ?? '',
        SHEET_FACES[r.rating ?? 0], r.comment, r.employeeNo, r.name, r.businessGroup, r.company, r.department, r.jobTitle]),
    });
  });
}

async function storedWhereTx(tx: Tx) {
  const [row] = await tx.execute<{ value: string | null; ok: boolean }>(
    sql`select app.onehr_feedback_where() as value, coalesce(app.onehr_super_panel_all(), false) as ok`);
  return row?.ok ? { seen: row.value ?? '' } : null;
}

/** For the super admin only; null for anyone else. `seen` is the stored text, handed back by the save. */
export async function feedbackWhereSetting(ctx: SessionContext) {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const stored = await storedWhereTx(tx);
    return stored && { seen: stored.seen, where: feedbackWhere(stored.seen || null) };
  });
}

export type FeedbackWhereSaved = 'saved' | 'same' | 'stale' | 'refused';

/** The review roles' ticks. Any other stored cell is kept as it is. Audited with each change. */
export async function saveFeedbackWhere(ctx: SessionContext, ticked: readonly string[], seen: string): Promise<FeedbackWhereSaved> {
  if (!ctx.userId || !isModuleEnabled(ctx, 'performance')) return 'refused';
  return withPerformanceTenant(ctx, async (tx) => {
    const stored = await storedWhereTx(tx);
    if (!stored) return 'refused';
    if (stored.seen !== seen) return 'stale';
    const before = feedbackWhere(seen || null);
    const changes = reviewFeedbackPersonas.filter((p) => ticked.includes(p) !== before[p])
      .map((persona) => ({ persona, before: before[persona], after: !before[persona] }));
    if (!changes.length) return 'same';
    let kept: Record<string, unknown> = {};
    try { kept = { ...(JSON.parse(seen || '{}') as Record<string, unknown>) }; } catch { kept = {}; }
    const next = JSON.stringify({ ...kept, review: Object.fromEntries(reviewFeedbackPersonas.map((p) => [p, ticked.includes(p)])) });
    const [row] = await tx.execute<{ result: FeedbackWhereSaved }>(
      sql`select app.onehr_feedback_where_save(${next}, ${seen}) as result`);
    if (row?.result !== 'saved') return row?.result ?? 'refused';
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: ctx.tenantId,
      eventType: 'onehr.feedback_where', actor: actorOf(ctx), payload: { changes },
    });
    return 'saved';
  });
}
