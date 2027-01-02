/**
 * Boards 4a310717, 45febbb2 — the server behind Employee Selection of an entitlement table, for the component and browser tests: the
 * answers of app/admin/leave/entitlements/templates/selection-actions.ts, and a small group of employees that answers as the real one
 * does (`groupOf`; the real one is core/entitlement-selection-check.ts, proven against Postgres in
 * test/entitlement-selection-check-4a310717.test.ts and test/entitlement-take-out-45febbb2.test.ts). Names are fictional.
 *
 *   vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);
 */
import { vi } from 'vitest';
import type { EntitlementSelectionCheck, EntitlementSelectionPage, SelectionCheckRow, SelectionOp, SelectionView } from '../../packs/leave/service';

export const SENIOR = { lineageId: '00000000-0000-4000-8000-0000000000a2', name: 'Senior Management' };
const field = (name: string, label: string, options: [string, string][]) => ({ name, label, options: options.map(([value, l]) => ({ value, label: l })) });
export const FILTERS = [
  field('companyIds', 'Company', [['c1', 'Fictional Trading'], ['c2', 'Fictional Foods']]),
  field('departmentIds', 'Department', [['d1', 'Operations']]),
  field('gradeIds', 'Job Grade', [['g1', 'G3'], ['g2', 'G4'], ['g3', 'G5']]),
  field('employmentTypes', 'Employment Type', [['full_time', 'Full-time']]),
];
export const LIMITS = [field('hiredFrom', 'Hired on or after', []), field('minYearsOfService', 'Years of service at least', []), field('genders', 'Gender', [['female', 'Female']])];

const NONE = { before: 0, after: 0, joining: 0, leaving: 0 };
export const tableLine = (table: { lineageId: string; name: string }, over: Partial<typeof NONE> = {}) => ({ ...table, ...NONE, ...over });
export const selectionRow = (n: number, over: Partial<SelectionCheckRow> = {}): SelectionCheckRow => ({
  employmentId: `e${n}`, name: `Fictional Person ${n}`, employeeCode: `FX-${n}`, company: 'Fictional Trading', jobGrade: 'G4', selected: false, tableNow: null, tableAfter: null, other: null, ...over,
});
/** Nothing changes for anybody, unless the test says so. */
export const selectionCheck = (over: Partial<EntitlementSelectionCheck> = {}): EntitlementSelectionCheck => ({
  asOf: '2027-01-01', startsLater: false, basis: 'basis-1', chosen: 12, inOther: { employees: 0, tables: [] }, joining: 0, leaving: { employees: 0, to: [] },
  withoutTable: { ...NONE, before: 9, after: 9 }, tables: [], later: null, refusal: null, someCompaniesOnly: false, ...over,
});
type Answer = { ok: true; value: EntitlementSelectionPage };
export const selectionPage = (over: Partial<EntitlementSelectionPage> = {}): Answer => {
  const check = over.check === undefined ? selectionCheck() : over.check;
  return { ok: true, value: { rows: [], more: false, matching: check?.chosen ?? 0, ticks: { selected: check?.chosen ?? 0, selectable: 0 }, check, ...over } };
};

/** What the screen asks the server (searchEntitlementSelectionAction). */
export type SelectionAsk = {
  templateLineageId?: string;
  newTable?: { leaveTypeId: string; name: string; validFrom: string };
  selection: { mode: 'criteria'; criteria: Record<string, unknown>; everyone: boolean; putBack?: 'all' | readonly string[]; takeOut?: readonly string[] } | { mode: 'named'; ops: readonly SelectionOp[] };
  filter: { search?: string; criteria?: Record<string, unknown> };
  view: SelectionView;
  after: { name: string; id: string } | null;
  size?: number;
  figuresOnly?: boolean;
};

export const selectionActions = {
  searchEntitlementSelectionAction: vi.fn(async (_ask: SelectionAsk): Promise<Answer | { ok: false; error: string }> => selectionPage()),
  saveEntitlementSelectionAction: vi.fn(),
  listEntitlementSelectionSourcesAction: vi.fn(async (_ask: unknown): Promise<unknown> => ({ ok: true, value: [] })),
  listEntitlementTableEmployeesAction: vi.fn(),
};

/**
 * One group of `size` employees, all of them in `table` today but for the ones HR took out before (`out`, by number). Every filter finds
 * all of them, a search narrows by name. `hold`, when a test sets it, keeps the next answers back.
 */
