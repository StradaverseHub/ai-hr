/**
 * 1472380d — EMPLOYEES IN MORE THAN ONE ENTITLEMENT TABLE of a leave type, and HR's choice of the table they follow. Types and one
 * small rule, safe for the browser. The owner is core/entitlement-overlap.ts (exported through packs/leave/service); the screens
 * are the "Overlapped Tables" label on the table list and the panel it opens.
 */

/** Days one leave type is looked at: today, and the next days on which a table or a selection of it starts. */
export const OVERLAP_DAYS_MAX = 4;

type Dated = { validFrom: string; validTo: string | null };

/**
 * THE DAYS AN OVERLAP IS LOOKED FOR, the first one today. A table that starts on 1 January shares nobody with another one until
 * then, and HR has to be able to settle it before: so every day still to come on which a table or a selection starts is looked at
 * as well, the nearest ones first. The default table is never in anybody's way (D5), so its own starts add no day.
 */
export function overlapDays(p: {
  today: string;
  defaultLineageId: string | null;
  tables: readonly (Dated & { lineageId: string })[];
  selections: readonly (Dated & { templateLineageId: string })[];
}): string[] {
  const starts = [
    ...p.tables.filter((t) => t.lineageId !== p.defaultLineageId).map((t) => t.validFrom),
    ...p.selections.filter((s) => s.templateLineageId !== p.defaultLineageId).map((s) => s.validFrom),
  ].filter((day) => day > p.today);
  return [p.today, ...[...new Set(starts)].sort()].slice(0, OVERLAP_DAYS_MAX);
}

/** How many employees each table shares with another one, on one day. */
export type OverlapDay = { asOf: string; employees: number; perTable: { lineageId: string; overlapping: number }[] };

/** What the "Overlapped Tables" label of a table says: how many of its employees another table has too, and on which day. */
export type OverlapLabel = { employees: number; asOf: string };

/** Each table's label from the figures of the days looked at, the first one today: the earliest day it shares anybody. */
export function overlapLabels(days: readonly OverlapDay[]): Map<string, OverlapLabel> {
  const labels = new Map<string, OverlapLabel>();
  for (const { asOf, perTable } of days) {
    for (const { lineageId, overlapping } of perTable) if (overlapping > 0 && !labels.has(lineageId)) labels.set(lineageId, { employees: overlapping, asOf });
  }
  return labels;
}

/** Opens the overlap panel of the leave type on screen, for one of its days. */
export const overlapHash = (asOf: string): string => `#overlaps-${asOf}`;
export const overlapDayOfHash = (hash: string): string | null => /^#overlaps-(\d{4}-\d{2}-\d{2})$/.exec(hash)?.[1] ?? null;

/** Employees HR took out of one table's selection, from a day on (that selection's first day at the earliest, and today). */
export type TakenOutCount = { ruleId: string; from: string; employees: number };

/** One table that shares an employee with another. */
export type OverlapTableView = {
  lineageId: string;
  name: string;
  /** The first day of the version in force on the panel's day: the list's Effective Date. */
  validFrom: string;
  /** How it takes its employees. An older table may have several; its first one that is in force. */
  mode: 'criteria' | 'named';
  criteria: Record<string, unknown>;
  /** Employees HR took out of it already. */
  takenOut: number;
  /** Its employees who are in another table too. */
  overlapping: number;
  /** The employees its selection holds, those in another table included. */
  employees: number;
};

export type OverlapRow = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  jobGrade: string | null;
  company: string;
  tables: { lineageId: string; name: string }[];
  /** Ticked, with the changes not saved yet. */
  selected: boolean;
};

/** What Follow This Table would do with the ticked employees. */
export type OverlapMove = {
  keep: { lineageId: string; name: string };
  employees: number;
  /** The tables they leave: how many of them each one holds, and its employees before and after. */
  from: { lineageId: string; name: string; mode: 'criteria' | 'named'; leaving: number; before: number; after: number }[];
  /** The table they follow. Nobody joins it: it holds them already. */
  kept: { before: number; after: number };
  /**
   * One of these tables, the one they follow first, whose employees this administrator can save as they stand once the move is made.
   * That save works the balances out again, which nothing does by itself on a day still to come. Null: none of them can be saved so.
   */
  balancesTable: string | null;
  /** Why it cannot be done as ticked, with the tables that stand in the way. */
  refusal: { code: 'out_of_scope' | 'table_emptied'; tables: string[] } | null;
};

export type OverlapOverview = {
  /** What the panel's figures rest on; a write on another basis is refused. */
  basis: string;
  /** Employees in more than one table, exact, of the companies this administrator may view. */
  employees: number;
  tables: OverlapTableView[];
  /** Of them, the employees the list shows: in the table to follow, and matching the search. Exact. */
  matching: number;
  /** Of those, the ticked ones: all of them is what "Select all" shows. */
  matchingSelected: number;
  /** Ticked, and in the table to follow when one is chosen, whatever the search. */
  selected: number;
  /** Null until a table is chosen and an employee is ticked. */
  move: OverlapMove | null;
};

export type EntitlementOverlapPage = {
  leaveTypeId: string;
  leaveTypeName: string;
  asOf: string;
  startsLater: boolean;
  rows: OverlapRow[];
  more: boolean;
  /** Null on the next pages, which only read rows. */
  overview: OverlapOverview | null;
};
