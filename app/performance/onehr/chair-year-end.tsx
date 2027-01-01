import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';
import type { ChairYearEnd } from '@/packs/performance/onehr/chair-leaders-model';

const HREF = { ratings: '/performance/workspace', leaders: '/performance/yearend/talent-box/chair/leaders', results: '' };

/** The Executive Chairman's Year-End on the Performance page: his own steps and how far each one is. */
export async function ChairYearEndCard({ card }: { card: ChairYearEnd }) {
  const t = await getTranslations('onehr.chairReview.yearEnd');
  return (
    <Card className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-sm font-medium">{card.title ?? t('title')}</h2>
        <p className="text-sm text-muted-foreground">{card.steps.length
          ? [t('sub'), !card.unavailable && t('steps', { done: card.steps.filter((x) => x.state === 'done').length, n: card.steps.length })].filter(Boolean).join(' · ')
          : t('opens')}</p>
      </div>
      {card.unavailable && <p className="text-sm text-muted-foreground">{t('unavailable')}</p>}
      {card.steps.length > 0 && (
        <ul className="divide-y divide-border text-sm">
          {card.steps.map((x) => (
            <li key={x.key} className="flex min-h-11 items-center justify-between gap-4 py-2">
              {x.link ? <Link className="text-primary" href={HREF[x.key]}>{t(x.key)}</Link> : <span>{t(x.key)}</span>}
              <span className="tabular-nums text-muted-foreground">{t(x.say, { done: x.done, n: x.n, date: x.date ?? '' })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
