/**
 * WP-B2 (APR-022) — the leader seat registry: business unit CEO, business group CEO and group chief seats,
 * the per-person head of department (HOD), calibration groups, and calibration scopes generated from them.
 *
 * Authority and invariants live in the database (migration 0663) and are not re-implemented here: RLS
 * decides who may read and write each row, validation triggers refuse backdating, inactive holders,
 * cross-business-group HODs and a locked group chief change, and exclusion constraints keep one holder per
 * anchor per day. This service adds what a single row cannot see: replacing the current holder, the HOD
 * preview (blockers, warnings, fingerprint), keeping open department reviews in step with an HOD change,
 * and the idempotent scope generation.
 *
 * Dates are Malaysia calendar days from lib/hr-date. A seat or assignment is live on `d` when
 * valid_from <= d < valid_to. Nothing is deleted: rows are ended; a moved department-review entry is
 * retired into its history table by app.onehr_retire_calibration_entry.
 *
 * No notifications are sent for seat or HOD changes; the source sends none.
 */
import { createHash } from 'node:crypto';
import { followGradehHods } from './gradeh-line-follow';
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { calibrationGroup, calibrationGroupMember, company, hodAssignment, leaderSeat, onehrBuGroup, onehrBuGroupMember, onehrCalibration, onehrCalibrationEntry, onehrCycle, onehrReview, onehrUnitJoin, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { onehrLabel } from './person-labels';
import { departmentReviewShut } from './department-review';
import { onehrAssignment, onehrEmployment } from './employment-projection';
import { calibrationAssignableCycleTx } from './service';
import { hodCandidateRefusal, seatChangeRefusal } from './access-rules';
import { loadAccess, loadSeatAuthority } from './access-store';
import { coreLineFollowers, lineChanged, lineChangesOfEvent } from './core-line-follow';
import { giveUserRoleTx } from './person-user-role-service';
import { isSuperSession } from './role-admin-service';
import { ensureBuiltInRoles, lockRoles, readRoles } from './user-role-admin-service';
import { calibrationWindowState } from './calibration-list-model';
import { GROUP_STALE_MSG, groupFrozen, groupFrozenMsg, groupRules, joiners, joinRefusal, takeOutRefusal, unitBlocked, unitJoinRefusal, UNIT_HAS_GROUPS, type JoinUnit, type CalibrationWork, type Unit } from './calibration-group-rules';
import { policySchema } from './model';
import {ORGANISATION_NAME_DEFAULTS} from '../../../lib/organisation-names';
import {
  HOD_BLOCKER_ORDER, HOD_WARNING_ORDER, LEADER_SEAT_TYPES, LEFT_OUT_REASONS, canonicalIssues, hodPlanFingerprint, isoDate, mapLeaderImport, partitionHodPlan,
  type HodBlocker, type HodPlanRow, type HodWarning, type LeaderImportInput, type LeaderImportPlan, type LeaderSeatType, type LeftOutReason, type LeftOutView, type SkipReason,
} from './leader-seat-model';

const uuid = z.uuid();
const BG_CEO_ROLE = 'BG CEO';
export const ids = (values: readonly string[]): SQL => (values.length ? sql`array[${sql.join(values.map((v) => sql`${v}::uuid`), sql`, `)}]::uuid[]` : sql`'{}'::uuid[]`);
async function flag(tx: Tx, query: SQL): Promise<boolean> {
  const [row] = await tx.execute<{ ok: boolean | null }>(sql`select (${query}) as ok`);
  return !!row?.ok;
}
async function requireHodWriter(tx: Tx) {
  if (!(await flag(tx, sql`app.onehr_hod_writer()`))) throw Error('A group-wide HR administrator manages heads of department and calibration groups.');
}
export async function lockKey(tx: Tx, key: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key},0))`);
}
export async function leaderEvent(tx: Tx, ctx: SessionContext, aggregateId: string, eventType: string, payload: Record<string, unknown>) {
  // Administration history: no subject scoping, so only administrators read it (fail-closed).
  await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'performance-leader', aggregateId, eventType, actor: actorOf(ctx), payload });
}

/** Postgres errors from the 0663 constraints and triggers, as the sentence a person can act on. */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  performance_leader_seat_one_holder: 'This seat already has a holder on that date.',
  performance_leader_seat_one_group_per_holder: `This person already leads another ${ORGANISATION_NAME_DEFAULTS.en['groupRoot.oneLower']} on that date.`,
  performance_hod_assignment_one_hod: 'This person already has a head of department on that date.',
  performance_calibration_group_member_one_group: 'This person is already in a calibration group on that date.',
  performance_calibration_group_name_uq: 'A calibration group with this name already exists.',
  performance_onehr_bu_group_name_uq: 'This unit has a group with that name already.',
  performance_onehr_bu_group_member_one_uq: 'This person is in a calibration group already: a person sits in one group.',
  performance_onehr_calibration_anchor_uq: 'This calibration scope already exists for the cycle.',
};
function pgError(e: unknown): { code?: string; message?: string; constraint?: string } | null {
  let cur = e as { code?: unknown; message?: string; constraint_name?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 5; i++) {
    if (typeof cur.code === 'string' && /^[0-9A-Z]{5}$/.test(cur.code)) return { code: cur.code, message: cur.message, constraint: cur.constraint_name };
    cur = cur.cause as typeof cur;
  }
  return null;
}
export async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const pg = pgError(e);
    if (pg?.constraint && CONSTRAINT_MESSAGES[pg.constraint]) throw Error(CONSTRAINT_MESSAGES[pg.constraint]);
    if (pg?.code === 'P0001' && pg.message) throw Error(pg.message);
    throw e;
  }
}
export const live = (from: unknown, to: unknown, day: string) => sql`${from}<=${day}::date and (${to} is null or ${to}>${day}::date)`;

// ── Seats ───────────────────────────────────────────────────────────────────────────────────────────────

export type LeaderSeatRow = {
  id: string; seatType: LeaderSeatType; companyId: string | null; companyName: string | null; calibrationGroupId: string | null; groupName: string | null;
  holderEmploymentId: string; holderName: string | null; holderEmployeeCode: string | null;
  validFrom: string; validTo: string | null; live: boolean; source: string; endReason: string | null; createdAt: Date; endedAt: Date | null;
};

/**
 * Seats the viewer may read (OneHR administrators of the anchor's company, any OneHR administrator for group
 * chiefs, and holders for their own), newest first within each anchor. Ended seats are history and stay
 * listed unless `liveOnly`.
 */
export async function listLeaderSeats(ctx: SessionContext, raw: unknown = {}): Promise<LeaderSeatRow[]> {
  const p = z.object({ seatType: z.enum(LEADER_SEAT_TYPES).optional(), liveOnly: z.boolean().default(false) }).parse(raw);
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        seat: leaderSeat, companyName: company.legalName, groupName: calibrationGroup.name,
        holderName: onehrLabel.fullName(leaderSeat.holderEmploymentId), holderEmployeeCode: onehrLabel.employeeCode(leaderSeat.holderEmploymentId),
      })
      .from(leaderSeat)
      .leftJoin(company, eq(company.id, leaderSeat.companyId))
      .leftJoin(calibrationGroup, eq(calibrationGroup.id, leaderSeat.calibrationGroupId))
      .where(and(p.seatType ? eq(leaderSeat.seatType, p.seatType) : undefined, p.liveOnly ? live(leaderSeat.validFrom, leaderSeat.validTo, today) : undefined))
      .orderBy(asc(leaderSeat.seatType), sql`coalesce(${company.legalName},${calibrationGroup.name})`, sql`${leaderSeat.validFrom} desc`, sql`${leaderSeat.createdAt} desc`, asc(leaderSeat.id));
    return rows.map(({ seat, companyName, groupName, holderName, holderEmployeeCode }) => ({
      id: seat.id, seatType: seat.seatType as LeaderSeatType, companyId: seat.companyId, companyName: companyName ?? null,
      calibrationGroupId: seat.calibrationGroupId, groupName: groupName ?? null, holderEmploymentId: seat.holderEmploymentId,
      holderName: holderName ?? null, holderEmployeeCode: holderEmployeeCode ?? null, validFrom: seat.validFrom, validTo: seat.validTo,
      live: seat.validFrom <= today && (seat.validTo === null || seat.validTo > today), source: seat.source, endReason: seat.endReason,
      createdAt: seat.createdAt, endedAt: seat.endedAt,
    }));
  });
}

const appointSchema = z.object({
  seatType: z.enum(LEADER_SEAT_TYPES),
  companyId: uuid.nullable().default(null),
  calibrationGroupId: uuid.nullable().default(null),
  holderEmploymentId: uuid,
  validFrom: isoDate.optional(),
  /** Business unit CEO only: also end the holder's other unit seats (otherwise one person may hold several). */
  moveFromOtherUnits: z.boolean().default(false),
  /** Who the page showed in the seat (null: vacant). A different holder now refuses the write. */
  expectedHolderEmploymentId: uuid.nullable().optional(),
}).refine((p) => (p.seatType === 'group_chief' ? !!p.calibrationGroupId && !p.companyId : !!p.companyId && !p.calibrationGroupId), 'Choose the company or calibration group this seat belongs to.');
type AppointInput = z.infer<typeof appointSchema>;

/** What follows a seat change, in its transaction (OneHR `_line_changed`). */
async function followSeat(tx: Tx, ctx: SessionContext, eventType: string, payload: Record<string, unknown>) {
  await lineChanged({ tx, ctx }, lineChangesOfEvent({ id: '', tenantId: ctx.tenantId, eventType, subjectEmploymentId: null, payload }),
    coreLineFollowers<{ tx: Tx; ctx: SessionContext }>());
}

/** A newly seated BG CEO is given the "BG CEO" user role; where it can't be, the sentence that says so. */
async function giveBgCeoRole(tx: Tx, ctx: SessionContext, employmentId: string): Promise<string> {
  const ask = 'Ask the super admin to give the BG CEO user role.';
  if (!isSuperSession(ctx)) return ask;
  await lockRoles(tx);
  await ensureBuiltInRoles(tx);
  const role = (await readRoles(tx)).find((r) => !r.retired && r.name === BG_CEO_ROLE);
  if (!role) return `There is no "${BG_CEO_ROLE}" user role yet, so none was given.`;
  const [person] = await tx.execute<{ id: number }>(sql`SELECT id FROM public.onehr_ye_person
    WHERE tenant_id = app.current_tenant_id() AND left_at IS NULL AND employment_id = ${employmentId}::uuid LIMIT 1`);
  if (!person) return 'This person is not on the OneHR people list, so no user role was given.';
  return (await giveUserRoleTx(tx, ctx, Number(person.id), role.id, 'Seated as BG CEO')).message;
}

async function endSeatRowTx(tx: Tx, ctx: SessionContext, row: typeof leaderSeat.$inferSelect, validTo: string, reason: string | null) {
  // Never before today (an end rewrites nobody's past access) and never before the row starts.
  const today = todayInKualaLumpur(), to = [validTo, today, row.validFrom].sort().at(-1)!;
  const ended = await tx.update(leaderSeat).set({ validTo: to, endedBy: ctx.userId!, endedAt: new Date(), endReason: reason })
    .where(and(eq(leaderSeat.id, row.id), isNull(leaderSeat.endedAt))).returning({ id: leaderSeat.id });
  if (!ended.length) throw Error('That seat is outside your companies or has already ended.');
  const payload = { seatType: row.seatType, companyId: row.companyId, calibrationGroupId: row.calibrationGroupId, holderEmploymentId: row.holderEmploymentId, validTo: to, reason };
  await leaderEvent(tx, ctx, row.id, 'performance.leader-seat.ended', payload);
  // A replaced holder's loss is followed with the appointment.
  if (reason !== 'replaced') await followSeat(tx, ctx, 'performance.leader-seat.ended', payload);
}

type SeatAuthority = Awaited<ReturnType<typeof loadSeatAuthority>>;

/** OneHR's ticks and the admin's own scope, asked on top of the database's writer check. */
function requireSeatTick(who: SeatAuthority, seat: LeaderSeatType, action: 'seat' | 'unseat', companyId: string | null) {
  const refusal = seatChangeRefusal({ ...who, inScope: companyId !== null && who.companyIds.has(companyId) }, seat, action);
  if (refusal) throw Error(refusal);
}

/** Appoints a holder, ending the current holder's row on the same day. The successor needs no other change. */
async function appointLeaderSeatTx(tx: Tx, ctx: SessionContext, p: AppointInput, source: 'admin' | 'import', sourceRef: string | null) {
  const today = todayInKualaLumpur(), validFrom = p.validFrom ?? today;
  if (source === 'admin' && validFrom < today) throw Error('A seat cannot start before today.');
  const who = await loadSeatAuthority(tx, ctx);
  requireSeatTick(who, p.seatType, 'seat', p.companyId);
  // Only someone in the admin's own data is seated by them.
  if (!who.isSuper && !(await loadAccess(tx, ctx)).adminFor(p.holderEmploymentId, 'leaders.seat')) throw Error('Pick a person from the data you manage.');
  if (p.calibrationGroupId && (await flag(tx, sql`exists(select 1 from ${calibrationGroupMember} where ${calibrationGroupMember.groupId}=${p.calibrationGroupId}::uuid and ${calibrationGroupMember.employmentId}=${p.holderEmploymentId}::uuid and ${live(calibrationGroupMember.validFrom, calibrationGroupMember.validTo, validFrom)})`))) {
    throw Error('This person is in the group, so they cannot be its chief.');
  }
  if (!(await flag(tx, sql`app.onehr_leader_seat_writer(${p.seatType}::text,${p.companyId}::uuid)`))) {
    throw Error(p.seatType === 'group_chief' ? 'A group-wide HR administrator appoints calibration group chiefs.' : 'Only a group-wide HR administrator or the HR administrator of the business group can appoint this seat.');
  }
  const anchor = p.companyId ?? p.calibrationGroupId!;
  await lockKey(tx, `onehr-leader-seat:${ctx.tenantId}:${p.seatType}:${anchor}`);
  const anchorRows = await tx.select().from(leaderSeat)
    .where(and(eq(leaderSeat.seatType, p.seatType), p.companyId ? eq(leaderSeat.companyId, p.companyId) : eq(leaderSeat.calibrationGroupId, p.calibrationGroupId!),
      sql`(${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${validFrom}::date)`))
    .orderBy(asc(leaderSeat.validFrom)).for('update');
  if (anchorRows.some((r) => r.validFrom > validFrom)) throw Error('A later appointment is already scheduled for this seat. End it first.');
  const current = anchorRows.find((r) => r.validFrom <= validFrom) ?? null;
  if (p.expectedHolderEmploymentId !== undefined && (current?.holderEmploymentId ?? null) !== p.expectedHolderEmploymentId) {
    throw Error('This seat changed since the page was loaded. Reload and try again.');
  }
  if (current?.holderEmploymentId === p.holderEmploymentId) return { id: current.id, unchanged: true as const };
  if (current) await endSeatRowTx(tx, ctx, current, validFrom, 'replaced');
  // One business group per CEO: appointing someone who leads another group leaves that group vacant.
  // A unit seat move (opt-in) ends the holder's other unit seats the same way.
  if (p.seatType === 'bg_ceo' || (p.seatType === 'bu_ceo' && p.moveFromOtherUnits)) {
    const others = await tx.select().from(leaderSeat)
      .where(and(eq(leaderSeat.seatType, p.seatType), eq(leaderSeat.holderEmploymentId, p.holderEmploymentId), isNull(leaderSeat.endedAt),
        sql`${leaderSeat.companyId} is distinct from ${p.companyId}::uuid`, sql`(${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${validFrom}::date)`))
      .orderBy(asc(leaderSeat.validFrom)).for('update');
    // Leaving another seat is an unseat there, with its own tick and scope.
    for (const other of others) requireSeatTick(who, p.seatType, 'unseat', other.companyId);
    for (const other of others) await endSeatRowTx(tx, ctx, other, validFrom, 'moved');
  }
  const [created] = await tx.insert(leaderSeat).values({
    tenantId: ctx.tenantId, seatType: p.seatType, companyId: p.companyId, calibrationGroupId: p.calibrationGroupId,
    holderEmploymentId: p.holderEmploymentId, validFrom, source, sourceRef, createdBy: ctx.userId!,
  }).returning({ id: leaderSeat.id });
  const appointed = {
    seatType: p.seatType, companyId: p.companyId, calibrationGroupId: p.calibrationGroupId, holderEmploymentId: p.holderEmploymentId,
    previousHolderEmploymentId: current?.holderEmploymentId ?? null, validFrom, source,
  };
  await leaderEvent(tx, ctx, created.id, 'performance.leader-seat.appointed', appointed);
  await followSeat(tx, ctx, 'performance.leader-seat.appointed', appointed);
  const note = p.seatType !== 'bg_ceo' ? null
    : validFrom > today ? 'Give the BG CEO user role on the day the seat starts.' : await giveBgCeoRole(tx, ctx, p.holderEmploymentId);
  return { id: created.id, unchanged: false as const, note };
}

/** Appoint or change a BU CEO, BG CEO or group chief. `validFrom` defaults to today; it may be later, never earlier. */
export async function appointLeaderSeat(ctx: SessionContext, raw: unknown) {
  const p = appointSchema.parse(raw);
  return withPerformanceTenant(ctx, (tx) => guarded(() => appointLeaderSeatTx(tx, ctx, p, 'admin', null)));
}

/** End a seat. Ending it today removes the holder's access at once; the row stays as history. */
export async function endLeaderSeat(ctx: SessionContext, seatId: string, raw: unknown = {}) {
  uuid.parse(seatId);
  const p = z.object({ validTo: isoDate.optional(), reason: z.string().trim().max(500).optional() }).parse(raw);
  const today = todayInKualaLumpur(), validTo = p.validTo ?? today;
  if (validTo < today) throw Error('A seat cannot end before today.');
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    // Read first (readers see the seat), decide authority, then lock: FOR UPDATE applies the write policy.
    const [seen] = await tx.select().from(leaderSeat).where(eq(leaderSeat.id, seatId));
    if (!seen) throw Error('Seat not found.');
    requireSeatTick(await loadSeatAuthority(tx, ctx), seen.seatType as LeaderSeatType, 'unseat', seen.companyId);
    if (!(await flag(tx, sql`app.onehr_leader_seat_writer(${seen.seatType}::text,${seen.companyId}::uuid)`))) throw Error('You cannot change this seat.');
    const [row] = await tx.select().from(leaderSeat).where(eq(leaderSeat.id, seatId)).for('update');
    if (!row) throw Error('You cannot change this seat.');
    if (row.endedAt) throw Error('This seat has already ended.');
    if (row.validTo !== null && row.validTo <= validTo) throw Error('This seat already ends by that date.');
    await endSeatRowTx(tx, ctx, row, validTo, p.reason || null);
    return { id: row.id, validTo: validTo < row.validFrom ? row.validFrom : validTo };
  }));
}

// ── Heads of department ─────────────────────────────────────────────────────────────────────────────────

export type HodAssignmentRow = {
  id: string; subjectEmploymentId: string; subjectName: string | null; subjectEmployeeCode: string | null;
  hodEmploymentId: string; hodName: string | null; validFrom: string; validTo: string | null; live: boolean; source: string;
  overrideReason: string | null; endedAt: Date | null;
};

/** HOD assignments the viewer may read, by HOD then person. `liveOnly` keeps today's. */
export async function listHodAssignments(ctx: SessionContext, raw: unknown = {}): Promise<HodAssignmentRow[]> {
  const p = z.object({ hodEmploymentId: uuid.optional(), subjectEmploymentId: uuid.optional(), liveOnly: z.boolean().default(true) }).parse(raw);
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    const subjectName = onehrLabel.fullName(hodAssignment.subjectEmploymentId), hodName = onehrLabel.fullName(hodAssignment.hodEmploymentId);
    const rows = await tx.select({ row: hodAssignment, subjectName, subjectEmployeeCode: onehrLabel.employeeCode(hodAssignment.subjectEmploymentId), hodName })
      .from(hodAssignment)
      .where(and(p.hodEmploymentId ? eq(hodAssignment.hodEmploymentId, p.hodEmploymentId) : undefined,
        p.subjectEmploymentId ? eq(hodAssignment.subjectEmploymentId, p.subjectEmploymentId) : undefined,
        p.liveOnly ? live(hodAssignment.validFrom, hodAssignment.validTo, today) : undefined))
      .orderBy(asc(hodName), asc(subjectName), sql`${hodAssignment.validFrom} desc`, asc(hodAssignment.id));
    return rows.map(({ row, subjectName: s, subjectEmployeeCode, hodName: h }) => ({
      id: row.id, subjectEmploymentId: row.subjectEmploymentId, subjectName: s ?? null, subjectEmployeeCode: subjectEmployeeCode ?? null,
      hodEmploymentId: row.hodEmploymentId, hodName: h ?? null, validFrom: row.validFrom, validTo: row.validTo,
      live: row.validFrom <= today && (row.validTo === null || row.validTo > today), source: row.source, overrideReason: row.overrideReason, endedAt: row.endedAt,
    }));
  });
}

const hodChangeSchema = z.object({
  subjectEmploymentIds: z.array(uuid).max(20000).default([]),
  departmentIds: z.array(uuid).max(500).default([]),
  /** The new HOD; null removes the HOD (group-wide administrators only, as every HOD write is). */
  hodEmploymentId: uuid.nullable(),
  only: z.union([z.literal('all'), z.literal('unset'), uuid]).default('all'),
  validFrom: isoDate.optional(),
}).refine((p) => p.subjectEmploymentIds.length > 0 || p.departmentIds.length > 0, 'Pick at least one person or department.');
type HodChangeInput = z.infer<typeof hodChangeSchema>;
export type HodPlan = {
  validFrom: string; hodEmploymentId: string | null; source: 'admin' | 'import';
  rows: HodPlanRow[]; unchanged: number; selfExcluded: number; blockers: HodBlocker[]; warnings: HodWarning[]; fingerprint: string;
};

type OpenCycle = { id: string; policy: ReturnType<typeof policySchema.parse> };
export async function openCalibrationCyclesTx(tx: Tx): Promise<OpenCycle[]> {
  const rows = await tx.select({ id: reviewCycle.id, policy: onehrCycle.policy }).from(reviewCycle)
    .innerJoin(onehrCycle, and(eq(onehrCycle.cycleId, reviewCycle.id), eq(onehrCycle.tenantId, reviewCycle.tenantId)))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`coalesce((${onehrCycle.policy}->'modules'->>'calibration')::boolean,true)`))
    .orderBy(asc(reviewCycle.id));
  return rows.flatMap((r) => { const parsed = policySchema.safeParse(r.policy); return parsed.success ? [{ id: r.id, policy: parsed.data }] : []; });
}
type Placed = { review_id: string; employment_id: string; session_id: string; entry_id: string; anchor_kind: string | null; anchor_employment_id: string | null; entry_locked: boolean; session_locked: boolean; decided: boolean };
export async function placedTx(tx: Tx, cycleId: string, tier: 'hod' | 'bu' | 'bg' | 'group'): Promise<Placed[]> {
  return tx.execute<Placed>(sql`select * from app.onehr_calibration_placed(${cycleId}::uuid,${tier}::text) order by review_id, session_id`);
}

/**
 * Which of these reviews a department review of this company does not reach: people of another business group.
 */
async function outsideScopeTx(tx: Tx, companyId: string | null, reviewIds: string[]): Promise<string[]> {
  if (!companyId || !reviewIds.length) return [];
  return (await tx.select({ id: onehrReview.reviewId }).from(onehrReview).where(and(inArray(onehrReview.reviewId, reviewIds),
    sql`${onehrReview.companyId}<>${companyId}::uuid and not app.is_company_descendant(${onehrReview.companyId},${companyId}::uuid)`)).orderBy(asc(onehrReview.reviewId))).map((r) => r.id);
}
/**
 * An HOD may lead people of another business group: their department review then belongs to no one company. Lifts it
 * out of its company when any of these reviews needs that, and audits it. A locked review keeps its company: returns
 * the reviews it cannot take, for the caller to leave out while everyone else goes on.
 */
async function widenDepartmentReviewTx(tx: Tx, ctx: SessionContext, scopeId: string, reviewIds: string[]): Promise<Set<string>> {
  const [scope] = await tx.select().from(onehrCalibration).where(eq(onehrCalibration.id, scopeId)).for('update');
  const outside = await outsideScopeTx(tx, scope?.companyId ?? null, reviewIds);
  if (!scope || !outside.length) return new Set();
  if (scope.lockedAt || scope.performanceLockedAt || scope.potentialLockedAt) return new Set(outside);
  await tx.update(onehrCalibration).set({ companyId: null }).where(eq(onehrCalibration.id, scopeId));
  await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: scopeId, eventType: 'onehr.calibration-widened', actor: actorOf(ctx), payload: { fromCompanyId: scope.companyId, reviewIds: outside } });
  return new Set();
}

/** One plan function shared by preview and apply, so apply refuses anything the preview did not show. */
async function hodPlanTx(tx: Tx, ctx: SessionContext, p: HodChangeInput, source: 'admin' | 'import', now = new Date()): Promise<HodPlan> {
  const today = todayInKualaLumpur(now), validFrom = p.validFrom ?? today;
  if (validFrom < today) throw Error('A head of department change cannot start before today.');
  const picked = new Set(p.subjectEmploymentIds);
  if (p.departmentIds.length) {
    const inDepartment = await tx.select({ id: onehrAssignment.employmentId }).from(onehrAssignment)
      .innerJoin(onehrEmployment, eq(onehrEmployment.id, onehrAssignment.employmentId))
      .where(and(inArray(onehrAssignment.departmentId, p.departmentIds), isNull(onehrAssignment.supersededAt), live(onehrAssignment.validFrom, onehrAssignment.validTo, today),
        sql`(${onehrEmployment.terminatedOn} is null or ${onehrEmployment.terminatedOn}>${validFrom}::date)`));
    for (const r of inDepartment) picked.add(r.id);
  }
  const subjectIds = [...picked].sort();
  const people = subjectIds.length ? await tx.select({ id: onehrEmployment.id, personId: onehrEmployment.personId }).from(onehrEmployment).where(inArray(onehrEmployment.id, subjectIds)) : [];
  if (people.length !== subjectIds.length) throw Error('A picked person is not in your companies.');
  let next: { employmentId: string; personId: string } | null = null;
  if (p.hodEmploymentId) {
    const [h] = await tx.select({ id: onehrEmployment.id, personId: onehrEmployment.personId, terminatedOn: onehrEmployment.terminatedOn }).from(onehrEmployment).where(eq(onehrEmployment.id, p.hodEmploymentId));
    if (!h) throw Error('Head of department not found.');
    if (h.terminatedOn && h.terminatedOn <= validFrom) throw Error('The head of department must be an active employee.');
    next = { employmentId: h.id, personId: h.personId };
  }
  const assignments = subjectIds.length ? await tx.select().from(hodAssignment)
    .where(and(inArray(hodAssignment.subjectEmploymentId, subjectIds), sql`(${hodAssignment.validTo} is null or ${hodAssignment.validTo}>${validFrom}::date)`))
    .orderBy(asc(hodAssignment.validFrom), asc(hodAssignment.id)) : [];
  if (assignments.some((a) => a.validFrom > validFrom)) throw Error('A later head of department change is already scheduled for someone picked.');
  const currentOf = new Map(assignments.filter((a) => a.validFrom <= validFrom).map((a) => [a.subjectEmploymentId, a.hodEmploymentId]));
  const { rows, unchanged, selfExcluded } = partitionHodPlan(people.map((x) => ({ employmentId: x.id, personId: x.personId, currentHodEmploymentId: currentOf.get(x.id) ?? null })), next, p.only);
  if (next && rows.length) {
    const nodes = await tx.execute<{ id: string; node: string | null }>(sql`select e.id, app.onehr_business_group_node(e.company_id) as node from app.onehr_employment e where e.id = any(${ids([next.employmentId, ...rows.map((r) => r.subjectEmploymentId)])}) and e.tenant_id=app.current_tenant_id()`);
    const nodeOf = new Map(nodes.map((n) => [n.id, n.node]));
    const who = await loadSeatAuthority(tx, ctx);
    const [chosen] = await tx.select({ companyId: onehrEmployment.companyId }).from(onehrEmployment).where(eq(onehrEmployment.id, next.employmentId));
    const refused = hodCandidateRefusal({ isSuper: who.isSuper, managesCandidate: who.companyIds.has(chosen!.companyId) },
      rows.every((r) => nodeOf.get(r.subjectEmploymentId) === nodeOf.get(next!.employmentId)));
    if (refused) throw Error(refused);
  }
  const blockers: HodBlocker[] = [], warnings: HodWarning[] = [];
  const moved = rows.map((r) => r.subjectEmploymentId);
  if (rows.length && validFrom === today) {
    for (const cycle of await openCalibrationCyclesTx(tx)) {
      const reviews = await tx.select({ reviewId: onehrReview.reviewId, employmentId: onehrReview.employmentId }).from(onehrReview)
        .where(and(eq(onehrReview.cycleId, cycle.id), inArray(onehrReview.employmentId, moved)));
      if (!reviews.length) continue;
      const reviewOf = new Map(reviews.map((r) => [r.employmentId, r.reviewId]));
      const [hod, bu, bg] = [await placedTx(tx, cycle.id, 'hod'), await placedTx(tx, cycle.id, 'bu'), await placedTx(tx, cycle.id, 'bg')];
      const anchored = await tx.select({ id: onehrCalibration.id, hod: onehrCalibration.anchorEmploymentId, companyId: onehrCalibration.companyId, lockedAt: onehrCalibration.lockedAt, performanceLockedAt: onehrCalibration.performanceLockedAt, potentialLockedAt: onehrCalibration.potentialLockedAt })
        .from(onehrCalibration).where(and(eq(onehrCalibration.cycleId, cycle.id), eq(onehrCalibration.anchorKind, 'hod')));
      const sessionOfHod = new Map(anchored.map((s) => [s.hod!, s]));
      const hodWindowClosed = calibrationWindowState(cycle.policy, 'hod', false, now).window === 'closed';
      for (const r of rows) {
        const reviewId = reviewOf.get(r.subjectEmploymentId);
        if (!reviewId) continue;
        const oldEntries = hod.filter((e) => e.review_id === reviewId && e.anchor_kind === 'hod' && e.anchor_employment_id === r.currentHodEmploymentId);
        if (oldEntries.some((e) => e.session_locked)) blockers.push({ code: 'old_hod_review_submitted', employmentIds: [r.subjectEmploymentId] });
        else if (oldEntries.some((e) => e.decided)) warnings.push({ code: 'old_hod_decision_dropped', employmentIds: [r.subjectEmploymentId] });
        const target = r.nextHodEmploymentId ? sessionOfHod.get(r.nextHodEmploymentId) : undefined;
        if (target && (target.lockedAt || target.performanceLockedAt || target.potentialLockedAt)) {
          blockers.push({ code: 'new_hod_review_submitted', employmentIds: [r.subjectEmploymentId] });
          // What applying it anyway means for this person. Someone who keeps another department review, or takes no part, loses nothing.
          const keeps = hod.some((e) => e.review_id === reviewId && !oldEntries.includes(e));
          if (!keeps && await flag(tx, sql`app.assessment_review_participates(${reviewId}::uuid)`)) {
            const none = (await outsideScopeTx(tx, target.companyId, [reviewId])).length > 0, calibrator = await departmentReviewShut(tx, target.id);
            warnings.push({ code: none ? (calibrator ? 'new_hod_no_review_calibrator' : 'new_hod_no_review_locked') : (calibrator ? 'new_hod_cannot_rate_calibrator' : 'new_hod_cannot_rate_locked'), employmentIds: [r.subjectEmploymentId] });
          }
        } else if (target && hodWindowClosed) warnings.push({ code: 'new_hod_review_closed', employmentIds: [r.subjectEmploymentId] });
        if (bu.some((e) => e.review_id === reviewId && (e.entry_locked || e.session_locked))) blockers.push({ code: 'bu_review_locked', employmentIds: [r.subjectEmploymentId] });
        if (bg.some((e) => e.review_id === reviewId && (e.entry_locked || e.session_locked))) blockers.push({ code: 'bg_review_locked', employmentIds: [r.subjectEmploymentId] });
      }
    }
  }
  const formerHods = [...new Set(rows.map((r) => r.currentHodEmploymentId).filter((h): h is string => !!h))].sort();
  if (formerHods.length) {
    const remaining = await tx.select({ hod: hodAssignment.hodEmploymentId }).from(hodAssignment)
      .where(and(inArray(hodAssignment.hodEmploymentId, formerHods), live(hodAssignment.validFrom, hodAssignment.validTo, validFrom),
        moved.length ? sql`not (${hodAssignment.subjectEmploymentId} = any(${ids(moved)}))` : undefined));
    const stillHeads = new Set(remaining.map((r) => r.hod));
    const nobody = formerHods.filter((h) => !stillHeads.has(h));
    if (nobody.length) warnings.push({ code: 'former_hod_heads_nobody', employmentIds: nobody });
  }
  if (rows.length && source === 'admin') warnings.push({ code: 'import_overwrites', employmentIds: moved });
  if (rows.length && validFrom > today) warnings.push({ code: 'future_dated_sessions_not_moved', employmentIds: moved });
  const plan = { validFrom, hodEmploymentId: next?.employmentId ?? null, source, rows, unchanged, selfExcluded, blockers: canonicalIssues(blockers, HOD_BLOCKER_ORDER), warnings: canonicalIssues(warnings, HOD_WARNING_ORDER) };
  return { ...plan, fingerprint: hodPlanFingerprint(plan) };
}

export type HodPreviewRow = HodPlanRow & {
  subjectName: string | null; subjectEmployeeCode: string | null; companyName: string | null; departmentName: string | null;
  currentHodName: string | null; nextHodName: string | null;
};
async function previewRowsTx(tx: Tx, rows: readonly HodPlanRow[]): Promise<HodPreviewRow[]> {
  if (!rows.length) return [];
  const today = todayInKualaLumpur();
  const facts = await tx.select({
    id: onehrEmployment.id, name: onehrLabel.fullName(onehrEmployment.id), code: onehrLabel.employeeCode(onehrEmployment.id), companyName: company.legalName,
    departmentName: sql<string | null>`(select d.name from app.onehr_assignment a join department d on d.id=a.department_id where a.employment_id=${onehrEmployment.id} and a.superseded_at is null and ${live(sql`a.valid_from`, sql`a.valid_to`, today)} order by a.valid_from desc, a.id limit 1)`,
  }).from(onehrEmployment).leftJoin(company, eq(company.id, onehrEmployment.companyId))
    .where(inArray(onehrEmployment.id, [...new Set(rows.flatMap((r) => [r.subjectEmploymentId, r.currentHodEmploymentId, r.nextHodEmploymentId]).filter((x): x is string => !!x))]));
  const by = new Map(facts.map((f) => [f.id, f]));
  return rows.map((r) => {
    const s = by.get(r.subjectEmploymentId);
    return {
      ...r, subjectName: s?.name ?? null, subjectEmployeeCode: s?.code ?? null, companyName: s?.companyName ?? null, departmentName: s?.departmentName ?? null,
      currentHodName: r.currentHodEmploymentId ? by.get(r.currentHodEmploymentId)?.name ?? null : null,
      nextHodName: r.nextHodEmploymentId ? by.get(r.nextHodEmploymentId)?.name ?? null : null,
    };
  }).sort((a, b) => (a.subjectName ?? '').localeCompare(b.subjectName ?? '') || a.subjectEmploymentId.localeCompare(b.subjectEmploymentId));
}

/** The fingerprinted preview of an HOD change: rows that change, blockers, warnings. Writes nothing. */
export async function previewHodChange(ctx: SessionContext, raw: unknown) {
  const p = hodChangeSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    await requireHodWriter(tx);
    const plan = await hodPlanTx(tx, ctx, p, 'admin');
    return { ...plan, rows: await previewRowsTx(tx, plan.rows) };
  });
}

/** `leftOut`: people the new HOD's locked review could not take, so they are in no department review. */
type HodLeftOut = { employmentId: string; hodIsCalibrator: boolean };
type HodApplyResult = { changed: number; retired: number; added: number; keptInPlace: number; leftOut: HodLeftOut[] };
async function applyHodPlanTx(tx: Tx, ctx: SessionContext, plan: HodPlan, opts: { sourceRef: string | null; overrideReason: string | null }): Promise<HodApplyResult> {
  const result: HodApplyResult = { changed: 0, retired: 0, added: 0, keptInPlace: 0, leftOut: [] };
  for (const r of plan.rows) {
    const [current] = await tx.select().from(hodAssignment)
      .where(and(eq(hodAssignment.subjectEmploymentId, r.subjectEmploymentId), live(hodAssignment.validFrom, hodAssignment.validTo, plan.validFrom))).for('update');
    if ((current?.hodEmploymentId ?? null) !== r.currentHodEmploymentId) throw Error('This change was previewed against different data. Preview it again.');
    if (current) {
      const ended = await tx.update(hodAssignment).set({ validTo: plan.validFrom, endedBy: ctx.userId!, endedAt: new Date() })
        .where(and(eq(hodAssignment.id, current.id), isNull(hodAssignment.endedAt))).returning({ id: hodAssignment.id });
      if (!ended.length) throw Error('This change was previewed against different data. Preview it again.');
    }
    if (r.nextHodEmploymentId) {
      await tx.insert(hodAssignment).values({
        tenantId: ctx.tenantId, subjectEmploymentId: r.subjectEmploymentId, hodEmploymentId: r.nextHodEmploymentId, validFrom: plan.validFrom,
        source: plan.source, sourceRef: opts.sourceRef, overrideReason: opts.overrideReason, createdBy: ctx.userId!,
      });
    }
    await leaderEvent(tx, ctx, r.subjectEmploymentId, r.nextHodEmploymentId ? 'performance.hod.assigned' : 'performance.hod.ended', {
      subjectEmploymentId: r.subjectEmploymentId, fromHodEmploymentId: r.currentHodEmploymentId, toHodEmploymentId: r.nextHodEmploymentId,
      validFrom: plan.validFrom, source: plan.source, overrideReason: opts.overrideReason,
    });
    result.changed++;
  }
  if (opts.overrideReason) {
    await leaderEvent(tx, ctx, plan.hodEmploymentId ?? plan.rows[0]!.subjectEmploymentId, 'performance.hod.override', { blockers: plan.blockers, reason: opts.overrideReason, subjects: plan.rows.map((r) => r.subjectEmploymentId) });
  }
  // D-B2-4: open department reviews follow a change effective today. A future-dated change leaves them as
  // they are (the preview warned); a hand-built department review is never touched.
  // Grade H follows a change when it is saved, a future-dated one too, as live does.
  if (plan.rows.length) await followGradehHods(tx, ctx, plan.rows);
  if (plan.validFrom !== todayInKualaLumpur() || !plan.rows.length) return result;
  for (const cycle of await openCalibrationCyclesTx(tx)) {
    const reviews = await tx.select({ reviewId: onehrReview.reviewId, employmentId: onehrReview.employmentId }).from(onehrReview)
      .where(and(eq(onehrReview.cycleId, cycle.id), inArray(onehrReview.employmentId, plan.rows.map((r) => r.subjectEmploymentId))));
    if (!reviews.length) continue;
    const reviewOf = new Map(reviews.map((r) => [r.employmentId, r.reviewId]));
    const anchored = await tx.select({ id: onehrCalibration.id, hod: onehrCalibration.anchorEmploymentId }).from(onehrCalibration)
      .where(and(eq(onehrCalibration.cycleId, cycle.id), eq(onehrCalibration.anchorKind, 'hod')));
    const sessionOfHod = new Map(anchored.map((s) => [s.hod!, s.id]));
    let placed = await placedTx(tx, cycle.id, 'hod');
    for (const r of plan.rows) {
      const reviewId = reviewOf.get(r.subjectEmploymentId);
      if (!reviewId) continue;
      for (const entry of placed.filter((e) => e.review_id === reviewId && e.anchor_kind === 'hod' && e.anchor_employment_id === r.currentHodEmploymentId)) {
        await tx.execute(sql`select app.onehr_retire_calibration_entry(${entry.entry_id}::uuid,'hod_changed')`);
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: entry.session_id, eventType: 'onehr.calibration-entry-retired', actor: actorOf(ctx), payload: { reviewId, reason: 'hod_changed' } });
        result.retired++;
      }
      placed = await placedTx(tx, cycle.id, 'hod');
      const target = r.nextHodEmploymentId ? sessionOfHod.get(r.nextHodEmploymentId) : undefined;
      if (!target) continue;
      if (placed.some((e) => e.review_id === reviewId)) { result.keptInPlace++; continue; }
      if (!(await flag(tx, sql`app.assessment_review_participates(${reviewId}::uuid)`))) continue;
      // Locked: the HOD changes, the review stays as it was locked, and the person is returned as left out.
      if ((await widenDepartmentReviewTx(tx, ctx, target, [reviewId])).size) {
        if (!result.leftOut.some((l) => l.employmentId === r.subjectEmploymentId)) result.leftOut.push({ employmentId: r.subjectEmploymentId, hodIsCalibrator: await departmentReviewShut(tx, target) });
        continue;
      }
      await tx.insert(onehrCalibrationEntry).values({ tenantId: ctx.tenantId, sessionId: target, reviewId, employmentId: r.subjectEmploymentId });
      result.added++;
    }
  }
  return result;
}

const applySchema = z.object({
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  acknowledged: z.boolean().default(false),
  overrideReason: z.string().trim().max(500).optional(),
});
/** Blockers refuse unless a group-wide administrator gives a reason; the reason is recorded and audited. */
async function admitOverride(tx: Tx, blocked: boolean, reason: string | undefined): Promise<string | null> {
  if (!blocked) return null;
  if (!reason) throw Error('Locked calibration work blocks this change. A group-wide HR administrator may apply it with a reason.');
  if (!(await flag(tx, sql`app.onehr_leader_admin(null)`))) throw Error('Only a group-wide HR administrator may override locked calibration work.');
  return reason;
}

/**
 * Applies a previewed HOD change. Refuses a stale fingerprint, unacknowledged warnings, and blockers without
 * a group-wide override reason (recorded on the new rows and audited). Each person's current row is ended
 * and the new one inserted in this transaction, then open department reviews follow (D-B2-4).
 */
export async function applyHodChange(ctx: SessionContext, raw: unknown) {
  const p = hodChangeSchema.parse(raw), a = applySchema.parse(raw);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireHodWriter(tx);
    await lockKey(tx, `onehr-hod:${ctx.tenantId}`);
    const plan = await hodPlanTx(tx, ctx, p, 'admin');
    if (plan.fingerprint !== a.fingerprint) throw Error('This change was previewed against different data. Preview it again.');
    if (plan.warnings.length && !a.acknowledged) throw Error('Confirm that you have read the warnings before applying this change.');
    const overrideReason = await admitOverride(tx, plan.blockers.length > 0, a.overrideReason);
    return applyHodPlanTx(tx, ctx, plan, { sourceRef: null, overrideReason });
  }));
}

// ── Calibration groups (D-B2-1) ─────────────────────────────────────────────────────────────────────────

const groupName = z.string().trim().min(1).max(200);

/** Calibration groups with today's chief and live member count. Retired groups stay listed as history. */
export async function listCalibrationGroups(ctx: SessionContext) {
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    const groups = await tx.select().from(calibrationGroup).orderBy(sql`${calibrationGroup.retiredAt} is not null`, sql`lower(${calibrationGroup.name})`, asc(calibrationGroup.id));
    if (!groups.length) return [];
    const chiefs = await tx.select({ id: leaderSeat.id, groupId: leaderSeat.calibrationGroupId, employmentId: leaderSeat.holderEmploymentId, name: onehrLabel.fullName(leaderSeat.holderEmploymentId) })
      .from(leaderSeat).where(and(eq(leaderSeat.seatType, 'group_chief'), live(leaderSeat.validFrom, leaderSeat.validTo, today)));
    const counts = await tx.select({ groupId: calibrationGroupMember.groupId, n: sql<number>`count(*)::int` }).from(calibrationGroupMember)
      .where(live(calibrationGroupMember.validFrom, calibrationGroupMember.validTo, today)).groupBy(calibrationGroupMember.groupId);
    return groups.map((g) => {
      const chief = chiefs.find((c) => c.groupId === g.id);
      return { id: g.id, name: g.name, retiredAt: g.retiredAt, members: counts.find((c) => c.groupId === g.id)?.n ?? 0, chief: chief ? { seatId: chief.id, employmentId: chief.employmentId, name: chief.name ?? null } : null };
    });
  });
}

export async function createCalibrationGroup(ctx: SessionContext, raw: unknown) {
  const p = z.object({ name: groupName }).parse(raw);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    const [g] = await tx.insert(calibrationGroup).values({ tenantId: ctx.tenantId, name: p.name, createdBy: ctx.userId! }).returning({ id: calibrationGroup.id });
    await leaderEvent(tx, ctx, g.id, 'performance.calibration-group.created', { name: p.name });
    return g.id;
  }));
}

export async function renameCalibrationGroup(ctx: SessionContext, groupId: string, raw: unknown) {
  uuid.parse(groupId);
  const p = z.object({ name: groupName }).parse(raw);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    const [before] = await tx.select().from(calibrationGroup).where(eq(calibrationGroup.id, groupId)).for('update');
    if (!before || before.retiredAt) throw Error('Calibration group not found or retired.');
    await tx.update(calibrationGroup).set({ name: p.name }).where(eq(calibrationGroup.id, groupId));
    await leaderEvent(tx, ctx, groupId, 'performance.calibration-group.renamed', { from: before.name, to: p.name });
  }));
}

/** Retires a group: today ends its chief seat and its memberships (all kept as history), then the group. */
export async function retireCalibrationGroup(ctx: SessionContext, groupId: string) {
  uuid.parse(groupId);
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    await lockKey(tx, `onehr-calibration-groups:${ctx.tenantId}`);
    const [g] = await tx.select().from(calibrationGroup).where(eq(calibrationGroup.id, groupId)).for('update');
    if (!g || g.retiredAt) throw Error('Calibration group not found or retired.');
    await refuseFrozenTx(tx, groupId);
    const seats = await tx.select().from(leaderSeat).where(and(eq(leaderSeat.calibrationGroupId, groupId), isNull(leaderSeat.endedAt), sql`(${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${today}::date)`)).for('update');
    for (const s of seats) await endSeatRowTx(tx, ctx, s, today, 'group_retired');
    const members = await tx.select().from(calibrationGroupMember).where(and(eq(calibrationGroupMember.groupId, groupId), isNull(calibrationGroupMember.endedAt), sql`(${calibrationGroupMember.validTo} is null or ${calibrationGroupMember.validTo}>${today}::date)`)).for('update');
    for (const m of members) await tx.update(calibrationGroupMember).set({ validTo: m.validFrom > today ? m.validFrom : today, endedBy: ctx.userId!, endedAt: new Date() }).where(eq(calibrationGroupMember.id, m.id));
    await tx.update(calibrationGroup).set({ retiredAt: new Date(), retiredBy: ctx.userId! }).where(eq(calibrationGroup.id, groupId));
    await leaderEvent(tx, ctx, groupId, 'performance.calibration-group.retired', { endedSeats: seats.length, endedMembers: members.length });
  }));
}

export async function listCalibrationGroupMembers(ctx: SessionContext, groupId: string, raw: unknown = {}) {
  uuid.parse(groupId);
  const p = z.object({ liveOnly: z.boolean().default(true) }).parse(raw);
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    const name = onehrLabel.fullName(calibrationGroupMember.employmentId);
    const rows = await tx.select({ m: calibrationGroupMember, name, code: onehrLabel.employeeCode(calibrationGroupMember.employmentId) }).from(calibrationGroupMember)
      .where(and(eq(calibrationGroupMember.groupId, groupId), p.liveOnly ? live(calibrationGroupMember.validFrom, calibrationGroupMember.validTo, today) : undefined))
      .orderBy(asc(name), asc(calibrationGroupMember.id));
    return rows.map(({ m, name: n, code }) => ({ id: m.id, employmentId: m.employmentId, name: n ?? null, employeeCode: code ?? null, segment: m.segment, source: m.source, validFrom: m.validFrom, validTo: m.validTo, endedAt: m.endedAt }));
  });
}

async function addMembersTx(tx: Tx, ctx: SessionContext, groupId: string, p: { employmentIds: string[]; segment: string | null; source: 'department' | 'person' | 'import'; validFrom: string }) {
  for (const employmentId of [...new Set(p.employmentIds)].sort()) {
    await tx.insert(calibrationGroupMember).values({ tenantId: ctx.tenantId, groupId, employmentId, segment: p.segment, source: p.source, validFrom: p.validFrom, createdBy: ctx.userId! });
  }
  await leaderEvent(tx, ctx, groupId, 'performance.calibration-group.members-added', { employmentIds: [...new Set(p.employmentIds)].sort(), segment: p.segment, source: p.source, validFrom: p.validFrom });
}

/**
 * Adds people to a group from `validFrom` (today by default). A person is in one group at a time.
 * `source` is the caller's to state, never the request's: a later people-link load ends what an import made, so a row
 * an administrator adds must not be able to pass for one.
 */
export async function addCalibrationGroupMembers(ctx: SessionContext, groupId: string, raw: unknown, source: 'person' | 'import' = 'person') {
  uuid.parse(groupId);
  const p = z.object({ employmentIds: z.array(uuid).min(1).max(5000), segment: z.string().trim().max(120).nullable().default(null), validFrom: isoDate.optional() }).parse(raw);
  const today = todayInKualaLumpur(), validFrom = p.validFrom ?? today;
  if (validFrom < today) throw Error('A membership cannot start before today.');
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    await lockKey(tx, `onehr-calibration-groups:${ctx.tenantId}`);
    await refuseFrozenTx(tx, groupId);
    const [chief] = await tx.select({ holder: leaderSeat.holderEmploymentId }).from(leaderSeat)
      .where(and(eq(leaderSeat.seatType, 'group_chief'), eq(leaderSeat.calibrationGroupId, groupId), live(leaderSeat.validFrom, leaderSeat.validTo, today)));
    if (chief && p.employmentIds.includes(chief.holder)) throw Error('The calibrator can\'t be in their own group.');
    await addMembersTx(tx, ctx, groupId, { employmentIds: p.employmentIds, segment: p.segment || null, source, validFrom });
  }));
}

export async function endCalibrationGroupMember(ctx: SessionContext, memberId: string, raw: unknown = {}) {
  uuid.parse(memberId);
  const p = z.object({ validTo: isoDate.optional() }).parse(raw);
  const today = todayInKualaLumpur(), validTo = p.validTo ?? today;
  if (validTo < today) throw Error('A membership cannot end before today.');
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    await lockKey(tx, `onehr-calibration-groups:${ctx.tenantId}`);
    const [m] = await tx.select().from(calibrationGroupMember).where(eq(calibrationGroupMember.id, memberId)).for('update');
    if (!m || m.endedAt) throw Error('Membership not found or already ended.');
    await refuseFrozenTx(tx, m.groupId);
    const to = validTo < m.validFrom ? m.validFrom : validTo;
    await tx.update(calibrationGroupMember).set({ validTo: to, endedBy: ctx.userId!, endedAt: new Date() }).where(eq(calibrationGroupMember.id, memberId));
    await leaderEvent(tx, ctx, m.groupId, 'performance.calibration-group.member-ended', { memberId, employmentId: m.employmentId, validTo: to });
  }));
}

// ── Calibration group units and rules ───────────────────────────────────────────────────────────────────

export async function requireSuper(tx: Tx, ctx: SessionContext) {
  if (!(await loadSeatAuthority(tx, ctx)).isSuper) throw Error('Only the super admin sets up calibration groups.');
  await requireHodWriter(tx);
}

/** Calibration work of this group, or of this unit's own calibration, in the cycles still running. */
async function calibrationWorkTx(tx: Tx, of: { groupId: string } | { companyId: string }): Promise<CalibrationWork[]> {
  const where = 'groupId' in of ? sql`s.calibration_group_id=${of.groupId}::uuid` : sql`s.tier='bu' and s.anchor_kind is distinct from 'bu_group' and s.company_id=${of.companyId}::uuid`;
  const rows = await tx.execute<{ cycle: string; locked: boolean; moved: boolean }>(sql`
    select c.name as cycle,
      bool_or(s.locked_at is not null or s.performance_locked_at is not null or s.potential_locked_at is not null
        or e.locked_at is not null or e.performance_locked_at is not null or e.potential_locked_at is not null) as locked,
      bool_or(e.performance is not null or e.potential is not null) as moved
    from ${onehrCalibration} s
    join ${reviewCycle} c on c.id=s.cycle_id and c.status in ('open','calibration')
    left join ${onehrCalibrationEntry} e on e.session_id=s.id
    where ${where} group by c.id, c.name order by c.name`);
  return rows.map((r) => ({ cycle: r.cycle, locked: !!r.locked, moved: !!r.moved }));
}

async function refuseFrozenTx(tx: Tx, groupId: string) {
  const why = groupFrozen(await calibrationWorkTx(tx, { groupId }));
  if (why) throw Error(groupFrozenMsg(why));
}

type GroupState = {
  group: typeof calibrationGroup.$inferSelect; chief: string | null;
  members: { id: string; employmentId: string; companyId: string | null; source: string; validFrom: string }[]; was: string;
};
async function groupStateTx(tx: Tx, group: typeof calibrationGroup.$inferSelect): Promise<GroupState> {
  const today = todayInKualaLumpur();
  const [seat] = await tx.select({ holder: leaderSeat.holderEmploymentId }).from(leaderSeat)
    .where(and(eq(leaderSeat.seatType, 'group_chief'), eq(leaderSeat.calibrationGroupId, group.id), live(leaderSeat.validFrom, leaderSeat.validTo, today)));
  const members = await tx.execute<{ id: string; employment_id: string; company_id: string | null; source: string; valid_from: string }>(sql`
    select m.id, m.employment_id, e.company_id, m.source, m.valid_from::text as valid_from
    from ${calibrationGroupMember} m left join app.onehr_employment e on e.id=m.employment_id and e.tenant_id=m.tenant_id
    where m.group_id=${group.id}::uuid and m.valid_from<=${today}::date and (m.valid_to is null or m.valid_to>${today}::date) order by m.employment_id`);
  const chief = seat?.holder ?? null;
  const was = createHash('sha256').update(JSON.stringify([group.name, group.mode, group.bgWeight, chief, members.map((m) => [m.employment_id, m.source])])).digest('hex').slice(0, 16);
  return { group, chief, was, members: members.map((m) => ({ id: m.id, employmentId: m.employment_id, companyId: m.company_id, source: m.source, validFrom: m.valid_from })) };
}

async function unitsTx(tx: Tx, states: readonly GroupState[]): Promise<Map<string, Unit>> {
  const rows = await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company);
  const holder = new Map(states.flatMap((s) => s.members.filter((m) => m.source === 'department' && m.companyId).map((m) => [m.companyId!, s.group] as const)));
  const out = new Map<string, Unit>();
  for (const c of rows.filter((r) => r.parent).sort((a, b) => a.name.localeCompare(b.name))) {
    const g = holder.get(c.id);
    out.set(c.id, { id: c.id, name: c.name, groupId: g?.id ?? null, groupName: g?.name ?? null, blocked: unitBlocked(await calibrationWorkTx(tx, { companyId: c.id })) });
  }
  return out;
}

const liveGroupStatesTx = async (tx: Tx) => {
  const groups = await tx.select().from(calibrationGroup).where(isNull(calibrationGroup.retiredAt)).orderBy(sql`lower(${calibrationGroup.name})`, asc(calibrationGroup.id));
  const states: GroupState[] = [];
  for (const g of groups) states.push(await groupStateTx(tx, g));
  return states;
};

/** The groups with their units, rules and why each is frozen; `canWrite` is the super admin's. */
export async function getCalibrationGroupBoard(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    const canWrite = (await loadSeatAuthority(tx, ctx)).isSuper;
    if (!canWrite) return { canWrite, units: [], groups: [] };
    const states = await liveGroupStatesTx(tx), units = await unitsTx(tx, states);
    const groups = [];
    for (const s of states) {
      groups.push({
        id: s.group.id, name: s.group.name, was: s.was, frozen: groupFrozen(await calibrationWorkTx(tx, { groupId: s.group.id })),
        share: s.group.mode === 'blend' ? 100 - s.group.bgWeight : 100,
        units: [...units.values()].filter((u) => u.groupId === s.group.id).map((u) => ({ id: u.id, name: u.name, people: s.members.filter((m) => m.companyId === u.id).length })),
      });
    }
    return { canWrite, units: [...units.values()], groups };
  });
}

/** One change to a group: the super admin's, serialised across groups, refused if the page it came from is stale. */
async function changeGroup<T>(ctx: SessionContext, groupId: string, was: string, body: (tx: Tx, state: GroupState, states: GroupState[]) => Promise<T>) {
  uuid.parse(groupId);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    await lockKey(tx, `onehr-calibration-groups:${ctx.tenantId}`);
    await tx.select({ id: calibrationGroup.id }).from(calibrationGroup).where(eq(calibrationGroup.id, groupId)).for('update');
    const states = await liveGroupStatesTx(tx), state = states.find((s) => s.group.id === groupId);
    if (!state) throw Error('Calibration group not found or retired.');
    if (state.was !== was) throw Error(GROUP_STALE_MSG);
    return body(tx, state, states);
  }));
}

export async function joinCalibrationGroupUnits(ctx: SessionContext, groupId: string, raw: unknown) {
  const p = z.object({ companyIds: z.array(uuid).max(200), was: z.string() }).parse(raw);
  const picked = [...new Set(p.companyIds)].sort(), today = todayInKualaLumpur();
  return changeGroup(ctx, groupId, p.was, async (tx, state, states) => {
    const refusal = joinRefusal(groupId, picked, await unitsTx(tx, states), groupFrozen(await calibrationWorkTx(tx, { groupId })));
    if (refusal) throw Error(refusal);
    const rows = await tx.execute<{ id: string }>(sql`select e.id from app.onehr_employment e where e.tenant_id=app.current_tenant_id()
      and e.company_id=any(${ids(picked)}) and (e.terminated_on is null or e.terminated_on>${today}::date)`);
    // Someone already in this group by hand stays as they are.
    const people = joiners(rows.map((r) => r.id), state.chief, new Set(states.flatMap((s) => s.members.map((m) => m.employmentId))));
    if (!people.length) throw Error('Nobody in these units can join: they are in a group already.');
    await addMembersTx(tx, ctx, groupId, { employmentIds: people, segment: null, source: 'department', validFrom: today });
    return people.length;
  });
}

export async function takeOutCalibrationGroupUnit(ctx: SessionContext, groupId: string, raw: unknown) {
  const p = z.object({ companyId: uuid, was: z.string() }).parse(raw);
  const today = todayInKualaLumpur();
  return changeGroup(ctx, groupId, p.was, async (tx, state, states) => {
    const refusal = takeOutRefusal(groupId, (await unitsTx(tx, states)).get(p.companyId), groupFrozen(await calibrationWorkTx(tx, { groupId })));
    if (refusal) throw Error(refusal);
    const leaving = state.members.filter((m) => m.source === 'department' && m.companyId === p.companyId);
    for (const m of leaving) await tx.update(calibrationGroupMember).set({ validTo: m.validFrom > today ? m.validFrom : today, endedBy: ctx.userId!, endedAt: new Date() }).where(eq(calibrationGroupMember.id, m.id));
    await leaderEvent(tx, ctx, groupId, 'performance.calibration-group.unit-taken-out', { companyId: p.companyId, employmentIds: leaving.map((m) => m.employmentId), validTo: today });
    return leaving.length;
  });
}

/** How the two calls combine. It changes the suggestion only, so a frozen group may still change it. */
export async function setCalibrationGroupRules(ctx: SessionContext, groupId: string, raw: unknown) {
  const p = z.object({ share: z.number(), was: z.string() }).parse(raw);
  return changeGroup(ctx, groupId, p.was, async (tx, state) => {
    const rules = groupRules(p.share);
    await tx.update(calibrationGroup).set(rules).where(eq(calibrationGroup.id, groupId));
    await tx.update(onehrCalibration).set(rules).where(and(eq(onehrCalibration.calibrationGroupId, groupId),
      sql`${onehrCalibration.cycleId} in (select c.id from ${reviewCycle} c where c.status in ('open','calibration'))`));
    await leaderEvent(tx, ctx, groupId, 'performance.calibration-group.rules-set', { from: { mode: state.group.mode, bgWeight: state.group.bgWeight }, to: rules });
  });
}

// ── Units calibrated together ───────────────────────────────────────────────────────────────────────────

const SCOPES_MADE = 'its calibration scope is already made for this cycle';

async function joinStateTx(tx: Tx, cycleId: string) {
  const today = todayInKualaLumpur();
  const rows = await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company);
  const seats = await tx.select({ companyId: leaderSeat.companyId }).from(leaderSeat)
    .where(and(eq(leaderSeat.seatType, 'bu_ceo'), live(leaderSeat.validFrom, leaderSeat.validTo, today)));
  const scopes = await tx.select({ companyId: onehrCalibration.companyId }).from(onehrCalibration)
    .where(and(eq(onehrCalibration.cycleId, cycleId), eq(onehrCalibration.tier, 'bu'), sql`${onehrCalibration.anchorKind} is distinct from 'bu_group'`));
  const grouped = new Set((await tx.select({ companyId: onehrBuGroup.companyId }).from(onehrBuGroup).where(isNull(onehrBuGroup.retiredAt))).map((g) => g.companyId));
  const joins = await tx.select().from(onehrUnitJoin).where(eq(onehrUnitJoin.cycleId, cycleId));
  const ceo = new Set(seats.map((x) => x.companyId)), made = new Set(scopes.map((x) => x.companyId));
  const units = new Map<string, JoinUnit>(rows.filter((r) => r.parent).sort((a, b) => a.name.localeCompare(b.name))
    .map((r) => [r.id, { id: r.id, name: r.name, businessGroupId: r.parent!, hasCeo: ceo.has(r.id), blocked: grouped.has(r.id) ? UNIT_HAS_GROUPS : made.has(r.id) ? SCOPES_MADE : null }]));
  return { units, joins, made, groupNames: new Map(rows.map((r) => [r.id, r.name])) };
}

/** Each running cycle's joined units and the units it could still join; the super admin's only. */
export async function getUnitJoinBoard(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await loadSeatAuthority(tx, ctx)).isSuper) return [];
    const cycles = await tx.select({ id: reviewCycle.id, name: reviewCycle.name }).from(reviewCycle)
      .where(inArray(reviewCycle.status, ['open', 'calibration'])).orderBy(asc(reviewCycle.name));
    const out = [];
    for (const c of cycles) {
      const { units, joins, made, groupNames } = await joinStateTx(tx, c.id);
      const leads = [...new Set(joins.map((j) => j.leadCompanyId))];
      out.push({
        id: c.id, name: c.name,
        units: [...units.values()].map((u) => ({ ...u, businessGroup: groupNames.get(u.businessGroupId) ?? '', joined: joins.some((j) => j.companyId === u.id) })),
        joins: leads.map((leadId) => {
          const mine = joins.filter((j) => j.leadCompanyId === leadId);
          return {
            leadId, made: made.has(leadId), lead: units.get(leadId)?.name ?? '',
            curve: units.get(mine[0]!.curveCompanyId)?.name ?? '',
            units: mine.map((j) => units.get(j.companyId)?.name ?? '').sort(),
          };
        }),
      });
    }
    return out;
  });
}

/** Under the scope generator's lock, so a join never lands halfway through making the scopes. */
async function changeJoins(ctx: SessionContext, cycleId: string, body: (tx: Tx) => Promise<void>) {
  uuid.parse(cycleId);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await requireSuper(tx, ctx);
    await calibrationAssignableCycleTx(tx, cycleId);
    await lockKey(tx, `onehr-calibration-generate:${cycleId}`);
    await body(tx);
  }));
}

export async function joinUnits(ctx: SessionContext, cycleId: string, raw: unknown) {
  const p = z.object({ companyIds: z.array(uuid).max(200), leadId: z.string(), curveId: z.string() }).parse(raw);
  const companyIds = [...new Set(p.companyIds)].sort();
  return changeJoins(ctx, cycleId, async (tx) => {
    const { units, joins } = await joinStateTx(tx, cycleId);
    const refusal = unitJoinRefusal({ ...p, companyIds }, units, new Set(joins.map((j) => j.companyId)));
    if (refusal) throw Error(refusal);
    for (const companyId of companyIds) {
      await tx.insert(onehrUnitJoin).values({ tenantId: ctx.tenantId, cycleId, businessGroupCompanyId: units.get(companyId)!.businessGroupId, companyId, leadCompanyId: p.leadId, curveCompanyId: p.curveId, createdBy: ctx.userId! });
    }
    await leaderEvent(tx, ctx, cycleId, 'performance.calibration-units.joined', { companyIds, leadId: p.leadId, curveId: p.curveId });
  });
}

export async function separateUnits(ctx: SessionContext, cycleId: string, leadId: string) {
  uuid.parse(leadId);
  return changeJoins(ctx, cycleId, async (tx) => {
    const { joins, made } = await joinStateTx(tx, cycleId);
    const mine = joins.filter((j) => j.leadCompanyId === leadId);
    if (!mine.length) throw Error("Those units aren't calibrated together.");
    // Their people share one scope once it is made, so there is nothing to split back.
    if (made.has(leadId)) throw Error(`Not separated: ${SCOPES_MADE}.`);
    await tx.delete(onehrUnitJoin).where(and(eq(onehrUnitJoin.cycleId, cycleId), eq(onehrUnitJoin.leadCompanyId, leadId)));
    await leaderEvent(tx, ctx, cycleId, 'performance.calibration-units.separated', { companyIds: mine.map((j) => j.companyId).sort(), leadId });
  });
}

// ── Scope generation (D-B2-5) ───────────────────────────────────────────────────────────────────────────

const GENERATED_TIERS = ['hod', 'bu', 'bg', 'group'] as const;
type GeneratedTier = (typeof GENERATED_TIERS)[number];
const anchorKindOf: Record<GeneratedTier, 'hod' | 'bu_ceo' | 'bg_ceo' | 'group_chief'> = { hod: 'hod', bu: 'bu_ceo', bg: 'bg_ceo', group: 'group_chief' };
export type GeneratedScopes = {
  created: { id: string; tier: GeneratedTier; anchorId: string; name: string; people: number }[];
  extended: { id: string; tier: GeneratedTier; anchorId: string; added: number }[];
  /** `employmentIds`: the people it leaves out of a review at this tier. */
  skipped: { tier: GeneratedTier; anchorId: string; reason: SkipReason; employmentIds: string[] }[];
};

/**
 * One anchored calibration scope per (tier, anchor) with people, created idempotently; a repeat run adds
 * only people newly in scope. Population comes from the leaders registry: HOD from live HOD assignments,
 * BU from the review's company, BG from the company's group node, Group from live group membership.
 * Reviewer grants are empty: the live seat decides who calibrates. Hand-built scopes are left as they are,
 * never anchored, and a person already placed at a tier stays where they are. An HOD who is a calibrator has no
 * department review, so none is made or extended; an HOD of people in another business group gets a scope of no one company,
 * unless theirs is locked: those people are then left out and named as skipped.
 */
export async function generateCalibrationScopes(ctx: SessionContext, cycleId: string, raw: unknown = {}): Promise<GeneratedScopes> {
  uuid.parse(cycleId);
  const p = z.object({ tiers: z.array(z.enum(GENERATED_TIERS)).min(1).default([...GENERATED_TIERS]) }).parse(raw);
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    await calibrationAssignableCycleTx(tx, cycleId);
    await lockKey(tx, `onehr-calibration-generate:${cycleId}`);
    const out: GeneratedScopes = { created: [], extended: [], skipped: [] };
    const reviews = await tx.select({ reviewId: onehrReview.reviewId, employmentId: onehrReview.employmentId, companyId: onehrReview.companyId }).from(onehrReview)
      .where(and(eq(onehrReview.cycleId, cycleId), sql`app.assessment_review_participates(${onehrReview.reviewId})`)).orderBy(asc(onehrReview.reviewId));
    if (!reviews.length) return out;
    // A business group node is a company with units under it (the parent of the units), its own staff included.
    // Decided from the company rows here, not a correlated subquery: drizzle strips the table prefix from columns
    // inside a single-table selection, so `company.id` inside `from company ch` would have meant `ch.id`.
    const companyRows = await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company);
    const nodes = new Set(companyRows.map((c) => c.parent).filter((id): id is string => !!id));
    const companies = companyRows.map((c) => ({ ...c, hasUnits: nodes.has(c.id) }));
    const companyOf = new Map(companies.map((c) => [c.id, c]));
    for (const tier of GENERATED_TIERS.filter((t) => p.tiers.includes(t))) {
      // anchor id → { companyId of the scope, name, reviews }
      type Scope = { companyId: string | null; name: string; buGroupId: string | null; reviewIds: string[]; employmentOf: Map<string, string> };
      const scopes = new Map<string, Scope>();
      type Hod = { hod: string; reviews: boolean; across: boolean; scope: string | null };
      const hodFacts = new Map<string, Hod>(tier === 'hod' ? [...await tx.execute<Hod>(sql`select * from app.onehr_department_review_hods(${cycleId}::uuid)`)].map((h) => [h.hod, h]) : []);
      const add = (anchorId: string, companyId: string | null, name: string, r: (typeof reviews)[number], buGroupId: string | null = null) => {
        const scope: Scope = scopes.get(anchorId) ?? { companyId, name, buGroupId, reviewIds: [], employmentOf: new Map<string, string>() };
        scope.reviewIds.push(r.reviewId); scope.employmentOf.set(r.reviewId, r.employmentId); scopes.set(anchorId, scope);
      };
      if (tier === 'hod') {
        const assignments = await tx.select({ subject: hodAssignment.subjectEmploymentId, hod: hodAssignment.hodEmploymentId }).from(hodAssignment)
          .where(and(inArray(hodAssignment.subjectEmploymentId, reviews.map((r) => r.employmentId)), live(hodAssignment.validFrom, hodAssignment.validTo, today)));
        const hodOf = new Map(assignments.map((a) => [a.subject, a.hod]));
        const hods = [...new Set(assignments.map((a) => a.hod))];
        const heads = hods.length ? await tx.execute<{ id: string; node: string | null; name: string | null; code: string | null }>(sql`
          select e.id, app.onehr_business_group_node(e.company_id) as node,
           (select l.full_name from app.onehr_person_labels(array[e.id]) l) as name, (select l.employee_code from app.onehr_person_labels(array[e.id]) l) as code
          from app.onehr_employment e where e.id = any(${ids(hods)}) and e.tenant_id=app.current_tenant_id()`) : [];
        const headOf = new Map(heads.map((h) => [h.id, h]));
        for (const r of reviews) { const h = hodOf.get(r.employmentId), head = h ? headOf.get(h) : undefined; if (h && head) add(h, hodFacts.get(h)?.across ? null : head.node, head.name ?? head.code ?? h, r); }
      } else if (tier === 'bu') {
        // Units calibrated together share the lead unit's scope, named for all of them.
        const joins = await tx.select().from(onehrUnitJoin).where(eq(onehrUnitJoin.cycleId, cycleId));
        // People a calibration group of their unit holds go to that group's scope instead.
        const grouped = await tx.select({ groupId: onehrBuGroup.id, name: onehrBuGroup.name, companyId: onehrBuGroup.companyId, employmentId: onehrBuGroupMember.employmentId }).from(onehrBuGroupMember)
          .innerJoin(onehrBuGroup, and(eq(onehrBuGroup.id, onehrBuGroupMember.groupId), isNull(onehrBuGroup.retiredAt))).where(isNull(onehrBuGroupMember.endedAt));
        const buGroupOf = new Map(grouped.map((g) => [g.employmentId, g]));
        const nameOf = (id: string) => companyOf.get(id)?.name ?? id;
        for (const r of reviews) {
          const group = buGroupOf.get(r.employmentId);
          if (group && group.companyId === r.companyId) { add(group.groupId, r.companyId, group.name, r, group.groupId); continue; }
          const join = joins.find((j) => j.companyId === r.companyId), lead = join?.leadCompanyId ?? r.companyId;
          const name = join ? `${joins.filter((j) => j.leadCompanyId === lead).map((j) => nameOf(j.companyId)).sort().join(' + ')} (PAT: ${nameOf(join.curveCompanyId)})` : nameOf(lead);
          add(lead, lead, name, r);
        }
      } else if (tier === 'bg') {
        for (const r of reviews) {
          const c = companyOf.get(r.companyId), node = c ? c.parent ?? c.id : null, nodeRow = node ? companyOf.get(node) : undefined;
          if (node && nodeRow?.hasUnits) add(node, node, nodeRow.name, r);
        }
      } else {
        const members = await tx.select({ groupId: calibrationGroupMember.groupId, employmentId: calibrationGroupMember.employmentId, name: calibrationGroup.name }).from(calibrationGroupMember)
          .innerJoin(calibrationGroup, and(eq(calibrationGroup.id, calibrationGroupMember.groupId), isNull(calibrationGroup.retiredAt)))
          .where(and(inArray(calibrationGroupMember.employmentId, reviews.map((r) => r.employmentId)), live(calibrationGroupMember.validFrom, calibrationGroupMember.validTo, today)));
        const groupOf = new Map(members.map((m) => [m.employmentId, m]));
        for (const r of reviews) { const m = groupOf.get(r.employmentId); if (m) add(m.groupId, null, m.name, r); }
      }
      const rulesOfGroup = new Map(tier === 'group' ? (await tx.select({ id: calibrationGroup.id, mode: calibrationGroup.mode, bgWeight: calibrationGroup.bgWeight }).from(calibrationGroup))
        .map((g) => [g.id, { mode: g.mode as 'after' | 'replace' | 'blend', bgWeight: g.bgWeight }]) : []);
      const placed = new Set((await placedTx(tx, cycleId, tier)).map((e) => e.review_id));
      for (const [anchorId, scope] of [...scopes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const kind = scope.buGroupId ? 'bu_group' as const : anchorKindOf[tier], facts = hodFacts.get(anchorId);
        let fresh = scope.reviewIds.filter((id) => !placed.has(id));
        const skip = (reason: SkipReason, reviewIds = fresh) => out.skipped.push({ tier, anchorId, reason, employmentIds: reviewIds.map((id) => scope.employmentOf.get(id)!).sort() });
        if (facts && !facts.reviews) { skip('no_department_review'); continue; }
        const inScope = await flag(tx, scope.companyId ? sql`app.onehr_admin(${scope.companyId}::uuid)` : sql`app.onehr_admin(null)`);
        if (!inScope) { skip('outside_your_companies'); continue; }
        const [existing] = await tx.select({ id: onehrCalibration.id, companyId: onehrCalibration.companyId }).from(onehrCalibration)
          .where(and(eq(onehrCalibration.cycleId, cycleId), eq(onehrCalibration.anchorKind, kind),
            sql`coalesce(${onehrCalibration.anchorEmploymentId},${onehrCalibration.calibrationGroupId},${onehrCalibration.buGroupId},${onehrCalibration.companyId})=${anchorId}::uuid`));
        if (!fresh.length) { if (!existing) skip('already_placed'); continue; }
        if (!existing && facts?.scope) { skip('outside_your_companies'); continue; }
        if (existing && facts?.across) {
          const left = await widenDepartmentReviewTx(tx, ctx, existing.id, fresh);
          if (left.size) skip('locked_department_review', [...left]);
          fresh = fresh.filter((id) => !left.has(id));
          if (!fresh.length) continue;
        }
        let sessionId = existing?.id;
        if (!sessionId) {
          const [created] = await tx.insert(onehrCalibration).values({
            tenantId: ctx.tenantId, cycleId, companyId: scope.companyId, name: scope.name.slice(0, 300), tier, reviewerUserIds: [], pbtAchievement: null, ...(tier === 'group' ? rulesOfGroup.get(anchorId)! : { mode: 'after' as const, bgWeight: 50 }),
            anchorKind: kind, anchorEmploymentId: tier === 'hod' ? anchorId : null, calibrationGroupId: tier === 'group' ? anchorId : null, buGroupId: scope.buGroupId,
          }).returning({ id: onehrCalibration.id });
          sessionId = created.id;
        }
        for (const reviewId of fresh) await tx.insert(onehrCalibrationEntry).values({ tenantId: ctx.tenantId, sessionId, reviewId, employmentId: scope.employmentOf.get(reviewId)! });
        for (const id of fresh) placed.add(id);
        await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: sessionId, eventType: existing ? 'onehr.calibration-extended' : 'onehr.calibration-assigned', actor: actorOf(ctx), payload: { tier, count: fresh.length, anchorKind: kind, generated: true } });
        if (existing) out.extended.push({ id: sessionId, tier, anchorId, added: fresh.length });
        else out.created.push({ id: sessionId, tier, anchorId, name: scope.name.slice(0, 300), people: fresh.length });
      }
    }
    return out;
  }));
}

/** One view a reason, in the listed order: how many people, and the names of those the caller administers for OneHR. */
export async function explainLeftOut(ctx: SessionContext, left: readonly { reason: LeftOutReason; employmentIds: readonly string[] }[]): Promise<LeftOutView[]> {
  if (!left.length) return [];
  return withPerformanceTenant(ctx, async (tx) => {
    const views: LeftOutView[] = [];
    for (const reason of LEFT_OUT_REASONS) {
      const of = left.filter((l) => l.reason === reason), people = [...new Set(of.flatMap((l) => l.employmentIds))];
      if (!of.length) continue;
      const names = people.length ? [...await tx.execute<LeftOutView['names'][number]>(sql`select l.full_name as name, l.employee_code as "employeeCode" from app.onehr_person_labels(${ids(people)}) l order by l.full_name, l.employment_id`)] : [];
      views.push({ reason, leaders: of.length, count: people.length, names });
    }
    return views;
  });
}

// ── Leader import ───────────────────────────────────────────────────────────────────────────────────────

const importApplySchema = z.object({ apply: z.boolean().default(false), fingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional(), acknowledged: z.boolean().default(false), overrideReason: z.string().trim().max(500).optional() });

async function importPlanTx(tx: Tx, ctx: SessionContext, raw: LeaderImportInput) {
  const today = todayInKualaLumpur();
  const employments = await tx.select({ id: onehrEmployment.id, code: onehrEmployment.employeeCode }).from(onehrEmployment)
    .where(sql`${onehrEmployment.employeeCode} is not null and (${onehrEmployment.terminatedOn} is null or ${onehrEmployment.terminatedOn}>${today}::date)`);
  const companies = await tx.select({ id: company.id, label: company.companyLabel, legal: company.legalName }).from(company);
  const groups = await tx.select({ id: calibrationGroup.id, name: calibrationGroup.name }).from(calibrationGroup).where(isNull(calibrationGroup.retiredAt));
  const index = <T>(rows: readonly T[], keys: (r: T) => (string | null)[], id: (r: T) => string) => {
    const m = new Map<string, string[]>();
    for (const r of rows) for (const k of new Set(keys(r).filter((x): x is string => !!x).map((x) => x.trim().toLowerCase()))) m.set(k, [...(m.get(k) ?? []), id(r)]);
    return m;
  };
  const plan: LeaderImportPlan = mapLeaderImport(raw, {
    employmentsByCode: index(employments, (e) => [e.code], (e) => e.id),
    companiesByKey: index(companies, (c) => [c.label, c.legal], (c) => c.id),
    groupsByName: index(groups, (g) => [g.name], (g) => g.id),
  });
  const hod = [];
  for (const change of plan.hod) hod.push(await hodPlanTx(tx, ctx, { subjectEmploymentIds: change.subjectEmploymentIds, departmentIds: [], hodEmploymentId: change.hodEmploymentId, only: 'all', validFrom: today }, 'import'));
  const fingerprint = createHash('sha256').update(JSON.stringify({
    hod: hod.map((h) => h.fingerprint),
    seats: plan.seats.map((s) => [s.line, s.seatType, s.companyId, s.calibrationGroupId, s.holderEmploymentId, s.validFrom]),
    errors: plan.errors.map((e) => [e.kind, e.line]),
  })).digest('hex');
  return { plan, hod, fingerprint };
}

/**
 * Leader import from already-parsed rows (person employee ID → HOD employee ID; seat rows). Blank leaves a
 * value as it is, NONE removes it. Rows resolve to existing employments, companies and groups only. A
 * preview (`apply: false`) returns the resolved plan, each HOD change's blockers and warnings, line errors
 * and a fingerprint; apply requires that fingerprint, no line errors, acknowledged warnings and an override
 * reason for blockers, then writes through the same writers as the screen with source 'import'. HOD rows
 * start today (the cutover). A seat row may carry its original start date only when its seat has no row on
 * or after that date; otherwise it starts today.
 */
export async function importLeaders(ctx: SessionContext, raw: LeaderImportInput, rawOptions: unknown = {}) {
  const o = importApplySchema.parse(rawOptions);
  return withPerformanceTenant(ctx, (tx) => guarded(async () => {
    if ((raw.hodRows?.length ?? 0) > 0) await requireHodWriter(tx);
    await lockKey(tx, `onehr-hod:${ctx.tenantId}`);
    const { plan, hod, fingerprint } = await importPlanTx(tx, ctx, raw);
    const blockers = hod.flatMap((h) => h.blockers), warnings = hod.flatMap((h) => h.warnings);
    if (!o.apply) return { applied: false as const, plan, hod: await Promise.all(hod.map(async (h) => ({ ...h, rows: await previewRowsTx(tx, h.rows) }))), errors: plan.errors, fingerprint };
    if (plan.errors.length) throw Error('Fix the rows with errors before applying the import.');
    if (o.fingerprint !== fingerprint) throw Error('This import was previewed against different data. Preview it again.');
    if (warnings.length && !o.acknowledged) throw Error('Confirm that you have read the warnings before applying this import.');
    const overrideReason = await admitOverride(tx, blockers.length > 0, o.overrideReason);
    const result = { applied: true as const, hod: { changed: 0, retired: 0, added: 0, keptInPlace: 0, leftOut: [] as HodLeftOut[] }, seats: { appointed: 0, ended: 0, unchanged: 0 } };
    for (const h of hod) {
      const r = await applyHodPlanTx(tx, ctx, h, { sourceRef: 'import', overrideReason: h.blockers.length ? overrideReason : null });
      result.hod.changed += r.changed; result.hod.retired += r.retired; result.hod.added += r.added; result.hod.keptInPlace += r.keptInPlace; result.hod.leftOut.push(...r.leftOut);
    }
    const today = todayInKualaLumpur();
    for (const s of plan.seats) {
      if (s.holderEmploymentId === null) {
        if (!(await flag(tx, sql`app.onehr_leader_seat_writer(${s.seatType}::text,${s.companyId}::uuid)`))) throw Error(`Seat row ${s.line}: you cannot change this seat.`);
        const current = await tx.select().from(leaderSeat).where(and(eq(leaderSeat.seatType, s.seatType), s.companyId ? eq(leaderSeat.companyId, s.companyId) : eq(leaderSeat.calibrationGroupId, s.calibrationGroupId!), isNull(leaderSeat.endedAt), sql`(${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${today}::date)`)).for('update');
        if (!current.length) { result.seats.unchanged++; continue; }
        requireSeatTick(await loadSeatAuthority(tx, ctx), s.seatType, 'unseat', s.companyId);
        for (const row of current) await endSeatRowTx(tx, ctx, row, today, 'import');
        result.seats.ended++;
        continue;
      }
      let validFrom = today;
      if (s.validFrom && s.validFrom < today) {
        const [later] = await tx.select({ id: leaderSeat.id }).from(leaderSeat).where(and(eq(leaderSeat.seatType, s.seatType), s.companyId ? eq(leaderSeat.companyId, s.companyId) : eq(leaderSeat.calibrationGroupId, s.calibrationGroupId!), sql`(${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${s.validFrom}::date)`)).limit(1);
        if (!later) validFrom = s.validFrom;
      } else if (s.validFrom) validFrom = s.validFrom;
      const r = await appointLeaderSeatTx(tx, ctx, { seatType: s.seatType, companyId: s.companyId, calibrationGroupId: s.calibrationGroupId, holderEmploymentId: s.holderEmploymentId, validFrom, moveFromOtherUnits: false }, 'import', 'import');
      if (r.unchanged) result.seats.unchanged++; else result.seats.appointed++;
    }
    return result;
  }));
}
