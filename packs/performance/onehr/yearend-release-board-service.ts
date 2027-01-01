/**
 * Year-End slice 5d (5c-2 a): the rows of the admin result-release board (`_result_release_rows`, `_rr_row_state`), ported from OneHR at cc994df2
 * (the same code at 5c004c29). Read only. The result itself (`final_result`, `pm_final_overalls`, `min_valid`) is a port: not the real rule here.
 * `release-model.releaseRowState` is not reused: it leaves out a cell with no band, where OneHR counts every cell that exists.
 */
import { talentCategory } from './yearend-talent-move-model';
import { LEADER_RELEASE_KINDS } from './yearend-release-email-service';
import { pyInt } from './midyear-checkin-model';
import { asStoredGrade, isReleaseSuper, talentPeriodCycle, type ReleaseActor } from './yearend-result-release-service';

/** `job_grade`: number or text, under the one contract on `RelUser.job_grade` (yearend-result-release-service). */
export type BoardUser = { id: number; job_grade: number | string | null; manager_id: number | null; hod_id: number | null; business_group: string | null; company: string | null };
export type FinalResult = { band?: string | null; final: boolean; [k: string]: unknown };
export type Stamp = { subject_id: number; released_at: string | null };
export type BoardSeatHolder = { business_group: string; company: string; full_name: string | null; left_at: string | null };

export interface ReleaseBoardStore {
  /** `SELECT subject_id, released_at FROM result_releases WHERE cycle_id=? AND kind=?`. `released_at` is the stored text. */
  resultReleases(cycleId: number, kind: 'pm' | 'pot'): Promise<Stamp[]>;
  /** `SELECT subject_id, released_at FROM talent_releases WHERE cycle_id=?` */
  talentReleases(cycleId: number): Promise<Stamp[]>;
  /** `SELECT subject_id, released_at FROM report_releases WHERE cycle_id=?` */
  reportReleases(cycleId: number): Promise<Stamp[]>;
  /** `SELECT subject_id, released_at FROM leader_releases WHERE cycle_id=? AND kind=?` */
  leaderReleases(cycleId: number, kind: string): Promise<Stamp[]>;
  /** `SELECT subject_id, COUNT(*) FROM assignments WHERE cycle_id=? AND status='submitted' AND archived=0 GROUP BY subject_id`; the count is a number.
   *  The filters and the grouping are store SQL the oracle cannot test here: a Postgres store must test them itself. */
  submittedRatingCounts(cycleId: number): Promise<{ subject_id: number; n: number }[]>;
  /** `SELECT id, full_name FROM users WHERE id IN (...)`, at most 900 ids a call. */
  userNames(ids: number[]): Promise<{ id: number; full_name: string | null }[]>;
  /** `buceo_holders`: `SELECT s.business_group, s.company, u.full_name, u.left_at FROM buceo_seats s JOIN users u ON u.id = s.user_id`, in the table's rowid order. */
  buceoSeatHolders(): Promise<BoardSeatHolder[]>;
}

export interface ReleaseBoardPorts<O = unknown> {
  pmFinalOveralls(cycleId: number, ids: number[]): Promise<O>;
  /** `final_result`: `usePin` is Python's default True (a released person shows the pinned result, so the implementation must read released pins);
   *  `ovMap` is given for `pm` only. Returns a fresh object each call (the row adds its release stamps to it).
   *  It is called twice per person, so the implementation must batch its reads. */
  primeFinalResults?(cycleId: number, ids: number[]): Promise<void>;
  finalResult(subject: BoardUser, cycleId: number, kind: 'pm' | 'pot', usePin: boolean, ovMap: O | undefined): Promise<FinalResult | null>;
  /** `min_valid()` reads `_config_cycle()`: for an admin that is `viewed_cycle()`, so the minimum is the VIEWED cycle's (a past one when the admin
   *  switched to it), else the default. It is not the active cycle's and not `cyc`'s. */
  minValid(): number;
}

export type ReportCell = { n: number; need: number; final: boolean; released_at: string | null; stage: string };
export type TalentCell = { cat: { name: string; slug: string; perf: string; pot: string }; final: boolean; stage: string };
export type Released = { released_at: string | null; leaders_at: string | null };
export type RowState = { ready: boolean; lead_open: boolean; with_leaders: boolean; to_emp: boolean; lead_all: boolean; notfinal: boolean };
export type BoardRow<U extends BoardUser> = RowState & {
  u: U; report: ReportCell | null; pm: (FinalResult & Released) | null; pot: (FinalResult & Released) | null; talent: (TalentCell & Released) | null;
  leaders: { lm: string | null; hod: string | null; buceo: string | null };
};

