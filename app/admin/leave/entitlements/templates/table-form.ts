/**
 * 10581fd1 — WHAT THE FORM OF AN ENTITLEMENT TABLE POSTS, read in one place for both ways it is saved: the table's own action on the
 * Entitlement Tables page (./actions.ts) and the leave type's one Save (app/admin/actions.ts saveLeaveTypeTabAction).
 *
 * Reading only: the service checks every value (core/entitlement-template.ts).
 */
import type { ServiceBand } from '@/core/leave-compute';
import { tableCarryFromForm, type TableCarry } from '@/core/leave-table-carry';

/** The bands the client editor posts as one JSON field (the existing band editors' own convention). */
function bandsFrom(fd: FormData): ServiceBand[] {
  const raw = String(fd.get('serviceBands') ?? '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // A parse failure is a broken client, not a validation message the operator can act on — but it must
    // still read as a sentence rather than "Unexpected token < in JSON". `validateServiceBands` inside the
    // service will reject the empty array with the real message.
    parsed = [];
  }
  return Array.isArray(parsed) ? (parsed as ServiceBand[]) : [];
}

export type EntitlementTableForm = { lineageId: string; name: string; serviceBands: ServiceBand[]; validFrom: string; carry: TableCarry | undefined };

/** a32e894e Stage 2 — `carry` is the table's own Carry Forward when the form carried that section, else the table keeps its
 *  carry. Read by the pure reader the service's validator pairs with. */
export function entitlementTableFrom(fd: FormData): EntitlementTableForm {
  return {
    lineageId: String(fd.get('lineageId') ?? ''),
    name: String(fd.get('name') ?? ''),
    serviceBands: bandsFrom(fd),
    validFrom: String(fd.get('validFrom') ?? ''),
    carry: tableCarryFromForm((name) => {
      const v = fd.get(name);
      return v == null ? null : String(v);
    }),
  };
}
