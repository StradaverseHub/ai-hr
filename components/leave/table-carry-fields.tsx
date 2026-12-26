'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { inputCls } from '@/components/ui';
import { SameSpace } from '@/components/ui/same-space';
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
 *
 * ef42c78b — THE FORM HOLDS STILL. A field another choice uses keeps its place (`Place`): not seen, not reached by the
 * keyboard, and disabled, so it posts nothing, exactly as when it was not drawn. Changing the method or the expiry
 * therefore moves no field.
 */
export function TableCarryFields({
  initial,
  usedFromYear,
  children,
}: {
  initial: TableCarry | null;
  /** The leave type's confirmed first leave year, or null while it still reads its own carry forward. */
  usedFromYear: number | null;
  /** The days each range carries instead (`EntitlementRangeCarry`), between the fields and the note on timing. */
  children?: ReactNode;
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
  const carries = method !== 'none';
  const daysLabel = method === 'percent' ? 'limit' : 'days';
  return (
    <fieldset className="min-w-0 space-y-3" data-testid="table-carry-fields">
      <input type="hidden" name="tableCarry" value="1" />
      {/* 'never' posts as a date expiry with no date: `parseCarryExpiry` reads that as never. */}
      <input type="hidden" name="carryExpiryMode" value={expiry === 'months' ? 'months' : 'date'} />
      <legend className="sr-only">{t('tableCarryTitle')}</legend>
      <div className="@container space-y-3">
        {/* The two choices have a row of their own, wide enough for their longest words; the figures they ask for are under them. */}
        <div className="grid items-end gap-3 @sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <Labelled label={t('tableCarryMethod')}>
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
          </Labelled>
          <Place shown={carries}>
            <Labelled label={t('tableCarryExpiry')}>
              <select
                className={inputCls}
                value={expiry}
                disabled={!carries}
                onChange={(e) => setExpiry(e.target.value as 'never' | 'months' | 'date')}
                data-testid="table-carry-expiry"
              >
                <option value="never">{t('tableCarryExpiryNever')}</option>
                <option value="months">{t('tableCarryExpiryMonths')}</option>
                <option value="date">{t('tableCarryExpiryDate')}</option>
              </select>
            </Labelled>
          </Place>
        </div>
        <div className="grid items-end gap-3 @sm:grid-cols-3">
          <div className="grid min-w-0 items-end">
            <Place shown={carries && expiry === 'months'} className="col-start-1 row-start-1">
              <Labelled label={t('tableCarryExpiryMonthsCount')}>
                <input
                  className={inputCls}
                  name="carryExpiryMonths"
                  type="number"
                  min={1}
                  max={12}
                  step={1}
                  defaultValue={initial?.expiryMonths ?? ''}
                  disabled={!carries || expiry !== 'months'}
                  required
                />
              </Labelled>
            </Place>
            <Place shown={carries && expiry === 'date'} className="col-start-1 row-start-1 grid grid-cols-2 items-end gap-2">
              <Labelled label={t('tableCarryExpiryMonth')}>
                <select
                  className={inputCls}
                  name="carryExpiryMonth"
                  defaultValue={initial?.expiryMonth ?? 3}
                  disabled={!carries || expiry !== 'date'}
                  required
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </Labelled>
              <Labelled label={t('tableCarryExpiryDay')}>
                <input
                  className={inputCls}
                  name="carryExpiryDay"
                  type="number"
                  min={1}
                  max={31}
                  step={1}
                  defaultValue={initial?.expiryDay ?? 31}
                  disabled={!carries || expiry !== 'date'}
                  required
                />
              </Labelled>
            </Place>
          </div>
          <Place shown={carries}>
            <Labelled
              label={
                <SameSpace
                  show={daysLabel}
                  options={[
                    { key: 'days', text: t('tableCarryDays') },
                    { key: 'limit', text: t('tableCarryLimit') },
                  ]}
                />
              }
            >
              <input className={inputCls} name="carryDays" type="number" min={0} max={999} step="0.5" defaultValue={initial?.days ?? ''} disabled={!carries} />
            </Labelled>
          </Place>
          <Place shown={method === 'percent'}>
            <Labelled label={t('tableCarryPercent')}>
              <input
                className={inputCls}
                name="carryPercent"
                type="number"
                min={1}
                max={100}
                step="0.01"
                defaultValue={initial?.percent ?? ''}
                disabled={method !== 'percent'}
                required
              />
            </Labelled>
          </Place>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        <SameSpace
          show={method}
          options={[
            { key: 'none', text: t('tableCarryNoneHelp') },
            { key: 'fixed', text: t('tableCarryFixedHelp') },
            { key: 'percent', text: t('tableCarryPercentHelp') },
          ]}
        />
      </p>
      {children}
      <p className="text-xs text-muted-foreground" data-testid="table-carry-when">
        {usedFromYear != null ? t('tableCarryUsedFrom', { year: usedFromYear }) : t('tableCarryNotUsedYet')}
      </p>
    </fieldset>
  );
}

/** A field that belongs to another choice keeps the space it has. Its controls are disabled by the caller. */
function Place({ shown, className = '', children }: { shown: boolean; className?: string; children: ReactNode }) {
  return <div className={`min-w-0 ${className} ${shown ? '' : 'invisible'}`}>{children}</div>;
}

function Labelled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0 text-sm">
      <span className="mb-1 block text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
