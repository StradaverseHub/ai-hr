'use client';

/**
 * 4a310717 — BEFORE A SELECTION THAT MOVES SOMEBODY IS SAVED: every table of the leave type with its number of employees today and
 * after, and who is left without a table. The figures are those of the check HR has just seen; the save sends that check's basis
 * and is refused when anything they rest on has changed since.
 */
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { formatDmy } from '@/lib/date-display';
import { cn } from '@/lib/utils';
import type { EntitlementSelectionCheck } from '@/packs/leave/service';

/** `saving`: nothing here can be pressed while the save is on its way. */
export function SelectionConfirm({ check, tableLineageId, saving, onSeeLosing }: { check: EntitlementSelectionCheck; tableLineageId: string; saving: boolean; onSeeLosing: () => void }) {
  const t = useTranslations('admin.entitlementSelection.panel');
  const losing = check.withoutTable.joining;
  const change = (joining: number, leaving: number): ReactNode =>
    joining && leaving
      ? t('confirm.joinLeave', { join: joining, leave: leaving })
      : joining
        ? t('confirm.join', { count: joining })
        : leaving
          ? t('confirm.leave', { count: leaving })
          : null;
  const none = (more: number, fewer: number): ReactNode =>
    more && fewer ? t('confirm.moreFewer', { more, fewer }) : more ? t('confirm.more', { count: more }) : fewer ? t('confirm.fewer', { count: fewer }) : null;
  const row = (key: string, name: string, before: number, after: number, what: ReactNode, look: { mine?: boolean; bad?: boolean }) => (
    <tr key={key} className={cn('border-t border-border/50 align-top', look.mine && 'font-semibold')}>
      <td className="p-2 [overflow-wrap:anywhere]">{name}</td>
      <td className="p-2 text-right tabular-nums">{before}</td>
      <td className={cn('p-2 text-right tabular-nums', look.bad && 'font-semibold text-destructive')}>{after}</td>
      <td className="p-2">{what ?? <span className="font-normal text-muted-foreground">{t('confirm.none')}</span>}</td>
    </tr>
  );
  return (
    <div className="space-y-4" data-testid="entitlement-selection-confirm-step" inert={saving}>
      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full table-fixed text-sm" data-wrap-headings="">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-[34%] p-2 font-medium">{t('confirm.colTable')}</th>
              <th className="p-2 text-right font-medium">{check.startsLater ? formatDmy(check.asOf) : t('confirm.colBefore')}</th>
              <th className="p-2 text-right font-medium">{t('colAfter')}</th>
              <th className="w-[32%] p-2 font-medium">{t('confirm.colChange')}</th>
            </tr>
          </thead>
          <tbody>
            {check.tables.map((x) => row(x.lineageId, x.name, x.before, x.after, change(x.joining, x.leaving), { mine: x.lineageId === tableLineageId }))}
            {row('none', t('noTable'), check.withoutTable.before, check.withoutTable.after, none(losing, check.withoutTable.leaving), { bad: losing > 0 })}
          </tbody>
        </table>
      </div>
      {check.someCompaniesOnly ? <p className="text-xs text-muted-foreground">{t('scope')}</p> : null}
      {losing > 0 ? (
        <div role="alert" className="flex flex-col gap-x-6 gap-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" data-testid="entitlement-selection-losing">
          <div>
            <p className="font-semibold">{t('confirm.losing', { count: losing })}</p>
            <p>{t('confirm.losingHelp')}</p>
          </div>
          <button type="button" className="shrink-0 self-start font-medium underline underline-offset-2 sm:self-center" onClick={onSeeLosing}>
            {t('confirm.seeNames', { count: losing })}
          </button>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">{t('confirm.starts', { date: formatDmy(check.asOf) })}</p>
    </div>
  );
}
