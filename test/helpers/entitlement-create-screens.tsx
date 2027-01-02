/**
 * Board 1472380d — what the component tests of the page that creates an entitlement table draw with: the leave type and tables of the
 * approved picture, and a stand-in for the server that answers the page's question (whom the table would hold, who is in another one
 * too, and what HR's choices do about it). Names are examples only. The reader that gives the real ones is
 * core/entitlement-table-create.ts.
 */
import type { ComponentProps } from 'react';
import type { TableDrawer } from '../../app/admin/leave-config/entitlement-tables/table-drawer';
import type { EntitlementOverlapPage, OverlapRow } from '../../lib/entitlement-overlap';
import { NEW_TABLE_ID, type NewTableAnswer, type NewTableCheck, type SettledOverlap, type TableDraft } from '../../lib/entitlement-table-draft';
import type { SelectionOp } from '../../packs/leave/service';
import { ALL_STAFF, LEAVE_TYPE, NAMES } from './entitlement-overlap-screens';

export const CREATE_TODAY = '2027-01-01';
export const GROUP = { mode: 'criteria' as const, criteria: { companyIds: ['c1'], gradeIds: ['g1'] }, everyone: false };
export const FILTER_FIELDS = [
  { name: 'companyIds', label: 'Company', options: [{ value: 'c1', label: 'Cendana Office' }, { value: 'c2', label: 'Cendana Works' }] },
  { name: 'gradeIds', label: 'Job Grade', options: [{ value: 'g1', label: 'JG1' }, { value: 'g2', label: 'JG2' }] },
];
/** The leave type's own carry forward. */
export const TYPE_CARRY: ComponentProps<typeof TableDrawer>['seedCarry'] = { method: 'fixed', days: 5, percent: null, expiryMode: 'months', expiryMonths: 3, expiryMonth: null, expiryDay: null };
/** The drawer of the Entitlement Table step: it opens by the address (`?newTable=1`, `?editTemplate=<table>`). */
export const drawerProps = (over: Partial<ComponentProps<typeof TableDrawer>> = {}): ComponentProps<typeof TableDrawer> => ({
  leaveType: LEAVE_TYPE,
  today: CREATE_TODAY,
  maxTiers: 20,
  ownTierRules: null,
  seedCarry: TYPE_CARRY,
  carryFromYear: null,
  filterFields: FILTER_FIELDS,
  limitFields: FILTER_FIELDS,
  listed: [{ lineageId: ALL_STAFF.lineageId, validFrom: '2026-01-01', until: null, eligibility: 'All active employees' }],
  tables: [],
  create: { reach: null },
  ...over,
});

export type CreateAsk = { draft: TableDraft; keepLineageId?: string | null; ops?: unknown; search?: string; after?: { name: string; id: string } | null; size?: number };

/** `matching` employees match, the ones in `names` are in the other table too. */
export function createServer(over: { matching?: number; names?: string[]; other?: { lineageId: string; name: string; employees: number }; basis?: string; check?: Partial<NewTableCheck> } = {}) {
  const names = over.names ?? NAMES;
  const other = over.other ?? ALL_STAFF;
  const matching = over.matching ?? 28;
  const people = names.map((name, n) => ({ id: `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`, name, code: `FX-${String(n + 1).padStart(4, '0')}` }));
  const ticks = (ops: SelectionOp[], of: typeof people) => {
    const on = new Set<string>();
    for (const op of ops) {
      if (op.kind === 'clear') on.clear();
      else if (op.kind === 'add' || op.kind === 'remove') for (const id of op.employmentIds) if (op.kind === 'add') on.add(id); else on.delete(id);
      else if (op.kind === 'addFiltered' || op.kind === 'removeFiltered') for (const p of of.filter((x) => x.name.toLowerCase().includes((op.filter.search ?? '').toLowerCase()))) if (op.kind === 'addFiltered') on.add(p.id); else on.delete(p.id);
    }
    return of.filter((p) => on.has(p.id));
  };
  const nameOf = (lineageId: string, draft: TableDraft) => (lineageId === NEW_TABLE_ID ? draft.name : other.name);
  return (ask: CreateAsk): { ok: true; value: NewTableAnswer } => {
    const { draft } = ask;
    const chosen = draft.selection !== null;
    let open = chosen ? people : [];
    const decided = (draft.settled as SettledOverlap<SelectionOp>[]).map((s) => {
      const them = ticks(s.ops, open);
      open = open.filter((p) => !them.includes(p));
      return { keep: s.keepLineageId, employees: them.length, was: s.employees };
    });
    const following = (lineageId: string) => decided.filter((d) => d.keep === lineageId).reduce((n, d) => n + d.employees, 0);
    const listed = open.filter((p) => p.name.toLowerCase().includes((ask.search ?? '').toLowerCase()));
    const ticked = ticks((ask.ops ?? []) as SelectionOp[], open);
    const tables = [
      { lineageId: NEW_TABLE_ID, name: draft.name, validFrom: draft.validFrom, employees: matching },
      { lineageId: other.lineageId, name: other.name, validFrom: '2026-01-01', employees: other.employees },
    ].map((x) => ({ ...x, mode: 'criteria' as const, criteria: {}, takenOut: 0, overlapping: open.length }));
    const keep = tables.find((x) => x.lineageId === ask.keepLineageId);
    const rows: OverlapRow[] = listed.map((p) => ({
      employmentId: p.id, name: p.name, employeeCode: p.code, jobGrade: 'JG1', company: 'Cendana Office', tables: tables.map(({ lineageId, name }) => ({ lineageId, name })), selected: ticked.includes(p),
    }));
    const basis = over.basis ?? 'basis-1';
    const page: EntitlementOverlapPage = {
      leaveTypeId: draft.leaveTypeId, leaveTypeName: LEAVE_TYPE.name, asOf: draft.validFrom, startsLater: draft.validFrom > CREATE_TODAY, rows, more: false,
      overview: ask.after
        ? null
        : {
            basis, employees: open.length, tables: open.length ? tables : [], matching: listed.length, matchingSelected: listed.filter((p) => ticked.includes(p)).length, selected: ticked.length,
            move:
              keep && ticked.length
                ? {
                    keep: { lineageId: keep.lineageId, name: keep.name },
                    employees: ticked.length,
                    from: tables.filter((x) => x !== keep).map((x) => ({ lineageId: x.lineageId, name: x.name, mode: x.mode, leaving: ticked.length, before: x.employees, after: x.employees - ticked.length })),
                    kept: { before: keep.employees, after: keep.employees },
                    balancesTable: null,
                    refusal: null,
                  }
                : null,
          },
    };
    const joining = following(NEW_TABLE_ID);
    const check: NewTableCheck = {
      asOf: draft.validFrom, startsLater: draft.validFrom > CREATE_TODAY, basis,
      matching: chosen ? matching : 0,
      overlapping: { employees: open.length, tables: open.length ? [{ lineageId: other.lineageId, name: other.name, employees: open.length }] : [] },
      settled: decided.map((d) => ({ table: { lineageId: d.keep, name: nameOf(d.keep, draft) }, employees: d.employees })),
      settledChanged: decided.some((d) => d.employees !== d.was),
      employees: chosen ? matching - open.length - following(other.lineageId) : 0,
      leaving: joining ? [{ lineageId: other.lineageId, name: other.name, employees: joining, before: other.employees, after: other.employees - joining }] : [],
      byEarlierGrade: 0, losing: 0, refusal: null, refusedTables: [], typeCarry: TYPE_CARRY,
      ...over.check,
    };
    return { ok: true, value: { page, check: ask.after ? null : check } };
  };
}
