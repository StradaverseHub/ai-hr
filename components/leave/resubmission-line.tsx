import { useTranslations } from 'next-intl';
import { formatDmy } from '@/lib/date-display';
import type { LeaveResubmissionNote } from '@/packs/leave/service';

/**
 * c507f512 — under an application that was sent again: "Resubmission of 3F9A1C2B" and, for a reader who may open that
 * earlier application, how it ended. Whether they may is decided where it is read (core/leave-resubmission.ts
 * leaveResubmissionNotes); without `outcome` the line is the reference alone. `reference` is the short Application ID.
 */
export function LeaveResubmissionLine({ reference, outcome = null }: { reference: string; outcome?: LeaveResubmissionNote['outcome'] }) {
  const t = useTranslations('leave.resubmit');
  const parts: string[] = [];
  if (outcome?.status === 'rejected') {
    parts.push(outcome.on ? t('earlierRejectedOn', { date: formatDmy(outcome.on) }) : t('earlierRejected'));
    if (outcome.reason) parts.push(outcome.reason);
    for (const { date, reason } of outcome.dates) if (reason) parts.push(`${formatDmy(date)}: ${reason}`);
  } else if (outcome?.status === 'cancelled') {
    parts.push(outcome.byName && outcome.on ? t('earlierCancelledBy', { name: outcome.byName, date: formatDmy(outcome.on) })
      : outcome.automatic && outcome.on ? t('earlierCancelledAutomatically', { date: formatDmy(outcome.on) })
      : outcome.on ? t('earlierCancelledOn', { date: formatDmy(outcome.on) }) : t('earlierCancelled'));
  }
  return (
    <div className="mt-0.5 max-w-[16rem] whitespace-normal break-words text-xs text-muted-foreground" data-resubmission-of={reference}>
      <span className="font-medium text-foreground/70">{t('resubmissionOfRef', { reference })}</span>
      {parts.map((part, i) => <div key={i}>{part}</div>)}
    </div>
  );
}
