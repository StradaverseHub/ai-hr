/**
 * 1472380d — A TABLE THAT IS BEING CREATED: what the one page of its creation holds and sends, and what the server answers. Types and
 * two constants, safe for the browser. The owner is core/entitlement-table-create.ts (exported through packs/leave/service); the page
 * is app/admin/leave-config/entitlement-tables/create-table.tsx.
 */
import type { TableCarry } from '../core/leave-table-carry';
import type { EntitlementOverlapPage } from './entitlement-overlap';

/** Stands for the table until it is created, wherever a table is named by its id. No stored table has it. */
export const NEW_TABLE_ID = 'ffffffff-ffff-4fff-bfff-fffffffffffe';

/** Decisions one creation may carry. Each settles the overlap of any number of employees. */
export const SETTLED_MAX = 20;

/** A name, a day and whom it is for: enough to say who would be in the table. `selection` is the choice of the Select Eligible
 *  Employees panel, `settled` HR's decisions; both are read as untrusted JSON. */
export type TableDraft = { leaveTypeId: string; name: string; validFrom: string; selection: unknown; settled: unknown };

/** Of the employees the new table shares with another: these ticks follow this table. `employees`: how many that was when HR decided. */
export type SettledOverlap<Op = unknown> = { keepLineageId: string; ops: Op[]; employees: number };

export type NewTableCheck = {
  /** The day its employees receive it, and every figure's day: its first day, or today when that has passed. */
  asOf: string;
  startsLater: boolean;
  /** What the figures rest on; a creation on another basis is refused. */
  basis: string;
  /** 10581fd1 — the leave type's own carry forward now, which the table has while HR sets none of its own. */
  typeCarry: TableCarry;
  /** Employees the choice holds. */
  matching: number;
  /** Of them, the employees who are in another table and for whom HR has not chosen one yet. `tables`: those other tables. */
  overlapping: { employees: number; tables: { lineageId: string; name: string; employees: number }[] };
  /** HR's decisions, in their order. */
  settled: { table: { lineageId: string; name: string }; employees: number }[];
  /** A decision no longer covers the employees it was made for: the overlap changed since, and HR chooses again. */
  settledChanged: boolean;
  /** Employees only in this table once it is created. */
  employees: number;
  /** What happens to the other tables: the ones some of its employees leave, by HR's choice or with `byEarlierGrade`. */
  leaving: { lineageId: string; name: string; employees: number; before: number; after: number }[];
  /** Of its employees, the ones who leave another table with nothing to choose: they keep an earlier Job Grade until a Leave Benefit
   *  Date, follow today's grade's table only because no table has the earlier one's employees, and now one does. */
  byEarlierGrade: number;
  /** Employees who have the leave type's only table today without being selected for it, and would have none. */
  losing: number;
  refusal: 'nobody' | 'company_needed' | 'out_of_scope' | 'emptied' | null;
  /** With `refusal` 'out_of_scope' or 'emptied': the other tables that stand in the way; empty when it is the new one. */
  refusedTables: string[];
};

/** One page of the employees still in the new table and another, and on the first page the figures. */
export type NewTableAnswer = { page: EntitlementOverlapPage; check: NewTableCheck | null };
