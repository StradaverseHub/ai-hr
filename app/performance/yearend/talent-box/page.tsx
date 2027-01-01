import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { withTableDeps, type SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import { loadTalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';
import { loadStepState, showsStep } from '@/packs/performance/onehr/yearend-talent-box-step';
import { TalentBoxScreen } from './screen';

/** The BU CEO's and the calibrator's Talent Box; anyone without either seat gets not found. */
export default async function YearendTalentBoxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('performance');
  const q = await searchParams;
  const one = (key: string) => (typeof q[key] === 'string' ? (q[key] as string) : undefined);
  const unit = one('unit');
  const group = one('group');
  const asked: SeatPick[] = group !== undefined ? [{ seat: 'cg', groupId: Number(group) }]
    : unit !== undefined ? [{ seat: 'bu', company: unit }]
      : [{ seat: 'bu' }, { seat: 'cg' }];
  const load = (pick: SeatPick) => withTableDeps(pick, {}, async (tx, deps, options) => ({
    box: await loadTalentBox(tx, deps), options, scopeKey: deps.scopeKey, seat: deps.seat, isSuper: deps.access.isSuper,
    step: await loadStepState(tx, deps.cycle.id, deps.scopeKey, deps.businessGroup),
  }));
  let view: Awaited<ReturnType<typeof load>> = null;
  for (const pick of asked) if ((view = await load(pick))) break;
  if (!view) notFound();
  // Never show another unit or group than the one asked for.
  const chosen = view.options.find((o) => (view.seat === 'cg' ? `grp:${o.key}` === view.scopeKey
    : unit === undefined ? o === view.options[0] : o.key === unit));
  if (!chosen) notFound();
  // A person holding both seats gets the other seat's buttons too.
  const other = await withTableDeps({ seat: view.seat === 'bu' ? 'cg' : 'bu' }, {}, async (_tx, _deps, options) => options);
  const all = [...view.options, ...(other ?? [])];
  const hrefOf = (p: SeatPick) => (p.seat === 'bu' ? `?unit=${encodeURIComponent(p.company ?? '')}`
    : p.seat === 'cg' ? `?group=${p.groupId ?? ''}` : '');
  const nav = all.length > 1 ? (
    <nav className="mt-3 flex flex-wrap items-center gap-2 overflow-x-auto text-sm">
      <span className="text-muted-foreground">{all.every((o) => o.pick.seat === 'cg') ? 'Group' : 'BU'}</span>
      {all.map((o) => {
        const on = o.pick.seat === chosen.pick.seat && o.key === chosen.key;
        return (
          <Link key={`${o.pick.seat}-${o.key}`} href={hrefOf(o.pick)} aria-current={on ? 'page' : undefined}
            className={`rounded-full border px-3 py-1 ${on ? 'bg-primary text-primary-foreground' : ''}`}>{o.label}</Link>
        );
      })}
    </nav>
  ) : null;
  return (
    <>
      {view.isSuper && (
        <div className="flex justify-end text-sm"><Link href="/performance/yearend/talent-box/people">Who locks here</Link></div>
      )}
      <TalentBoxScreen key={`${view.seat}-${chosen.key}`} pick={chosen.pick} unit={chosen.label} nav={nav} box={view.box}
        step={showsStep(view.step) ? view.step : null} />
    </>
  );
}
