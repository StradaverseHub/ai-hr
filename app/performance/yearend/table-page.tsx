import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { withTableDeps, type SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import { loadCalibTable, unlockTarget } from '@/packs/performance/onehr/yearend-calib-table-service';
import { TableScreen } from './screens';

export type TableSearch = Promise<Record<string, string | string[] | undefined>>;

/** The BU CEO's, calibrator's and BG CEO's page; anyone without that seat gets not found. */
export async function TablePage({ seat, searchParams }: { seat: 'bu' | 'cg' | 'bg'; searchParams: TableSearch }) {
  await requireModule('performance');
  const q = await searchParams;
  const one = (key: string) => (typeof q[key] === 'string' ? (q[key] as string) : undefined);
  const axis = one('axis') === 'pot' ? 'pot' : 'pm';
  const asked: SeatPick = seat === 'bu'
    ? { seat, company: one('unit') }
    : seat === 'bg' ? { seat, bg: one('bg'), company: one('unit') }
      : { seat, groupId: one('group') === undefined ? undefined : Number(one('group')) };
  const view = await withTableDeps(asked, {}, async (tx, deps, options) => {
    const whole = await loadCalibTable(tx, deps, axis);
    return {
      table: deps.show ? deps.show(axis, whole) : whole, unlock: await unlockTarget(tx, deps), options, scopeKey: deps.scopeKey,
      lockedOnTalentBox: deps.lockedOnTalentBox, waiting: await deps.waitingOn(axis),
      units: [...new Set(deps.people.map((p) => p.company).filter(Boolean))].sort(),
    };
  });
  if (!view) notFound();
  const param = seat === 'bu' ? 'unit' : seat === 'cg' ? 'group' : 'bg';
  const keyOf = (p: SeatPick) => (p.seat === 'bu' ? p.company ?? '' : p.seat === 'cg' ? String(p.groupId) : p.bg ?? '');
  const unit = asked.seat === 'bg' ? asked.company : undefined;
  // Pin the unit or group on every action, so it never falls back to another one.
  const chosen = view.options.find((o) => (seat === 'bu'
    ? (asked.seat === 'bu' && asked.company !== undefined ? o.key === asked.company : o === view.options[0])
    : seat === 'bg' ? o.key === view.scopeKey : `grp:${o.key}` === view.scopeKey));
  if (!chosen) notFound();
  const href = (p: SeatPick, a: string, u?: string) =>
    `?${param}=${encodeURIComponent(keyOf(p))}&axis=${a}${u ? `&unit=${encodeURIComponent(u)}` : ''}`;
  // The BG CEO's actions carry the business group and the unit shown.
  const pick: SeatPick = chosen.pick.seat === 'bg' ? { ...chosen.pick, company: unit } : chosen.pick;
  return (
    <>
      <nav className="mb-4 flex flex-wrap gap-3 text-sm">
        {view.options.length > 1 && view.options.map((o) => (
          <Link key={o.key} href={href(o.pick, axis)} aria-current={o.key === chosen.key ? 'page' : undefined}>{o.label}</Link>
        ))}
        {seat === 'bg' && [undefined, ...view.units].map((u) => (
          <Link key={u ?? ''} href={href(chosen.pick, axis, u)} aria-current={u === unit ? 'page' : undefined}>{u ?? 'All'}</Link>
        ))}
        <Link href={href(chosen.pick, 'pm', unit)} aria-current={axis === 'pm' ? 'page' : undefined}>Performance</Link>
        <Link href={href(chosen.pick, 'pot', unit)} aria-current={axis === 'pot' ? 'page' : undefined}>Potential</Link>
        {seat === 'bg' && <Link href={`/performance/yearend/talent-box/bg?bg=${encodeURIComponent(keyOf(chosen.pick))}`}>Talent Box</Link>}
      </nav>
      <TableScreen key={`${chosen.key}-${unit ?? ''}-${axis}`} axis={axis} pick={pick} table={view.table}
        nextHref={view.lockedOnTalentBox && axis === 'pot' ? `/performance/yearend/talent-box?${param}=${encodeURIComponent(keyOf(chosen.pick))}` : href(chosen.pick, 'pot', unit)}
        unlock={view.unlock} waiting={view.waiting} lockedOnTalentBox={view.lockedOnTalentBox} />
    </>
  );
}
