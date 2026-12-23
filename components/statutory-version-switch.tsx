'use client';

import { ActionButton } from '@/components/ui/action-button';
import { MONO_UNDERLINE_FIELD as MONO_FIELD } from '@/components/monolith/classes';
import { inputCls } from '@/components/ui';

/**
 * r402 (item f3cf2444) — the Version choice in the viewer's header: switch the form's language without
 * starting again.
 *
 * A plain GET form back to the SAME viewer with the same parameters and the other version, so the result
 * is a normal, refreshable URL and the framed document is re-requested through its own gate. Choosing an
 * option submits; the visually hidden button is there for keyboard and no-script users, who choose and
 * then press it.
 *
 * `inline` puts the label beside the box, for a page header (07fa93d7: the Tax Year of the PCB settings).
 *
 * Generic: `name` is the destination's own parameter (`lang` for the EA and PCB 2(II)), `options` are the
 * catalog entry's declared versions, already labelled. Every string is the caller's.
 */
export function StatutoryVersionSwitch({
  action,
  name,
  value,
  options,
  hidden,
  label,
  submitLabel,
  inline = false,
}: {
  action: string;
  name: string;
  value: string;
  options: { value: string; label: string }[];
  /** Every other parameter of the current view, carried unchanged (company, year, the ticked ids…). */
  hidden: { name: string; value: string }[];
  label: string;
  submitLabel: string;
  inline?: boolean;
}) {
  return (
    <form method="get" action={action} className={inline ? 'flex items-center gap-2' : 'flex items-end gap-2'}>
      {hidden.map((h, i) => (
        <input key={`${h.name}-${i}`} type="hidden" name={h.name} value={h.value} />
      ))}
      <label className={inline ? 'flex items-center gap-2' : 'flex flex-col gap-1.5'}>
        <span className="shrink-0 text-xs font-medium text-muted-foreground monolith:font-mono monolith:text-[11px] monolith:font-normal monolith:uppercase monolith:tracking-[0.12em] monolith:text-mid">
          {label}
        </span>
        <select
          name={name}
          defaultValue={value}
          className={`${inputCls} ${inline ? 'min-w-24' : 'min-w-44'} ${MONO_FIELD}`}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <ActionButton type="submit" className="sr-only focus:not-sr-only">
        {submitLabel}
      </ActionButton>
    </form>
  );
}
