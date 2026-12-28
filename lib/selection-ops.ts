/**
 * 4a310717 — THE SELECT ELIGIBLE EMPLOYEES PANEL'S PENDING CHANGES, held in the browser as few of them as possible.
 *
 * The panel sends every change HR made since it opened, in order, with each search and with the save, and the server refuses a
 * list longer than `SELECTION_OPS_MAX` (core/employee-selection.ts). Ticks one by one used to be one change each, so the 41st
 * was refused. Neighbouring ticks now travel together, an employee keeping only their last one. Pure; both owners of the drawer
 * use it (components/employee-selection-drawer.tsx and the entitlement tables' own panel).
 */
import type { SelectionOp } from '../core/employee-selection';

/** Employees one change may name; the server refuses more. */
export const SELECTION_IDS_PER_OP_MAX = 500;

type IdOp = Extract<SelectionOp, { employmentIds: string[] }>;
const byId = (op: SelectionOp): op is IdOp => op.kind === 'add' || op.kind === 'remove';

/** `ops` with one more change. */
export function withSelectionOp(ops: readonly SelectionOp[], op: SelectionOp): SelectionOp[] {
  // Whatever was chosen before, nobody is now.
  if (op.kind === 'clear') return [op];
  if (!byId(op)) return [...ops, op];
  let start = ops.length;
  while (start > 0 && byId(ops[start - 1])) start -= 1;
  const last = new Map<string, IdOp['kind']>();
  for (const run of [...ops.slice(start), op]) if (byId(run)) for (const id of run.employmentIds) last.set(id, run.kind);
  const out = ops.slice(0, start);
  for (const kind of ['add', 'remove'] as const) {
    const ids = [...last].flatMap(([id, k]) => (k === kind ? [id] : []));
    for (let i = 0; i < ids.length; i += SELECTION_IDS_PER_OP_MAX) out.push({ kind, employmentIds: ids.slice(i, i + SELECTION_IDS_PER_OP_MAX) });
  }
  return out;
}
