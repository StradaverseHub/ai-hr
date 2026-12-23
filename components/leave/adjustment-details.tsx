'use client';

/**
 * ONE LEAVE ADJUSTMENT, in a drawer over the list (board 864b2f2d): what was changed, by whom, and each employee's balance
 * before and after. View only; Reverse stays on the row.
 *
 * The facts the list row already holds are drawn at once; the balances are read when the drawer opens
 * (core/leave-adjustment-reads.ts `readLeaveAdjustmentDetails`), a page at a time.
 */
import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { Badge } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { AdjustmentBalances, AdjustmentFact, useDayAmount } from '@/components/leave/adjustment-balances';
import { formatDmy } from '@/lib/date-display';
import { requestRefOf } from '@/lib/leave-credit-history';
import type { LeaveAdjustmentDetailsPage, LeaveAdjustmentLine, LeaveAdjustmentRow } from '@/packs/leave/service';

export type ReadAdjustmentDetails = (input: { id: string; search: string; after: string | null }) => Promise<SearchAnswer<LeaveAdjustmentDetailsPage>>;

const PAGE = 20;

export function AdjustmentStatus({ reversed }: { reversed: boolean }) {
  const tStatus = useTranslations('admin.leaveAdjustments.status');
  return <Badge variant={reversed ? 'default' : 'success'}>{reversed ? tStatus('reversed') : tStatus('applied')}</Badge>;
}

export function AdjustmentDetails({
  id,
  row,
  open,
  onClose,
  read,
}: {
  /** From the address, so it may be anything. */
  id: string;
  /** The adjustment as the list shows it, when it is on the page. */
  row: LeaveAdjustmentRow | undefined;
  open: boolean;
  onClose: () => void;
  read: ReadAdjustmentDetails;
}) {
  const t = useTranslations('admin.leaveAdjustments');
  const tLeave = useTranslations('admin.leave');
  const amount = useDayAmount();
  const load = useCallback((input: { search: string; after: string | null }) => read({ id, ...input }), [id, read]);
  const list = usePagedSearch<LeaveAdjustmentLine, string, LeaveAdjustmentDetailsPage>(load, open);
  const missing = list.page !== null && list.page.details === null;
  const details = list.page?.details ?? null;
  const facts = details ?? row ?? null;
  const reversed = details ? details.reversal !== null : Boolean(row?.reversed);
  const several = facts !== null && facts.leaveTypes.length > 1;
  const types = facts?.leaveTypes.join(', ') ?? '';

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => (next ? null : onClose())}
      width="wide"
      title={facts ? t('details.title', { reference: requestRefOf(facts.id) }) : t('details.fallbackTitle')}
      description={facts ? [types, amount(facts.days), t('employeeCount', { count: facts.employees })].filter(Boolean).join(' · ') : undefined}
      headerExtra={facts ? <AdjustmentStatus reversed={reversed} /> : null}
    >
      {missing ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="adjustment-not-found">
          {t('details.notFound')}
        </p>
      ) : !facts ? (
        <p role="status" className="text-sm text-muted-foreground">
          {list.error === null ? t('details.loading') : list.error || t('details.failed')}
        </p>
      ) : (
        <div className="space-y-6" data-testid="adjustment-details">
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <AdjustmentFact label={t('details.adjustedOn')}>{formatDmy(facts.adjustedOn)}</AdjustmentFact>
            <AdjustmentFact label={t('details.leaveType')}>{types}</AdjustmentFact>
            <AdjustmentFact label={t('details.type')}>{facts.days < 0 ? tLeave('adjustmentsTypeDeduct') : tLeave('adjustmentsTypeAdd')}</AdjustmentFact>
            <AdjustmentFact label={t('details.amount')}>{amount(facts.days)}</AdjustmentFact>
            <AdjustmentFact label={t('details.effectiveOn')}>{formatDmy(facts.effectiveOn)}</AdjustmentFact>
            <AdjustmentFact label={t('details.adjustedBy')}>{facts.adjustedBy ?? '—'}</AdjustmentFact>
            <AdjustmentFact label={t('details.reason')}>{facts.reason}</AdjustmentFact>
            {reversed ? (
              <>
                <AdjustmentFact label={t('details.reversedOn')}>{details?.reversal ? formatDmy(details.reversal.on) : null}</AdjustmentFact>
                <AdjustmentFact label={t('details.reversedBy')}>{details?.reversal ? (details.reversal.by ?? '—') : null}</AdjustmentFact>
              </>
            ) : null}
          </dl>
          <AdjustmentBalances
            list={list}
            lines={list.rows.map((r) => ({ ...r, adjustment: r.days }))}
            severalTypes={several}
            expected={Math.min(PAGE, facts.employees * Math.max(1, facts.leaveTypes.length))}
          />
          <div className="space-y-1.5 text-sm text-muted-foreground">
            <p>
              {[
                t('balances.asAt', { date: formatDmy(facts.effectiveOn) }),
                reversed ? t('details.reversedNote') : null,
                details?.skipped ? t('details.skippedNote', { count: details.skipped }) : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
            {facts.reversible ? null : <p data-testid="adjustment-partial">{t('details.partialNote')}</p>}
          </div>
        </div>
      )}
    </Drawer>
  );
}
