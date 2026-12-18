'use client';
/**
 * 5bd47b9c stage 1 — a page notice that, on large screens, folds to ONE LINE so the leave type workspace can fill
 * the window. The line names the notice; "Show details" opens the full notice below it. Narrower screens keep the
 * notice as it always was (no line, content always shown), because the page there still scrolls as a whole.
 */
import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export function CompactBanner({ summary, tone = 'info', children }: { summary: ReactNode; tone?: 'info' | 'warning'; children: ReactNode }) {
  const t = useTranslations('admin.leave');
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div data-compact-banner className="lg:shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'hidden w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-left text-xs lg:flex',
          tone === 'warning'
            ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100'
            : 'border-border bg-muted/40 text-foreground',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        <span className="shrink-0 text-muted-foreground">{open ? t('bannerHideDetails') : t('bannerShowDetails')}</span>
        <ChevronDown aria-hidden className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      <div id={bodyId} className={cn('lg:mt-2 lg:max-h-[40vh] lg:overflow-y-auto', !open && 'lg:hidden')}>
        {children}
      </div>
    </div>
  );
}
