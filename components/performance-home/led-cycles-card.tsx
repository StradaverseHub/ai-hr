/** "Cycles you led": a BG CEO's or Group Chief's history card, the same while a cycle runs and between cycles. */
import { getFormatter, getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui/card';
import type { LedCycle } from '@/packs/performance/onehr/submitted-service';

export async function LedCyclesCard({ cycles, className }: { cycles: readonly LedCycle[]; className: string }) {
  const t = await getTranslations('performanceArea');
  const tLed = await getTranslations('performanceDashboard.ledCycles');
  const format = await getFormatter();
  const day = (iso: string) => format.dateTime(new Date(`${iso}T00:00:00Z`), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (
    <Card key="history" data-home-card="history" data-led-cycles className={className}>
      <h2 className="font-semibold">{t('home.history.titleLed')}</h2>
      <ul className="mt-2 divide-y divide-border monolith:divide-hairline">
        {cycles.map((c) => {
          const box = c.midYear ? tLed('midYear') : !c.lockedOn ? tLed('notLocked')
            : c.units === null ? tLed('locked', { date: day(c.lockedOn) }) : tLed('lockedUnits', { date: day(c.lockedOn), units: c.units });
          return (
            <li key={c.id} data-led-cycle={c.id} className="flex flex-wrap items-baseline justify-between gap-3 py-2.5 text-sm">
              <span><span className="block font-medium">{c.name}</span><span className="text-muted-foreground">{tLed('closed', { date: day(c.closedOn) })}</span></span>
              <span className="text-muted-foreground">{c.people > 0 ? `${box} · ${tLed('people', { count: c.people })}` : box}</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
