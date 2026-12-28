'use client';

/**
 * Performance Core slice E — the super admin's KPI record correction (OneHR `admin_person_kpi`, app.py:141998 at
 * cc994df2). The person and the line are PICKED from the list, never a typed ID (`_admin_list_choice`, app.py:142503).
 * The app's own ConfirmSubmit names who and what, its button repeats the verb ("Correct"), red because the change is
 * written at once (OneHR's admin double-confirm, test_admin_standard). The dialog asks a reason only for a method or unit
 * change (`reasonRequired`, as OneHR asks it); the server action refuses such a change without one and without the ability (`correctForViewer`). The result shows in place, never an alert.
 * It offers the people on the page shown; the list's search brings anyone else.
 */
import { startTransition, useActionState, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { SectionHeader } from '@/components/ui';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { PersonView } from '@/packs/performance/onehr/core-read-service';
import {
  BU_LINE_FIELDS, KPI_METHODS, KPI_UNITS, LINE_FIELDS, PLAN_FIELDS, REQUIRED_FIELDS, reasonRequired,
} from '@/packs/performance/onehr/core-kpi-record';
import { refusalWords } from '../refusal-words';
import { correctKpiRecordAction, type CorrectionActionState } from './actions';

const selectCls = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm';

/** All this form is sent about a person: who they are and the record it corrects. */
export type CorrectionPerson = Pick<PersonView, 'employmentId' | 'employeeNo' | 'name' | 'record'>;

type Item = { value: string; label: string; target: 'line' | 'plan'; unit?: string | null; buOwned?: boolean };

function itemsOf(p: CorrectionPerson | undefined, planLabel: string): Item[] {
  if (!p?.record) return [];
  const lines = [...p.record.lines].sort((a, b) => a.position - b.position)
    .map((l): Item => ({ value: `line:${l.id}`, label: `${l.position}. ${l.kpiName}`, target: 'line', unit: l.unit, buOwned: l.buKpiRef !== null }));
  return p.record.plan ? [...lines, { value: `plan:${p.record.plan.id}`, label: planLabel, target: 'plan' }] : lines;
}

export function CorrectionForm({ people }: { people: readonly CorrectionPerson[] }) {
  const t = useTranslations('performanceCore');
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
  const planLabel = t('plan');
  const items = useMemo(() => itemsOf(person, planLabel), [person, planLabel]);
  const [itemValue, setItemValue] = useState('');
  const item = items.find((i) => i.value === itemValue) ?? items[0];
  const fields: readonly string[] = item?.target === 'plan' ? PLAN_FIELDS
    : item?.buOwned ? LINE_FIELDS.filter((f) => BU_LINE_FIELDS.has(f)) : LINE_FIELDS;
  const [fieldPick, setFieldPick] = useState<string>('');
  const field = fields.includes(fieldPick) ? fieldPick : fields[0]!;
  const options: readonly { value: string; label: string }[] | null = field === 'method'
    ? KPI_METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))
    : field === 'unit'
      ? [...(item?.unit && !KPI_UNITS.includes(item.unit) ? [item.unit] : []), ...KPI_UNITS].map((u) => ({ value: u, label: u }))
      : null;
  if (!people.length) {
    return (
      <section className="space-y-3" data-core-correction>
        <SectionHeader title={t('correction.title')} />
        <p className="text-sm text-muted-foreground">{t('correction.nobodyHere')}</p>
      </section>
    );
  }
  const fieldLabel = t(`correction.fields.${field}`);
  const typed = value.trim();
  const blank = !typed && (REQUIRED_FIELDS.has(field) || Boolean(options)); // refused by the server, so the dialog never says it is saved
  const newValue = options?.find((o) => o.value === typed)?.label ?? typed;
  return (
    <section className="space-y-3" data-core-correction>
      <SectionHeader title={t('correction.title')} />
      {/* No `action` prop: React resets such a form after each save, which snaps the picked person, line and field back to
          their first options while the dialog still names the old pick (see app/admin/holidays/holiday-dialog.tsx). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          startTransition(() => action(form));
        }}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{t('correction.person')}</span>
          <select name="employmentId" className={selectCls} value={personId} onChange={(e) => { setPersonId(e.target.value); setItemValue(''); setFieldPick(''); setValue(''); }}>
            {people.map((p) => <option key={p.employmentId} value={p.employmentId}>{`${p.name} (${p.employeeNo})`}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{t('correction.item')}</span>
          <select name="target" className={selectCls} value={item?.value ?? ''} onChange={(e) => { setItemValue(e.target.value); setFieldPick(''); setValue(''); }}>
            {items.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{t('correction.field')}</span>
          <select name="field" className={selectCls} value={field} onChange={(e) => { setFieldPick(e.target.value); setValue(''); }}>
            {fields.map((f) => <option key={f} value={f}>{t(`correction.fields.${f}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm"><span className="mb-1 block text-xs font-medium">{t('correction.value')}</span>
          {options ? (
            <select name="after" className={selectCls} value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">{t('correction.pick')}</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input name="after" value={value} onChange={(e) => setValue(e.target.value)} className={`${selectCls} appearance-none shadow-none outline-none`} autoComplete="off" />
          )}
        </label>
        <div className="flex items-center justify-end gap-3 sm:col-span-2 lg:col-span-4">
          {state && <p role="status" className={`text-sm ${'error' in state ? 'text-destructive' : 'text-muted-foreground'}`}>{'error' in state ? refusalWords(t, state.error) : t('correction.done')}</p>}
          <ConfirmSubmit
            size="sm" disabled={pending || !item}
            title={t('correction.dialogTitle', { name: person?.name ?? '' })}
            subtitle={item ? t('correction.dialogItem', { item: item.label, field: fieldLabel }) : undefined}
            description={blank ? t(options ? 'correction.pickValue' : 'correction.needsValue')
              : !typed ? t('correction.clears', { field: fieldLabel }) // never a field that asks a reason: those are picked, so blank above
                : t(reasonRequired(field) ? 'correction.savesWithReason' : 'correction.saves', { value: newValue })}
            confirmLabel={t('correction.verb')}
            reasonField={reasonRequired(field) ? { name: 'reason', label: t('correction.reason'), placeholder: t('correction.reasonPlaceholder'), required: true } : undefined}
          >{t('correction.verb')}</ConfirmSubmit>
        </div>
      </form>
    </section>
  );
}
