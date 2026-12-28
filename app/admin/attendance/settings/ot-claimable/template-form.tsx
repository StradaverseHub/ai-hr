'use client';

/**
 * OT Claimable Condition, one template (board b0cdd1da): the six parts of the plan's sketch, "Check before saving" and Save.
 *
 * WHAT IS SENT IS WHAT IS SHOWN. The form holds one value, `input`; Save and "Check matches" send it, and the service reads it. A
 * count belongs to the conditions it was made for: after a change it is gone, never shown for conditions it does not describe.
 *
 * IT HOLDS STILL. Every message, count and choice that may appear has its place from the start: the summary of the filters scrolls
 * inside a fixed box, the legal note keeps the room of its longest wording, and a refusal is said in the place beside Save.
 *
 * THE LEGAL NOTE WARNS, IT DOES NOT REFUSE (D4). A version saved without the tick shows that on the list.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { EmployeeSelectionDrawer, selectionBtn, type EmployeeSelectionOwner, type SelectionCriteria, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { Card, Field, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SteadySubmit } from '@/components/ui/steady-submit';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { useUnsavedBackGuard, useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { formatDmy } from '@/lib/date-display';
import { formatMoney } from '@/lib/money';
import {
  OVERTIME_CLAIM_ENTITLEMENTS, overtimeClaimNeedsLegalNote, type OvertimeClaimCriteria, type OvertimeClaimEntitlement, type OvertimeClaimField, type OvertimeClaimTemplateInput,
} from '@/lib/overtime-claim';
import { cn } from '@/lib/utils';
import type { OvertimeClaimCheck, OvertimeClaimCount, OvertimeClaimForm } from '@/packs/attendance/service';
import { checkOvertimeClaimMatchesAction, listOvertimeClaimFiltersAction, saveOvertimeClaimTemplateAction, searchOvertimeClaimEmployeesAction } from './actions';
import { OVERTIME_CLAIM_HREF } from './navigation';

type Names = Record<string, Record<string, string>>;
const namesOf = (fields: readonly SelectionFilterField[]): Names => Object.fromEntries(fields.map((field) => [field.name, Object.fromEntries(field.options.map((option) => [option.value, option.label]))]));
const areaCls = cn(inputCls, 'h-auto min-h-20 resize-none py-2');

export function TemplateForm({ form, filterNames }: { form: OvertimeClaimForm; /** The filters' own words and the choices that are the same everywhere. */ filterNames: SelectionFilterField[] }) {
  const t = useTranslations('overtimeClaim'), locale = useLocale(), router = useRouter(), id = useId();
  const showFeedback = useActionFeedbackToast(), errorText = useDatabaseErrorText();
  const { template } = form, readOnly = template !== null && !template.writable;
  const hiddenSalary = template?.salary === 'hidden', saved = template?.salary && template.salary !== 'hidden' ? template.salary : null;
  const currencies = useMemo(() => [...new Set([...(saved ? [saved.currency] : []), ...form.companies.map((company) => company.currency)].filter(Boolean))], [saved, form.companies]);

  const [input, setInput] = useState<OvertimeClaimTemplateInput>(() => ({
    code: template?.code ?? '', name: template?.name ?? '', description: template?.description ?? '',
    allCompanies: template?.allCompanies ?? false, companyIds: template?.companyIds ?? (form.companies.length === 1 ? [form.companies[0].id] : []),
    criteria: template?.criteria ?? {}, shiftIds: template?.shiftIds ?? [], scheduleGroupIds: template?.scheduleGroupIds ?? [],
    salaryFrom: saved?.from ?? '', salaryTo: saved?.to ?? '', salaryCurrency: saved?.currency ?? currencies[0] ?? '',
    entitlement: template?.entitlement ?? 'both', legalNoteChecked: false,
  }));
  const [active, setActive] = useState(template?.active ?? false);
  const [changed, setChanged] = useState(false);
  const [refused, setRefused] = useState<{ error: string; field?: OvertimeClaimField } | null>(null);
  const [counted, setCounted] = useState<{ to: string; value: OvertimeClaimCheck } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [saving, startSave] = useTransition();
  const [checking, startCheck] = useTransition();
  const [opening, startOpen] = useTransition();
  const [panel, setPanel] = useState<SelectionFilterField[] | null>(null);
  const [names, setNames] = useState<Names>(() => {
    const out = namesOf(filterNames);
    for (const [filter, values] of Object.entries(form.labels)) for (const { value, label } of values) (out[filter] ??= {})[value] = label;
    return out;
  });
  const formRef = useRef<HTMLFormElement>(null);

  const change = useCallback((part: Partial<OvertimeClaimTemplateInput>) => { setInput((now) => ({ ...now, ...part })); setChanged(true); setRefused(null); }, []);
  const conditions = JSON.stringify([input.allCompanies, input.companyIds, input.criteria, input.shiftIds, input.scheduleGroupIds, input.salaryFrom, input.salaryTo, input.salaryCurrency]);
  const check = counted?.to === conditions ? counted.value : null;
  const refuse = (answer: { error: string; field?: OvertimeClaimField }) => {
    setRefused({ ...answer, error: errorText(answer.error) });
    if (answer.field) formRef.current?.querySelector<HTMLElement>(`[data-claim-field="${answer.field}"] :is(input:not([type="hidden"]), textarea, button, select):not(:disabled)`)?.focus();
  };

  // ── Leaving ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const unsaved = changed && !leaving;
  useUnsavedChangesGuard(unsaved, t('form.leaveUnsaved'));
  const extraEntry = useUnsavedBackGuard(unsaved, t('form.leaveUnsaved'));
  useEffect(() => {
    if (!leaving) return;
    if (extraEntry.current) router.replace(OVERTIME_CLAIM_HREF);
    else router.push(OVERTIME_CLAIM_HREF);
  }, [leaving, router, extraEntry]);

  // ── What the buttons do ─────────────────────────────────────────────────────────────────────────────────────────────
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (saving || leaving || readOnly) return;
    startSave(async () => {
      const answer = await saveOvertimeClaimTemplateAction({ template: template ? { id: template.id, versionId: template.versionId, active } : null, input });
      if (!answer.ok) { refuse(answer); return; }
      showFeedback(new URLSearchParams({ toast: t(template ? 'toast.saved' : 'toast.created', { name: input.name.trim() }) }));
      setLeaving(true);
    });
  };
  const checkMatches = () => startCheck(async () => {
    const to = conditions, answer = await checkOvertimeClaimMatchesAction(input);
    if (answer.ok) { setRefused(null); setCounted({ to, value: answer.value }); } else refuse(answer);
  });
  const openPanel = () => {
    if (!input.allCompanies && input.companyIds.length === 0) { refuse({ error: t('errors.invalid.companies'), field: 'companies' }); return; }
    startOpen(async () => {
      const answer = await listOvertimeClaimFiltersAction({ allCompanies: input.allCompanies, companyIds: input.companyIds });
      if (!answer.ok) { refuse(answer); return; }
      // A value the companies no longer offer stays listed, so it can be taken out.
      const fields = answer.value.map((field) => {
        const offered = new Set(field.options.map((option) => option.value)), chosen: string[] = input.criteria[field.name as keyof OvertimeClaimCriteria] ?? [];
        return { ...field, options: [...field.options, ...chosen.filter((value) => !offered.has(value)).map((value) => ({ value, label: names[field.name]?.[value] ?? t('noLongerListed'), left: true as const }))] };
      });
      setNames((now) => ({ ...now, ...Object.fromEntries(Object.entries(namesOf(fields)).map(([name, values]) => [name, { ...now[name], ...values }])) }));
      setPanel(fields);
    });
  };
  const { allCompanies, companyIds } = input;
  const search = useCallback<EmployeeSelectionOwner['search']>(({ filter, after }) => searchOvertimeClaimEmployeesAction({ allCompanies, companyIds, filter, after }), [allCompanies, companyIds]);
  const keepFilters = useCallback<EmployeeSelectionOwner['save']>(async (chosen) => {
    if (chosen.mode === 'criteria') change({ criteria: Object.fromEntries(Object.entries(chosen.criteria).filter(([, values]) => values.length > 0)) as OvertimeClaimCriteria });
    return { ok: true };
  }, [change]);

  // ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  const companyOptions = [...form.companies, ...form.otherCompanies].map((company) => ({ id: company.id, name: company.name }));
  const chosenCompanies = companyOptions.filter((company) => input.companyIds.includes(company.id)).map((company) => company.name).join(', ');
  const filterLines = filterNames.flatMap(({ name, label }) => {
    const values: string[] = input.criteria[name as keyof OvertimeClaimCriteria] ?? [];
    return values.length > 0 ? [{ name, label, text: values.map((value) => names[name]?.[value] ?? t('noLongerListed')).join(', ') }] : [];
  });
  const countText = (count: OvertimeClaimCount | null) => (count === null ? '—' : count.capped ? t('check.capped', { count: count.count }) : count.count.toLocaleString(locale));
  const listText = (chosen: string[], options: { id: string; name: string }[]) => options.filter((option) => chosen.includes(option.id)).map((option) => option.name).join(', ');
  const choices = { searchPlaceholder: t('form.search'), selectAllLabel: t('form.selectAll'), clearAllLabel: t('form.clearAll'), selectedCount: (count: number) => t('form.chosen', { count }) };
  const legal = legalNotes(t, check, countText, locale), needsLegal = overtimeClaimNeedsLegalNote(input.entitlement);

  return (
    <form ref={formRef} onSubmit={save} className="space-y-4" data-claim-form noValidate>
      {readOnly && <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm" data-claim-readonly>{t('form.readOnly')}</p>}
      <fieldset disabled={readOnly || leaving} className="contents">
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Part n={1} title={t('form.template')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('form.code')} required requiredAriaLabel={t('form.required')}><span data-claim-field="code"><input className={inputCls} value={input.code} maxLength={40} onChange={(e) => change({ code: e.target.value })} aria-invalid={refused?.field === 'code'} /></span></Field>
              <Field label={t('form.name')} required requiredAriaLabel={t('form.required')}><span data-claim-field="name"><input className={inputCls} value={input.name} maxLength={120} onChange={(e) => change({ name: e.target.value })} aria-invalid={refused?.field === 'name'} /></span></Field>
            </div>
            <Field label={t('form.description')}><span data-claim-field="description"><textarea className={areaCls} rows={3} maxLength={500} value={input.description} onChange={(e) => change({ description: e.target.value })} /></span></Field>
            <Field label={t('form.status')}>
              <select className={inputCls} value={active ? 'active' : 'inactive'} disabled={template === null} onChange={(e) => { setActive(e.target.value === 'active'); setChanged(true); }}>
                <option value="active">{t('status.active')}</option><option value="inactive">{t('status.inactive')}</option>
              </select>
              <Help>{t(template ? 'form.statusHelp' : 'form.statusNew')}</Help>
            </Field>
          </Part>

          <Part n={2} title={t('form.companies')}>
            <div className="space-y-2" role="radiogroup" aria-label={t('form.companies')} data-claim-field="companies">
              <Radio name={`${id}-companies`} checked={input.allCompanies} disabled={!form.everywhere} onChange={() => change({ allCompanies: true, companyIds: [] })} label={t('allCompanies')} help={form.everywhere ? t('form.allCompaniesHelp') : t('form.allCompaniesGroupOnly')} />
              <Radio name={`${id}-companies`} checked={!input.allCompanies} onChange={() => change({ allCompanies: false })} label={t('form.selectedCompanies')} help={t('form.selectedCompaniesHelp')} />
              <MultiSelectPopover label={t('form.companies')} allLabel={input.allCompanies ? t('allCompanies') : t('form.chooseCompanies')} options={companyOptions} selected={new Set(input.companyIds)} disabled={input.allCompanies || readOnly}
                onChange={(next) => change({ companyIds: [...next] })} triggerClassName="w-full" panelClassName="w-full" {...choices} />
            </div>
            <Chosen text={input.allCompanies ? '' : chosenCompanies} />
          </Part>

          <Part n={3} title={t('form.employees')} help={t('form.employeesHelp')}>
            <div className="h-28 overflow-y-auto rounded-md border border-border px-3 py-2 text-sm" tabIndex={0} role="region" aria-label={t('form.employees')} data-claim-filters>
              {filterLines.length === 0 ? <span className="text-muted-foreground">{t('list.everyone')}</span>
                : filterLines.map((line) => <div key={line.name} className="[overflow-wrap:anywhere]"><span className="text-muted-foreground">{t('line', { label: line.label, values: '' })}</span>{line.text}</div>)}
            </div>
            <span data-claim-field="filters"><button type="button" className={selectionBtn} onClick={openPanel} disabled={opening} aria-busy={opening}>{t('form.selectEmployees')}</button></span>
          </Part>

          <Part n={4} title={t('form.schedule')} help={t('form.scheduleHelp')}>
            <div className="grid gap-3 sm:grid-cols-2" data-claim-field="schedule">
              <div className="min-w-0 space-y-1.5">
                <MultiSelectPopover label={t('form.scheduleGroup')} allLabel={t('form.anyScheduleGroup')} options={form.scheduleGroups} selected={new Set(input.scheduleGroupIds)} onChange={(next) => change({ scheduleGroupIds: [...next] })} triggerClassName="w-full" panelClassName="w-full" disabled={readOnly} {...choices} />
                <Chosen text={listText(input.scheduleGroupIds, form.scheduleGroups)} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <MultiSelectPopover label={t('form.shift')} allLabel={t('form.anyShift')} options={form.shifts} selected={new Set(input.shiftIds)} onChange={(next) => change({ shiftIds: [...next] })} triggerClassName="w-full" panelClassName="w-full" disabled={readOnly} {...choices} />
                <Chosen text={listText(input.shiftIds, form.shifts)} />
              </div>
            </div>
          </Part>

          <Part n={5} title={t('form.salary')} help={t('form.salaryHelp')}>
            {hiddenSalary ? <p className="text-sm">{t('list.salarySet')}</p> : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-[6rem_1fr_1fr]" data-claim-field="salary">
                <Field label={t('form.currency')} className="col-span-2 sm:col-span-1">
                  <select className={inputCls} value={input.salaryCurrency} onChange={(e) => change({ salaryCurrency: e.target.value })}>{currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select>
                </Field>
                <Field label={t('form.salaryFrom')}><input className={cn(inputCls, 'tabular-nums')} inputMode="decimal" value={input.salaryFrom} placeholder={t('form.noLowerLimit')} onChange={(e) => change({ salaryFrom: e.target.value })} aria-invalid={refused?.field === 'salary'} /></Field>
                <Field label={t('form.salaryTo')}><input className={cn(inputCls, 'tabular-nums')} inputMode="decimal" value={input.salaryTo} placeholder={t('form.noUpperLimit')} onChange={(e) => change({ salaryTo: e.target.value })} aria-invalid={refused?.field === 'salary'} /></Field>
              </div>
            )}
            <Help>{t('form.salaryPrivate')}</Help>
          </Part>

          <Part n={6} title={t('form.entitlement')}>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('form.entitlement')} data-claim-field="entitlement">
              {OVERTIME_CLAIM_ENTITLEMENTS.map((entitlement: OvertimeClaimEntitlement) => (
                <label key={entitlement} className={cn('flex items-start gap-2 rounded-md border p-3 text-sm', input.entitlement === entitlement ? 'border-primary bg-primary/5' : 'border-border')}>
                  <input type="radio" name={`${id}-entitlement`} value={entitlement} className="mt-0.5" checked={input.entitlement === entitlement} onChange={() => change({ entitlement, legalNoteChecked: false })} />
                  <span><span className="font-medium">{t(`entitlement.${entitlement}`)}</span><span className="block text-xs text-muted-foreground">{t(`entitlementHelp.${entitlement}`)}</span></span>
                </label>
              ))}
            </div>
            <Help>{t('form.entitlementHelp')}</Help>
          </Part>
        </div>

        <Card className="space-y-3 p-4" aria-labelledby={`${id}-check`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 id={`${id}-check`} className="text-sm font-semibold">{t('check.title')}</h2><Help>{t('check.help')}</Help></div>
            <button type="button" className={btnGhost} onClick={checkMatches} disabled={checking || hiddenSalary} aria-busy={checking}>{t('check.button')}</button>
          </div>
          <dl className="grid gap-x-6 text-sm sm:grid-cols-2" data-claim-counts={check ? 'counted' : 'none'} aria-live="polite">
            <Count label={t('check.matched')} value={countText(check?.matched ?? null)} />
            <Count label={t('check.protected')} value={countText(check?.mayBeProtected ?? null)} />
            <Count label={t('check.noSalary')} value={countText(check?.noSalary ?? null)} />
            <Count label={t('check.withoutCredit')} value={check ? check.withoutCredit.count.toLocaleString(locale) : '—'} />
          </dl>
          <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground" data-claim-without-credit>
            {check && check.withoutCredit.count > 0 ? t('check.withoutCreditNames', { names: check.withoutCredit.names.join(', '), more: check.withoutCredit.count - check.withoutCredit.names.length }) : ''}
          </p>
          <div className={cn('space-y-2 rounded-md border px-3 py-2.5 text-sm', needsLegal ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100' : 'border-border')} data-claim-legal={needsLegal ? input.entitlement : 'none-needed'}>
            <Room show={needsLegal ? legal[input.entitlement as 'leave' | 'none'].text : t('legal.notNeeded')} room={[...legal.leave.room, ...legal.none.room]} />
            <label className={cn('flex items-start gap-2', !needsLegal && 'invisible')}>
              <input type="checkbox" className="mt-0.5" checked={input.legalNoteChecked} disabled={!needsLegal} onChange={(e) => change({ legalNoteChecked: e.target.checked })} />
              <span>{t('legal.tick')}</span>
            </label>
            {template?.legalNote && <p className={cn('text-xs', !needsLegal && 'invisible')} data-claim-legal-before>{t('legal.before', { version: template.version, name: template.legalNote.by ?? t('legal.someone'), date: formatDmy(template.legalNote.at) })}</p>}
          </div>
        </Card>
      </fieldset>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-h-[3.75rem] min-w-0 flex-1 basis-64 text-sm sm:min-h-10" data-claim-message>
          {refused ? <p role="alert" className="line-clamp-3 text-destructive">{refused.error}</p>
            : <p className="text-muted-foreground">{template ? t('form.versions', { next: template.version + 1 }) : t('form.firstVersion')}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href={OVERTIME_CLAIM_HREF} onClick={(event) => { event.preventDefault(); setLeaving(true); }} className={btnGhost}>{t(readOnly ? 'form.close' : 'form.cancel')}</Link>
          {!readOnly && <SteadySubmit className={btnPrimary} aria-busy={saving} disabled={saving || leaving || hiddenSalary}>{t('form.save')}</SteadySubmit>}
        </div>
      </Card>

      {panel && (
        <EmployeeSelectionDrawer onClose={() => setPanel(null)} owner={{
          id: 'overtime-claim', title: t('form.selectEmployees'), mode: 'criteria', criteria: input.criteria as SelectionCriteria, filterFields: panel, rows: 'organisation',
          filtersOnly: { saveLabel: t('form.useFilters') }, note: <p className="text-xs text-muted-foreground">{t('form.panelNote')}</p>, search, save: keepFilters,
        }} />
      )}
    </form>
  );
}

type Translate = ReturnType<typeof useTranslations<'overtimeClaim'>>;
/** The legal note of the two choices that can take Overtime Pay away, and every wording it may need room for. The exact sentences wait
 *  for the owner's legal check (docs/adr/2026-12-28-ot-claimable-condition.md). */
function legalNotes(t: Translate, check: OvertimeClaimCheck | null, countText: (count: OvertimeClaimCount) => string, locale: string) {
  const limit = (check?.ceilings ?? []).map((ceiling) => formatMoney(ceiling.amount, ceiling.currency, locale)).join(' / ');
  const who = check === null ? t('legal.uncounted') : check.ceilings.length === 0 ? t('legal.unknownLimit')
    : check.mayBeProtected.count === 0 ? t('legal.nobody', { limit }) : t('legal.counted', { count: countText(check.mayBeProtected), limit });
  // The room does not follow the answer of Check matches: always the widest limit and count, whatever is shown.
  const every = [t('legal.uncounted'), t('legal.unknownLimit'), t('legal.nobody', { limit: 'MYR 00,000.00' }), t('legal.counted', { count: countText({ count: 10_000, capped: true }), limit: 'MYR 00,000.00' })];
  const of = (entitlement: 'leave' | 'none') => {
    const whole = (first: string) => `${t('legal.title')} ${first} ${t(`legal.effect.${entitlement}`)} ${t('legal.anyWage')}`;
    return { text: whole(who), room: every.map(whole) };
  };
  return { leave: of('leave'), none: of('none') };
}

/** `show`, in the room its longest alternative needs at this width. */
function Room({ show, room }: { show: string; room: readonly string[] }) {
  return (
    <div className="grid">
      <p className="col-start-1 row-start-1">{show}</p>
      {[...new Set(room)].map((text) => <p key={text} aria-hidden className="invisible col-start-1 row-start-1">{text}</p>)}
    </div>
  );
}
function Part({ n, title, help, children }: { n: number; title: string; help?: string; children: ReactNode }) {
  return (
    <Card className="space-y-3 p-4" data-claim-part={n}>
      <div><h2 className="text-sm font-semibold"><span className="mr-1.5 text-muted-foreground">{n}</span>{title}</h2>{help && <Help>{help}</Help>}</div>
      {children}
    </Card>
  );
}
const Help = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>;
/** What is chosen in a list, on two lines at most: the place is kept when nothing is. */
const Chosen = ({ text }: { text: string }) => <p className="line-clamp-2 min-h-8 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={text || undefined}>{text}</p>;
function Radio({ label, help, ...input }: { name: string; checked: boolean; disabled?: boolean; onChange: () => void; label: string; help: string }) {
  return (
    <label className={cn('flex items-start gap-2 text-sm', input.disabled && 'text-muted-foreground')}>
      <input type="radio" className="mt-0.5" {...input} />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{help}</span></span>
    </label>
  );
}
function Count({ label, value }: { label: string; value: string }) {
  return <div className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1.5"><dt>{label}</dt><dd className="min-w-20 text-right font-medium tabular-nums">{value}</dd></div>;
}
