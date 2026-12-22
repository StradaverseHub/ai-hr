'use client';

/**
 * 29246f3d (revision 2, Point 1) — how long a Replacement Credit lasts: ONE number box and its unit, Days or Months.
 *
 * The policy stores two counts, one per unit (migration 0380), and the form it sits in is absolute-set: the action
 * writes both on every save. So the box posts the count of the chosen unit, and a hidden input posts the OTHER count
 * exactly as stored. That is the whole reason this is a client island: the label, the allowed range and the posted
 * name follow the unit. Which count applies is still decided by `resolveExpiry` in core/toil.ts, and the ranges are
 * enforced by `setToilPolicy`; `min`/`max` here only say them early.
 *
 * SERIALISABLE PROPS ONLY: plain values and pre-translated strings (test/server-client-boundary.test.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { Field, inputCls } from '@/components/ui';

type Unit = 'days' | 'months';
type Props = {
  /** The stored policy values. */
  unit: Unit;
  days: number;
  months: number;
  labels: { unit: string; unitDays: string; unitMonths: string; days: string; months: string };
};

const COUNT = {
  days: { name: 'expiryDays', max: 730 },
  months: { name: 'expiryMonths', max: 24 },
} as const;

export function ReplacementCreditExpiryField(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [resets, setResets] = useState(0);
  // React resets a `<form action={…}>` once its action settles, by calling `form.reset()` while its own events are
  // switched off, so an `onReset` prop never hears it (see app/admin/holidays/holiday-dialog.tsx). A native listener
  // does. Without this the unit select would fall back to the stored unit while the box kept the other unit's name.
  useEffect(() => {
    const form = root.current?.closest('form');
    if (!form) return;
    const onReset = () => setResets((n) => n + 1);
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, []);
  return (
    <div ref={root} className="grid grid-cols-1 gap-3 px-0 pt-3 sm:grid-cols-3">
      {/* A fresh start from the stored values after a reset, and whenever a save changed them. */}
      <ExpiryControls key={`${resets}:${props.unit}:${props.days}:${props.months}`} {...props} />
    </div>
  );
}

function ExpiryControls({ unit: storedUnit, days, months, labels }: Props) {
  const stored: Record<Unit, string> = { days: String(days), months: String(months) };
  const [unit, setUnit] = useState<Unit>(storedUnit);
  const [typed, setTyped] = useState(stored);
  const other: Unit = unit === 'days' ? 'months' : 'days';
  return (
    <>
      <Field label={unit === 'days' ? labels.days : labels.months}>
        <input
          type="number"
          name={COUNT[unit].name}
          min={1}
          max={COUNT[unit].max}
          step={1}
          required
          value={typed[unit]}
          onChange={(e) => setTyped({ ...typed, [unit]: e.target.value })}
          className={inputCls}
          data-testid="leave-credit-expiry-count"
        />
      </Field>
      <Field label={labels.unit}>
        <select
          name="expiryUnit"
          value={unit}
          onChange={(e) => setUnit(e.target.value === 'months' ? 'months' : 'days')}
          className={inputCls}
          data-testid="leave-credit-expiry-unit"
        >
          <option value="days">{labels.unitDays}</option>
          <option value="months">{labels.unitMonths}</option>
        </select>
      </Field>
      <input type="hidden" name={COUNT[other].name} value={stored[other]} />
    </>
  );
}
