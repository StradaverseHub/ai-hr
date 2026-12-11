import {
  actor, bgceoLockRefusal, buLabel, dueOn, openNote, r1GpTake, r1SuperMoveRefusal, releaseHold, roundCtx, roundGroup, roundLabel,
  roundLocked, roundOpenUnits, roundReleased, roundRemarkOf, remarkRoundId, roundRow, roundRowsOf, roundState, roundUnitOpen, moveGate,
  wholeLockRefusal,
  type JoinRow, type R2Ctx, type R2Group, type R2Open, type R2Ports, type R2Row, type R2State, type R2User,
} from './yearend-tbox-round2-model';

// Year-End slice 3b-1: Talent Box Round 2 state and gates, the entry points. The pure model reads through `R2Ports`, which are
// synchronous; each entry point here works out which rows its call needs and takes them from the store ONCE, as one batched read
// per population (never a read per unit or per person), then hands the model a snapshot. A port asked for something the entry
// point did not load throws, so a gate can never quietly read the world a second time.

/** Where the rounds, joins, locks and releases live. Every method is ONE read, whatever the population's size. */
export interface Round2Store {
  /** calib_unit_joins, every cycle. */
  joinRows(): Promise<readonly JoinRow[]>;
  /** tb_rounds of the period, ordered by (business_group, company). */
  roundsOfPeriod(periodId: number): Promise<readonly R2Row[]>;
  /** One tb_rounds row by its id, or null. */
  roundById(id: number): Promise<R2Row | null>;
  /** tb_rounds with period_id = id OR cycle_id = id, ordered by (business_group, company). */
  roundsOfCycle(id: number): Promise<readonly R2Row[]>;
  /** talent_box_bu_locks companies of (period, business group); a person with no unit locks as ''. */
  buLockCompanies(periodId: number, bg: string): Promise<readonly string[]>;
  /** Which of these people have a leader, result or talent release in any of these cycle ids: ONE read over the three tables. */
  releasedSubjects(cycleIds: readonly number[], ids: readonly (number | string)[]): Promise<readonly (number | string)[]>;
}

/** What is ambient to a request (the clock, the org's names and map, the active period and cycle, the box's context). */
export interface Round2Env {
  nowMyt(): string;
  activeCycleId(): number;
  activePeriod(): { id: number } | null;
  companyShort(company: string): string | null;
  displayBg(bg: string): string;
  displayCompany(bg: string, company: string): string;
  orgMap(): Readonly<Record<string, readonly string[]>>;
  resolve(u: R2User | null, bg: string): R2Ctx | null;
  superRemark(): string | null;
}

/** What one entry point needs from the store. */
export interface Need {
  periods?: readonly number[];
  roundIds?: readonly number[];
  cycles?: readonly number[];
  locks?: readonly [number, string][];
  released?: { ids: readonly (number | string)[]; cycleIds: readonly number[] };
}

const rank = (a: R2Row, b: R2Row): number => (a.business_group < b.business_group ? -1 : a.business_group > b.business_group ? 1 : a.company < b.company ? -1 : a.company > b.company ? 1 : 0);

export async function snapshot(store: Round2Store, env: Round2Env, need: Need): Promise<R2Ports> {
  const joins = await store.joinRows();
  const byPeriod = new Map<number, readonly R2Row[]>();
  for (const id of new Set(need.periods ?? [])) byPeriod.set(id, [...(await store.roundsOfPeriod(id))].sort(rank));
  const byId = new Map<number, R2Row | null>();
  for (const id of new Set(need.roundIds ?? [])) byId.set(id, await store.roundById(id));
  const byCycle = new Map<number, readonly R2Row[]>();
  for (const id of new Set(need.cycles ?? [])) byCycle.set(id, [...(await store.roundsOfCycle(id))].sort(rank));
  const lockOf = new Map<string, readonly string[]>();
  for (const [pid, bg] of need.locks ?? []) lockOf.set(`${pid}\u0000${bg}`, await store.buLockCompanies(pid, bg));
  const rel = need.released
    ? { cycleIds: need.released.cycleIds, hit: new Set<number | string>(await store.releasedSubjects(need.released.cycleIds, need.released.ids)) }
    : null;
  const miss = (what: string): never => { throw new Error(`Round 2 snapshot: ${what} was not loaded for this call`); };
  return {
    nowMyt: () => env.nowMyt(),
    joinRows: () => joins,
    rounds: (pid) => byPeriod.get(pid) ?? miss(`rounds of period ${pid}`),
    roundById: (id) => (byId.has(id) ? byId.get(id)! : miss(`round ${id}`)),
    cycleRounds: (id) => byCycle.get(id) ?? miss(`rounds of cycle ${id}`),
    lockCompanies: (pid, bg) => lockOf.get(`${pid}\u0000${bg}`) ?? miss(`locks of ${pid}/${bg}`),
    released: (ids, cycleIds) => {
      if (!rel || cycleIds.some((c) => !rel.cycleIds.includes(c))) return miss('releases');
      return ids.some((i) => rel.hit.has(i));
    },
    activeCycleId: () => env.activeCycleId(),
    companyShort: (c) => env.companyShort(c),
    displayBg: (b) => env.displayBg(b),
    displayCompany: (b, c) => env.displayCompany(b, c),
    orgMap: () => env.orgMap(),
    activePeriod: () => env.activePeriod(),
    resolve: (u, bg) => env.resolve(u, bg),
    superRemark: () => env.superRemark(),
  };
}

