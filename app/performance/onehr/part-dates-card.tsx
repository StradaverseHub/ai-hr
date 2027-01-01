import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { getSession } from '@/lib/session';
import { partOutside } from '@/packs/performance/onehr/cycle-window-model';
import { partDateList } from '@/packs/performance/onehr/cycle-window-service';
import { PartDatesDrawer } from './part-dates-drawer';

const labelKeys = ['opens', 'closes', 'change', 'reason', 'check', 'save', 'cancel', 'confirmTitle', 'confirmBody', 'effect', 'latePass'] as const;

/** One row a part, one drawer a part. A part with a date missing says so: nobody can act on it. */
export async function PartDatesCard({ cycleId }: { cycleId: string }) {
  const t = await getTranslations('onehr');
  const list = await partDateList(await getSession(), cycleId);
  const labels = Object.fromEntries(labelKeys.map((k) => [k, t.raw(`partDates.${k}`) as string]));
  const day = (d: string | null) => (d ? formatDmy(d) : t('partDates.notSet'));
  const outside = list.parts.flatMap((p) => {
    const out = partOutside(list, p.opensOn, p.closesOn);
    return out ? [`${t(`windowNames.${p.cell}`)} · ${t(`partDates.outsideWhy.${out.why}`, { date: formatDmy(out.day) })}`] : [];
  });
  return (
    <Card className="space-y-3 p-5">
      <h2 id="calendar" className="font-semibold">{t('windows')}</h2>
      {outside.length > 0 && (
        <p className="text-sm">
          <b>{t('partDates.outside', { count: outside.length })}</b> {outside.join(', ')}.{list.canEdit && <> {t('partDates.outsideMove')}</>}
        </p>
      )}
      <ul className="divide-y divide-border">
        {list.parts.map((p) => {
          const name = t(`windowNames.${p.cell}`);
          return (
            <li key={p.cell} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
              <span className="min-w-48 flex-1 font-medium">{name}</span>
              <span>{t('partDates.opens')}: {day(p.opensOn)}</span>
              <span>{t('partDates.closes')}: {day(p.closesOn)}</span>
              <span className="text-muted-foreground">{t(`partDates.states.${p.state}`)}</span>
              {list.canEdit && <PartDatesDrawer cycleId={cycleId} revision={list.revision} cell={p.cell} name={name}
                opensOn={p.opensOn} closesOn={p.closesOn} min={list.start} max={list.end} labels={labels} />}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
