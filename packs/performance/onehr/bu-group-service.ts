/**
 * Calibration groups inside one business unit (14103): people a named calibrator calibrates at the BU tier in place of
 * the unit's BU CEO, who reads them and moves none. Super admin only. One writer saves the whole group; a second ends it.
 * People who join or leave during a running cycle take their untouched BU-tier entry with them.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { company, leaderSeat, onehrBuGroup, onehrBuGroupMember, onehrCalibration, onehrCalibrationEntry, onehrUnitJoin, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { onehrLabel } from './person-labels';
import { onehrEmployment } from './employment-projection';
import { loadSeatAuthority } from './access-store';
import { BU_GROUP_GONE, buGroupChangeRefusal, buGroupRefusal, type BuGroupCycle, type BuGroupPerson } from './bu-group-rules';
import { guarded, ids, leaderEvent, live, lockKey, openCalibrationCyclesTx, placedTx, requireSuper } from './leader-seat-service';

const uuid = z.uuid();
const saveSchema = z.object({
  groupId: uuid.nullable().default(null),
  companyId: uuid,
  name: z.string().max(400).transform((v) => v.replace(/\s+/g, ' ').trim()),
  calibratorId: z.union([uuid, z.literal('')]),
  /** Everyone the group holds after the save. */
  employmentIds: z.array(uuid).max(5000).transform((v) => [...new Set(v)].sort()),
});
type Group = typeof onehrBuGroup.$inferSelect;

async function peopleTx(tx: Tx, employmentIds: readonly string[]): Promise<Map<string, BuGroupPerson>> {
  if (!employmentIds.length) return new Map();
  const today = todayInKualaLumpur();
  const rows = await tx.select({ id: onehrEmployment.id, personId: onehrEmployment.personId, companyId: onehrEmployment.companyId, terminatedOn: onehrEmployment.terminatedOn, name: onehrLabel.fullName(onehrEmployment.id) })
    .from(onehrEmployment).where(inArray(onehrEmployment.id, [...employmentIds]));
  return new Map(rows.map((r) => [r.id, { id: r.id, personId: r.personId, companyId: r.companyId, name: r.name ?? '', left: !!r.terminatedOn && r.terminatedOn <= today }]));
}

const liveMembersTx = (tx: Tx, groupId: string) => tx.select({ id: onehrBuGroupMember.id, employmentId: onehrBuGroupMember.employmentId })
  .from(onehrBuGroupMember).where(and(eq(onehrBuGroupMember.groupId, groupId), isNull(onehrBuGroupMember.endedAt)));

/** What the running cycles already hold for the unit's BU CEO and for this group. */
async function cyclesTx(tx: Tx, companyId: string, groupId: string | null): Promise<BuGroupCycle[]> {
  const joins = await tx.select({ cycleId: onehrUnitJoin.cycleId }).from(onehrUnitJoin)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrUnitJoin.cycleId))
    .where(and(eq(onehrUnitJoin.companyId, companyId), inArray(reviewCycle.status, ['open', 'calibration'])));
  const rows = await tx.execute<{ cycle_id: string; anchor_kind: string; locked: boolean; moved: string[] }>(sql`
    select s.cycle_id, s.anchor_kind,
      bool_or(s.locked_at is not null or s.performance_locked_at is not null or s.potential_locked_at is not null
        or p.entry_locked) as locked,
      coalesce(array_agg(p.employment_id) filter (where p.decided),'{}') as moved
    from ${onehrCalibration} s join ${reviewCycle} c on c.id=s.cycle_id and c.status in ('open','calibration')
    left join lateral (select x.* from app.onehr_calibration_placed(s.cycle_id,'bu') x where x.session_id=s.id) p on true
    where s.tier='bu' and (s.anchor_kind='bu_ceo' and s.company_id=${companyId}::uuid or s.anchor_kind='bu_group' and s.bu_group_id=${groupId}::uuid)
    group by s.id,s.cycle_id,s.anchor_kind`);
  const box = await tx.execute<{ cycle_id: string }>(sql`
    select c.id as cycle_id from ${reviewCycle} c where c.status in ('open','calibration') and exists(
      select 1 from app.onehr_calibration_placed(c.id,'bg') p join app.onehr_employment e on e.id=p.employment_id
      where e.company_id=${companyId}::uuid and (p.entry_locked or p.session_locked))`);
  const joined = new Set(joins.map((j) => j.cycleId)), boxed = new Set(box.map((b) => b.cycle_id));
  return [...new Set([...joined, ...boxed, ...rows.map((r) => r.cycle_id)])].sort().map((id) => {
    const at = (kind: string) => rows.filter((r) => r.cycle_id === id && r.anchor_kind === kind);
    const ceo = at('bu_ceo'), calibrator = at('bu_group');
    return {
      joined: joined.has(id), boxLocked: boxed.has(id), ceoLocked: ceo.some((r) => r.locked), calibratorLocked: calibrator.some((r) => r.locked),
      movedBy: new Map([...ceo.flatMap((r) => r.moved.map((e) => [e, 'ceo'] as const)), ...calibrator.flatMap((r) => r.moved.map((e) => [e, 'calibrator'] as const))]),
    };
  });
}

