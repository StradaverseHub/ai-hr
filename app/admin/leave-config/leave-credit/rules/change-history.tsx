'use client';

/**
 * cc6006e7 (plan point 6) · CHANGE HISTORY of one company's Replacement Credit Configuration: who changed what, with the
 * old and the new value. Read when it is opened, a page at a time. A change saved before old values were recorded shows the
 * new values and says "Not recorded" for the old ones; none is guessed.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { selectionBtn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { useCreditHours } from '@/components/leave/credit-hours';
import { formatDmyTime } from '@/lib/date-display';
import { formatDayAndMonth } from '@/lib/hr-date';
import { isReplacementCreditHours } from '@/lib/replacement-credit-settings';
import type { ReplacementCreditHistoryEntry } from '@/packs/leave/service';
import { listReplacementCreditHistoryAction } from './actions';
import { useChoiceText } from './choice-text';

type Value = string | number | boolean | null | undefined;

export function ChangeHistoryDrawer({
  companyId,
  companyName,
  filterFields,
  onClose,
}: {
  companyId: string;
  companyName: string;
  filterFields: SelectionFilterField[];
  onClose: () => void;
}) {
  const t = useTranslations('admin.replacementCreditConfig');
  const [entries, setEntries] = useState<ReplacementCreditHistoryEntry[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (before?: number) => {
      setBusy(true);
      const res = await listReplacementCreditHistoryAction({ companyId, before });
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setError(null);
      setEntries((prev) => (before === undefined ? res.value.entries : [...prev, ...res.value.entries]));
      setMore(res.value.more);
    },
    [companyId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const last = entries[entries.length - 1];

  return (
    <Drawer open onOpenChange={(o) => (o ? null : onClose())} title={t('historyTitle', { company: companyName })}>
      <div className="space-y-4" data-testid="replacement-credit-history">
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {entries.map((e) => (
          <HistoryEntry key={e.id} entry={e} filterFields={filterFields} />
        ))}
        {!busy && !error && entries.length === 0 ? <p className="text-sm text-muted-foreground">{t('historyEmpty')}</p> : null}
        {busy && entries.length === 0 ? <p className="text-sm text-muted-foreground">{t('loading')}</p> : null}
        {more && last ? (
          <button type="button" className={selectionBtn} disabled={busy} onClick={() => void load(last.sequence)}>
            {busy ? t('loading') : t('showMore')}
          </button>
        ) : null}
      </div>
    </Drawer>
  );
}

function HistoryEntry({ entry, filterFields }: { entry: ReplacementCreditHistoryEntry; filterFields: SelectionFilterField[] }) {
  const t = useTranslations('admin.replacementCreditConfig');
  const choice = useChoiceText(filterFields);
  const label = useFieldLabel();
  const value = useFieldValue();
  const title = {
    started: t('historyStarted'),
    stopped: t('historyStopped'),
    settings: t('historySettings'),
    selection: t('historySelection'),
    other: t('historyOther'),
  }[entry.kind];
  const rows = entry.changes.map((c) => ({ key: c.field, label: label(c.field), from: value(c.field, c.from), to: value(c.field, c.to) }));
  if (entry.selection)
    rows.push({
      key: 'selection',
      label: t('fieldWhoMayAsk'),
      from: entry.selection.from ? choice.history(entry.selection.from) : t('notRecorded'),
      to: choice.history(entry.selection.to),
    });
  const people = (names: string[], count: number) => (count > names.length ? t('historyNamesMore', { names: names.join(', '), count: count - names.length }) : names.join(', '));

  return (
    <section className="rounded-lg border border-border p-3">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{t('historyBy', { date: formatDmyTime(entry.at), name: entry.by ?? t('historySystem') })}</p>
      {rows.length ? (
        <table className="mt-2 w-full table-fixed text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th className="w-2/5 py-1 pr-2 font-medium">{t('historyColSetting')}</th>
              <th className="py-1 pr-2 font-medium">{t('historyColBefore')}</th>
              <th className="py-1 font-medium">{t('historyColAfter')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-border/50 align-top [overflow-wrap:anywhere]">
                <td className="py-1 pr-2">{r.label}</td>
                <td className="py-1 pr-2 text-muted-foreground">{entry.previousRecorded ? r.from : t('notRecorded')}</td>
                <td className="py-1">{r.to}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : entry.kind === 'settings' ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('historyNoChange')}</p>
      ) : null}
      {entry.selection?.addedCount ? <p className="mt-2 text-xs">{t('historyAdded', { names: people(entry.selection.added, entry.selection.addedCount), count: entry.selection.addedCount })}</p> : null}
      {entry.selection?.removedCount ? <p className="mt-1 text-xs">{t('historyRemoved', { names: people(entry.selection.removed, entry.selection.removedCount), count: entry.selection.removedCount })}</p> : null}
    </section>
  );
}

/** A setting's name, in the words of the box that holds it. The ones that left the page keep their old names here. */
export function useFieldLabel() {
  const t = useTranslations('admin.replacementCreditConfig');
  const tf = useTranslations('admin.replacementLeave');
  const labels: Record<string, string> = {
    accrualBasis: tf('accrualBasis'),
    extendedHoursEnabled: tf('extendedEnabledLabel'),
    extendedHalfDayMinutes: tf('extendedHalfDay'),
    extendedFullDayMinutes: tf('extendedFullDay'),
    extendedBreakMinutes: tf('extendedBreak'),
    extendedGraceMinutes: tf('extendedGrace'),
    allowFirstScheduleEligible: tf('allowEligibleLabel'),
    expiryBasis: tf('expiryBasis'),
    expiryUnit: tf('expiryUnit'),
    expiryMonths: tf('expiryMonths'),
    expiryDays: tf('expiryDays'),
    expiryFixedDate: tf('expiryUnitFixed'),
    onExpiry: tf('onExpiry'),
    carryForwardAtYearEnd: tf('carryForwardLabel'),
    employeeRequestEnabled: t('requestsSwitch'),
    enabled: tf('enabledLabel'),
    autoAccrueOnApproval: tf('autoAccrueLabel'),
    replacementLeaveFrom: tf('leaveFrom'),
  };
  return (field: string) => labels[field] ?? field;
}

/** A stored value in words, a length of time in hours. */
export function useFieldValue() {
  const tf = useTranslations('admin.replacementLeave');
  const locale = useLocale();
  const hours = useCreditHours();
  const words: Record<string, string> = {
    hours_worked: tf('basisHoursWorked'),
    premium_equivalent: tf('basisPremiumEquivalent'),
    approval_date: tf('expiryBasisApproval'),
    worked_date: tf('expiryBasisWorked'),
    applied_date: tf('expiryBasisApplied'),
    days: tf('expiryUnitDays'),
    months: tf('expiryUnitMonths'),
    fixed_date: tf('expiryUnitFixed'),
    convert_to_pay: tf('expiryConvertToPay'),
    lapse: tf('expiryLapse'),
    working_hours: tf('leaveFromWorkingHours'),
    overtime: tf('leaveFromOvertime'),
    working_hours_and_overtime: tf('leaveFromBoth'),
    on: tf('on'),
    off: tf('off'),
  };
  return (field: string, v: Value) => {
    if (typeof v === 'boolean') return words[v ? 'on' : 'off'];
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'number') return isReplacementCreditHours(field) ? hours(v) : String(v);
    // The fixed calendar date arrives as one value, "12-31" (core/replacement-credit-settings.ts).
    const [month, day] = field === 'expiryFixedDate' ? v.split('-').map(Number) : [];
    return month && day ? formatDayAndMonth(month, day, locale) : (words[v] ?? v);
  };
}
