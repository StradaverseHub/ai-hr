/**
 * Board 1472380d — what the component tests of the Overlapped Tables panel draw with: the tables and employees of the approved
 * picture, and a stand-in for the server that answers the panel's own question (the table to follow, the ticks, the search). Names
 * are examples only. The reader that gives the real ones is core/entitlement-overlap.ts.
 */
import type { EntitlementOverlapPage, OverlapMove, OverlapRow, OverlapTableView } from '../../lib/entitlement-overlap';
import type { SelectionOp } from '../../packs/leave/service';

export const OVERLAP_TODAY = '2026-12-30';
export const LEAVE_TYPE = { id: '00000000-0000-4000-8000-0000000000b0', name: 'Annual Leave' };
const table = (n: number, name: string, over: Partial<OverlapTableView> = {}): OverlapTableView => ({
  lineageId: `00000000-0000-4000-8000-0000000000b${n}`, name, validFrom: '2026-01-01', mode: 'criteria', criteria: {}, takenOut: 0, overlapping: 5, employees: 28, ...over,
});
export const JG1 = table(1, 'Standard Annual Leave, JG1');
export const ALL_STAFF = table(2, 'Standard Annual Leave, All Staff', { employees: 262 });
export const CHOSEN = table(3, 'Chosen by HR', { mode: 'named', employees: 5 });
export const NAMES = ['Aisyah Fictional', 'Bala Fictional', 'Chong Fictional', 'Dina Fictional', 'Edwin Fictional'];

export type OverlapAsk = { leaveTypeId: string; asOf: string; keepLineageId?: string | null; ops?: unknown; search?: string; after?: { name: string; id: string } | null; size?: number };

/** The overlap as the server holds it, and its answer to one question of the panel. */
export function overlapServer(over: {
  tables?: OverlapTableView[];
  names?: string[];
  /** Which of the tables hold an employee; all of them when it is not said. */
  heldBy?: (n: number) => OverlapTableView[];
  refusal?: OverlapMove['refusal'];
  /** The table whose employees can be saved again; the one to follow when it is not said. */
  balancesTable?: string | null;
  basis?: string;
  startsLater?: boolean;
  pageSize?: number;
} = {}) {
  const tables = over.tables ?? [JG1, ALL_STAFF];
  const names = over.names ?? NAMES;
  const held = names.map((name, n) => ({ id: `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`, name, code: `FX-${String(n + 1).padStart(4, '0')}`, tables: over.heldBy?.(n) ?? tables }));
  return (ask: OverlapAsk): { ok: true; value: EntitlementOverlapPage } => {
    const finds = (p: { name: string; code: string }, search: string) => `${p.name} ${p.code}`.toLowerCase().includes(search.trim().toLowerCase());
    const ticked = new Set<string>();
    for (const op of (ask.ops ?? []) as SelectionOp[]) {
      const of =
        op.kind === 'add' || op.kind === 'remove' ? op.employmentIds : op.kind === 'addFiltered' || op.kind === 'removeFiltered' ? held.filter((p) => finds(p, op.filter.search ?? '')).map((p) => p.id) : held.map((p) => p.id);
      for (const id of of) if (op.kind === 'add' || op.kind === 'addFiltered') ticked.add(id); else ticked.delete(id);
    }
    const inKeep = held.filter((p) => !ask.keepLineageId || p.tables.some((x) => x.lineageId === ask.keepLineageId));
    const chosen = inKeep.filter((p) => ticked.has(p.id));
    const listed = inKeep.filter((p) => finds(p, ask.search ?? ''));
    const from = ask.after ? listed.findIndex((p) => p.id === ask.after!.id) + 1 : 0;
    const shown = listed.slice(from, from + Math.max(ask.size ?? 0, over.pageSize ?? 50));
    const keep = tables.find((x) => x.lineageId === ask.keepLineageId);
    const rows: OverlapRow[] = shown.map((p) => ({
      employmentId: p.id, name: p.name, employeeCode: p.code, jobGrade: 'JG1', company: 'Fictional Trading', tables: p.tables.map(({ lineageId, name }) => ({ lineageId, name })), selected: ticked.has(p.id),
    }));
    const move: OverlapMove | null =
      keep && chosen.length
        ? {
            keep: { lineageId: keep.lineageId, name: keep.name },
            employees: chosen.length,
            from: tables.filter((x) => x !== keep).map((x) => {
              const leaving = chosen.filter((p) => p.tables.includes(x)).length;
              return { lineageId: x.lineageId, name: x.name, mode: x.mode, leaving, before: x.employees, after: x.employees - leaving };
            }).filter((x) => x.leaving > 0),
            kept: { before: keep.employees, after: keep.employees },
            balancesTable: over.balancesTable === undefined ? keep.name : over.balancesTable,
            refusal: over.refusal ?? null,
          }
        : null;
    return {
      ok: true,
      value: {
        leaveTypeId: ask.leaveTypeId, leaveTypeName: LEAVE_TYPE.name, asOf: ask.asOf, startsLater: over.startsLater ?? false, rows, more: from + shown.length < listed.length,
        overview: ask.after
          ? null
          : { basis: over.basis ?? 'basis-1', employees: held.length, tables, matching: listed.length, matchingSelected: listed.filter((p) => ticked.has(p.id)).length, selected: chosen.length, move },
      },
    };
  };
}