/** Take each person's untouched entry to the scope that holds them now. Someone not placed yet is left to the generator. */
async function moveEntriesTx(tx: Tx, ctx: SessionContext, unit: { id: string; name: string }, group: { id: string; name: string }, joining: readonly string[], leaving: readonly string[]) {
  if (!joining.length && !leaving.length) return;
  for (const cycle of await openCalibrationCyclesTx(tx)) {
    const scopes = await tx.select({ id: onehrCalibration.id, anchorKind: onehrCalibration.anchorKind }).from(onehrCalibration)
      .where(and(eq(onehrCalibration.cycleId, cycle.id), eq(onehrCalibration.tier, 'bu'), eq(onehrCalibration.companyId, unit.id),
        sql`(${onehrCalibration.anchorKind}='bu_ceo' or ${onehrCalibration.buGroupId}=${group.id}::uuid)`));
    const placed = await placedTx(tx, cycle.id, 'bu');
    for (const [moving, from, to] of [[joining, 'bu_ceo', 'bu_group'], [leaving, 'bu_group', 'bu_ceo']] as const) {
      const source = scopes.find((s) => s.anchorKind === from)?.id;
      const rows = source ? placed.filter((p) => p.session_id === source && moving.includes(p.employment_id)) : [];
      if (!rows.length) continue;
      for (const r of rows) await tx.execute(sql`select app.onehr_retire_bu_group_entry(${r.entry_id}::uuid)`);
      let target = scopes.find((s) => s.anchorKind === to)?.id;
      const made = !target;
      if (!target) {
        const [created] = await tx.insert(onehrCalibration).values({
          tenantId: ctx.tenantId, cycleId: cycle.id, companyId: unit.id, name: to === 'bu_group' ? group.name : unit.name, tier: 'bu', reviewerUserIds: [], pbtAchievement: null,
          mode: 'after', bgWeight: 50, anchorKind: to, buGroupId: to === 'bu_group' ? group.id : null,
        }).returning({ id: onehrCalibration.id });
        target = created!.id;
      }
      await tx.insert(onehrCalibrationEntry).values(rows.map((r) => ({ tenantId: ctx.tenantId, sessionId: target!, reviewId: r.review_id, employmentId: r.employment_id })));
      await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: target, eventType: made ? 'onehr.calibration-assigned' : 'onehr.calibration-extended', actor: actorOf(ctx), payload: { tier: 'bu', count: rows.length, anchorKind: to, generated: true } });
    }
  }
}

async function endMembersTx(tx: Tx, ctx: SessionContext, memberIds: readonly string[]) {
  if (memberIds.length) await tx.update(onehrBuGroupMember).set({ endedBy: ctx.userId!, endedAt: sql`now()` }).where(inArray(onehrBuGroupMember.id, [...memberIds]));
}

/** Under the scope generator's lock for every running cycle, so a group never changes halfway through making the scopes. */
async function changeBuGroup<T>(ctx: SessionContext, body: (tx: Tx) => Promise<T>): Promise<T> {
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    const running = await tx.select({ id: reviewCycle.id }).from(reviewCycle).where(inArray(reviewCycle.status, ['open', 'calibration'])).orderBy(asc(reviewCycle.id));
    for (const c of running) await lockKey(tx, `onehr-calibration-generate:${c.id}`);
    await lockKey(tx, `onehr-bu-groups:${ctx.tenantId}`);
    return body(tx);
  }));
}
async function liveGroupTx(tx: Tx, groupId: string): Promise<Group> {
  const [group] = await tx.select().from(onehrBuGroup).where(and(eq(onehrBuGroup.id, groupId), isNull(onehrBuGroup.retiredAt)));
  if (!group) throw Error(BU_GROUP_GONE);
  return group;
}

