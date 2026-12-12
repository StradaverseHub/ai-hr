'use client';

/**
 * Performance Core slice E — the super admin's KPI record correction (OneHR `admin_person_kpi`, app.py:141998 at
 * cc994df2). The person and the line are PICKED from the list, never a typed ID (`_admin_list_choice`, app.py:142503).
 * The app's own ConfirmSubmit names who and what, its button repeats the verb ("Correct"), red because the change is
 * written at once (OneHR's admin double-confirm, test_admin_standard). The dialog asks a reason only for a method or unit
 * change (`reasonRequired`, as OneHR asks it); the server action refuses such a change without one and without the ability (`correctForViewer`). The result shows in place, never an alert.
 */
import { useActionState, useMemo, useState } from 'react';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { SectionHeader } from '@/components/ui';
import type { PersonView } from '@/packs/performance/onehr/core-read-service';
import { LINE_FIELDS, PLAN_FIELDS, reasonRequired } from '@/packs/performance/onehr/core-kpi-record';
import { correctKpiRecordAction, type CorrectionActionState } from './actions';

export const CORRECTION_LABELS = {
  title: 'Correct a KPI record',
  person: 'Person',
  item: 'Line or plan',
  field: 'Field',
  value: 'New value',
  verb: 'Correct',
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

type Item = { value: string; label: string; target: 'line' | 'plan' };

export function itemsOf(p: PersonView | undefined): Item[] {
  if (!p?.record) return [];
  const lines = [...p.record.lines].sort((a, b) => a.position - b.position)
    .map((l): Item => ({ value: `line:${l.id}`, label: `${l.position}. ${l.kpiName}`, target: 'line' }));
  return p.record.plan ? [...lines, { value: `plan:${p.record.plan.id}`, label: L.plan, target: 'plan' }] : lines;
}

export function CorrectionForm({ people }: { people: readonly PersonView[] }) {
  const [state, action, pending] = useActionState<CorrectionActionState, FormData>(correctKpiRecordAction, null);
  const [personId, setPersonId] = useState(people[0]?.employmentId ?? '');
  const person = people.find((p) => p.employmentId === personId);
  const items = useMemo(() => itemsOf(person), [person]);
  const [itemValue, setItemValue] = useState('');
  const item = items.find((i) => i.value === itemValue) ?? items[0];
  const fields = item?.target === 'plan' ? PLAN_FIELDS : LINE_FIELDS;
  const [fieldPick, setFieldPick] = useState<string>('');
  const field = (fields as readonly string[]).includes(fieldPick) ? fieldPick : fields[0];
  if (!people.length) return null;
  const fieldLabel = L.fields[field as keyof typeof L.fields];
  return (
    <section className="space-y-3" data-core-correction>
      <SectionHeader title={L.title} />
      <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.person}</span>
          <select name="employmentId" className={selectCls} value={personId} onChange={(e) => { setPersonId(e.target.value); setItemValue(''); setFieldPick(''); }}>
            {people.map((p) => <option key={p.employmentId} value={p.employmentId}>{`${p.name} (${p.employeeNo})`}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.item}</span>
          <select name="target" className={selectCls} value={item?.value ?? ''} onChange={(e) => { setItemValue(e.target.value); setFieldPick(''); }}>
            {items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.field}</span>
          <select name="field" className={selectCls} value={field} onChange={(e) => setFieldPick(e.target.value)}>
            {fields.map((f) => <option key={f} value={f}>{L.fields[f]}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{L.value}</span>
          <input name="after" className={`${selectCls} appearance-none shadow-none outline-none`} autoComplete="off" />
        </label>
        <div className="flex items-center justify-end gap-3 sm:col-span-2 lg:col-span-4">
          {state && <p role="status" className={`text-sm ${'error' in state ? 'text-destructive' : 'text-muted-foreground'}`}>{'error' in state ? state.error : state.message}</p>}
          <ConfirmSubmit
            size="sm" disabled={pending || !item}
            title={`Correct ${person?.name ?? ''}'s KPI record?`}
            subtitle={item ? `${item.label}: ${fieldLabel}` : undefined}
            description={reasonRequired(field)
              ? "The new value is saved straight away, with your reason in the record's audit."
              : "The new value is saved straight away and kept in the record's audit."}
            confirmLabel={L.verb}
            reasonField={reasonRequired(field) ? { name: 'reason', label: L.reason, placeholder: L.reasonPlaceholder, required: true } : undefined}
          >{L.verb}</ConfirmSubmit>
        </div>
      </form>
    </section>
  );
}
