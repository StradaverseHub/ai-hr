'use server';

/**
 * The two questions of the employee picker (components/employee-picker.tsx), asked by Leave Adjustments (board 864b2f2d) and
 * Generate Entitlement (board ae9af453): a page of employees, and who a pasted list names. The leave approval templates ask
 * the first one too, with who has left (board bf9cab9e).
 *
 * Reads only. An HR administrator asks, and the administrator's own company access decides who is found
 * (core/employee-selection.ts). Each answers with a value, so the page keeps what HR typed. Measured with `observeStatements`
 * in test/employee-pick-read-budget-864b2f2d.test.ts (test/read-cost-ratchets/read-budget-registry.json).
 */
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import {
  resolvePastedEmployees,
  searchEmployeePicks,
  type EmployeePickPage,
  type PastedEmployees,
  type SelectionCursor,
} from '@/packs/leave/service';

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };

export async function searchEmployeePicksAction(input: { search: string; after: SelectionCursor | null; all?: boolean; left?: boolean }): Promise<Answer<EmployeePickPage>> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await searchEmployeePicks(s, input ?? {}) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

export async function readPastedEmployeesAction(input: { pasted: string }): Promise<Answer<PastedEmployees>> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await resolvePastedEmployees(s, input?.pasted) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}