export function groupOf(table: { lineageId: string; name: string }, { size = 60, out = [] }: { size?: number; out?: number[] } = {}) {
  const people = Array.from({ length: size }, (_, n) => ({ id: `e${n}`, name: `Fictional Person ${String(n).padStart(4, '0')}`, n }));
  const wasOut = new Set(out.map((n) => `e${n}`));
  const server = {
    hold: null as Promise<void> | null,
    asked: [] as SelectionAsk[],
    /** Whom a choice has, by the rules of the real one. */
    chosen(selection: SelectionAsk['selection']): Set<string> {
      if (selection.mode === 'criteria') {
        const { putBack = [], takeOut = [] } = selection;
        return new Set(people.filter(({ id }) => !takeOut.includes(id) && (!wasOut.has(id) || putBack === 'all' || putBack.includes(id))).map(({ id }) => id));
      }
      const on = new Set<string>();
      for (const op of selection.ops) {
        if (op.kind === 'clear') on.clear();
        else if (op.kind === 'add') op.employmentIds.forEach((id) => on.add(id));
        else if (op.kind === 'remove') op.employmentIds.forEach((id) => on.delete(id));
        else if (op.kind === 'removeTakenOut') wasOut.forEach((id) => (op.except.includes(id) ? null : on.delete(id)));
        else if (op.kind === 'addFiltered' || op.kind === 'removeFiltered') {
          for (const { id, name } of people) if (name.toLowerCase().includes((op.filter.search ?? '').toLowerCase())) { if (op.kind === 'addFiltered') on.add(id); else on.delete(id); }
        }
      }
      return on;
    },
    answer: async (ask: SelectionAsk): Promise<Answer> => {
      server.asked.push(ask);
      await server.hold;
      const on = server.chosen(ask.selection);
      const criteria = ask.selection.mode === 'criteria' ? ask.selection : null;
      const isOut = (id: string) => (wasOut.has(id) || criteria?.takeOut?.includes(id) === true) && !on.has(id);
      const found = people.filter(({ name }) => name.toLowerCase().includes((ask.filter.search ?? '').toLowerCase()));
      const listed = found.filter(({ id }) => (ask.view === 'chosen' ? on.has(id) : ask.view === 'takenOut' ? isOut(id) : ask.view === 'leaving' || ask.view === 'losing' || ask.view === 'noTable' ? !wasOut.has(id) && !on.has(id) : ask.view === 'joining' ? wasOut.has(id) && on.has(id) : ask.view !== 'inOther'));
      const from = ask.after ? listed.findIndex(({ id }) => id === ask.after!.id) + 1 : 0;
      const size = ask.size ?? 50;
      const shown = ask.figuresOnly ? [] : listed.slice(from, from + size);
      const leaving = people.filter(({ id }) => !wasOut.has(id) && !on.has(id)).length;
      const joining = people.filter(({ id }) => wasOut.has(id) && on.has(id)).length;
      const before = people.length - wasOut.size;
      const isLimited = wasOut.size > 0 || (criteria?.takeOut?.length ?? 0) > 0;
      return {
        ok: true,
        value: {
          rows: shown.map(({ id, name, n }) => selectionRow(n, {
            employmentId: id, name, selected: on.has(id), tableNow: wasOut.has(id) ? null : table, tableAfter: on.has(id) ? table : null,
            ...(wasOut.has(id) ? { takenOut: { from: '2026-06-01', puttingBack: on.has(id) } } : {}), ...(criteria ? { inGroup: true as const } : {}),
          })),
          more: !ask.figuresOnly && from + size < listed.length,
          matching: ask.figuresOnly ? null : listed.length,
          ticks: ask.after ? null : { selected: found.filter(({ id }) => on.has(id)).length, selectable: found.filter(({ id }) => !on.has(id)).length },
          check: ask.after ? null : selectionCheck({
            basis: 'basis-group', chosen: on.size, joining, leaving: { employees: leaving, to: leaving ? [{ table: null, employees: leaving }] : [] },
            withoutTable: { before: wasOut.size, after: people.length - on.size, joining: leaving, leaving: joining }, tables: [tableLine(table, { before, after: on.size, joining, leaving })],
            ...(criteria && isLimited ? { takenOut: { staying: people.length - on.size, puttingBack: joining } } : {}),
          }),
        },
      };
    },
  };
  return server;
}
