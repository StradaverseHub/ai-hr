import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { talentCategory } from '@/packs/performance/onehr/yearend-talent-move-model';
import { YEAR_BOX_LEVELS, YEAR_BOX_NAMES, type YearBoxPerson } from '@/packs/performance/onehr/talent-pool-model';
import { loadTalentPoolYearBox } from '@/packs/performance/onehr/talent-pool-service';

const PATH = '/performance/yearend/talent-pool';
const LEVEL = { 1: 'levelLow', 2: 'levelMid', 3: 'levelHigh' } as const;
/** One band of each level, enough to name the box. */
const PERFORMANCE = { 1: 'BE', 2: 'ME', 3: 'AE' } as const, POTENTIAL = { 1: 'Low', 2: 'Mid', 3: 'High' } as const;
const share = (n: number, of: number) => `${of ? Math.round((n * 100) / of) : 0}%`;
const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`;
const th = 'px-3 py-2 text-left font-medium', td = 'px-3 py-2 align-top';

/** One released year's Talent Box of a CEO seat's own people, read only. The only page that shows an earlier year's status. */
export default async function TalentPoolBoxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { year: y, unit: u, box: b } = await searchParams;
  if ([y, u, b].some(Array.isArray) || (y && !/^\d{4}$/.test(String(y)))) notFound();
  const d = await loadTalentPoolYearBox(s, { year: y ? Number(y) : null, unit: u ? String(u) : null, box: b ? String(b) : null });
  if (!d) notFound();
  const t = await getTranslations('onehr.talentPool');
  const year = String(d.year);
  const link = (to: { year?: number; unit?: string | null; box?: string | null }) => {
    const next = { year: d.year, unit: d.unit, box: null, ...to };
    return `${PATH}/box?${new URLSearchParams([['year', String(next.year)], ...(next.unit ? [['unit', next.unit]] : []), ...(next.box ? [['box', next.box]] : [])])}`;
  };
  const peopleIn = (pot: number, perf: number) => d.boxes.find((x) => x.key === `${pot},${perf}`)!.people;
  const nameOf = (pot: 1 | 2 | 3, perf: 1 | 2 | 3) => talentCategory(PERFORMANCE[perf], POTENTIAL[pot]);
  const name = (p: YearBoxPerson, cls: string) => (p.inPool
    ? <Link href={`${PATH}/${p.id}`} prefetch={false} className={`${cls} hover:text-primary`}>{p.name}</Link> : <span className={cls}>{p.name}</span>);
  const rest = d.total - d.placed - d.bare;
  const open = d.boxes.find((x) => x.key === d.box);
  const [openPot, openPerf] = (d.box ?? '1,1').split(',').map(Number) as [1 | 2 | 3, 1 | 2 | 3];

  return <div className="mx-auto max-w-6xl space-y-6">
    <PageHeader back={{ href: PATH, label: t('title') }} title={t('boxTitle')}
      description={d.kept ? t('boxKept', { year }) : d.releasedOn ? t('released', { year, date: d.releasedOn }) : t('year', { year })} />
    <p className="text-sm text-muted-foreground">{t('boxInfo', { year })}</p>
    {d.years.length > 1 && <nav aria-label={t('boxYears')} className="flex flex-wrap items-center gap-2">
      {d.years.map((x) => <Link key={x} href={link({ year: x, unit: null })} prefetch={false} aria-current={x === d.year ? 'page' : undefined} className={chip(x === d.year)}>{x}</Link>)}
    </nav>}
    {d.units.length > 1 && <nav aria-label={t('unit')} className="flex flex-wrap items-center gap-2">
      {[null, ...d.units].map((x) => <Link key={x ?? ''} href={link({ unit: x })} prefetch={false} aria-current={x === d.unit ? 'page' : undefined} className={chip(x === d.unit)}>{x ?? t('anyUnit')}</Link>)}
    </nav>}
    {d.placed === 0 ? <div className="rounded-md border border-border p-5 text-sm">
      <p className="font-medium">{t('boxNone', { year })}</p>
      <p className="mt-1 text-muted-foreground">{t('boxNoneHint', { year })}</p>
    </div> : <>
      <p className="text-sm">{[t('boxPlaced', { placed: d.placed, total: d.total }), rest > 0 ? t(d.kept ? 'boxRestKept' : 'boxRest', { n: rest }) : null,
        d.bare ? t('boxBare', { n: d.bare }) : null].filter(Boolean).join(' · ')}</p>
      {open ? <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-semibold">{nameOf(openPot, openPerf)} <span className="font-normal text-muted-foreground">
            {t('potential')} {t(LEVEL[openPot])} · {t('performance')} {t(LEVEL[openPerf])} · {open.people.length}</span></h2>
          <Link href={link({})} prefetch={false} className={chip(false)}>{t('boxClose')}</Link>
        </div>
        {open.people.length === 0 ? <p className="text-sm text-muted-foreground">{t('boxEmpty')}</p> : <div className="max-h-[32rem] overflow-auto border-y border-border">
          <table className="w-full min-w-[40rem] table-fixed text-sm">
            <thead className="sticky top-0 bg-card"><tr>
              <th scope="col" className={`${th} w-1/3`}>{t('name')}</th><th scope="col" className={th}>{t('department')}</th>
              {d.units.length > 1 && <th scope="col" className={th}>{t('unit')}</th>}
              <th scope="col" className={`${th} w-32`}>{t('performance')}</th><th scope="col" className={`${th} w-40`}>{t('status')}</th>
            </tr></thead>
            <tbody>{open.people.map((p) => <tr key={p.id} className="border-t border-border">
              <td className={td}>{name(p, 'font-medium')}{p.title && <span className="block text-xs text-muted-foreground">{p.title}</span>}</td>
              <td className={td}>{p.department}</td>{d.units.length > 1 && <td className={td}>{p.unit}</td>}
              <td className={td}>{p.performance}</td><td className={td}>{p.status}</td>
            </tr>)}</tbody>
          </table>
        </div>}
      </section> : <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] gap-2">
        {([3, 2, 1] as const).map((pot) => {
          const row = YEAR_BOX_LEVELS.reduce((n, perf) => n + peopleIn(pot, perf).length, 0);
          return [<div key={pot} className="self-center pr-2 text-xs"><b className="block">{t(LEVEL[pot])}</b>{row} · {share(row, d.placed)}</div>,
            ...YEAR_BOX_LEVELS.map((perf) => {
              const here = peopleIn(pot, perf), more = here.length - YEAR_BOX_NAMES;
              return <div key={`${pot},${perf}`} className="min-h-28 rounded-[10px] border border-border px-2.5 py-[7px]">
                <Link href={link({ box: `${pot},${perf}` })} prefetch={false} className="block hover:text-primary">
                  <span className="block text-xs font-bold">{nameOf(pot, perf)}</span>
                  <b className="text-2xl">{here.length}</b> <span className="text-xs">{share(here.length, d.placed)}</span>
                </Link>
                {here.length > 0 && <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs">
                  {here.slice(0, YEAR_BOX_NAMES).map((p) => <li key={p.id}>{name(p, 'block truncate')}</li>)}
                  {more > 0 && <li><Link href={link({ box: `${pot},${perf}` })} prefetch={false} className="text-muted-foreground hover:text-primary">{t('boxMore', { n: more })}</Link></li>}
                </ul>}
              </div>;
            })];
        })}
        <div className="text-xs text-muted-foreground">{t('potential')} &rarr;</div>
        {YEAR_BOX_LEVELS.map((perf) => {
          const n = YEAR_BOX_LEVELS.reduce((sum, pot) => sum + peopleIn(pot, perf).length, 0);
          return <div key={perf} className="text-center text-xs"><b className="block">{t(LEVEL[perf])}</b>{n} · {share(n, d.placed)}</div>;
        })}
        <div />
        <div className="col-span-3 text-center text-xs text-muted-foreground">{t('performance')} &rarr;</div>
      </div>}
    </>}
  </div>;
}
