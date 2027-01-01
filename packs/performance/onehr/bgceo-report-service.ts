/**
 * Reads one business group's page for the BG CEO report. Opened by the report registry's row (super admin only, as
 * OneHR's routes); final and step bands from the ratings record's reader; everything in one transaction, one query a
 * source, never one a person.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext } from '@/db/client';
import { assessmentRelease, company, domainEvent, leaderSeat, onehrCalibration, onehrCalibrationEntry, onehrCycle, onehrReview, performanceReview, reviewCycle } from '@/db/schema';
import { withPerformanceTenant } from '@/core/module-gate';
import { trackedScope } from './department-review';
import { bgrDay, bgrReport, bgrStep, type BgrMove, type BgrOwed, type BgrPerson, type BgrTier } from './bgceo-report-model';
import { businessGroupOf } from './business-group';
import { policySchema, type WindowCell, kpiSchema } from './model';
import { panelMembers } from './panel-membership';
import { ratingRecordsTx } from './rating-record-service';
import { reportReaderTx } from './report-access-service';
import { reportAllowed } from './report-registry';
import { assessmentFromInputs } from './service';

const EVENTS = ['onehr.competencies-submitted', 'onehr.competencies-reviewed', 'onehr.performance-confirmed'];

/** Null when this reader may not open the report. `group` is null while no business group has a ratings record. */
export async function readBgceoReport(ctx: SessionContext, cycleId: string, wanted?: string) {
  if (!z.uuid().safeParse(cycleId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    if (!reportAllowed('bgceo-report', await reportReaderTx(tx, ctx, cycleId))) return null;
    const [cycle] = await tx.select({ name: reviewCycle.name, status: reviewCycle.status, policy: onehrCycle.policy, minJobGrade: onehrCycle.minJobGrade })
      .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId)).where(eq(onehrCycle.cycleId, cycleId));
    if (!cycle) return null;
    const policy = policySchema.parse(cycle.policy);
    const companies = new Map((await tx.select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName }).from(company)).map((c) => [c.id, c]));
    const { records } = await ratingRecordsTx(tx, cycleId);
    const recorded = new Map(records.map((r) => [r.reviewId, r]));
    const reviews = (await tx.select({
      reviewId: onehrReview.reviewId, employmentId: onehrReview.employmentId, companyId: onehrReview.companyId, kpis: onehrReview.kpis,
      resultsSubmittedAt: onehrReview.resultsSubmittedAt, competencyStatus: onehrReview.competencyStatus, reviewer: performanceReview.reviewerEmploymentId,
    }).from(onehrReview).innerJoin(performanceReview, eq(performanceReview.id, onehrReview.reviewId)).where(eq(onehrReview.cycleId, cycleId)))
      .filter((r) => recorded.has(r.reviewId));
    const bgOf = (companyId: string) => businessGroupOf(companies, companyId);
    const groups = [...new Set(reviews.map((r) => bgOf(r.companyId)))]
      .map((id) => ({ id, name: companies.get(id)?.name ?? '' })).sort((a, b) => a.name.localeCompare(b.name));
    const bg = groups.find((g) => g.id === wanted) ?? groups[0];
    const head = { cycle: cycle.name, groups };
    if (!bg) return { ...head, group: null };

    const today = sql`(now() at time zone 'Asia/Kuala_Lumpur')::date`;
    const seated = new Set((await tx.select({ holder: leaderSeat.holderEmploymentId }).from(leaderSeat).where(and(
      eq(leaderSeat.seatType, 'bg_ceo'), eq(leaderSeat.companyId, bg.id), isNull(leaderSeat.endedAt),
      sql`${leaderSeat.validFrom} <= ${today} and (${leaderSeat.validTo} is null or ${leaderSeat.validTo} > ${today})`))).map((s) => s.holder));
    const top = seated.size ? 'bg' as const : 'group' as const;
    const minimum = cycle.minJobGrade;
    const candidates = reviews.filter((r) => {
      const grade = Number(recorded.get(r.reviewId)!.snapshot.grade?.trim() || Number.NaN);
      return bgOf(r.companyId) === bg.id && !seated.has(r.employmentId) && Number.isFinite(grade) && (minimum === null || grade >= minimum);
    });
    const inputs = candidates.length ? await tx.execute<{ id: string; participates: boolean; input: Parameters<typeof assessmentFromInputs>[0] | null }>(sql`
      select r.id,app.assessment_review_participates(r.id) as participates,app.onehr_assessment_inputs(r.id) as input
      from unnest(array[${sql.join(candidates.map((r) => sql`${r.reviewId}::uuid`), sql`,`)}]) r(id)`) : [];
    const source = new Map(Array.from(inputs, (i) => [i.id, i]));
    const members = candidates.filter((r) => source.get(r.reviewId)?.participates);
    const ids = members.map((r) => r.reviewId), inGroup = new Set(ids);

    const people: BgrPerson[] = members.map((r) => {
      const s = recorded.get(r.reviewId)!.snapshot, input = source.get(r.reviewId)!.input;
      const own = input ? assessmentFromInputs(input, policy) : null;
      return {
        reviewId: r.reviewId, name: s.name, unitId: r.companyId, unit: s.company,
        self: { pm: s.selfBand, pot: own?.selfPotential ?? null },
        manager: { pm: s.managerBand, pot: s.computedPotential },
        tiers: Object.fromEntries(Object.entries(s.tiers).map(([tier, b]) => [tier, { pm: b.performance, pot: b.potential }])),
        final: { pm: s.performance, pot: s.potential },
      };
    });

    const sessions = (await tx.select().from(onehrCalibration).where(and(eq(onehrCalibration.cycleId, cycleId), trackedScope(cycle.status === 'closed'))))
      .filter((s) => s.companyId !== null && bgOf(s.companyId) === bg.id);
    const entries = sessions.length ? await tx.select().from(onehrCalibrationEntry)
      .where(inArray(onehrCalibrationEntry.sessionId, sessions.map((s) => s.id))) : [];
    const tierOf = new Map(sessions.map((s) => [s.id, s.tier as BgrTier]));
    const moves: BgrMove[] = entries.flatMap((e) => (['pm', 'pot'] as const).flatMap((axis) => {
      const [before, after, pinned, note] = axis === 'pm'
        ? [e.originalPerformance, e.performance, e.performancePinned, e.performanceNote]
        : [e.originalPotential, e.potential, e.potentialPinned, e.potentialNote];
      return before && after && before !== after && !pinned
        ? [{ reviewId: e.reviewId, axis, tier: tierOf.get(e.sessionId)!, sessionId: e.sessionId, before, after, reason: !!note?.trim() }] : [];
    }));
    const pat = new Map<string, number | null>();
    for (const s of sessions) if (s.pbtAchievement !== null) pat.set(s.companyId!, Number(s.pbtAchievement));

    const events = ids.length ? await tx.select({ id: domainEvent.aggregateId, type: domainEvent.eventType, at: sql<string>`max(${domainEvent.occurredAt})` })
      .from(domainEvent).where(and(inArray(domainEvent.aggregateId, ids), inArray(domainEvent.eventType, EVENTS)))
      .groupBy(domainEvent.aggregateId, domainEvent.eventType) : [];
    const happened = new Map(events.map((e) => [`${e.type}|${e.id}`, new Date(e.at)]));
    const when = (type: string, id: string) => happened.get(`onehr.${type}|${id}`) ?? null;
    const panel = (await tx.select().from(panelMembers(tx, { cycleId }))).filter((a) => inGroup.has(a.reviewId) && !a.archivedAt);

    const own = members.map((r) => { const kpis = kpiSchema.array().parse(r.kpis); return { ...r, kpis, lines: kpis.filter((k) => !k.hrOwned) }; });
    const withLines = own.filter((r) => r.lines.length);
    const reviewed = withLines.filter((r) => r.reviewer || r.lines.some((k) => k.approvalChain?.length || k.moderatorEmploymentId));
    const locks = (tier: string): BgrOwed[] => sessions.filter((s) => s.tier === tier).map((s) => ({ done: !!s.performanceLockedAt, at: s.performanceLockedAt }));
    const closes = (cell: WindowCell) => { const day = policy.windows[cell]?.closesAt; return day ? new Date(day) : null; };
    const submissions = [
      bgrStep('kpiSelf', withLines.map((r) => ({ done: !!r.resultsSubmittedAt, at: r.resultsSubmittedAt })), closes('pm_results')),
      bgrStep('f360', panel.map((a) => ({ done: !!a.submittedAt, at: a.submittedAt })), closes('f360')),
      bgrStep('competencySelf', members.map((r) => ({ done: r.competencyStatus !== 'pending', at: when('competencies-submitted', r.reviewId) })), closes('tc_self')),
      bgrStep('kpiReview', reviewed.map((r) => ({ done: !!when('performance-confirmed', r.reviewId), at: when('performance-confirmed', r.reviewId) })), closes('pm_approve')),
      bgrStep('competencyReview', members.map((r) => ({ done: r.competencyStatus === 'reviewed', at: when('competencies-reviewed', r.reviewId) })), closes('tc_approve')),
      bgrStep('hodLocks', locks('hod'), closes('pm_hod')),
      bgrStep('buLocks', locks('bu'), closes('pm_buceo')),
    ];

    const released = ids.length ? (await tx.select({ performance: assessmentRelease.performanceReleasedAt, potential: assessmentRelease.potentialReleasedAt })
      .from(assessmentRelease).where(inArray(assessmentRelease.reviewId, ids))).filter((r) => r.performance && r.potential).length : 0;
    const tops = sessions.filter((s) => s.tier === top);
    const lockedTimes = tops.flatMap((s) => (s.performanceLockedAt && s.potentialLockedAt ? [s.performanceLockedAt, s.potentialLockedAt] : []));
    const topLocked = tops.length && lockedTimes.length === tops.length * 2 ? bgrDay(new Date(Math.max(...lockedTimes.map(Number)))) : null;
    const topCloses = closes('tb_bgceo');
    const recordedTimes = ids.flatMap((id) => { const at = recorded.get(id)!.recordedAt; return at ? [Number(at)] : []; });

    return {
      ...head,
      group: {
        id: bg.id, name: bg.name, top, minGrade: minimum, released, topLocked, topCloses: topCloses ? bgrDay(topCloses) : null,
        asAt: recordedTimes.length ? new Date(Math.max(...recordedTimes)) : null,
        submissions,
        notes: {
          noLines: members.length - withLines.length,
          onlyFilled: own.filter((r) => !r.lines.length && r.kpis.length).length,
          noApprover: withLines.length - reviewed.length,
          buOpen: sessions.filter((s) => s.tier === 'bu' && !s.performanceLockedAt).length,
        },
        report: bgrReport({ people, moves, top, pat }),
      },
    };
  });
}
