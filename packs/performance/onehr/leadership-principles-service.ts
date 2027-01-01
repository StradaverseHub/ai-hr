/**
 * The one reader of the Leadership Principle report: the page and the PDF both draw what it hands back, so what it leaves out reaches
 * neither. Somebody whose 360 this admin may not read yet is not in it at all, and only the super admin is handed a rater's name.
 */
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '@/db/client';
import { withPerformanceTenant } from '@/core/module-gate';
import { company, onehrCycle, onehrPanel, onehrReview, peerFeedbackRequest, person, reviewCycle } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { f360Hidden } from './access-rules';
import { loadAccess } from './access-store';
import { auditAssessmentAdminTx } from './admin-context';
import { businessGroupOf } from './business-group';
import { onehrEmployment } from './employment-projection';
import { lpBand, lpBreakdown, lpRanking, type LpPerson, type LpReport } from './leadership-principles-model';
import { letteredGrade, minimumRaters, policySchema, type Statement } from './model';
import { panelMembers } from './panel-membership';
import { onehrLabel } from './person-labels';
import { reportReaderTx } from './report-access-service';
import { reportAllowed } from './report-registry';
import { sourceFigure } from './source-numeric';

const filterSchema = z.object({
  bg: z.string().max(100).catch(''), company: z.string().max(100).catch(''), grade: z.string().max(100).catch(''),
});
export type LpFilter = Partial<z.infer<typeof filterSchema>>;
type Answers = Record<string, 'yes' | 'no'>;
type Score = { review_id: string; raters: number; people: number; total: number; maximum: number; minimum: number };

const uuids = (ids: string[]) => sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;
const gradeNumber = (g: string) => Number(g.replace(/^\s*JG\s*/i, '').trim());
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Null when this reader may not open the report. A filter that is not one of the reader's own choices is dropped. */
export async function readLeadershipPrinciples(ctx: SessionContext, cycleId: string, raw: LpFilter = {}): Promise<LpReport | null> {
  if (!z.uuid().safeParse(cycleId).success) return null;
  return withPerformanceTenant(ctx, (tx) => reportTx(tx, ctx, cycleId, raw));
}

/** The same report for the PDF, with the download written to the audit trail. */
export async function exportLeadershipPrinciples(ctx: SessionContext, cycleId: string, raw: LpFilter = {}): Promise<LpReport | null> {
  if (!z.uuid().safeParse(cycleId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const report = await reportTx(tx, ctx, cycleId, raw);
    if (report) await auditAssessmentAdminTx(tx, ctx, cycleId, 'leadership-principles-exported', { people: report.people.length, filters: report.chosen });
    return report;
  });
}

