/**
 * 45febbb2 — WHO IS CHOSEN FOR AN ENTITLEMENT TABLE, as its drawer holds it until Save: everyone who matches a group of filters, but for
 * the employees HR unticked, or a list of names. What one tick changes is decided here, away from the screen. Pure.
 *
 * TWO LISTS BESIDE A GROUP. `takeOut`: HR unticks them now. `putBack`: they were taken out before, and HR ticks them again. An employee
 * is in one of the two at most, and a tick that is undone leaves no trace: the choice is then the stored one again, so there is nothing
 * to save and nothing to ask about.
 */
import type { PutBack, SelectionCheckRow, SelectionOp } from '../packs/leave/service';
import type { GroupLimits } from './selection-limits';
import { SELECTION_IDS_PER_OP_MAX } from './selection-ops';

export type TableEmployeeChoice =
  | { mode: 'criteria'; criteria: GroupLimits; everyone: boolean; putBack?: PutBack; takeOut?: readonly string[] }
  | { mode: 'named'; ops: readonly SelectionOp[] };

/** What HR changed about single employees of a group. */
export type GroupTicks = { putBack: PutBack; takeOut: readonly string[] };
export const NO_TICKS: GroupTicks = { putBack: [], takeOut: [] };

/** One save takes no more employees out of a group (core/entitlement-selection.ts); for so many, HR chooses by name. */
export const TAKE_OUT_MAX = SELECTION_IDS_PER_OP_MAX;

type Ticked = Pick<SelectionCheckRow, 'employmentId' | 'takenOut'>;

/** `ticks` with this employee of the group ticked or not. `asOf`: the day the save takes effect; somebody HR took out from a later day
 *  is still in the group on it. */
export function tickInGroup(ticks: GroupTicks, row: Ticked, on: boolean, asOf: string): GroupTicks {
  const { employmentId: id } = row;
  const isOut = row.takenOut !== undefined && row.takenOut.from <= asOf;
  const takeOut = ticks.takeOut.filter((x) => x !== id);
  const back = ticks.putBack === 'all' ? ('all' as const) : ticks.putBack.filter((x) => x !== id);
  if (on) return { takeOut, putBack: isOut && back !== 'all' ? [...back, id] : back };
  return { takeOut: isOut && back !== 'all' ? takeOut : [...takeOut, id], putBack: back };
}

/** The group as By name starts from it: everyone it has, without the ones who are out of it. */
export function namesOfGroup(criteria: GroupLimits, ticks: GroupTicks): SelectionOp[] {
  return [
    { kind: 'addFiltered', filter: { criteria } },
    ...(ticks.putBack === 'all' ? [] : [{ kind: 'removeTakenOut' as const, except: [...ticks.putBack] }]),
    ...(ticks.takeOut.length ? [{ kind: 'remove' as const, employmentIds: [...ticks.takeOut] }] : []),
  ];
}

/**
 * Ticks by name without the ones that only say again what is stored. `stored`: whether an employee was ticked before HR's first tick.
 * After a change of everybody at once that is not known any more, so nothing is left out then.
 */
export function withoutUndone(ops: readonly SelectionOp[], stored: ReadonlyMap<string, boolean>): SelectionOp[] {
  if (ops.some((op) => op.kind !== 'add' && op.kind !== 'remove')) return [...ops];
  return ops.flatMap((op) => {
    if (op.kind !== 'add' && op.kind !== 'remove') return [];
    const employmentIds = op.employmentIds.filter((id) => stored.get(id) !== (op.kind === 'add'));
    return employmentIds.length ? [{ kind: op.kind, employmentIds }] : [];
  });
}

export const narrows = (limits: GroupLimits): boolean => Object.keys(limits).length > 0;

/** Nobody can come out of it: no filter and no "All active employees", or no name that is ticked. `stored`: what is saved has names. */
export function choosesNobody(choice: TableEmployeeChoice, storedNames = false): boolean {
  if (choice.mode === 'criteria') return !choice.everyone && !narrows(choice.criteria);
  return !storedNames && !choice.ops.some((op) => op.kind === 'add' || op.kind === 'addFiltered' || op.kind === 'addFromTable');
}

/** The choice as it is posted. The same choice is the same text, whatever order its filters and its employees were picked in. */
export function choiceText(choice: TableEmployeeChoice): string {
  if (choice.mode === 'named') return JSON.stringify({ mode: 'named', ops: choice.ops });
  const sorted = (list: readonly unknown[]) => [...list].sort((a, b) => (String(a) < String(b) ? -1 : 1));
  const criteria = Object.fromEntries(
    Object.entries(choice.criteria)
      .map(([name, value]) => [name, Array.isArray(value) ? sorted(value) : value] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const { putBack = [], takeOut = [] } = choice;
  return JSON.stringify({
    mode: 'criteria',
    criteria,
    everyone: choice.everyone,
    ...(putBack.length ? { putBack: putBack === 'all' ? putBack : sorted(putBack) } : {}),
    ...(takeOut.length ? { takeOut: sorted(takeOut) } : {}),
  });
}