/** TALENT_CATEGORY_SLUG (L40878). */
const SLUG: Readonly<Record<string, string>> = { 'PIP/Improvement': 'pip-improvement', 'Solid Core': 'solid-core', Star: 'star', 'Super Star': 'super-star' };
const stamps = (rows: readonly Stamp[]): Map<number, string | null> => new Map(rows.map((r) => [r.subject_id, r.released_at]));
const seatKey = (bg: string | null, co: string | null): string => JSON.stringify([bg, co]);

/** `_rr_row_state`: where the pm, pot and talent cells stand in the two releases. The 360 report is not counted. */
export function rrRowState(row: { pm: (Released & { final: boolean }) | null; pot: (Released & { final: boolean }) | null; talent: (Released & { final: boolean }) | null }): RowState {
  const ks = [row.pm, row.pot, row.talent].filter((x): x is Released & { final: boolean } => x !== null);
  return {
    ready: ks.some((x) => x.final && !x.leaders_at),
    lead_open: ks.some((x) => !x.leaders_at),
    with_leaders: ks.some((x) => !!x.leaders_at && !x.released_at),
    to_emp: ks.length > 0 && ks.every((x) => !!x.released_at),
    lead_all: ks.length > 0 && ks.every((x) => !!x.leaders_at),
    notfinal: ks.some((x) => !x.final),
  };
}

/** `_result_release_rows`: one row per person who has any of the report, performance, potential or talent cells, in the order of `users`. */
export async function resultReleaseRows<U extends BoardUser, O>(store: ReleaseBoardStore, ports: ReleaseBoardPorts<O>, period: { id: number }, cyc: { id: number }, users: readonly U[]): Promise<BoardRow<U>[]> {
  const ids = users.map((u) => u.id);
  if (ids.length) {   // one batched read of each cycle, so the per-row `finalResult` below reads nothing more
    await ports.primeFinalResults?.(period.id, ids);
    await ports.primeFinalResults?.(cyc.id, ids);
  }
  const ovMap = ids.length ? await ports.pmFinalOveralls(period.id, ids) : ({} as O);
  const relPm = stamps(await store.resultReleases(period.id, 'pm'));
  const relPot = stamps(await store.resultReleases(cyc.id, 'pot'));
  const relTal = stamps(await store.talentReleases(period.id));
  const relRep = stamps(await store.reportReleases(cyc.id));
  const leadAt: Record<string, Map<number, string | null>> = {};
  for (const k of LEADER_RELEASE_KINDS) leadAt[k] = stamps(await store.leaderReleases(k === 'pot' ? cyc.id : period.id, k));
  const nIn = new Map((await store.submittedRatingCounts(cyc.id)).map((r) => [r.subject_id, r.n]));
  const lids = [...new Set(users.flatMap((u) => [u.manager_id, u.hod_id]).filter((x): x is number => !!x))].sort((a, b) => a - b);
  const names = new Map<number, string | null>();
  for (let i = 0; i < lids.length; i += 900) for (const r of await store.userNames(lids.slice(i, i + 900))) names.set(r.id, r.full_name);
  const seats = new Map<string, BoardSeatHolder>(); // one holder per seat (the table key); a seat whose holder has left is dropped
  for (const r of await store.buceoSeatHolders()) seats.set(seatKey(r.business_group, r.company), r);
  const buceos = new Map<string, string | null>();
  for (const [k, r] of seats) if (!r.left_at) buceos.set(k, r.full_name);
  const mv = ports.minValid();
  const rows: BoardRow<U>[] = [];
  for (const u of users) {
    const n = nIn.get(u.id) ?? 0;
    const need = typeof asStoredGrade(u.job_grade) === 'string' ? 1 : mv;
    const report: ReportCell | null = n ? { n, need, final: n >= need, released_at: relRep.get(u.id) ?? null, stage: n >= need ? `${n} ratings in` : `${n} of ${need} ratings in` } : null;
    const pmR = await ports.finalResult(u, period.id, 'pm', true, ovMap);
    const potR = await ports.finalResult(u, cyc.id, 'pot', true, undefined);
    let tal: TalentCell | null = null;
    if (pmR && potR && pmR.band && potR.band) {
      const cat = talentCategory(pmR.band, potR.band);
      if (cat) {
        const final = pmR.final && potR.final;
        tal = { cat: { name: cat, slug: SLUG[cat] ?? '', perf: pmR.band, pot: potR.band }, final, stage: final ? 'Final' : 'Follows the two bands above' };
      }
    }
    if (!(pmR || potR || tal || report)) continue;
    const stamp = <T extends object>(x: T | null, released: Map<number, string | null>, kind: string): (T & Released) | null =>
      x === null ? null : Object.assign(x, { released_at: released.get(u.id) ?? null, leaders_at: leadAt[kind].get(u.id) ?? null });
    const cells = { pm: stamp(pmR, relPm, 'pm'), pot: stamp(potR, relPot, 'pot'), talent: stamp(tal, relTal, 'talent') };
    rows.push({
      u, report, ...cells,
      leaders: {
        lm: (u.manager_id !== null ? names.get(u.manager_id) : null) ?? null,
        hod: (u.hod_id !== null ? names.get(u.hod_id) : null) ?? null,
        buceo: buceos.get(seatKey(u.business_group, u.company)) ?? null,
      },
      ...rrRowState(cells),
    });
  }
  return rows;
}

