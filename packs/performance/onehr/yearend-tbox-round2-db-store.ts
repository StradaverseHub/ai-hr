// Round 2's store on the database. Reads are ONE batched query, kept until something is written. Every write goes through
// 12791's functions (the app login cannot write the tables). The services write in small steps; the functions do each
// action whole, so the steps are gathered here and sent on the last one (setActual, setOpened).
import { sql } from 'drizzle-orm';
import type { withTenant } from '@/db/client';
import { ValueError, type JoinRow, type R2Row } from './yearend-tbox-round2-model';
import type { Round2WriteStore } from './yearend-tbox-round2-write-service';

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
type Row = Record<string, unknown>;
interface State {
  joins: JoinRow[]; rounds: R2Row[]; locks: { period_id: number; business_group: string; company: string }[];
  releases: { cycle_id: number; subject_id: number }[];
}

const NOT_HERE = "This part of Round 2 isn't available here yet.";
/** The functions log these themselves. */
const LOGGED: readonly string[] = ['tb_round_actual', 'tb_round_open', 'tb_round_lock'];

const rowsOf = (res: unknown): Row[] => ((res as { rows?: Row[] }).rows ?? (res as Row[])) as Row[];
const textList = (v: readonly string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(v)}::jsonb))`;

/** A refusal of one of the functions, as the message the services return. */
function refusal(err: unknown): never {
  const msg = String((err as { cause?: { message?: string } }).cause?.message ?? (err as Error).message);
  const at = msg.indexOf('yearend: ');
  if (at < 0) throw err;
  const why = msg.slice(at + 9).split('\n')[0];
  throw new ValueError(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`);
}

export function dbRound2Store(tx: Tx, tenantId: string): Round2WriteStore {
  let cache: State | null = null;
  let open = false;
  let pending: { company: string; cycle_id: number; forecast_pct: number | null; curve_before: string }[] = [];
  let marks: Row[] = [];

  async function state(): Promise<State> {
    if (cache) return cache;
    const res = await tx.execute(sql`SELECT
      (SELECT COALESCE(json_agg(j), '[]') FROM onehr_ye_calib_unit_join j WHERE j.tenant_id = ${tenantId}) AS joins,
      (SELECT COALESCE(json_agg(r ORDER BY r.business_group, r.company), '[]') FROM onehr_ye_tb_round r WHERE r.tenant_id = ${tenantId}) AS rounds,
      (SELECT COALESCE(json_agg(l), '[]') FROM onehr_ye_bu_lock l WHERE l.tenant_id = ${tenantId}) AS locks,
      (SELECT COALESCE(json_agg(x), '[]') FROM (
        SELECT cycle_id, subject_id FROM onehr_ye_result_release WHERE tenant_id = ${tenantId}
        UNION SELECT cycle_id, subject_id FROM onehr_ye_leader_release WHERE tenant_id = ${tenantId}
        UNION SELECT cycle_id, subject_id FROM onehr_ye_talent_release WHERE tenant_id = ${tenantId}) x) AS releases`);
    cache = rowsOf(res)[0] as unknown as State;
    return cache;
  }
  const end = () => { open = false; cache = null; pending = []; marks = []; };
  const run = async (q: ReturnType<typeof sql>) => {
    try { await tx.execute(q); } catch (e) { refusal(e); }
    cache = null;
  };
  const never = async (): Promise<never> => { throw new ValueError(NOT_HERE); };
  const gathered = async () => {};

  return {
    joinRows: async () => (await state()).joins,
    roundsOfPeriod: async (pid) => (await state()).rounds.filter((r) => r.period_id === pid),
    roundById: async (id) => (await state()).rounds.find((r) => r.id === id) ?? null,
    roundsOfCycle: async (id) => (await state()).rounds.filter((r) => r.period_id === id || r.cycle_id === id),
    buLockCompanies: async (pid, bg) => (await state()).locks
      .filter((l) => l.period_id === pid && l.business_group === bg).map((l) => l.company ?? ''),
    releasedSubjects: async (cycleIds, ids) => {
      const want = new Set(ids.map(Number));
      return [...new Set((await state()).releases
        .filter((r) => cycleIds.includes(r.cycle_id) && want.has(r.subject_id)).map((r) => r.subject_id))];
    },

    begin: async () => { await tx.execute(sql`SAVEPOINT onehr_tb_round`); open = true; },
    commit: async () => { await tx.execute(sql`RELEASE SAVEPOINT onehr_tb_round`); end(); },
    rollback: async () => {
      if (open) {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT onehr_tb_round`);
        await tx.execute(sql`RELEASE SAVEPOINT onehr_tb_round`);
      }
      end();
    },
    inTx: () => open,

    seatedUsers: async (bg) => rowsOf(await tx.execute(sql`SELECT id FROM onehr_ye_person WHERE tenant_id = ${tenantId}
      AND bgceo_bg = ${bg} AND COALESCE(left_at, '') = '' AND role IS DISTINCT FROM 'admin' ORDER BY full_name`))
      .map((r) => ({ id: Number(r.id) })),
    // PAT is not ported: there is no stored figure to read.
    patStored: async () => undefined,

    insertRound: async (r) => {
      pending.push({ company: r.company, cycle_id: r.cycle_id, forecast_pct: r.forecast_pct, curve_before: r.curve_before });
      return -pending.length; // provisional: only the marks of this same save use it
    },
    insertMarkIgnore: async (m) => {
      const round = pending[-m.round_id - 1];
      if (round) marks.push({ company: round.company, subject_id: Number(m.subject_id), perf_band: m.perf_band, pot_band: m.pot_band, category: m.category });
    },
    setActual: async (pid, bg, members, v) => {
      const had = (await state()).rounds.find((r) => r.period_id === pid && r.business_group === bg && members.includes(r.company));
      const first = pending[0];
      await run(sql`SELECT app.onehr_ye_tb_round_actual(${pid}, ${first?.cycle_id ?? had?.cycle_id ?? null}, ${bg}, ${textList(members)},
        ${v.actual_pct}, ${first ? first.forecast_pct : had?.forecast_pct ?? null}, ${first?.curve_before ?? had?.curve_before ?? null},
        ${v.curve_after}, ${v.actual_remark}, ${JSON.stringify(marks)}::jsonb)`);
    },

    // onehr_ye_tb_round_open does these four as part of opening.
    insertLockIgnore: gathered,
    deleteLocks: gathered,
    unlockSessions: gathered,
    setCleared: gathered,
    setOpened: async (pid, bg, members, v) => {
      await run(sql`SELECT app.onehr_ye_tb_round_open(${pid}, ${bg}, ${textList(members)}, ${v.mode}, ${v.remark}, ${v.due_at})`);
    },

    // No late passes (dates are not joined in) and no email from here.
    extendPass: never,
    setEmailed: never,
    setReminded: never,
    logActivity: async (_userId, action) => { if (!LOGGED.includes(action)) await never(); },
  };
}