/** Create a group, or save its name, calibrator and people. */
export async function saveBuGroup(ctx: SessionContext, raw: unknown): Promise<{ id: string; joined: number; left: number }> {
  const p = saveSchema.parse(raw);
  return changeBuGroup(ctx, async (tx) => {
    const group = p.groupId ? await liveGroupTx(tx, p.groupId) : null;
    if (group && group.companyId !== p.companyId) throw Error(BU_GROUP_GONE);
    const [unit] = await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company).where(eq(company.id, p.companyId));
    if (!unit?.parent) throw Error('Pick a business unit from the list.');
    const today = todayInKualaLumpur();
    const others = (await tx.select({ id: onehrBuGroup.id, name: onehrBuGroup.name, companyId: onehrBuGroup.companyId }).from(onehrBuGroup).where(isNull(onehrBuGroup.retiredAt))).filter((g) => g.id !== group?.id);
    const nameOf = new Map(others.map((g) => [g.id, g.name]));
    const held = p.employmentIds.length ? await tx.select({ groupId: onehrBuGroupMember.groupId, employmentId: onehrBuGroupMember.employmentId }).from(onehrBuGroupMember)
      .where(and(isNull(onehrBuGroupMember.endedAt), inArray(onehrBuGroupMember.employmentId, p.employmentIds))) : [];
    const seats = await tx.select({ personId: onehrEmployment.personId }).from(leaderSeat).innerJoin(onehrEmployment, eq(onehrEmployment.id, leaderSeat.holderEmploymentId))
      .where(and(eq(leaderSeat.seatType, 'bu_ceo'), eq(leaderSeat.companyId, unit.id), live(leaderSeat.validFrom, leaderSeat.validTo, today)));
    const members = group ? await liveMembersTx(tx, group.id) : [];
    const was = new Set(members.map((m) => m.employmentId)), keep = new Set(p.employmentIds);
    const joining = p.employmentIds.filter((id) => !was.has(id)), leavers = members.filter((m) => !keep.has(m.employmentId));
    const people = await peopleTx(tx, [...new Set([...p.employmentIds, ...was, ...(p.calibratorId ? [p.calibratorId] : [])])]);
    const ceoPersonIds = new Set(seats.map((s) => s.personId));
    // The unit's own people today, less its BU CEO and everyone a group holds after this save.
    const staff = joining.length ? await tx.select({ id: onehrEmployment.id, personId: onehrEmployment.personId }).from(onehrEmployment)
      .where(and(eq(onehrEmployment.companyId, unit.id), live(onehrEmployment.hiredOn, onehrEmployment.terminatedOn, today))) : [];
    const elsewhere = joining.length && others.length ? new Set((await tx.select({ id: onehrBuGroupMember.employmentId }).from(onehrBuGroupMember)
      .where(and(isNull(onehrBuGroupMember.endedAt), inArray(onehrBuGroupMember.groupId, others.map((g) => g.id))))).map((m) => m.id)) : new Set<string>();
    const takesEveryone = joining.length > 0 && !staff.some((e) => !keep.has(e.id) && !elsewhere.has(e.id) && !ceoPersonIds.has(e.personId));
    const refusal = buGroupRefusal(p, {
      unitName: unit.name, companyId: unit.id, people, otherNames: others.filter((g) => g.companyId === unit.id).map((g) => g.name),
      heldBy: new Map(held.flatMap((h) => { const name = nameOf.get(h.groupId); return name ? [[h.employmentId, name] as const] : []; })),
      ceoPersonIds, takesEveryone,
    }) ?? (joining.some((id) => people.get(id)!.left) ? `Pick people from ${unit.name}'s list: only its own people can join its groups.` : null);
    if (refusal) throw Error(refusal);
    const changing = [...joining, ...leavers.map((m) => m.employmentId)].map((id) => ({ id, name: people.get(id)?.name ?? '' }));
    if (changing.length) {
      const frozen = buGroupChangeRefusal(changing, unit.name, await cyclesTx(tx, unit.id, group?.id ?? null));
      if (frozen) throw Error(frozen);
    }
    // Leavers first, so someone taken off may become the calibrator in the same save; joiners last, for the reverse.
    await endMembersTx(tx, ctx, leavers.map((m) => m.id));
    let id = group?.id;
    if (!id) {
      const [created] = await tx.insert(onehrBuGroup).values({ tenantId: ctx.tenantId, companyId: unit.id, name: p.name, calibratorEmploymentId: p.calibratorId, createdBy: ctx.userId! }).returning({ id: onehrBuGroup.id });
      id = created!.id;
    } else if (group!.name !== p.name || group!.calibratorEmploymentId !== p.calibratorId) {
      await tx.update(onehrBuGroup).set({ name: p.name, calibratorEmploymentId: p.calibratorId }).where(eq(onehrBuGroup.id, id));
    }
    if (joining.length) await tx.insert(onehrBuGroupMember).values(joining.map((employmentId) => ({ tenantId: ctx.tenantId, groupId: id!, employmentId, createdBy: ctx.userId! })));
    await moveEntriesTx(tx, ctx, unit, { id, name: p.name }, joining, leavers.map((m) => m.employmentId));
    await leaderEvent(tx, ctx, id, group ? 'performance.bu-group.saved' : 'performance.bu-group.created', {
      companyId: unit.id, name: p.name, calibratorEmploymentId: p.calibratorId, joined: joining, left: leavers.map((m) => m.employmentId),
      ...(group ? { previousName: group.name, previousCalibratorEmploymentId: group.calibratorEmploymentId } : {}),
    });
    return { id, joined: joining.length, left: leavers.length };
  });
}

