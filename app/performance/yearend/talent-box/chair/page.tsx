import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { chairTalentPage } from '@/packs/performance/onehr/chair-talent-service';
import type { BoxPerson } from '@/packs/performance/onehr/yearend-talent-box-service';
import { ChairInsight } from './insight';
import { ChairTalentBoxScreen } from './screen';
import { ChairTalentChat } from './talent-chat';

/** The Executive Chairman's Talent Box, read only, over every business group. Anyone without his seat gets not found. */
export default async function YearendChairTalentBoxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule('performance');
  const q = await searchParams;
  const one = (key: string) => (typeof q[key] === 'string' ? (q[key] as string) : undefined);
  const got = await chairTalentPage({ group: one('group'), unit: one('unit') }, one('show'));
  if (!got) notFound();
  const { view, insight, only, chat } = got;
  const t = await getTranslations('onehr.chairReview');
  const groupLabels = new Map(view.groups.map((g) => [g.key, g.label]));
  const unitLabels = new Map(view.units.map((u) => [u.key, u.label]));
  const axis = (band: string) => ({ band, isDefault: false, cameIn: null, remark: '', setByGroupPeople: false });
  const people: BoxPerson[] = view.people.filter((p) => !only || only.has(p.id)).map((p) => ({
    id: p.id, name: p.name, placed: true, pm: axis(p.performance), pot: axis(p.potential), reason: t('readOnly'),
    company: view.group ? unitLabels.get(p.unit) ?? p.company : [groupLabels.get(p.group), p.company].filter(Boolean).join(' · '),
  }));
  const pill = (href: string, on: boolean, label: string) => (
    <Link key={href} href={href} aria-current={on ? 'page' : undefined}
      className={`rounded-full border px-3 py-1 ${on ? 'bg-primary text-primary-foreground' : ''}`}>{label}</Link>
  );
  const row = 'mt-3 flex flex-wrap items-center gap-2 overflow-x-auto text-sm';
  const groupHref = `?group=${encodeURIComponent(view.group)}`;
  const nav = (
    <>
      {view.group ? null : (
        <p className="mt-3 text-sm">{t(view.groups.some((g) => g.released) ? 'turn.open' : 'turn.notReleased')}</p>
      )}
      <nav className={row}>
        <Link className="ml-auto text-primary" href="/performance/yearend/talent-box/chair/leaders">{t('leaders.navLink')}</Link>
      </nav>
      <nav className={row}>
        <span className="text-muted-foreground">{t('groupsLabel')}</span>
        {pill('?', !view.group, t('allGroups'))}
        {view.groups.map((g) => pill(`?group=${encodeURIComponent(g.key)}`, g.key === view.group,
          g.n === null ? t('groupNotReleased', { label: g.label }) : t('groupCount', { label: g.label, n: g.n })))}
      </nav>
      {view.units.length ? (
        <nav className={row}>
          <span className="text-muted-foreground">{t('unitsLabel')}</span>
          {pill(groupHref, !view.unit, t('allUnits'))}
          {view.units.map((u) => pill(`${groupHref}&unit=${encodeURIComponent(u.key)}`, u.key === view.unit,
            t(u.locked ? 'unitLocked' : 'groupCount', { label: u.label, n: u.n })))}
        </nav>
      ) : null}
      {only ? (
        <p id="chair-show" className="mt-3 flex flex-wrap items-center gap-3 rounded-md bg-muted px-3 py-2 text-sm">
          <span>{t('insight.only', { n: people.length })}</span>
          <Link className="ml-auto text-primary" href={view.group ? groupHref : '?'}>{t('insight.showAll')}</Link>
        </p>
      ) : null}
      {view.totals ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {[view.releasedAt ? t('releasedOn', { date: view.releasedAt }) : null,
            view.unitsAll ? t('unitsLocked', { locked: view.unitsLocked, all: view.unitsAll }) : null,
            t('totals', { superStar: view.totals.superStar, star: view.totals.star, pip: view.totals.pip, others: view.totals.solidCore })]
            .filter(Boolean).join(' · ')}
        </p>
      ) : null}
    </>
  );
  const notReleased = view.notReleased ? {
    status: t('notReleased'),
    text: view.groups.some((g) => g.released) ? t('notReleasedScope', { scope: view.label ?? t('allGroups') }) : t('notReleasedFirst'),
  } : null;
  const picked = new URLSearchParams([['group', view.group], ['unit', view.unit]].filter(([, v]) => v)).toString();
  return (
    <>
      {insight ? <ChairInsight insight={insight} /> : null}
      <ChairTalentBoxScreen key={`${view.group}|${view.unit}|${only ? one('show') : ''}`} title={t('title')} unit={view.label ?? t('allGroups')} nav={nav}
        download={{ href: `/performance/yearend/talent-box/chair/stars${picked ? `?${picked}` : ''}`, label: t('stars.download'), title: t('stars.downloadTitle') }}
        notReleased={notReleased} box={{ people, pat: null, locked: true, closedReason: t('readOnly') }} />
      {chat ? <ChairTalentChat panel={chat} /> : null}
    </>
  );
}
