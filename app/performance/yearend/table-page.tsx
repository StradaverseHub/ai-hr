import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { withTableDeps, type SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import { loadCalibTable } from '@/packs/performance/onehr/yearend-calib-table-service';
import { TableScreen } from './screens';

export type TableSearch = Promise<Record<string, string | string[] | undefined>>;

/** The BU CEO's and the calibrator's page; anyone without that seat gets not found. */
export async function TablePage({ seat, searchParams }: { seat: 'bu' | 'cg'; searchParams: TableSearch }) {
  await requireModule('performance');
  const q = await searchParams;
  const one = (key: string) => (typeof q[key] === 'string' ? (q[key] as string) : undefined);
  const axis = one('axis') === 'pot' ? 'pot' : 'pm';
  const asked: SeatPick = seat === 'bu'
    ? { seat, company: one('unit') }
    : { seat, groupId: one('group') === undefined ? undefined : Number(one('group')) };
  const view = await withTableDeps(asked, {}, async (tx, deps, options) => ({
    table: await loadCalibTable(tx, deps, axis), options, scopeKey: deps.scopeKey,
  }));
  if (!view) notFound();
  const param = seat === 'bu' ? 'unit' : 'group';
  const keyOf = (p: SeatPick) => (p.seat === 'bu' ? p.company ?? '' : String(p.groupId));
  // Pin the unit or group on every action, so it never falls back to another one.
  const chosen = view.options.find((o) => (seat === 'bu'
    ? (asked.seat === 'bu' && asked.company !== undefined ? o.key === asked.company : o === view.options[0])
    : `grp:${o.key}` === view.scopeKey));
  if (!chosen) notFound();
  const href = (p: SeatPick, a: string) => `?${param}=${encodeURIComponent(keyOf(p))}&axis=${a}`;
  return (
    <>
      <nav className="mb-4 flex flex-wrap gap-3 text-sm">
        {view.options.length > 1 && view.options.map((o) => (
          <Link key={o.key} href={href(o.pick, axis)} aria-current={o.key === chosen.key ? 'page' : undefined}>{o.label}</Link>
        ))}
        <Link href={href(chosen.pick, 'pm')} aria-current={axis === 'pm' ? 'page' : undefined}>Performance</Link>
        <Link href={href(chosen.pick, 'pot')} aria-current={axis === 'pot' ? 'page' : undefined}>Potential</Link>
      </nav>
      <TableScreen key={`${chosen.key}-${axis}`} axis={axis} pick={chosen.pick} table={view.table} nextHref={href(chosen.pick, 'pot')} />
    </>
  );
}
