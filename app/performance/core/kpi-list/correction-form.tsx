'use client';

/**
 * Performance Core slice E — the super admin's KPI record correction (OneHR `admin_person_kpi`, app.py:141998 at
 * cc994df2). The person and the line are PICKED from the list, never a typed ID (`_admin_list_choice`, app.py:142503).
 * The app's own ConfirmSubmit names who and what, its button repeats the verb ("Correct"), red because the change is
 * written at once (OneHR's admin double-confirm, test_admin_standard). The dialog asks a reason only for a method or unit
 * change (`reasonRequired`, as OneHR asks it); the server action refuses such a change without one and without the ability (`correctForViewer`). The result shows in place, never an alert.
 */
import { startTransition, useActionState, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { SectionHeader } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { PersonView } from '@/packs/performance/onehr/core-read-service';
import {
  BU_LINE_FIELDS, KPI_METHODS, KPI_METHOD_LABELS, KPI_UNITS, LINE_FIELDS, PLAN_FIELDS, REQUIRED_FIELDS, reasonRequired,
} from '@/packs/performance/onehr/core-kpi-record';
import { correctKpiRecordAction, type CorrectionActionState } from './actions';

export const CORRECTION_LABELS = {
  title: 'Correct a KPI record',
  person: 'Person',
  item: 'Line or plan',
  field: 'Field',
  value: 'New value',
  verb: 'Correct',
  pick: 'Pick one',
  reason: 'Reason',
  reasonPlaceholder: 'Why this record is corrected (at most 300 words)',
  plan: 'Development plan',
  fields: {
    kpiName: 'KPI', description: 'Description', method: 'Method', unit: 'Unit', weight: 'Weight',
    midYearTarget: 'Mid-Year target', yearEndTarget: 'Year-End target', csfLabel: 'CSF', position: 'Order',
    experience70: '70% Experience', exposure20: '20% Exposure', education10: '10% Education',
  },
} as const;
const L = CORRECTION_LABELS;
const selectCls = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm';

type Item = { value: string; label: string; target: 'line' | 'plan'; unit?: string | null; buOwned?: boolean };

export function itemsOf(p: PersonView | undefined): Item[] {
  if (!p?.record) return [];
  const lines = [...p.record.lines].sort((a, b) => a.position - b.position)
    .map((l): Item => ({ value: `line:${l.id}`, label: `${l.position}. ${l.kpiName}`, target: 'line', unit: l.unit, buOwned: l.buKpiRef !== null }));
  return p.record.plan ? [...lines, { value: `plan:${p.record.plan.id}`, label: L.plan, target: 'plan' }] : lines;
}

export function CorrectionForm({ people }: { people: readonly PersonView[] }) {
  const [state, action, pending] = useActionState<CorrectionActionState, FormData>(correctKpiRecordAction, null);
  const router = useRouter();
  const [value, setValue] = useState('');
  const [answered, setAnswered] = useState(state);
  if (state !== answered) { // a saved value is cleared; a refused one stays to be put right
    setAnswered(state);
    if (state && 'ok' in state) setValue('');
  }
  useEffect(() => { if (state && 'ok' in state) redrawPageKeepingFrame(router); }, [state, router]);
  const [personId, setPersonId] = useState(people[0]?.employmentId ?? '');
  const person = people.find((p) => p.employmentId === personId);
  const items = useMemo(() => itemsOf(person), [person]);
  const [itemValue, setItemValue] = useState('');
  const item = items.find((i) => i.value === itemValue) ?? items[0];
  const fields: readonly string[] = item?.target === 'plan' ? PLAN_FIELDS
    : item?.buOwned ? LINE_FIELDS.filter((f) => BU_LINE_FIELDS.has(f)) : LINE_FIELDS;
  const [fieldPick, setFieldPick] = useState<string>('');
  const field = fields.includes(fieldPick) ? fieldPick : fields[0]!;
  const options: readonly { value: string; label: string }[] | null = field === 'method'
    ? KPI_METHODS.map((m) => ({ value: m, label: KPI_METHOD_LABELS[m] }))
    : field === 'unit'
      ? [...(item?.unit && !KPI_UNITS.includes(item.unit) ? [item.unit] : []), ...KPI_UNITS].map((u) => ({ value: u, label: u }))
      : null;
  if (!people.length) return null;
  const fieldLabel = L.fields[field as keyof typeof L.fields];
  const typed = value.trim();
  const blank = !typed && (REQUIRED_FIELDS.has(field) || Boolean(options)); // refused by the server, so the dialog never says it is saved
  const change = typed ? `New value: ${options?.find((o) => o.value === typed)?.label ?? typed}` : `${fieldLabel} will be cleared`;
  return (
    <section className="space-y-3" data-core-correction>
      <SectionHeader title={L.title} />
      {/* No `action` prop: React resets such a form after each save, which snaps the picked person, line and field back to
          their first options while the dialog still names the old pick (see app/admin/holidays/holiday-dialog.tsx). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          startTransition(() => action(form));
        }}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.person}</span>
          <select name="employmentId" className={selectCls} value={personId} onChange={(e) => { setPersonId(e.target.value); setItemValue(''); setFieldPick(''); setValue(''); }}>
            {people.map((p) => <option key={p.employmentId} value={p.employmentId}>{`${p.name} (${p.employeeNo})`}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.item}</span>
          <select name="target" className={selectCls} value={item?.value ?? ''} onChange={(e) => { setItemValue(e.target.value); setFieldPick(''); setValue(''); }}>
            {items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.field}</span>
          <select name="field" className={selectCls} value={field} onChange={(e) => { setFieldPick(e.target.value); setValue(''); }}>
            {fields.map((f) => <option key={f} value={f}>{L.fields[f as keyof typeof L.fields]}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.value}</span>
          {options ? (
            <select name="after" className={selectCls} value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">{L.pick}</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input name="after" value={value} onChange={(e) => setValue(e.target.value)} className={`${selectCls} appearance-none shadow-none outline-none`} autoComplete="off" />
          )}
        </label>
        <div className="flex items-center justify-end gap-3 sm:col-span-2 lg:col-span-4">
          {state && <p role="status" className={`text-sm ${'error' in state ? 'text-destructive' : 'text-muted-foreground'}`}>{'error' in state ? state.error : state.message}</p>}
          <ConfirmSubmit
            size="sm" disabled={pending || !item}
            title={`Correct ${person?.name ?? ''}'s KPI record?`}
            subtitle={item ? `${item.label}: ${fieldLabel}` : undefined}
            description={blank ? (options ? 'No new value: pick one.' : 'No new value: this field cannot be left empty.') : reasonRequired(field)
              ? `${change}. It is saved straight away, with your reason in the record's audit.`
              : `${change}. It is saved straight away and kept in the record's audit.`}
            confirmLabel={L.verb}
            reasonField={reasonRequired(field) ? { name: 'reason', label: L.reason, placeholder: L.reasonPlaceholder, required: true } : undefined}
          >{L.verb}</ConfirmSubmit>
        </div>
      </form>
    </section>
  );
}
