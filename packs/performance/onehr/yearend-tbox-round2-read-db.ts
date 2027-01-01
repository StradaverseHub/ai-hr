// Round 2's read store on the database, for one business group (13202: its BG CEO or the super admin). One query holds
// the group's rounds, placements, joins, locks and releases, and is read once. Rows are kept by business group AND unit.
// A figure that isn't stored is absent, so the view says "not entered": it is never zero.
import { sql } from 'drizzle-orm';
import type { withTenant } from '@/db/client';
import type { JoinRow, R2Row } from './yearend-tbox-round2-model';
import type { Mark, ReadStore } from './yearend-tbox-round2-read-service';

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
interface State {
  rounds: R2Row[]; marks: Mark[]; joins: JoinRow[];
  locks: { period_id: number; company: string | null }[];
  locked: { axis: 'pm' | 'pot'; cycle_id: number }[];
  releases: { cycle_id: number; company: string }[];
}
const rowsOf = (res: unknown) => ((res as { rows?: unknown[] }).rows ?? (res as unknown[])) as Record<string, unknown>[];

export interface Round2ReadInput {
  tenantId: string;
  bg: string;
  /** Counted by the host from the people it has already read (`populationCountsFrom`). */
  populationCounts: ReadonlyMap<string, number>;
}

export function dbRound2ReadStore(tx: Tx, input: Round2ReadInput): ReadStore {
  const { tenantId, bg } = input;
  let state: Promise<State> | null = null;
  const load = () => (state ??= tx.execute(sql`SELECT app.onehr_ye_tb_round_bg(${bg}) AS s`)
    .then((res) => rowsOf(res)[0].s as State));
  const mine = (asked: string) => asked === bg;

  return {
    populationCounts: async (asked) => (mine(asked) ? input.populationCounts : new Map()),
    // The actual PAT isn't stored here yet.
    patByCompany: async () => new Map(),
    roundsOfBg: async (pid, asked) => (mine(asked) ? (await load()).rounds.filter((r) => r.period_id === pid) : []),
    anyBgceoRound: async (pid, asked) => mine(asked) && (await load()).rounds.some((r) => r.period_id === pid && r.mode === 'bgceo'),
    wholeLocked: async (pid, cycleId, asked) => {
      if (!mine(asked)) return false;
      const { locked } = await load();
      const has = (axis: 'pm' | 'pot', cycle: number) => locked.some((s) => s.axis === axis && s.cycle_id === cycle);
      return has('pm', pid) && has('pot', cycleId);
    },
    releasedCompanies: async (pid, cycleId, asked) => new Set(mine(asked)
      ? (await load()).releases.filter((r) => r.cycle_id === pid || r.cycle_id === cycleId).map((r) => r.company) : []),
    roundsById: async (ids) => (await load()).rounds.filter((r) => ids.includes(r.id)),
    marksOf: async (ids) => (await load()).marks.filter((m) => ids.includes(m.round_id)),
    joinRows: async () => (await load()).joins,
    buLockCompanies: async (pid, asked) => (mine(asked)
      ? (await load()).locks.filter((l) => l.period_id === pid).map((l) => l.company ?? '') : []),
    settings: async (keys) => {
      const res = await tx.execute(sql`SELECT key, value FROM onehr_ye_app_setting WHERE tenant_id = ${tenantId}
        AND key = ANY(ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb)))`);
      const found = new Map(rowsOf(res).map((r) => [String(r.key), r.value == null ? null : String(r.value)]));
      return Object.fromEntries(keys.map((k) => [k, found.get(k) ?? null]));
    },
    // Dates aren't joined in yet: no window is read, and moves and locks stay refused by the box's own gate.
    windowRow: async () => null,
    cycleOpenByDate: async () => false,
  };
}
