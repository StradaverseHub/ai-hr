import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { pagerPageNumCls, pagerStepCls, pagerStepMutedCls } from '@/components/ui';
import { REPLACEMENT_CREDIT_PAGE_SIZE as SIZE } from '@/lib/leave-credit-movements';

/** How many page numbers are shown at once. */
const NUMBERS = 5;

/**
 * 939767d3 — "1 to 50 of 312" and the numbered pages: links under the list, whose page is in the address, and buttons in the
 * Audit History panel, whose page is not. The steps that lead nowhere are greyed out, not taken away, so nothing beside them moves.
 */
export function NumberedPager({ page, matched, go }: { page: number; matched: number; go: { href: (page: number) => string } | { open: (page: number) => void } }) {
  const t = useTranslations('components.pagedSearch');
  const tp = useTranslations('pagination');
  const last = Math.max(1, Math.ceil(matched / SIZE));
  const start = Math.max(1, Math.min(page - Math.floor(NUMBERS / 2), last - NUMBERS + 1));
  const numbers = Array.from({ length: Math.min(NUMBERS, last) }, (_, i) => start + i);
  const range = matched === 0 ? tp('rangeEmpty', { total: 0 }) : t('range', { from: (page - 1) * SIZE + 1, to: Math.min(page * SIZE, matched), total: matched });

  const step = (to: number, text: string) =>
    to < 1 || to > last || to === page ? (
      <span className={pagerStepMutedCls}>{text}</span>
    ) : 'href' in go ? (
      <Link href={go.href(to)} scroll={false} className={pagerStepCls}>{text}</Link>
    ) : (
      <button type="button" onClick={() => go.open(to)} className={pagerStepCls}>{text}</button>
    );

  return (
    <nav aria-label={range} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="numbered-pager">
      <span className="text-xs tabular-nums text-muted-foreground" role="status">{range}</span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {last > NUMBERS && step(page === 1 ? 0 : 1, tp('first'))}
        {step(page - 1, t('previous'))}
        {numbers.map((n) =>
          n === page ? (
            <span key={n} aria-current="page" className={`${pagerPageNumCls} bg-primary/10 font-semibold`}>{n}</span>
          ) : 'href' in go ? (
            <Link key={n} href={go.href(n)} scroll={false} aria-label={tp('pageNumber', { n })} className={pagerPageNumCls}>{n}</Link>
          ) : (
            <button key={n} type="button" onClick={() => go.open(n)} aria-label={tp('pageNumber', { n })} className={pagerPageNumCls}>{n}</button>
          ),
        )}
        {step(page + 1, t('next'))}
        {last > NUMBERS && step(page === last ? 0 : last, tp('last'))}
      </span>
    </nav>
  );
}