/** The box's whole population, as ONE id list, for the release check (the model narrows it to the group's units). */
const popIds = (ctx: R2Ctx): (number | string)[] => ctx.population.map((x) => x.id);
const ctxPeriod = (ctx: R2Ctx): number => ctx.period!.id;
const relNeed = (ctx: R2Ctx): Need['released'] => ({ ids: popIds(ctx), cycleIds: [ctxPeriod(ctx), ctx.cycle_id as number] });

// ------------------------------------------------------------------------------------------------------ the unit rows

export async function round2Row(store: Round2Store, env: Round2Env, pid: number, bg: string, company: string): Promise<R2Row | null> {
  return roundRow(await snapshot(store, env, { periods: [pid] }), pid, bg, company);
}
export async function round2State(store: Round2Store, env: Round2Env, row: R2Row | null): Promise<R2State> {
  return roundState(await snapshot(store, env, {}), row);
}
export async function round2UnitOpen(store: Round2Store, env: Round2Env, cycleId: number, bg: string, company: string): Promise<boolean> {
  return roundUnitOpen(await snapshot(store, env, { cycles: [cycleId] }), cycleId, bg, company);
}
export async function round2OpenUnits(store: Round2Store, env: Round2Env, pid: number, bg: string): Promise<Record<string, R2Open>> {
  return roundOpenUnits(await snapshot(store, env, { periods: [pid] }), pid, bg);
}
export async function round2RemarkOf(store: Round2Store, env: Round2Env, raw: unknown): Promise<string | null> {
  const rid = remarkRoundId(raw);
  return roundRemarkOf(await snapshot(store, env, { roundIds: rid === null ? [] : [rid] }), raw);
}
export async function round2Group(store: Round2Store, env: Round2Env, cid: number, bg: string, company: string): Promise<R2Group> {
  return roundGroup(await snapshot(store, env, {}), cid, bg, company);
}
export async function round2RowsOf(store: Round2Store, env: Round2Env, pid: number, bg: string, members: readonly string[]): Promise<R2Row[]> {
  return roundRowsOf(await snapshot(store, env, { periods: [pid] }), pid, bg, members);
}
export async function round2Label(store: Round2Store, env: Round2Env, bg: string, lead: string): Promise<string> {
  return roundLabel(await snapshot(store, env, {}), bg, lead);
}
export async function round2BuLabel(store: Round2Store, env: Round2Env, bg: string, company: string): Promise<string> {
  return buLabel(await snapshot(store, env, {}), bg, company);
}
export async function round2Ctx(store: Round2Store, env: Round2Env, me: R2User | null, bg: string): Promise<[R2Ctx | null, string | null]> {
  return roundCtx(await snapshot(store, env, {}), me, bg);
}

// ----------------------------------------------------------------------------------------- locks, releases, the notes

export async function round2Locked(store: Round2Store, env: Round2Env, ctx: R2Ctx, members: readonly string[]): Promise<boolean> {
  return roundLocked(await snapshot(store, env, { locks: [[ctxPeriod(ctx), ctx.business_group]] }), ctx, members);
}
export async function round2Released(store: Round2Store, env: Round2Env, ctx: R2Ctx, members: readonly string[]): Promise<boolean> {
  return roundReleased(await snapshot(store, env, { released: relNeed(ctx) }), ctx, members);
}
/** The release hold reads the unit's group with the PERIOD id as the cycle id (OneHR's quirk); the rows are the period's. */
export async function round2ReleaseHold(store: Round2Store, env: Round2Env, periodId: number, subs: readonly { business_group: string; company?: string | null }[]): Promise<string[]> {
  return releaseHold(await snapshot(store, env, { periods: [periodId] }), periodId, subs);
}
export async function round2OpenNote(store: Round2Store, env: Round2Env, u: R2User | null, ctx: R2Ctx): Promise<string> {
  return openNote(await snapshot(store, env, { periods: [ctxPeriod(ctx)] }), u, ctx);
}

// -------------------------------------------------------------------------------------------------------------- the gates

