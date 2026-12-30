// Year-End loader step 2: the rows `finalOveralls` needs for a list of people in one cycle, as OneHR 8665da59 reads them
// (pm_final_overalls, attach_pm_chains, _pm_cycle_load, pm_split_apply), in one fixed set of batched queries.
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { OverallRows } from './yearend-overalls';
import { requireYearendSuper } from './yearend-super-gate';

const distinct = (ids: readonly number[]): number[] => [...new Set(ids)];

/**
 * `tx` must be a `withTenant` transaction: RLS walls the tenant, and every query also names it.
 * `cycleIds` comes back as the asked cycle plus the Mid-Year cycles its split people point at, and only those cycles'
 * lines are read. Queries run one after another (one connection), always all of them.
 */
export async function loadOverallRows(
  tx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[],
  /** A Mid-Year cycle to load for every asked person before a split-year mark names it (the preview). */
  alsoMidCycleId?: number,
): Promise<OverallRows> {
  await requireYearendSuper(tx, tenantId, 'the KPI results');
  const subjects = distinct(subjectIds);
  const config = await tx.select({ businessGroup: y.onehrYePmBgConfig.businessGroup, mechanism: y.onehrYePmBgConfig.mechanism,
    variant: y.onehrYePmBgConfig.variant }).from(y.onehrYePmBgConfig).where(eq(y.onehrYePmBgConfig.tenantId, tenantId));

  const s = y.onehrYeSplitYear;
  const splits = await tx.select({ cycleId: s.cycleId, subjectId: s.subjectId, midCycleId: s.midCycleId, weightMid: s.weightMid,
    weightYe: s.weightYe, roleFrom: s.roleFrom }).from(s)
    .where(and(eq(s.tenantId, tenantId), eq(s.cycleId, cycleId), inArray(s.subjectId, subjects), isNull(s.removedAt))).orderBy(asc(s.id));
  const mids = [...splits, ...(alsoMidCycleId === undefined ? [] : subjects.map((subjectId) => ({ subjectId, midCycleId: alsoMidCycleId })))];
  const cycleIds = distinct([cycleId, ...mids.map((r) => r.midCycleId)]);

  const t = y.onehrYeKpiTarget;
  const targets = await tx.select({ id: t.id, cycleId: t.cycleId, subjectId: t.subjectId, businessGroup: t.businessGroup,
    weightage: t.weightage, bgPending: t.bgPending, method: t.method, rate1: t.rate1, rate2: t.rate2, rate3: t.rate3, rate4: t.rate4,
    rate5: t.rate5, threshold: t.threshold, target: t.target, excellence: t.excellence, multiple: t.multiple, rating_line: t.ratingLine,
  }).from(t).where(and(eq(t.tenantId, tenantId), or(
    and(eq(t.cycleId, cycleId), inArray(t.subjectId, subjects)),
    ...cycleIds.slice(1).map((mid) => and(eq(t.cycleId, mid), inArray(t.subjectId, mids.filter((r) => r.midCycleId === mid).map((r) => r.subjectId)))),
  ))).orderBy(asc(t.id));
  const targetIds = targets.map((r) => r.id);

  const a = y.onehrYeKpiTargetApprover;
  const approvers = await tx.select({ targetId: a.kpiTargetId, approverId: a.approverId, seq: a.seq }).from(a)
    .where(and(eq(a.tenantId, tenantId), inArray(a.kpiTargetId, targetIds))).orderBy(asc(a.kpiTargetId), asc(a.seq));
  const p = y.onehrYeKpiApproval;
  const approvals = await tx.select({ targetId: p.kpiTargetId, seq: p.seq, action: p.action, adjusted_value: p.adjustedValue,
    original_value: p.originalValue }).from(p)
    .where(and(eq(p.tenantId, tenantId), inArray(p.kpiTargetId, targetIds))).orderBy(asc(p.kpiTargetId), asc(p.seq));
  const r = y.onehrYeKpiResult;
  const results = await tx.select({ targetId: r.kpiTargetId, actual_value: r.actualValue, draft: r.draft, admin_filled: r.adminFilled })
    .from(r).where(and(eq(r.tenantId, tenantId), inArray(r.kpiTargetId, targetIds)));
  const n = y.onehrYeKpiNr;
  const notRelevant = await tx.select({ cycleId: n.cycleId, subjectId: n.subjectId, targetId: n.kpiTargetId, lockedAt: n.lockedAt,
    undoneAt: n.undoneAt }).from(n).where(and(eq(n.tenantId, tenantId), inArray(n.kpiTargetId, targetIds))).orderBy(asc(n.id));

  // The people asked about (their unit, and a named band rule) and every approver: a chain counts only approvers on file.
  const u = y.onehrYePerson;
  const users = await tx.select({ id: u.id, businessGroup: u.businessGroup, company: u.company, department: u.department,
    jobTitle: u.jobTitle }).from(u)
    .where(and(eq(u.tenantId, tenantId), inArray(u.id, distinct([...subjects, ...approvers.map((x) => x.approverId)]))));

  // These cycles' band starts, plus the latest cycle holding any: what a cycle with none of its own reads.
  const b = y.onehrYeCycleBand;
  const cycleBands = await tx.select({ cycleId: b.cycleId, businessGroup: b.businessGroup, label: b.label, minValue: b.minValue,
    sortOrder: b.sortOrder }).from(b)
    .where(and(eq(b.tenantId, tenantId), or(inArray(b.cycleId, cycleIds),
      eq(b.cycleId, sql`(SELECT max(cycle_id) FROM onehr_ye_cycle_band WHERE tenant_id = ${tenantId})`))))
    .orderBy(asc(b.cycleId), asc(b.businessGroup), asc(b.sortOrder));
  const c = y.onehrYeCycleBandRule;
  const cycleBandRules = await tx.select({ id: c.id, cycleId: c.cycleId, minUa: c.minUa, minBe: c.minBe, minMe: c.minMe,
    minAe: c.minAe, minOu: c.minOu }).from(c)
    .where(and(eq(c.tenantId, tenantId), inArray(c.cycleId, distinct(cycleBands.map((x) => x.cycleId))))).orderBy(asc(c.id));
  const ruleIds = cycleBandRules.map((x) => x.id);
  const d = y.onehrYeCycleBandRuleDept;
  const cycleBandRuleDepts = await tx.select({ ruleId: d.ruleId, businessGroup: d.businessGroup, company: d.company,
    department: d.department }).from(d)
    .where(and(eq(d.tenantId, tenantId), inArray(d.ruleId, ruleIds)))
    .orderBy(asc(d.seq));
  const q = y.onehrYeCycleBandRulePerson;
  const cycleBandRulePeople = await tx.select({ ruleId: q.ruleId, businessGroup: q.businessGroup, company: q.company,
    userId: q.userId }).from(q)
    .where(and(eq(q.tenantId, tenantId), inArray(q.ruleId, ruleIds), inArray(q.userId, subjects)));

  const g = y.onehrYeRatingBand;
  const ratingBands = await tx.select({ businessGroup: g.businessGroup, label: g.label, minValue: g.minValue,
    sortOrder: g.sortOrder }).from(g).where(eq(g.tenantId, tenantId)).orderBy(asc(g.businessGroup), asc(g.sortOrder), asc(g.id));
  const h = y.onehrYeBandRule;
  const bandRules = await tx.select({ id: h.id, minUa: h.minUa, minBe: h.minBe, minMe: h.minMe, minAe: h.minAe, minOu: h.minOu })
    .from(h).where(eq(h.tenantId, tenantId)).orderBy(asc(h.id));
  const i = y.onehrYeBandRuleDept;
  const bandRuleDepts = await tx.select({ ruleId: i.ruleId, businessGroup: i.businessGroup, company: i.company,
    department: i.department }).from(i).where(eq(i.tenantId, tenantId))
    .orderBy(asc(i.seq));

  return { config: config as OverallRows['config'], cycleIds, targets: targets as OverallRows['targets'], approvers, approvals, results,
    notRelevant, cycleBands, cycleBandRules, cycleBandRuleDepts, cycleBandRulePeople, ratingBands, bandRules, bandRuleDepts, splits, users };
}
