import { useLocale, useTranslations } from 'next-intl';
import { Info, TriangleAlert } from 'lucide-react';
import type { AnnualReplacementPreview } from '@/lib/leave-annual-replacement';
import { annualReplacementWords, type ReplacementAudience } from '@/lib/leave-annual-replacement-words';
import { cn } from '@/lib/utils';

/**
 * a57a182b — "Replaces approved Annual Leave": which approved Annual Leave dates an application takes once it is approved, and how
 * many days go back. The same box on the apply form and for whoever approves. Nothing is drawn for an application that meets none.
 * Where the leave cannot be approved yet, the box says why and who has to do what first.
 *
 * No 'use client': the lists of an approver draw it on the server, the form in the browser.
 */
export function AnnualReplacementBox({ preview, typeName, audience, last = false, className }: {
  preview: AnnualReplacementPreview | null | undefined;
  /** The leave type's name in the reader's language. */
  typeName: string;
  audience: ReplacementAudience;
  /** The reader's approval is the last one. */
  last?: boolean;
  className?: string;
}) {
  const t = useTranslations('leave.annualReplacement');
  const locale = useLocale();
  if (!preview || preview.overlaps.length === 0) return null;
  const words = annualReplacementWords(preview, { typeName, audience, last, locale, range: (from, to) => t('period', { from, to }) });
  const Icon = words.stop ? TriangleAlert : Info;
  return (
    <div
      data-testid="annual-replacement"
      data-stop={words.stop || undefined}
      // `note`, not `alert`: on the form it is part of the answer to the chosen dates, which the form announces already.
      role="note"
      className={cn(
        'flex gap-2 rounded-lg border px-3 py-2 text-left text-xs text-foreground [overflow-wrap:anywhere]',
        words.stop ? 'border-amber-500/40 bg-amber-500/10' : 'border-primary/30 bg-primary/5',
        className,
      )}
    >
      <Icon aria-hidden className={cn('mt-0.5 size-3.5 shrink-0', words.stop ? 'text-amber-600 dark:text-amber-500' : 'text-primary')} />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{t(words.heading)}</p>
        {words.lines.map((line) => (
          <p key={`${line.key}-${String(line.values.dates ?? line.values.period ?? '')}`}>{t.rich(line.key, { ...line.values, b: (chunks) => <strong className="font-semibold">{chunks}</strong> })}</p>
        ))}
      </div>
    </div>
  );
}