async function reportTx(tx: Tx, ctx: SessionContext, cycleId: string, raw: LpFilter): Promise<LpReport | null> {
  if (!reportAllowed('leadership-principles', await reportReaderTx(tx, ctx, cycleId))) return null;
  const [cycle] = await tx.select({ name: reviewCycle.name, status: reviewCycle.status, policy: onehrCycle.policy })
    .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId));
  if (!cycle) return null;
  const access = await loadAccess(tx, ctx), policy = policySchema.parse(cycle.policy);

  // Lettered grades take no part in the report. The reader's own record is never in it.
  const reviews = (await tx.select({
    id: onehrReview.reviewId, employmentId: onehrReview.employmentId, companyId: onehrReview.companyId, grade: onehrReview.grade,
    statements: onehrReview.statements,
  }).from(onehrReview).where(eq(onehrReview.cycleId, cycleId)))
    .filter((r) => !letteredGrade(r.grade) && access.adminFor(r.employmentId, 'f360.read'));

  const panel = new Map<string, { size: number; submitted: string[]; reopened: boolean }>();
  for (const m of reviews.length ? await tx.select().from(panelMembers(tx, reviews.map((r) => r.id))) : []) {
    if (m.archivedAt) continue;
    const p = panel.get(m.reviewId) ?? { size: 0, submitted: [], reopened: false };
    p.size++;
    if (m.submittedAt) p.submitted.push(m.requestId);
    else if (m.resetAt) p.reopened = true;
    panel.set(m.reviewId, p);
  }
  const started = reviews.filter((r) => panel.get(r.id)?.submitted.length);
  const late = new Set(started.length && !access.isSuper
    ? (await tx.execute<{ review_id: string }>(sql`select review_id from app.onehr_360_late_raters(${uuids(started.map((r) => r.id))})`)).map((r) => r.review_id)
    : []);
  const closesAt = policy.windows.f360?.closesAt;
  const readable = started.filter((r) => !f360Hidden({
    isSuper: access.isSuper,
    cycleActive: cycle.status === 'open' || cycle.status === 'calibration',
    windowClosed: !!closesAt && Date.now() >= Date.parse(closesAt),
    liveReopen: panel.get(r.id)!.reopened, pendingLatePass: late.has(r.id),
    submitted: panel.get(r.id)!.submitted.length, minimum: minimumRaters(r.grade, policy),
  }));

  const companies = new Map((await tx.select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName }).from(company)).map((c) => [c.id, c]));
  const nameOf = (id: string) => companies.get(id)?.name ?? '';
  const bgOf = (id: string) => businessGroupOf(companies, id);
  const named = (ids: string[]) => [...new Set(ids)].map((id) => ({ id, name: nameOf(id) })).sort(byName);
  const wanted = filterSchema.parse({ bg: raw.bg ?? '', company: raw.company ?? '', grade: raw.grade ?? '' });
  const groups = named(readable.map((r) => bgOf(r.companyId)));
  const group = groups.some((g) => g.id === wanted.bg) ? wanted.bg : '';
  const inGroup = readable.filter((r) => !group || bgOf(r.companyId) === group);
  const units = named(inGroup.map((r) => r.companyId));
  const unit = units.some((c) => c.id === wanted.company) ? wanted.company : '';
  const inUnit = inGroup.filter((r) => !unit || r.companyId === unit);
  const grades = [...new Set(inUnit.map((r) => r.grade))].sort((a, b) => gradeNumber(b) - gradeNumber(a));
  const grade = grades.includes(wanted.grade) ? wanted.grade : '';
  const shown = inUnit.filter((r) => !grade || r.grade === grade);

  const ids = shown.map((r) => r.id);
  const scores = new Map(ids.length
    ? (await tx.execute<Score>(sql`select review_id, raters, people, total, maximum, minimum from app.onehr_360_scores(${uuids(ids)})`)).map((s) => [s.review_id, s])
    : []);
  const valid = ids.filter((id) => { const s = scores.get(id); return !!s && s.people >= s.minimum; });
  const answers = await answersTx(tx, access.isSuper, valid);
  const raters = access.isSuper ? await raterNamesTx(tx, shown.flatMap((r) => panel.get(r.id)!.submitted)) : new Map<string, string>();
  const who = await peopleTx(tx, shown.map((r) => r.employmentId));

  const people = shown.map((r): LpPerson => {
    const p = panel.get(r.id)!, w = who.get(r.employmentId), s = scores.get(r.id), given = answers.get(r.id);
    const result = s && given?.length ? { score: sourceFigure(s.total / s.raters)!, max: sourceFigure(s.maximum)!, band: lpBand(s.total / s.raters, s.maximum, policy) } : null;
    return {
      id: r.id, name: w?.name ?? '', code: w?.code ?? '', group: nameOf(bgOf(r.companyId)), company: nameOf(r.companyId),
      department: w?.department ?? '', title: w?.title ?? '', grade: r.grade,
      panel: p.size, submitted: p.submitted.length, minimum: minimumRaters(r.grade, policy),
      result, principles: result ? lpBreakdown(r.statements as Statement[], given!, policy) : [],
      raters: p.submitted.flatMap((id) => raters.get(id) ?? []).sort((a, b) => a.localeCompare(b)),
    };
  }).sort((a, b) => gradeNumber(b.grade) - gradeNumber(a.grade) || byName(a, b));

  return {
    cycle: cycle.name, lowMaxPct: Math.round(policy.lowMaxPct * 10) / 10, midMaxPct: Math.round(policy.midMaxPct * 10) / 10, namesRaters: access.isSuper,
    groups, companies: units, grades, chosen: { group, company: unit, grade }, people, ...lpRanking(people),
  };
}

/** What the submitted raters answered, a list a review, never whose is whose. */
async function answersTx(tx: Tx, isSuper: boolean, ids: string[]): Promise<Map<string, Answers[]>> {
  const out = new Map<string, Answers[]>();
  if (!ids.length) return out;
  const rows = isSuper
    ? await tx.select({ review_id: onehrPanel.reviewId, answers: onehrPanel.answers }).from(onehrPanel)
      .where(and(inArray(onehrPanel.reviewId, ids), isNotNull(onehrPanel.submittedAt), isNull(onehrPanel.archivedAt)))
    : await tx.execute<{ review_id: string; answers: Answers }>(sql`select review_id, answers from app.onehr_360_raters(${uuids(ids)})`);
  for (const r of rows) out.set(r.review_id, [...(out.get(r.review_id) ?? []), (r.answers ?? {}) as Answers]);
  return out;
}

async function raterNamesTx(tx: Tx, requestIds: string[]) {
  return new Map(requestIds.length
    ? (await tx.select({ id: peerFeedbackRequest.id, name: peerFeedbackRequest.peerName }).from(peerFeedbackRequest)
      .where(inArray(peerFeedbackRequest.id, requestIds))).map((r) => [r.id, r.name] as const)
    : []);
}

async function peopleTx(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, { name: string; code: string | null; department: string; title: string }>();
  const today = todayInKualaLumpur();
  const current = sql`a.employment_id=${onehrEmployment.id} and a.tenant_id=${onehrEmployment.tenantId} and a.superseded_at is null and a.valid_from<=${today}::date and (a.valid_to is null or a.valid_to>${today}::date) order by a.valid_from desc,a.id limit 1`;
  const rows = await tx.select({
    id: onehrEmployment.id, name: onehrLabel.labelOrPerson(person.fullName, onehrEmployment.id), code: onehrEmployment.employeeCode,
    department: sql<string>`coalesce((select d.name from app.onehr_assignment a join department d on d.id=a.department_id and d.tenant_id=a.tenant_id where ${current}),'')`,
    title: sql<string>`coalesce((select p.title from app.onehr_assignment a join position p on p.id=a.position_id and p.tenant_id=a.tenant_id where ${current}),'')`,
  }).from(onehrEmployment).leftJoin(person, eq(person.id, onehrEmployment.personId)).where(inArray(onehrEmployment.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}
