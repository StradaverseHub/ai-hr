import { eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { employment, onehrCycle, onehrReview, person, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { auditAssessmentAdminTx } from './admin-context';
import { readF360, type F360Review } from './f360-read';
import type { F360Sheet } from './f360-xlsx';
import { potential, scoreAnswers, type Policy, type Statement } from './model';

type Who = { code: string; name: string; email: string };
const NOBODY: Who = { code: '', name: '', email: '' };
const ANSWER = { yes: 'Demonstrated', no: 'Developing' } as const;

const SCORE_HEADERS = (min: number) => [`Score Valid (>=${min})`, 'Avg Score', 'Max Score', 'Potential Score', 'Potential Out Of',
  'Potential Basis', 'Potential Band', 'Avg Score (pre-adjustment)', 'Extreme-Assessor Adjustment'];
type Summed = { review_id: string; raters: number; people: number; total: number; raw_total: number; maximum: number; minimum: number };

/** Production's score and potential columns per review. The database hands back sums only, and only where the 360 may be read. */
async function scoreCells(tx: Parameters<typeof readF360>[0], policy: Policy, ids: string[]): Promise<Map<string, (string | number)[]>> {
  if (!ids.length) return new Map();
  const list = sql`array[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`;
  const summed = new Map((await tx.execute<Summed>(sql`select * from app.onehr_360_scores(${list})`)).map((r) => [r.review_id, r]));
  const reviews = await tx.select({ id: onehrReview.reviewId, grade: onehrReview.grade, competencies: onehrReview.competencies,
    status: onehrReview.competencyStatus }).from(onehrReview).where(inArray(onehrReview.reviewId, ids));
  return new Map(reviews.map((r) => {
    const s = summed.get(r.id);
    if (!s) return [r.id, ['No', '', '', '', '', '', '', '', '']];
    const avg = s.total / s.raters;
    const raw = s.raw_total / s.raters;
    const valid = s.people >= s.minimum;
    const c = r.competencies as (Statement & { self?: 'yes' | 'no'; manager?: 'yes' | 'no' })[];
    const tech = r.status === 'reviewed' && c.length ? scoreAnswers(c, Object.fromEntries(c.map((x) => [x.id, x.manager ?? x.self!]))) : null;
    const pot = valid && policy.modules?.tm
      ? potential([{ score: (s.total / s.maximum) * 100, max: 100 * s.raters, count: s.raters }], tech, policy, r.grade) : null;
    // Out of the total of both maxima where competency counts, else out of the 360's own.
    const combined = !!tech?.max && (policy.weights[r.grade.replace(/^\s*JG\s*/i, '').trim()] ?? 10000) < 10000;
    const outOf = combined ? s.maximum + tech!.max : s.maximum;
    return [r.id, [valid ? 'Yes' : 'No', avg.toFixed(2), s.maximum,
      pot?.pct == null ? '' : ((pot.pct / 100) * outOf).toFixed(2), pot?.pct == null ? '' : outOf,
      pot?.pct == null ? '' : combined ? '360 + competency' : '360 only', pot?.band ?? '',
      raw.toFixed(2), `${avg >= raw ? '+' : ''}${(avg - raw).toFixed(2)}`]];
  }));
}

/** The two 360 downloads: the viewer's own scope, never their own record. Somebody still hidden keeps a
 * Results row with their name, panel size and number submitted, nothing else, and has no Responses row at all. */
export async function exportF360(ctx: SessionContext, cycleId: string, kind: F360Sheet['kind']): Promise<F360Sheet> {
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadAccess(tx, ctx);
    if (!access.admin('f360.read')) throw Error('Performance administrator access is required.');
    const [cycle] = await tx.select({ name: reviewCycle.name }).from(reviewCycle).where(eq(reviewCycle.id, cycleId));
    if (!cycle) throw Error('Performance administrator access is required.');
    const subjects = await tx.select({ id: onehrReview.reviewId }).from(onehrReview).where(eq(onehrReview.cycleId, cycleId));
    const all = (await readF360(tx, access, subjects.map((r) => r.id))).filter((r) => r.panel.length > 0);
    const open = all.filter((r) => !r.hidden).sort((a, b) => a.subject.localeCompare(b.subject));

    const named = kind === 'responses' && access.isSuper;
    // Results lists everybody, so it looks up hidden people's identity too.
    const listed = kind === 'results' ? [...all].sort((a, b) => a.subject.localeCompare(b.subject)) : open;
    const ids = [...new Set(listed.flatMap((r) => [
      r.employmentId, ...(named ? r.raters.flatMap((n) => (n.who ? [n.who.employmentId] : [])) : []),
    ]))];
    const who = new Map<string, Who>(ids.length
      ? (await tx.select({ id: employment.id, code: employment.employeeCode, name: person.fullName, email: person.primaryEmail })
        .from(employment)
        .innerJoin(person, eq(person.id, employment.personId))
        .where(inArray(employment.id, ids)))
        .map((w) => [w.id, { code: w.code ?? '', name: w.name, email: w.email }] as const)
      : []);
    const identity = (r: F360Review) => {
      const w = who.get(r.employmentId) ?? NOBODY;
      return [w.code, r.subject, w.email];
    };
    const sheet = { kind, cycle: cycle.name, leftOut: all.length - listed.length, named };
    const audited = async (out: F360Sheet) => {
      await auditAssessmentAdminTx(tx, ctx, cycleId, `f360-${kind}-exported`, { rows: out.rows.length, people: listed.length });
      return out;
    };

    if (kind === 'results') {
      const most = open.reduce((n, r) => Math.max(n, r.raters.length), 0);
      const [cycleRow] = await tx.select({ policy: onehrCycle.policy }).from(onehrCycle).where(eq(onehrCycle.cycleId, cycleId));
      const policy = cycleRow!.policy as Policy;
      const scores = await scoreCells(tx, policy, open.map((r) => r.reviewId));
      return audited({
        ...sheet,
        headers: ['Employee ID', 'Name', 'Email', 'Panel Size', 'Assessors Submitted',
          ...SCORE_HEADERS(policy.minValid),
          ...Array.from({ length: most }, (_, i) => `Rater ${i + 1} remark`)],
        rows: listed.map((r) => (r.hidden
          // The identity columns and the two counts, as production; no figure, remark or time.
          ? [...identity(r), r.panel.length, r.panel.filter((p) => p.submitted).length, ...Array<string>(9 + most).fill('')]
          : [...identity(r), r.panel.length, r.raters.length,
            ...(scores.get(r.reviewId) ?? ['', '', '', '', '', '', '', '', '']),
            ...Array.from({ length: most }, (_, i) => r.raters[i]?.remark ?? '')])),
      });
    }

    const rows: (string | number)[][] = [];
    for (const r of open) {
      const answered = (lead: (string | number)[], answers: Record<string, 'yes' | 'no'>) => {
        for (const s of r.statements) {
          const answer = answers[s.id];
          rows.push([...identity(r), ...lead, s.principle, s.future ? 'Future' : 'Current', s.text, answer ? ANSWER[answer] : '']);
        }
      };
      if (!named) {
        // Submitted raters only, as a number: no name and no relationship.
        for (const n of r.raters) answered([`Rater ${n.number}`, 'Submitted'], n.answers);
        continue;
      }
      for (const n of r.raters) {
        const w = who.get(n.who?.employmentId ?? '') ?? NOBODY;
        answered([`Rater ${n.number}`, w.code, n.who?.name ?? '', w.email, n.who?.relationship ?? '', 'Submitted'], n.answers);
      }
      // Still to submit: listed with no answers, so nothing of a draft leaves.
      for (const p of r.panel.filter((x) => !x.submitted))
        rows.push([...identity(r), '', '', p.name, '', p.relationship, 'Pending', '', '', '', '']);
    }
    return audited({
      ...sheet,
      headers: ['Employee ID', 'Name', 'Email', 'Rater',
        ...(named ? ['Assessor ID', 'Assessor', 'Assessor Email', 'Relationship'] : []),
        'Status', 'Principle', 'Level Type', 'Statement', 'Answer'],
      rows,
    });
  });
}

/** The reviews of a cycle whose 360 page this viewer may open, or null for no 360 access. */
export async function getF360Links(ctx: SessionContext, cycleId: string): Promise<string[] | null> {
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadAccess(tx, ctx);
    if (!access.admin('f360.read')) return null;
    const rows = await tx.select({ id: onehrReview.reviewId, employmentId: onehrReview.employmentId })
      .from(onehrReview).where(eq(onehrReview.cycleId, cycleId));
    return rows.filter((r) => access.adminFor(r.employmentId, 'f360.read')).map((r) => r.id);
  });
}
