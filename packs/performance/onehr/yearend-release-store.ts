// Year-End slice 5c-2(c): the Postgres store of the release board and the two release writes (`ReleaseViewStore`, `ReleaseStore` with `PinStore`,
// and the three reads `releaseEmailWho` makes). Contracts: the interfaces' own comments. Every read is batched; no query per person: the reads the
// services make one person at a time (pin, anyPin, orgNow, recordExists) are answered from maps loaded once per store (= per transaction) and kept
// right after the store's own writes. That is safe because every writer of pins and releases holds `lockYearendReleaseWrites`.
// Tables: migration 12010. Every statement names the tenant; RLS is the wall behind it.
// The caller owns the transaction: nothing here commits.
import { and, asc, eq, inArray, isNotNull, isNull, ne, notExists, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { BoardSeatHolder, ReleaseViewStore, Stamp, ViewCycle, ViewUser } from './yearend-release-board-service';
import { asStoredGrade, type ReleaseStore, type RelUser } from './yearend-result-release-service';
import type { PinKind, PinRow } from './yearend-result-pin-service';
import type { EmailStore, EmailUser, SeatHolder } from './yearend-release-email-service';
import { inPopulation, populationFacts, UROLE_SERVICE_KEY, type PopulationFacts } from './yearend-tbox-round2-read-service';
import type { JoinRow, R2Row } from './yearend-tbox-round2-model';
import type { CycleRec } from './yearend-viewed-cycle';
import { withConfirmed } from './yearend-confirmed';
import { requireYearendSuper } from './yearend-super-gate';

export interface YearendStoreOptions {
  /** The clock for stored stamps and "today": UTC 'YYYY-MM-DD HH:MM:SS'. Absent = the database's statement time. */
  now?: () => string;
  /** Replaces the participant rule in `releasePopulation` (the oracle replay stubs it, as OneHR's oracle does). Never set in the app. */
  population?: (user: Record<string, unknown>, facts: PopulationFacts) => boolean;
}

export type YearendReleaseStore = ReleaseViewStore & ReleaseStore & Pick<EmailStore, 'activeNonAdminIds' | 'usersByIds'> & {
  /** True once this request wrote a result pin of the cycle: a cached read then takes its pins from `pin`. */
  wrotePins(cycleId: number): boolean;
  /** How many times this request has inserted or deleted talent releases of the cycle: a release gate read before then is stale. */
  talentReleaseWrites(cycleId: number): number;
  buceoSeatHolders(): Promise<(BoardSeatHolder & SeatHolder)[]>;
  allCycles(): Promise<(CycleRec & { name: string; half: number | null })[]>;
  setting(key: string): Promise<string | null>;
  calibJoinRows(): Promise<JoinRow[]>;
  cycleNoPotential(cycleId: number): Promise<boolean>;
};

/** One writer of releases and pins per tenant at a time. Under READ COMMITTED a revoke and a release that overlap would each decide on rows the
 *  other is changing, leaving an employee release with no leader release and no pin. EVERY writer of the `onehr_ye_*_release` tables and of
 *  `onehr_ye_result_pin` (the two release POSTs, and any later band writer that re-pins) MUST call this first, before it reads. Held to the end of
 *  the transaction; taking it again in the same transaction is free. */
export async function lockYearendReleaseWrites(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${tenantId}:ye-release`}, 0))`);
}

/** The id columns are int4. An id outside them names no row (OneHR, on SQLite, finds none either); sent to Postgres it would be an error. */
const isId = (v: number): boolean => Number.isInteger(v) && v >= -2147483648 && v <= 2147483647;

const byName = sql`${y.onehrYePerson.fullName} COLLATE "C"`;

/** The account of the person acting, read from the database session. */
const account = sql`app.current_user_id()`;
/** Who released: the person id, or null where the account has no HR record (the service hands 0), and the account either way. */
const releaser = (by: number) => ({ releasedBy: by || null, releasedByUser: account });

