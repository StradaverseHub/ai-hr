import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { pagerPageNumCls, pagerStepCls, pagerStepMutedCls } from '@/components/ui';
import { REPLACEMENT_CREDIT_PAGE_SIZE as SIZE } from '@/lib/leave-credit-movements';
import { cn } from '@/lib/utils';

/**
 * 939767d3 — "1 to 50 of 312" and the numbered pages: links under the list, whose page is in the address, and buttons in the
 * Audit History panel, whose page is not. The first page, the last and the ones beside this one are there to press. On a phone
 * only the first, this one and the last, so that they stay in one row. A step that leads nowhere is greyed out, not taken away,
 * and the row keeps its height, so nothing beside it moves.
 */
export function NumberedPager({ page, matched, go }: { page: number; matched: number; go: { href: (page: number) => string } | { open: (page: number) => void } }) {
  const t = useTranslations('components.pagedSearch');
  const tp = useTranslations('pagination');
  const last = Math.max(1, Math.ceil(matched / SIZE));
  const numbers = [...new Set([1, page - 1, page, page + 1, last])].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b);
  const range = matched === 0 ? tp('rangeEmpty', { total: 0 }) : t('range', { from: (page - 1) * SIZE + 1, to: Math.min(page * SIZE, matched), total: matched });

  const to = (n: number, text: string | number, className: string, label?: string) =>
    'href' in go ? (
      <Link href={go.href(n)} scroll={false} aria-label={label} className={className}>{text}</Link>
    ) : (
      <button type="button" onClick={() => go.open(n)} aria-label={label} className={className}>{text}</button>
    );
  const step = (n: number, text: string) => (n < 1 || n > last ? <span className={pagerStepMutedCls}>{text}</span> : to(n, text, cn(pagerStepCls, 'max-sm:inline-flex max-sm:items-center')));

  return (
    <nav aria-label={range} data-ui-pager="" className="flex items-center justify-between gap-x-4 gap-y-2 max-sm:flex-col max-sm:items-start" data-testid="numbered-pager">
      <span className="text-xs tabular-nums text-muted-foreground" role="status">{range}</span>
      <span className="flex min-h-7 items-center gap-x-2 text-sm max-sm:min-h-11 max-sm:gap-x-1.5 pointer-coarse:min-h-11">
        {step(page - 1, t('previous'))}
        {numbers.map((n, i) => (
          <span key={n} className={cn('inline-flex items-center gap-x-2', n !== 1 && n !== page && n !== last && 'max-sm:hidden')}>
            {i > 0 && n - numbers[i - 1]! > 1 && <span aria-hidden className="text-muted-foreground max-sm:hidden">…</span>}
            {n === page ? (
              <span aria-current="page" className={`${pagerPageNumCls} bg-primary/10 font-semibold max-sm:h-11 max-sm:min-w-11`}>{n}</span>
            ) : (
              to(n, n, pagerPageNumCls, tp('pageNumber', { n }))
            )}
          </span>
        ))}
        {step(page + 1, t('next'))}
      </span>
    </nav>
  );
}
