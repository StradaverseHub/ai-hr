'use client';

/**
 * 1472380d: the quiet line over a list of entitlement tables when the employees two tables share could not be counted. The list
 * works, but a table without the "Overlapped Tables" label would otherwise read as one that shares nobody.
 */
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { cn } from '@/lib/utils';

export function OverlapsUnread({ className }: { className?: string }) {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const tCoverage = useTranslations('admin.entitlementCoverage');
  const router = useRouter();
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', className)} data-testid="entitlement-overlaps-unread">
      {t('notChecked')}{' '}
      <button type="button" onClick={() => redrawPageKeepingFrame(router)} className="font-medium text-primary underline underline-offset-4">
        {tCoverage('tryAgain')}
      </button>
    </p>
  );
}
