import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { chairLeadersPage } from '@/packs/performance/onehr/chair-leaders-service';
import { ChairLeadersScreen } from './screen';

/** The Executive Chairman's Talent Box of his own leaders: his moves and his one lock. Anyone without his seat gets not found. */
export default async function YearendChairLeadersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('performance');
  const q = await searchParams;
  const got = await chairLeadersPage(typeof q.group === 'string' ? q.group : undefined);
  if (!got) notFound();
  const t = await getTranslations('onehr.chairReview.leaders');
  const back = <Link className="ml-auto text-primary" href="/performance/yearend/talent-box/chair">{t('back')}</Link>;
  if (got.refused !== null) return (
    <section className="rounded-xl border p-4">
      <header className="flex flex-wrap items-center gap-3 text-sm"><h2 className="text-base font-semibold">{t('title')}</h2>{back}</header>
      <p role="status" className="my-2 text-sm">{got.refused}</p>
    </section>
  );
  const { view } = got;
  const pill = (href: string, on: boolean, label: string) => (
    <Link key={href} href={href} aria-current={on ? 'page' : undefined}
      className={`rounded-full border px-3 py-1 ${on ? 'bg-primary text-primary-foreground' : ''}`}>{label}</Link>
  );
  const nav = (
    <nav className="mt-3 flex flex-wrap items-center gap-2 overflow-x-auto text-sm">
      {view.groups.length > 1 ? (
        <>
          <span className="text-muted-foreground">{t('groupsLabel')}</span>
          {pill('?', !view.group, `${t('all')} · ${view.people.length}`)}
          {view.groups.map((g) => pill(`?group=${encodeURIComponent(g.key)}`, g.key === view.group, `${g.label} · ${g.n}`))}
        </>
      ) : null}
      {back}
    </nav>
  );
  // The stamp is of the whole box: the lock takes everyone, whichever group is picked.
  return <ChairLeadersScreen key={view.group} title={t('title')} unit={t('unit')} nav={nav} box={view.box} stamp={view.stamp} />;
}
