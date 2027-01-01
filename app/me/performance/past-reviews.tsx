import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui';

/** OneHR's "My past reviews": read only, opening the reader's own record for that review. */
export async function PastReviews({ reviews }: { reviews: { id: string; cycle: string; periodEnd: string }[] }) {
  if (reviews.length === 0) return null;
  const t = await getTranslations('pastReviews');
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-semibold">{t('title')}</h2>
      <ul className="max-h-64 divide-y divide-border overflow-y-auto">
        {reviews.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-4 py-2 text-sm">
            <span className="font-medium">{r.cycle}</span>
            <Link href={`/me/performance?recordFor=${r.id}&record=${r.id}`} className="text-primary">
              {t('view')}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
