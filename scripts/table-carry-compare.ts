/**
 * a32e894e Stage 2 — THE CARRY FORWARD COMPARISON, FOR OPERATORS. READ-ONLY.
 *
 * Prints, for one leave type of one tenant, what each entitlement table's carry forward would give its employees
 * today next to the leave type's own setting: per table the employee count, how many would carry the same / more /
 * less, the day totals, how many expiries differ, and at most three anonymised examples (service years and balance,
 * never a name or an id). It is the same service the Entitlement tables tab shows HR before they confirm
 * (core/table-carry.ts `compareTableCarry`): one resolver, one grouped balance read, no per-employee query.
 *
 * IT WRITES NOTHING. There is no --apply: switching a leave type is HR's confirmation on the screen, audited there.
 * Production runs need the owner's written permission and stay read-only (owner decision, 21 December 2026).
 *
 *   node --import tsx scripts/table-carry-compare.ts --tenant=<uuid> --leave-type=<uuid> [--as-of=YYYY-MM-DD] [--json]
 *
 * ENV: DATABASE_URL (the application role). The context is a system hr_admin principal of the named tenant, so row
 * security still scopes every read to that tenant.
 */
import type { SessionContext } from '../db/client';
import { compareTableCarry, type TableCarryComparison } from '../core/table-carry';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function arg(name: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3).trim() : '';
}

/** The comparison as printable lines (pure, so it is testable without a database). */
export function tableCarryComparisonLines(c: TableCarryComparison): string[] {
  const out = [
    `Carry forward comparison as at ${c.asOf} — ${c.employees} active employee(s); ${c.noTable} reached by no table.`,
    c.fromYear != null ? `Switch: tables used from leave year ${c.fromYear}.` : `Switch: not confirmed (next leave year that has not opened: ${c.nextYear}).`,
  ];
  for (const r of c.tables) {
    out.push(
      `- ${r.tableName}: ${r.employees} employee(s); same ${r.same}, more ${r.more}, less ${r.less}; ` +
        `days ${r.typeCarryDays.toFixed(2)} (type) vs ${r.tableCarryDays.toFixed(2)} (table); expiry differs ${r.expiryDiffers}`,
    );
    r.examples.forEach((x, i) =>
      out.push(`    example ${i + 1}: ${x.serviceYears} service year(s), balance ${x.balance} → ${x.typeCarry} today, ${x.tableCarry} by table`),
    );
  }
  return out;
}

async function main() {
  const tenantId = arg('tenant');
  const leaveTypeId = arg('leave-type');
  const asOf = arg('as-of');
  if (!UUID.test(tenantId) || !UUID.test(leaveTypeId) || (asOf && !ISO.test(asOf))) {
    console.error('usage: table-carry-compare --tenant=<uuid> --leave-type=<uuid> [--as-of=YYYY-MM-DD] [--json]');
    process.exit(2);
  }
  // No userId: a system principal. The comparison is not module-gated, so no entitlement snapshot is needed.
  const ctx: SessionContext = { tenantId, roles: ['hr_admin'] };
  const result = await compareTableCarry(ctx, { leaveTypeId, ...(asOf ? { asOf } : {}) });
  if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else for (const line of tableCarryComparisonLines(result)) console.log(line);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '')) {
  main()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    });
}
