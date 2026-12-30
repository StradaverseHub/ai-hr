import { notFound } from 'next/navigation';
import { requireModule } from '@/lib/authz';
import { releaseBoard, type ReleaseFilters } from '@/packs/performance/onehr/yearend-release-host';
import { ReleaseBoard, type BoardCell, type BoardPerson } from './screen';

type Query = Record<'period' | 'bg' | 'bu' | 'dept' | 'status', string | string[] | undefined>;

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** The super admin's result release board; anyone else gets not found. */
export default async function YearendReleasePage({ searchParams }: { searchParams: Promise<Query> }) {
  await requireModule('performance');
  const q = await searchParams;
  const filters: ReleaseFilters = { period: one(q.period), bg: one(q.bg), bu: one(q.bu), dept: one(q.dept), status: one(q.status) };
  const view = await releaseBoard(filters);
  if (!view) notFound();
  const names = view.labelNames as Readonly<Record<string, string>>;
  type Row = (typeof view.rows)[number];
  const band = (x: Row['pm']): BoardCell | null => x && {
    text: String(x.band), title: names[String(x.band)] ?? String(x.band), stage: String(x.stage ?? ''),
    final: x.final, leadersAt: x.leaders_at, releasedAt: x.released_at,
  };
  const people: BoardPerson[] = view.rows.map((r) => ({
    id: r.u.id,
    name: String(r.u.full_name ?? ''),
    meta: [r.u.department, r.u.job_grade ? `Grade ${r.u.job_grade}` : ''].filter(Boolean).join(' · '),
    lm: r.leaders.lm, hod: r.leaders.hod, buceo: r.leaders.buceo,
    pm: band(r.pm),
    pot: band(r.pot),
    talent: r.talent && {
      text: r.talent.cat.name, title: r.talent.cat.name, stage: r.talent.stage,
      final: r.talent.final, leadersAt: r.talent.leaders_at, releasedAt: r.talent.released_at,
    },
  }));
  return (
    <ReleaseBoard
      periods={view.periods.map((p) => ({ id: p.id, name: String(p.name) }))}
      period={view.period ? { id: view.period.id, name: String(view.period.name) } : null}
      hasCycle={!!view.cyc}
      people={people}
      counts={{
        all: view.counts.all ?? 0, ready: view.counts.ready ?? 0, with_leaders: view.counts.with_leaders ?? 0,
        to_emp: view.counts.to_emp ?? 0, notfinal: view.counts.notfinal ?? 0,
      }}
      midYear={view.midYear}
      noPot={view.noPot}
      bgs={view.bgs}
      bus={view.bus}
      filters={{ bg: view.fbg, bu: view.fbu, dept: view.fdept, status: view.fstatus }}
    />
  );
}