// ---- slice 5e: the board's counts and filters, the GET of `admin_talent_release` ----

/** `RESULT_KINDS`, the board's four result columns in order. */
export const RESULT_KINDS = [['report', '360 report'], ['pm', 'Performance'], ['pot', 'Potential'], ['talent', 'Talent status']] as const;
/** `PM_LABEL_NAMES`. */
export const PM_LABEL_NAMES = { UA: 'Unacceptable', BE: 'Below Expectation', ME: 'Meet Expectation', AE: 'Above Expectation', OU: 'Outstanding' } as const;

/** The columns of a `users` row the board and its template read. */
export type ViewUser = BoardUser & { department: string | null; full_name: string; employee_id: string | null; email: string | null };
export interface ViewCycle { id: number; name: string; is_active: number | null }

export interface ReleaseViewStore extends ReleaseBoardStore {
  /** `SELECT * FROM cycles ORDER BY year DESC, half DESC` (NULLS LAST on each). */
  periodsNewestFirst(): Promise<ViewCycle[]>;
  cycleById(id: number): Promise<ViewCycle | null>; // as talentPeriodCycle reads it
  /** `WHERE name=?`, the first. */
  cycleByName(name: string): Promise<ViewCycle | null>;
  activePeriod(): Promise<ViewCycle | null>;
  /** `SELECT * FROM users WHERE (<calibration_population_sql()> [OR (role!='admin' AND left_at IS NULL AND COALESCE(is_demo,0)=0 AND id IN
   *  (SELECT subject_id FROM chair_locks WHERE cycle_id=?))]) ORDER BY full_name` (COLLATE "C"). The bracketed half only when `withChairLocked`.
   *  The real store owns the whole WHERE: the participant rule AND the bracketed half's admin / leaver / demo exclusions. Nothing in this service
   *  re-applies them (the parity world's fake does it itself), so a store that drops them lists those people. */
  releasePopulation(cycleId: number, withChairLocked: boolean): Promise<ViewUser[]>;
}

export interface LeadWho { reach: Map<number, Map<number, string[]>>; who: Map<number, [string | null, boolean]> }

export interface ReleaseViewPorts<O, F, X> extends ReleaseBoardPorts<O> {
  chairOn(): boolean;
  /** `admin_filter_rows(db, me, "admin_talent_release", params=..., people_sql=calibration_population_sql())[0]`: the filter bar's rows, from the raw request.
   *  `people_sql` is not an argument here: the real adapter MUST pass the participant rule `releasePopulation` uses, or the bar offers other people's groups. */
  filterRows(meId: number, endpoint: 'admin_talent_release', params: readonly ['bg', 'bu', 'dept']): Promise<F>;
  releaseEmailWho(rows: readonly { u: ViewUser }[]): Promise<LeadWho>;
  outboxKick(): Promise<void>;
  midYear(periodId: number): Promise<boolean>;
  hasPotential(cycleId: number): Promise<boolean>;
  showPotentialBand(): Promise<boolean>;
  viewedCycle(): Promise<ViewCycle | null>;
  mailerConfigured(): boolean;
  outboxStatus(): Promise<X>;
  ghReleaseCtx(): Promise<X>;
}

