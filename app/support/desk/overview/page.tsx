import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card, Field, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { ONEHR_TICKET_PERIODS, onehrTicketFilter, onehrTicketGroups, onehrTicketOverview } from '@/lib/support-tickets/onehr-overview';
import { onehrTicketDeskOpen, readOnehrTicketReport } from '@/packs/support-tickets/service';

/**
 * OneHR's ticket overview: the counts, the most recurring issues and the tickets by business group, over the tickets
 * this person may see. Counts only; the Excel file holds one row a ticket from the same read.
 */
export default async function OnehrTicketOverviewPage({ searchParams }: { searchParams: Promise<{ d?: string; by?: string; bg?: string }> }) {
  await requireModule('support_tickets');
  const { s } = await scopedSession();
  if (!await onehrTicketDeskOpen(s)) notFound();
  const t = await getTranslations('supportTickets.overview');
  const filter = onehrTicketFilter(await searchParams);
  const data = await readOnehrTicketReport(s);
  const view = onehrTicketOverview(data, filter, Date.now());
  const { tiles } = view;
  const median = !tiles.median ? '—'
    : tiles.median.days ? t('daysHours', tiles.median) : tiles.median.hours ? t('hours', tiles.median) : t('underHour');
  const tile = (label: string, value: string | number, note?: string) => (
    <div className="rounded-lg border border-border p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      {note && <div className="text-xs text-muted-foreground">{note}</div>}
    </div>
  );
  const bar = (width: number) => <div className="mt-1 h-1.5 rounded bg-muted"><div className="h-full rounded bg-primary" style={{ width: `${width}%` }} /></div>;
  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} back={{ href: '/support/desk', label: t('back') }} />
      <Card>
        <form className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-4" role="search">
          <Field label={t('period')}>
            <select name="d" defaultValue={filter.period} className={inputCls}>
              {ONEHR_TICKET_PERIODS.map((p) => <option key={p} value={p}>{t(`periods.${p}`)}</option>)}
            </select>
          </Field>
          <Field label={t('group')}>
            <select name="bg" defaultValue={view.group} className={inputCls}>
              <option value="">{t('allGroups')}</option>
              {onehrTicketGroups(data).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
          <Field label={t('rankBy')}>
            <select name="by" defaultValue={filter.by} className={inputCls}>
              <option value="rate">{t('byRate')}</option>
              <option value="count">{t('byCount')}</option>
            </select>
          </Field>
          <div className="flex justify-end gap-3">
            <a className={btnGhost} href={`/support/desk/overview/download?bg=${view.group}`} download>{t('download')}</a>
            <button type="submit" className={btnPrimary}>{t('apply')}</button>
          </div>
        </form>
      </Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {tile(t('open'), tiles.open)}
        {tile(t('progress'), tiles.progress)}
        {tile(t('received'), tiles.received)}
        {tile(t('closed'), tiles.closed)}
        {tile(t('median'), median)}
        {tile(t('oldest'), tiles.oldest ? t('days', { days: tiles.oldest.days }) : '—', tiles.oldest?.ticketNo)}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="space-y-3 p-5">
          <h2 className="text-sm font-semibold">{t('issues')}</h2>
          {view.issues.length === 0 && <p className="text-sm text-muted-foreground">{t('none')}</p>}
          <ul className="space-y-3">
            {view.issues.map((i) => (
              <li key={i.label} className="text-sm">
                <div className="flex justify-between gap-3"><span>{i.label}</span><span className="tabular-nums">{t('share', { count: i.n, share: i.share })}</span></div>
                {bar(i.width)}
              </li>
            ))}
          </ul>
        </Card>
        <Card className="space-y-3 p-5">
          <h2 className="text-sm font-semibold">{t('byGroup')}</h2>
          {view.groups.length === 0 && <p className="text-sm text-muted-foreground">{t('none')}</p>}
          <ul className="space-y-3">
            {view.groups.map((g) => (
              <li key={g.id} className="text-sm">
                <div className="flex justify-between gap-3"><span>{g.name}</span><span className="tabular-nums">{t('groupFigure', { count: g.n, people: g.people, rate: g.rate ?? '—' })}</span></div>
                {bar(g.width)}
              </li>
            ))}
          </ul>
          {view.unmatched > 0 && <p className="text-xs text-muted-foreground">{t('unmatched', { count: view.unmatched })}</p>}
        </Card>
      </div>
    </div>
  );
}
