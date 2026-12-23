'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { inputCls } from '@/components/ui';
import type { TableCarry, TableCarryMethod } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';

/**
 * a32e894e Stage 2 — THE TABLE'S OWN CARRY FORWARD, typed on the entitlement table form (owner decision, 21 December
 * 2026): No Carry Forward, Fixed Days (the ranges' own Carry Forward Days, and this figure for a range without one),
 * or Percentage of Leave Balance (with an optional limit); and when carried days expire, in the leave type's two
 * shapes ("X months after the year ends" or "on a fixed date") or never.
 *
 * Posts `tableCarry=1` and the fields `tableCarryFromForm` (core/leave-table-carry.ts) reads back. The service
 * validates; this component only shows the fields each choice uses. The note under it says the plain truth about
 * timing: the setting is used from the leave year HR confirms the leave type for, never before.
 */
export function TableCarryFields({
  initial,
  usedFromYear,
}: {
  initial: TableCarry | null;
  /** The leave type's confirmed first leave year, or null while it still reads its own carry forward. */
  usedFromYear: number | null;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const [method, setMethod] = useState<TableCarryMethod>(initial?.method ?? 'fixed');
  const initialExpiry: 'never' | 'months' | 'date' =
    initial?.expiryMode === 'months' && initial.expiryMonths != null
      ? 'months'
      : initial?.expiryMonth != null && initial.expiryDay != null
        ? 'date'
        : 'never';
  const [expiry, setExpiry] = useState<'never' | 'months' | 'date'>(initialExpiry);
  const months = Array.from({ length: 12 }, (_, i) => i + 1);
  return (
    <fieldset className="space-y-3 rounded-md border border-slate-200 p-3" data-testid="table-carry-fields">
      <input type="hidden" name="tableCarry" value="1" />
      {/* 'never' posts as a date expiry with no date: `parseCarryExpiry` reads that as never. */}
      <input type="hidden" name="carryExpiryMode" value={expiry === 'months' ? 'months' : 'date'} />
      <legend className="px-1 text-sm font-medium">{t('tableCarryTitle')}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block text-slate-600">{t('tableCarryMethod')}</span>
          <select
            className={inputCls}
            name="carryMethod"
            value={method}
            onChange={(e) => setMethod(e.target.value as TableCarryMethod)}
            data-testid="table-carry-method"
          >
            <option value="none">{t('tableCarryMethodNone')}</option>
            <option value="fixed">{t('tableCarryMethodFixed')}</option>
            <option value="percent">{t('tableCarryMethodPercent')}</option>
          </select>
        </label>
        {method === 'percent' ? (
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">{t('tableCarryPercent')}</span>
            <input className={inputCls} name="carryPercent" type="number" min={1} max={100} step="0.01" defaultValue={initial?.percent ?? ''} required />
          </label>
        ) : null}
        {method !== 'none' ? (
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">{method === 'percent' ? t('tableCarryLimit') : t('tableCarryDays')}</span>
            <input className={inputCls} name="carryDays" type="number" min={0} max={999} step="0.5" defaultValue={initial?.days ?? ''} />
          </label>
        ) : null}
      </div>
      <p className="text-xs text-slate-500">{method === 'percent' ? t('tableCarryPercentHelp') : method === 'fixed' ? t('tableCarryFixedHelp') : t('tableCarryNoneHelp')}</p>
      {method !== 'none' ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600">{t('tableCarryExpiry')}</span>
            <select className={inputCls} value={expiry} onChange={(e) => setExpiry(e.target.value as 'never' | 'months' | 'date')} data-testid="table-carry-expiry">
              <option value="never">{t('tableCarryExpiryNever')}</option>
              <option value="months">{t('tableCarryExpiryMonths')}</option>
              <option value="date">{t('tableCarryExpiryDate')}</option>
            </select>
          </label>
          {expiry === 'months' ? (
            <label className="block text-sm">
              <span className="mb-1 block text-slate-600">{t('tableCarryExpiryMonthsCount')}</span>
              <input className={inputCls} name="carryExpiryMonths" type="number" min={1} max={12} step={1} defaultValue={initial?.expiryMonths ?? ''} required />
            </label>
          ) : null}
          {expiry === 'date' ? (
            <>
              <label className="block text-sm">
                <span className="mb-1 block text-slate-600">{t('tableCarryExpiryMonth')}</span>
                <select className={inputCls} name="carryExpiryMonth" defaultValue={initial?.expiryMonth ?? 3} required>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-slate-600">{t('tableCarryExpiryDay')}</span>
                <input className={inputCls} name="carryExpiryDay" type="number" min={1} max={31} step={1} defaultValue={initial?.expiryDay ?? 31} required />
              </label>
            </>
          ) : null}
        </div>
      ) : null}
      <p className="text-xs text-slate-500" data-testid="table-carry-when">
        {usedFromYear != null ? t('tableCarryUsedFrom', { year: usedFromYear }) : t('tableCarryNotUsedYet')}
      </p>
    </fieldset>
  );
}