export type KindCount = { n: number; released: number; final: number };
export type ViewCounts = Partial<Record<(typeof RESULT_KINDS)[number][0], KindCount>> & Partial<Record<'all' | keyof RowState, number>>;

const code = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const distinct = (users: readonly ViewUser[], key: 'business_group' | 'company'): string[] => [...new Set(users.flatMap((u) => u[key] || []))].sort(code);

/** The GET of `admin_talent_release` behind `@super_required`: the context its template gets (url_for(settings_next) is the endpoint name). */
export async function talentReleaseView<O, F, X>(store: ReleaseViewStore, ports: ReleaseViewPorts<O, F, X>, me: ReleaseActor | null, values: Readonly<Record<string, string | undefined>>) {
  if (!me) return { redirect: '/login' as const };
  if (!isReleaseSuper(me)) return { aborted: 403 as const };
  const periods = await store.periodsNewestFirst();
  let pid: number | null;
  try { pid = pyInt(values.period || 0) || null; } catch { pid = null; }
  const [period, cyc] = await talentPeriodCycle(store, pid);
  let fbg = (values.bg ?? '').trim(); let fbu = (values.bu ?? '').trim();
  const fdept = (values.dept ?? '').trim(); const fstatus = (values.status ?? '').trim();
  let rows: BoardRow<ViewUser>[] = []; const counts: ViewCounts = {}; let bgs: string[] = []; let bus: string[] = [];
  if (period && cyc) {
    let pop = await store.releasePopulation(cyc.id, ports.chairOn());
    bgs = distinct(pop, 'business_group');
    if (fbg && !bgs.includes(fbg)) fbg = '';
    if (fbg) pop = pop.filter((u) => u.business_group === fbg);
    bus = distinct(pop, 'company');
    if (fbu && !bus.includes(fbu)) fbu = '';
    if (fbu) pop = pop.filter((u) => u.company === fbu);
    if (fdept) pop = pop.filter((u) => (u.department ?? '').trim() === fdept);
    rows = await resultReleaseRows(store, ports, period, cyc, pop);
    for (const [k] of RESULT_KINDS) {
      const have = rows.flatMap((r) => r[k] ?? []);
      counts[k] = { n: have.length, released: have.filter((x) => x.released_at).length, final: have.filter((x) => x.final).length };
    }
    counts.all = rows.length;
    for (const key of ['ready', 'with_leaders', 'to_emp', 'lead_all', 'notfinal', 'lead_open'] as const) counts[key] = rows.filter((r) => r[key]).length;
    const pending = (r: BoardRow<ViewUser>): boolean => RESULT_KINDS.some(([k]) => r[k] && !r[k].released_at);
    if (fstatus === 'pending') rows = rows.filter(pending);
    else if (fstatus === 'released') rows = rows.filter((r) => !pending(r));
    else if (fstatus === 'ready' || fstatus === 'with_leaders' || fstatus === 'to_emp' || fstatus === 'notfinal') rows = rows.filter((r) => r[fstatus]);
  }
  const frows = await ports.filterRows(me.id, 'admin_talent_release', ['bg', 'bu', 'dept']);
  const lead: LeadWho = rows.length ? await ports.releaseEmailWho(rows) : { reach: new Map(), who: new Map() };
  await ports.outboxKick();
  return {
    periods, period, cyc, rows,
    midYear: period ? await ports.midYear(period.id) : false,
    noPot: cyc ? !(await ports.hasPotential(cyc.id)) : false,
    showBand: await ports.showPotentialBand(),
    settingsNext: 'admin_talent_release' as const,
    counts, fstatus, fbg, fbu, fdept, bgs, bus, frows,
    kinds: RESULT_KINDS, labelNames: PM_LABEL_NAMES,
    topCyc: await ports.viewedCycle(),
    mailOn: ports.mailerConfigured(),
    leadReach: lead.reach, leadWho: lead.who,
    outbox: await ports.outboxStatus(),
    ghRelease: await ports.ghReleaseCtx(),
  };
}
