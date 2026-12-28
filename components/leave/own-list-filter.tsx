'use client';

/**
 * c507f512 — the filter row and the sort choice of the employee's two own lists: Approval Status
 * (/leave/approval-status) and Replacement Credit Request (/leave/credit).
 *
 * The address is the filter. Applying puts every field that has a value into it and opens that view; the server
 * reads the address, narrows, counts and pages. Nothing is filtered here. Fields keep a fixed width, so a longer
 * status or leave type never moves the one beside it.
 */
import { useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { btnGhost, inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';

export type OwnListFilterField =
  | { kind: 'date'; name: string; label: string; value: string | null }
  /** `''` is the choice the list opens on, so it never appears in the address. `narrow` is for short choices. */
  | { kind: 'select'; name: string; label: string; value: string; options: { value: string; label: string }[]; narrow?: boolean };

/** What a filter form puts in the address: every field that has a value, in form order, and nothing that is empty. */
export function filterFormQuery(entries: Iterable<[string, FormDataEntryValue]>): string {
  const out = new URLSearchParams();
  for (const [k, v] of entries) if (typeof v === 'string' && v.trim() !== '') out.append(k, v);
  return out.toString();
}

export function OwnListFilter({
  action,
  fields,
  hidden = [],
  clearHref,
  applyLabel,
  clearLabel,
  testId,
}: {
  action: string;
  fields: OwnListFilterField[];
  /** The rest of the view (rows per page, the leave year, the sort order): applying a filter must not reset it. */
  hidden?: [string, string][];
  clearHref: string;
  applyLabel: string;
  clearLabel: string;
  testId: string;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      // Applying or clearing arrives as a new page state; the fields start again from it.
      key={fields.map((f) => f.value ?? '').join('|')}
      ref={form}
      method="GET"
      action={action}
      data-testid={testId}
      onSubmit={(e) => {
        e.preventDefault();
        const qs = filterFormQuery(new FormData(e.currentTarget).entries());
        router.push(qs ? `${action}?${qs}` : action, { scroll: false });
      }}
      className="flex flex-wrap items-end gap-3"
    >
      {hidden.map(([name, value], i) => <input key={`${name}-${i}`} type="hidden" name={name} value={value} />)}
      {fields.map((f) => (
        <label key={f.name} className={`block w-full ${f.kind === 'select' && f.narrow ? 'sm:w-40' : 'sm:w-52'}`}>
          <span className="mb-1 block text-xs font-medium text-muted-foreground">{f.label}</span>
          {f.kind === 'date' ? (
            <DateField name={f.name} label={f.label} defaultValue={f.value} className={inputCls} />
          ) : (
            <select name={f.name} defaultValue={f.value} className={inputCls}>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          )}
        </label>
      ))}
      {/* Both are outlined (2af612d5): the one filled button of the screen is the thing the employee came to do. */}
      <div className="flex flex-wrap items-center gap-2">
        {/* The reset clears what was typed but never applied, when the address already shows the opening view. */}
        <Link href={clearHref} scroll={false} onClick={() => form.current?.reset()} className={btnGhost}>{clearLabel}</Link>
        <button type="submit" className={btnGhost}>{applyLabel}</button>
      </div>
    </form>
  );
}

/** "Sort: Latest first": each choice is an address, opened when it is chosen. */
export function OwnListSort({ label, value, options, testId }: {
  label: string;
  value: string;
  options: { value: string; label: string; href: string }[];
  testId: string;
}) {
  const router = useRouter();
  return (
    <label className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {label}
      <select
        key={value}
        data-testid={testId}
        defaultValue={value}
        onChange={(e) => {
          const next = options.find((o) => o.value === e.target.value);
          if (next) router.push(next.href, { scroll: false });
        }}
        className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