export function createYearendReleaseStore(tx: Tx, tenantId: string, opts: YearendStoreOptions = {}): YearendReleaseStore {
  const P = y.onehrYePerson, C = y.onehrYeCycle, Rep = y.onehrYeReportRelease, Res = y.onehrYeResultRelease, Tal = y.onehrYeTalentRelease;
  const Lead = y.onehrYeLeaderRelease, Pin = y.onehrYeResultPin, Rec = y.onehrYeRatingRecord, Asg = y.onehrYeAssignment;
  /** A stamp column given explicitly only when the clock is injected; otherwise the column's DEFAULT writes it. */
  const at = <K extends string>(column: K): Partial<Record<K, string>> => (opts.now ? { [column]: opts.now() } as Record<K, string> : {});
  const stamps = (rows: { subject_id: number; released_at: string }[]): Stamp[] => rows;
  const cycleCols = { id: C.id, name: C.name, is_active: C.isActive };
  const oneCycle = async (where: ReturnType<typeof eq>): Promise<ViewCycle | null> =>
    (await tx.select(cycleCols).from(C).where(and(eq(C.tenantId, tenantId), where)).orderBy(asc(C.id)).limit(1))[0] ?? null;
  const pinAt = (cycleId: number, sid: number) => and(eq(Pin.tenantId, tenantId), eq(Pin.cycleId, cycleId), eq(Pin.subjectId, sid));
  const recordAt = (cycleId: number, sid: number) => and(eq(Rec.tenantId, tenantId), eq(Rec.cycleId, cycleId), eq(Rec.subjectId, sid));
  /** `talent_releases` or `result_releases AND kind=?`, for these people. */
  const employeeTable = (kind: string, cycleId: number, ids: readonly number[]) => kind === 'talent'
    ? { table: Tal, where: and(eq(Tal.tenantId, tenantId), eq(Tal.cycleId, cycleId), inArray(Tal.subjectId, [...ids])) }
    : { table: Res, where: and(eq(Res.tenantId, tenantId), eq(Res.kind, kind), eq(Res.cycleId, cycleId), inArray(Res.subjectId, [...ids])) };

  const personColumns = {
    id: P.id, role: P.role, full_name: P.fullName, employee_id: P.employeeId, email: P.email, business_group: P.businessGroup, company: P.company,
    department: P.department, job_grade: P.jobGrade, manager_id: P.managerId, hod_id: P.hodId, left_at: P.leftAt, is_demo: P.isDemo,
    years_of_service: P.yearsOfService, user_role_id: P.userRoleId, bgceo_bg: P.bgceoBg,
  };

  /** The rows `populationFacts` reads. */
  async function facts(): Promise<PopulationFacts> {
    const E = y.onehrYeCycleExclusion, O = y.onehrYeOfflineResult, CP = y.onehrYeCycleParticipant, R = y.onehrYeUserRole, M = y.onehrYeUserRoleModule, S = y.onehrYeAppSetting;
    const cycles = await tx.select({ id: C.id, is_active: C.isActive, min_job_grade: C.minJobGrade }).from(C).where(eq(C.tenantId, tenantId));
    const cycle_exclusions = await tx.select({ cycle_id: E.cycleId, business_group: E.businessGroup, company: E.company, department: E.department }).from(E).where(eq(E.tenantId, tenantId));
    const offline_results = await tx.select({ cycle_id: O.cycleId, subject_id: O.subjectId, scope: O.scope, status: O.status }).from(O).where(eq(O.tenantId, tenantId));
    const cycle_participants = await tx.select({ cycle_id: CP.cycleId, subject_id: CP.subjectId, mode: CP.mode }).from(CP).where(eq(CP.tenantId, tenantId));
    const user_roles = await tx.select({ id: R.id, builtin: R.builtin }).from(R).where(eq(R.tenantId, tenantId));
    const user_role_modules = await tx.select({ role_id: M.roleId, module: M.module }).from(M).where(eq(M.tenantId, tenantId));
    const app_settings = await tx.select({ key: S.key, value: S.value }).from(S).where(and(eq(S.tenantId, tenantId), eq(S.key, UROLE_SERVICE_KEY)));
    const now = opts.now ? Date.parse(`${opts.now().replace(' ', 'T')}Z`) : Date.now();
    return populationFacts({ cycles, cycle_exclusions, offline_results, cycle_participants, user_roles, user_role_modules, app_settings }, now);
  }

  // ---- per-transaction maps (see the header)
  const pinColumns = {
    subjectId: Pin.subjectId, kind: Pin.kind, band: Pin.band, stage: Pin.stage, detail: Pin.detail, business_group: Pin.businessGroup,
    company: Pin.company, hod_id: Pin.hodId, group_id: Pin.groupId,
  };
  const pinMaps = new Map<number, Map<number, Map<string, PinRow>>>();
  /** The cycles whose pins this request has written: a read taken before may be stale. */
  const written = new Set<number>();
  const talentWrites = new Map<number, number>();
  const wroteTalent = (cycleId: number) => talentWrites.set(cycleId, (talentWrites.get(cycleId) ?? 0) + 1);
  /** Row security gives anyone but the super admin (or the calculation) no pins and no rating records, which would read as "never released".
   *  Asked once per store, before the first statement on either table, the Talent Box rounds, and any insert or delete of a release row;
   *  reading the release rows and people is open to whoever may see them. */
  let gated: Promise<void> | undefined;
  const gate = (): Promise<void> => (gated ??= requireYearendSuper(tx, tenantId, 'the release pins, rating records and release writes'));
  /** The cycle's pins by person and kind, loaded under the release lock. */
  async function pinsOf(cycleId: number): Promise<Map<number, Map<string, PinRow>>> {
    await gate();
    let map = pinMaps.get(cycleId);
    if (!map) {
      await lockYearendReleaseWrites(tx, tenantId);
      map = new Map();
      for (const { subjectId, kind, ...row } of await tx.select(pinColumns).from(Pin).where(and(eq(Pin.tenantId, tenantId), eq(Pin.cycleId, cycleId)))) {
        map.set(subjectId, (map.get(subjectId) ?? new Map()).set(kind, row));
      }
      pinMaps.set(cycleId, map);
    }
    return map;
  }
  /** Change a loaded pin; nothing to do while the cycle is not loaded. */
  const patchPin = (cycleId: number, sid: number, kind: string, change: Partial<PinRow>): void => {
    const row = pinMaps.get(cycleId)?.get(sid)?.get(kind);
    if (row) Object.assign(row, change);
  };
  type Placed = Pick<PinRow, 'business_group' | 'company' | 'hod_id'>;
  let org: { people: Map<number, Placed>; groups: Map<number, number> } | undefined;
  async function orgRows(): Promise<NonNullable<typeof org>> {
    if (!org) {
      const M = y.onehrYePmGroupMember;
      const people = await tx.select({ id: P.id, business_group: P.businessGroup, company: P.company, hod_id: P.hodId }).from(P).where(eq(P.tenantId, tenantId));
      const groups = await tx.select({ sid: M.subjectId, gid: M.groupId }).from(M).where(eq(M.tenantId, tenantId)).orderBy(asc(M.groupId)); // the highest wins
      org = { people: new Map(people.map(({ id, ...u }) => [id, u])), groups: new Map(groups.map((g) => [g.sid, g.gid])) };
    }
    return org;
  }
  /** Who has a rating record, per cycle. `missed` are those already told "none": the caller then has the record built, so a second ask reads again. */
  const records = new Map<number, { have: Set<number>; missed: Set<number> }>();

  return {
    // ---- the board's reads
    async resultReleases(cycleId, kind) {
      return stamps(await tx.select({ subject_id: Res.subjectId, released_at: Res.releasedAt }).from(Res).where(and(eq(Res.tenantId, tenantId), eq(Res.cycleId, cycleId), eq(Res.kind, kind))));
    },
    async talentReleases(cycleId) {
      return stamps(await tx.select({ subject_id: Tal.subjectId, released_at: Tal.releasedAt }).from(Tal).where(and(eq(Tal.tenantId, tenantId), eq(Tal.cycleId, cycleId))));
    },
    async reportReleases(cycleId) {
      return stamps(await tx.select({ subject_id: Rep.subjectId, released_at: Rep.releasedAt }).from(Rep).where(and(eq(Rep.tenantId, tenantId), eq(Rep.cycleId, cycleId))));
    },
    async leaderReleases(cycleId, kind) {
      return stamps(await tx.select({ subject_id: Lead.subjectId, released_at: Lead.releasedAt }).from(Lead).where(and(eq(Lead.tenantId, tenantId), eq(Lead.cycleId, cycleId), eq(Lead.kind, kind))));
    },
    async submittedRatingCounts(cycleId) {
      return tx.select({ subject_id: Asg.subjectId, n: sql<number>`count(*)::int` }).from(Asg)
        .where(and(eq(Asg.tenantId, tenantId), eq(Asg.cycleId, cycleId), eq(Asg.status, 'submitted'), eq(Asg.archived, 0))).groupBy(Asg.subjectId);
    },
    async userNames(ids) {
      return ids.length ? tx.select({ id: P.id, full_name: P.fullName }).from(P).where(and(eq(P.tenantId, tenantId), inArray(P.id, ids))) : [];
    },
    async buceoSeatHolders() {
      const S = y.onehrYeBuceoSeat;
      return tx.select({ business_group: S.businessGroup, company: S.company, id: P.id, full_name: P.fullName, left_at: P.leftAt }).from(S)
        .innerJoin(P, and(eq(P.tenantId, S.tenantId), eq(P.id, S.userId))).where(eq(S.tenantId, tenantId)).orderBy(asc(S.seq));
    },
    async periodsNewestFirst() {
      return tx.select(cycleCols).from(C).where(eq(C.tenantId, tenantId)).orderBy(sql`${C.year} DESC NULLS LAST`, sql`${C.half} DESC NULLS LAST`, asc(C.id));
    },
    cycleById: async (id) => (isId(id) ? oneCycle(eq(C.id, id)) : null),
    cycleByName: (name) => oneCycle(eq(C.name, name)),
    activePeriod: () => oneCycle(eq(C.isActive, 1)),
    async releasePopulation(cycleId, withChairLocked): Promise<ViewUser[]> {
      const f = await facts();
      const rule = opts.population ?? ((u: Record<string, unknown>, ff: PopulationFacts) => inPopulation(u, ff, { bgceoBox: false }) && u.is_demo === 0);
      const locked = new Set<number>(withChairLocked
        ? (await tx.select({ id: y.onehrYeChairLock.subjectId }).from(y.onehrYeChairLock)
          .where(and(eq(y.onehrYeChairLock.tenantId, tenantId), eq(y.onehrYeChairLock.cycleId, cycleId)))).map((r) => r.id)
        : []);
      const chairSeen = new Set<number>(locked.size
        ? (await tx.select({ id: P.id }).from(P).where(and(eq(P.tenantId, tenantId), inArray(P.id, [...locked]), ne(P.role, 'admin'), isNull(P.leftAt), eq(P.isDemo, 0)))).map((r) => r.id)
        : []);
      const people = await withConfirmed(tx, await tx.select(personColumns).from(P).where(eq(P.tenantId, tenantId)).orderBy(byName, asc(P.id)));
      return people.map((u) => ({ ...u, job_grade: asStoredGrade(u.job_grade) })).filter((u) => chairSeen.has(u.id) || rule(u, f))
        .map((u) => ({
          id: u.id, job_grade: u.job_grade, manager_id: u.manager_id, hod_id: u.hod_id, business_group: u.business_group, company: u.company,
          department: u.department, full_name: u.full_name, employee_id: u.employee_id, email: u.email,
        }));
    },

    // ---- the release writes (PinStore)
    async pin(cycleId, sid, kind): Promise<PinRow | null> {
      const row = (await pinsOf(cycleId)).get(sid)?.get(kind);
      return row ? { ...row } : null;
    },
    async anyPin(cycleId, sid) { return !!(await pinsOf(cycleId)).get(sid)?.size; },
    wrotePins: (cycleId: number) => written.has(cycleId),
    talentReleaseWrites: (cycleId: number) => talentWrites.get(cycleId) ?? 0,
    async insertPin(cycleId, sid, kind, band, stage, placed, detail) {
      await gate();
      written.add(cycleId);
      const values = { band, stage, detail, business_group: placed.business_group, company: placed.company, hod_id: placed.hod_id, group_id: placed.group_id };
      await tx.insert(Pin).values({
        tenantId, cycleId, subjectId: sid, kind, band, stage, businessGroup: placed.business_group, company: placed.company, hodId: placed.hod_id, groupId: placed.group_id, detail, ...at('pinnedAt'),
      }).onConflictDoNothing();
      const map = pinMaps.get(cycleId);
      if (map && !map.get(sid)?.has(kind)) map.set(sid, (map.get(sid) ?? new Map()).set(kind, values));
    },
    async updatePin(cycleId, sid, kind, band, stage, detail) {
      await gate();
      written.add(cycleId);
      await tx.update(Pin).set({ band, stage, detail }).where(and(pinAt(cycleId, sid), eq(Pin.kind, kind)));
      patchPin(cycleId, sid, kind, { band, stage, detail });
    },
    async updateTalentPin(cycleId, sid, band, detail) {
      await gate();
      written.add(cycleId);
      await tx.update(Pin).set({ band, detail }).where(and(pinAt(cycleId, sid), eq(Pin.kind, 'talent')));
      patchPin(cycleId, sid, 'talent', { band, detail });
    },
    async orgNow(sid) {
      const { people, groups } = await orgRows();
      const u = people.get(sid);
      return { business_group: u?.business_group ?? null, company: u?.company ?? null, hod_id: u?.hod_id ?? null, group_id: groups.get(sid) ?? null };
    },
    // Each of these two runs in its own savepoint: the pin service swallows their failure as OneHR does, and Postgres would otherwise
    // abort the whole request. A statement that succeeded before a failed one stays, as on SQLite.
    async recordExists(cycleId, sid) {
      await gate();
      let known = records.get(cycleId);
      if (!known) {
        const rows = await tx.transaction(async (sp) => sp.select({ id: Rec.subjectId }).from(Rec).where(and(eq(Rec.tenantId, tenantId), eq(Rec.cycleId, cycleId))));
        records.set(cycleId, known = { have: new Set(rows.map((r) => r.id)), missed: new Set() });
      }
      if (known.have.has(sid)) return true;
      if (!known.missed.has(sid)) { known.missed.add(sid); return false; }
      const found = await tx.transaction(async (sp) => (await sp.select({ id: Rec.subjectId }).from(Rec).where(recordAt(cycleId, sid)).limit(1)).length > 0);
      if (found) known.have.add(sid);
      return found;
    },
    async freezeRecord(cycleId, sid) {
      await gate();
      const stamp = opts.now ? opts.now() : sql`to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`;
      await tx.transaction(async (sp) => { await sp.update(Rec).set({ orgFrozenAt: stamp }).where(and(recordAt(cycleId, sid), isNull(Rec.orgFrozenAt))); });
    },
    async deleteUnreleasedPins(cycleId, kind: PinKind, ids) {
      if (!ids.length) return;
      await gate();
      written.add(cycleId);
      const leader = tx.select({ one: sql`1` }).from(Lead).where(and(eq(Lead.tenantId, Pin.tenantId), eq(Lead.cycleId, Pin.cycleId), eq(Lead.subjectId, Pin.subjectId), eq(Lead.kind, Pin.kind)));
      const employee = kind === 'talent'
        ? tx.select({ one: sql`1` }).from(Tal).where(and(eq(Tal.tenantId, Pin.tenantId), eq(Tal.cycleId, Pin.cycleId), eq(Tal.subjectId, Pin.subjectId)))
        : tx.select({ one: sql`1` }).from(Res).where(and(eq(Res.tenantId, Pin.tenantId), eq(Res.cycleId, Pin.cycleId), eq(Res.subjectId, Pin.subjectId), eq(Res.kind, Pin.kind)));
      const gone = await tx.delete(Pin).where(and(eq(Pin.tenantId, tenantId), eq(Pin.cycleId, cycleId), eq(Pin.kind, kind), inArray(Pin.subjectId, [...ids]), notExists(leader), notExists(employee)))
        .returning({ id: Pin.subjectId });
      for (const { id } of gone) pinMaps.get(cycleId)?.get(id)?.delete(kind);
    },
    async clearFreezeWithoutPins(cycleId, ids) {
      if (!ids.length) return;
      await gate();
      const pinned = tx.select({ one: sql`1` }).from(Pin).where(and(eq(Pin.tenantId, Rec.tenantId), eq(Pin.cycleId, Rec.cycleId), eq(Pin.subjectId, Rec.subjectId)));
      await tx.update(Rec).set({ orgFrozenAt: null })
        .where(and(eq(Rec.tenantId, tenantId), eq(Rec.cycleId, cycleId), isNull(Rec.frozenAt), isNotNull(Rec.orgFrozenAt), inArray(Rec.subjectId, [...ids]), notExists(pinned)));
    },
    async releasedPm(cycleId, ids) {
      if (!ids.length) return [];
      const emp = await tx.select({ id: Res.subjectId }).from(Res).where(and(eq(Res.tenantId, tenantId), eq(Res.cycleId, cycleId), eq(Res.kind, 'pm'), inArray(Res.subjectId, [...ids])));
      const lead = await tx.select({ id: Lead.subjectId }).from(Lead).where(and(eq(Lead.tenantId, tenantId), eq(Lead.cycleId, cycleId), inArray(Lead.kind, ['pm', 'talent']), inArray(Lead.subjectId, [...ids])));
      return [...new Set([...emp, ...lead].map((r) => r.id))];
    },
    async rounds(periodId): Promise<R2Row[]> {
      await gate();
      const R = y.onehrYeTbRound;
      return tx.select({
        id: R.id, period_id: R.periodId, cycle_id: R.cycleId, business_group: R.businessGroup, company: R.company, forecast_pct: R.forecastPct, actual_pct: R.actualPct,
        curve_before: R.curveBefore, curve_after: R.curveAfter, r1_taken_at: R.r1TakenAt, actual_set_at: R.actualSetAt, actual_set_by: R.actualSetBy, actual_remark: R.actualRemark,
        mode: R.mode, opened_at: R.openedAt, opened_by: R.openedBy, remark: R.remark, due_at: R.dueAt, cleared_bg_lock: R.clearedBgLock, emailed_at: R.emailedAt,
        reminded_at: R.remindedAt, locked_at: R.lockedAt, locked_by: R.lockedBy,
      }).from(R).where(and(eq(R.tenantId, tenantId), eq(R.periodId, periodId))).orderBy(asc(R.id));
    },

    // ---- the release route
    async nonAdminUsers(all): Promise<RelUser[]> {
      const ids = all.filter(isId);
      if (!ids.length) return [];
      const rows = await tx.select({ id: P.id, job_grade: P.jobGrade, business_group: P.businessGroup, company: P.company, full_name: P.fullName }).from(P)
        .where(and(eq(P.tenantId, tenantId), inArray(P.id, ids), ne(P.role, 'admin'))).orderBy(asc(P.id));
      // `business_group` is NULL for some people; OneHR carries the NULL through and so does every reader of this row.
      return rows.map((r) => ({ ...r, job_grade: asStoredGrade(r.job_grade) }) as RelUser);
    },
    async submittedCounts(cycleId, ids) {
      if (!ids.length) return new Map();
      const rows = await tx.select({ id: Asg.subjectId, n: sql<number>`count(*)::int` }).from(Asg)
        .where(and(eq(Asg.tenantId, tenantId), eq(Asg.cycleId, cycleId), eq(Asg.status, 'submitted'), eq(Asg.archived, 0), inArray(Asg.subjectId, [...ids]))).groupBy(Asg.subjectId);
      return new Map(rows.map((r) => [r.id, r.n]));
    },
    async deleteReportReleases(cycleId, ids) {
      if (!ids.length) return;
      await gate();
      await tx.delete(Rep).where(and(eq(Rep.tenantId, tenantId), eq(Rep.cycleId, cycleId), inArray(Rep.subjectId, [...ids])));
    },
    async upsertReportRelease(cycleId, sid, by) {
      await gate();
      await tx.insert(Rep).values({ tenantId, cycleId, subjectId: sid, ...releaser(by), ...at('releasedAt') })
        .onConflictDoUpdate({ target: [Rep.tenantId, Rep.cycleId, Rep.subjectId], set: { releasedAt: sql`excluded.released_at`, releasedBy: sql`excluded.released_by`, releasedByUser: sql`excluded.released_by_user` } });
    },
    async employeeReleased(kind, cycleId, ids) {
      if (!ids.length) return new Set();
      const { table, where } = employeeTable(kind, cycleId, ids);
      return new Set((await tx.select({ id: table.subjectId }).from(table).where(where)).map((r) => r.id));
    },
    async deleteEmployeeReleases(kind, cycleId, ids) {
      if (!ids.length) return;
      await gate();
      const { table, where } = employeeTable(kind, cycleId, ids);
      await tx.delete(table).where(where);
      if (kind === 'talent') wroteTalent(cycleId);
    },
    async deleteLeaderReleases(cycleId, kind, ids) {
      if (!ids.length) return;
      await gate();
      await tx.delete(Lead).where(and(eq(Lead.tenantId, tenantId), eq(Lead.cycleId, cycleId), eq(Lead.kind, kind), inArray(Lead.subjectId, [...ids])));
    },
    async leaderReleasedIds(kind, cycleId) {
      if (!cycleId) return new Set();
      return new Set((await tx.select({ id: Lead.subjectId }).from(Lead).where(and(eq(Lead.tenantId, tenantId), eq(Lead.cycleId, cycleId), eq(Lead.kind, kind)))).map((r) => r.id));
    },
    async insertLeaderRelease(cycleId, sid, kind, by) {
      await gate();
      await tx.insert(Lead).values({ tenantId, cycleId, subjectId: sid, kind, ...releaser(by), ...at('releasedAt') }).onConflictDoNothing();
    },
    async insertEmployeeRelease(kind, cycleId, sid, by) {
      await gate();
      if (kind === 'talent') await tx.insert(Tal).values({ tenantId, cycleId, subjectId: sid, ...releaser(by), ...at('releasedAt') }).onConflictDoNothing();
      else await tx.insert(Res).values({ tenantId, cycleId, subjectId: sid, kind, ...releaser(by), ...at('releasedAt') }).onConflictDoNothing();
      if (kind === 'talent') wroteTalent(cycleId);
    },
    // OneHR commits here, before the audit rows and the e-mail queue. Here the whole request is one transaction, so a failure after this
    // point undoes the release instead of leaving it half reported.
    async commit() {},
    async logActivity(userId, action, detail, targetUserId) {
      await tx.insert(y.onehrYeActivityLog).values({ tenantId, userId: userId || null, userAccount: account, action, detail, targetUserId, ...at('createdAt') });
    },

    // ---- releaseEmailWho
    async activeNonAdminIds(ids) {
      if (!ids.length) return new Set();
      return new Set((await tx.select({ id: P.id }).from(P).where(and(eq(P.tenantId, tenantId), isNull(P.leftAt), ne(P.role, 'admin'), inArray(P.id, [...ids])))).map((r) => r.id));
    },
    async usersByIds(ids): Promise<EmailUser[]> {
      return ids.length ? tx.select(personColumns).from(P).where(and(eq(P.tenantId, tenantId), inArray(P.id, [...ids]))) : [];
    },

    // ---- what the request resolves once
    async allCycles() {
      return tx.select({ id: C.id, name: C.name, is_active: C.isActive, half: C.half, min_valid: C.minValid, closed_at: C.closedAt, archived_at: C.archivedAt }).from(C).where(eq(C.tenantId, tenantId));
    },
    async setting(key) {
      const S = y.onehrYeAppSetting;
      return (await tx.select({ value: S.value }).from(S).where(and(eq(S.tenantId, tenantId), eq(S.key, key))).limit(1))[0]?.value ?? null;
    },
    async calibJoinRows() {
      const J = y.onehrYeCalibUnitJoin;
      return tx.select({ cycle_id: J.cycleId, business_group: J.businessGroup, company: J.company, lead: J.lead, curve_of: J.curveOf }).from(J).where(eq(J.tenantId, tenantId));
    },
    async cycleNoPotential(cycleId) {
      return !!(await tx.select({ v: C.noPotential }).from(C).where(and(eq(C.tenantId, tenantId), eq(C.id, cycleId))).limit(1))[0]?.v;
    },
  };
}