export async function round2R1SuperMoveRefusal(store: Round2Store, env: Round2Env, u: R2User | null, ctx: R2Ctx, company: string | null | undefined, behalf = false): Promise<string | null> {
  const pid = ctxPeriod(ctx);
  return r1SuperMoveRefusal(await snapshot(store, env, { periods: [pid], locks: [[pid, ctx.business_group]], released: relNeed(ctx) }), u, ctx, company, behalf);
}
export async function round2R1GpTake(store: Round2Store, env: Round2Env, u: R2User | null, ctx: R2Ctx, subjectId: number | string, justification: string | null, behalf = false): Promise<[string | null, false | 'before' | 'after', string | null]> {
  const pid = ctxPeriod(ctx);
  return r1GpTake(await snapshot(store, env, { periods: [pid], locks: [[pid, ctx.business_group]], released: relNeed(ctx) }), u, ctx, subjectId, justification, behalf);
}
export async function round2MoveGate(store: Round2Store, env: Round2Env, u: R2User | null, tier: string, ctx: R2Ctx, subjectId: number | string): Promise<[ReturnType<typeof moveGate>[0], string | null]> {
  if (tier !== 'bgceo') return [null, null]; // only the BG CEO tier is gated: no read for any other
  const pid = ctxPeriod(ctx);
  return moveGate(await snapshot(store, env, { periods: [pid], locks: [[pid, ctx.business_group]] }), u, tier, ctx, subjectId);
}
export async function round2BgceoLockRefusal(store: Round2Store, env: Round2Env, u: R2User | null, ctx: R2Ctx, co: string): Promise<string | null> {
  return bgceoLockRefusal(await snapshot(store, env, { periods: [ctxPeriod(ctx)] }), u, ctx, co);
}
export async function round2WholeLockRefusal(store: Round2Store, env: Round2Env, ctx: R2Ctx): Promise<string | null> {
  return wholeLockRefusal(await snapshot(store, env, { periods: [ctxPeriod(ctx)] }), ctx);
}
export async function round2DueOn(env: Pick<Round2Env, 'nowMyt'>, raw: unknown, today?: string | null): Promise<[string | null, string | null]> {
  return dueOn(env, raw, today);
}
export async function round2Actor(store: Round2Store, env: Round2Env, u: R2User | null, bg: string | null, company: string | null, applying = false): Promise<[R2Row[] | null, string[] | null, string | null, string | null]> {
  const period = env.activePeriod();
  return actor(await snapshot(store, env, { periods: period ? [period.id] : [] }), u, bg, company, applying);
}

// ----------------------------------------------------------------------------------------------- an in-memory store

export interface Round2World {
  calib_unit_joins?: readonly JoinRow[];
  tb_rounds?: readonly R2Row[];
  talent_box_bu_locks?: readonly { period_id: number; business_group: string; company: string }[];
  leader_releases?: readonly { subject_id: number | string; cycle_id: number }[];
  result_releases?: readonly { subject_id: number | string; cycle_id: number }[];
  talent_releases?: readonly { subject_id: number | string; cycle_id: number }[];
}

/** The in-memory store: the same reads a database gives, with a counter of how many times each one was called. */
export class MemoryRound2Store implements Round2Store {
  readonly reads = { joinRows: 0, roundById: 0, roundsOfPeriod: 0, roundsOfCycle: 0, buLockCompanies: 0, releasedSubjects: 0 };
  constructor(private readonly w: Round2World) {}
  async joinRows(): Promise<readonly JoinRow[]> { this.reads.joinRows += 1; return this.w.calib_unit_joins ?? []; }
  async roundById(id: number): Promise<R2Row | null> {
    this.reads.roundById += 1;
    const r = (this.w.tb_rounds ?? []).find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async roundsOfPeriod(periodId: number): Promise<readonly R2Row[]> {
    this.reads.roundsOfPeriod += 1;
    return (this.w.tb_rounds ?? []).filter((r) => r.period_id === periodId).map((r) => ({ ...r }));
  }
  async roundsOfCycle(id: number): Promise<readonly R2Row[]> {
    this.reads.roundsOfCycle += 1;
    return (this.w.tb_rounds ?? []).filter((r) => r.period_id === id || r.cycle_id === id).map((r) => ({ ...r }));
  }
  async buLockCompanies(periodId: number, bg: string): Promise<readonly string[]> {
    this.reads.buLockCompanies += 1;
    return (this.w.talent_box_bu_locks ?? []).filter((l) => l.period_id === periodId && l.business_group === bg).map((l) => l.company);
  }
  async releasedSubjects(cycleIds: readonly number[], ids: readonly (number | string)[]): Promise<readonly (number | string)[]> {
    this.reads.releasedSubjects += 1;
    const out = new Set<number | string>();
    for (const t of [this.w.leader_releases, this.w.result_releases, this.w.talent_releases]) {
      for (const r of t ?? []) if (cycleIds.includes(r.cycle_id) && ids.includes(r.subject_id)) out.add(r.subject_id);
    }
    return [...out];
  }
}
