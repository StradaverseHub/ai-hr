'use client';
/** The short summary under a name: the server builds it, so nothing is trimmed here. */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { ChairSummary } from '@/packs/performance/onehr/chair-review-model';
import { openChairSummary } from './actions';

const FACTS = ['kpiBand', 'potentialBand', 'talentStatus', 'jobTitle', 'unit', 'businessGroup', 'lineManager'] as const;

export function ChairPersonSummary({ id }: { id: number }) {
  const t = useTranslations('onehr.chairReview.summary');
  const [got, setGot] = useState<ChairSummary | 'loading' | 'none' | 'failed'>('loading');
  useEffect(() => {
    let live = true;
    openChairSummary(id).then((s) => { if (live) setGot(s ?? 'none'); }, () => { if (live) setGot('failed'); });
    return () => { live = false; };
  }, [id]);
  if (typeof got === 'string') return <p role="status" className="mt-2 text-sm">{t(got)}</p>;
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {FACTS.map((k) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{t(k)}</dt>
          <dd>{got[k] || '\u2014'}</dd>
        </div>
      ))}
    </dl>
  );
}