/** End a group: its people go back to the unit's BU CEO, and the row stays as the record. */
export async function endBuGroup(ctx: SessionContext, groupId: string): Promise<{ returned: number }> {
  uuid.parse(groupId);
  return changeBuGroup(ctx, async (tx) => {
    const group = await liveGroupTx(tx, groupId);
    const [unit] = await tx.select({ id: company.id, name: company.legalName }).from(company).where(eq(company.id, group.companyId));
    const members = await liveMembersTx(tx, group.id), leaving = members.map((m) => m.employmentId);
    const people = await peopleTx(tx, leaving);
    const frozen = buGroupChangeRefusal(leaving.map((id) => ({ id, name: people.get(id)?.name ?? '' })), unit!.name, await cyclesTx(tx, group.companyId, group.id));
    if (frozen) throw Error(frozen);
    await endMembersTx(tx, ctx, members.map((m) => m.id));
    await moveEntriesTx(tx, ctx, unit!, group, [], leaving);
    await tx.update(onehrBuGroup).set({ retiredBy: ctx.userId!, retiredAt: sql`now()` }).where(eq(onehrBuGroup.id, group.id));
    await leaderEvent(tx, ctx, group.id, 'performance.bu-group.ended', { companyId: group.companyId, name: group.name, returned: leaving });
    return { returned: leaving.length };
  });
}

/** Every live group with its calibrator and people, for the super admin; nobody else gets a row here. */
export async function listBuGroups(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await loadSeatAuthority(tx, ctx)).isSuper) return [];
    const groups = await tx.select({ id: onehrBuGroup.id, name: onehrBuGroup.name, companyId: onehrBuGroup.companyId, unit: company.legalName, calibratorId: onehrBuGroup.calibratorEmploymentId })
      .from(onehrBuGroup).innerJoin(company, eq(company.id, onehrBuGroup.companyId)).where(isNull(onehrBuGroup.retiredAt)).orderBy(asc(company.legalName), asc(onehrBuGroup.name));
    if (!groups.length) return [];
    const members = await tx.select({ groupId: onehrBuGroupMember.groupId, employmentId: onehrBuGroupMember.employmentId }).from(onehrBuGroupMember)
      .where(and(isNull(onehrBuGroupMember.endedAt), inArray(onehrBuGroupMember.groupId, groups.map((g) => g.id))));
    const all = [...new Set([...groups.map((g) => g.calibratorId), ...members.map((m) => m.employmentId)])];
    const labels = await tx.execute<{ id: string; name: string | null }>(sql`select l.employment_id as id,l.full_name as name from app.onehr_person_labels(${ids(all)}) l`);
    const nameOf = new Map(labels.map((l) => [l.id, l.name ?? '']));
    return groups.map((g) => ({
      ...g, calibrator: nameOf.get(g.calibratorId) ?? '',
      people: members.filter((m) => m.groupId === g.id).map((m) => ({ id: m.employmentId, name: nameOf.get(m.employmentId) ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  });
}

export type UnitGroupScope = { id: string; cycleName: string; unit: string; group: string; calibrator: string; lock: 'open' | 'partial' | 'locked'; people: { id: string; name: string; performance: string | null; potential: string | null }[] };
/** What a unit's BU CEO reads of the people a group's calibrator calibrates: no way into the scope. */
export async function listUnitGroupScopes(ctx: SessionContext): Promise<UnitGroupScope[]> {
  return withPerformanceTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ session_id: string; cycle_name: string; unit_name: string; group_name: string; calibrator_name: string; performance_locked: boolean; potential_locked: boolean; employment_id: string; full_name: string; performance: string | null; potential: string | null }>(
      sql`select * from app.onehr_unit_group_people() order by cycle_name,unit_name,group_name,session_id,lower(full_name),employment_id`);
    const out = new Map<string, UnitGroupScope>();
    for (const r of rows) {
      const scope: UnitGroupScope = out.get(r.session_id) ?? {
        id: r.session_id, cycleName: r.cycle_name, unit: r.unit_name, group: r.group_name, calibrator: r.calibrator_name,
        lock: r.performance_locked && r.potential_locked ? 'locked' : r.performance_locked || r.potential_locked ? 'partial' : 'open', people: [],
      };
      scope.people.push({ id: r.employment_id, name: r.full_name, performance: r.performance, potential: r.potential });
      out.set(r.session_id, scope);
    }
    return [...out.values()];
  });
}
