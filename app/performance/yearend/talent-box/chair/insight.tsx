import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { chairInsight } from '@/packs/performance/onehr/chair-talent-model';

/** What stands out in the released results, above his Talent Box. Counts in fixed sentences; each opens the people behind it. */
export async function ChairInsight({ insight }: { insight: NonNullable<ReturnType<typeof chairInsight>> }) {
  const t = await getTranslations('onehr.chairReview.insight');
  return (
    <section className="mb-4 rounded-xl border p-4">
      <h2 className="font-semibold">{insight.title}</h2>
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {insight.items.map((item) => (
          <li key={item.key} className="flex flex-col rounded-md border border-border p-3">
            <p className="text-2xl font-semibold tabular-nums">{item.figure}</p>
            <p className="mt-1 text-sm">{item.sentence}</p>
            <p className="mt-auto pt-2 text-right text-sm"><Link className="text-primary" href={item.show}>{t('see', { n: item.n })}</Link></p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">{insight.stamp}</p>
    </section>
  );
}
