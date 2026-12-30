'use client';

/**
 * New review-cycle form (Performance eligibility slice). A client island so the "Preview eligible
 * employees" button can call previewEligibilityAction and render the point-in-time count inline, next to
 * the submit button, WITHOUT a debounced/live counter and without navigating away. The form still submits
 * to createCycleAction (a normal server action) for creation.
 *
 * The eligibility rule fields (Company / Status / Employment Type chip pickers, min service months,
 * hired-before) map 1:1 onto EligibilityRules via parseEligibilityRules in actions.ts. The chip pickers
 * post one hidden input per selected value, so formData.getAll(...) sees the same shape as the native
 * <select multiple> they replaced (1a6ed9e6 contest: selections clearly displayed and removable).
 */
import { useRef, useState, useTransition } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { cycleModuleKeys, moduleUnused, parseHalf, startModules } from '@/packs/performance/onehr/cycle-start-model';
import { useTranslations } from 'next-intl';
import { Button, Field, inputCls } from '@/components/ui';
import { ChipMultiSelect } from '@/components/ui/chip-multi-select';
import { EMPLOYMENT_STATUSES } from '@/core/employment-status';
import { createCycleAction, previewEligibilityAction } from './actions';

// R81 (9cbf5e0d): the six derived Employee Status buckets, straight from the resolver — never a second
// hand-maintained list. The three retired values (On Leave / Offboarding / Terminated) disappear from this
// picker for the same reason they disappeared from Personnel: they are no longer statuses.
const STATUS_OPTS = EMPLOYMENT_STATUSES;
const EMP_TYPE_OPTS = ['full_time', 'part_time', 'contract', 'intern'] as const;

export function NewCycleForm({
  companies,
  today,
  superAdmin,
}: {
  companies: { id: string; name: string }[];
  today: string;
  superAdmin: boolean;
}) {
  const t = useTranslations('performance.list');
  const ta = useTranslations('onehr');
  const te = useTranslations('performance.eligibility');
  const tl = useTranslations('performance.lifecycle');
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [preview, setPreview] = useState<{ count?: number; error?: string } | null>(null);

  const [workflow, setWorkflow] = useState(superAdmin ? 'assessment' : 'standard');
  const [name, setName] = useState('');
  const [half, setHalf] = useState('');
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(`${today.slice(0, 4)}-12-31`);
  const [modules, setModules] = useState(() => startModules(null, Number(today.slice(0, 4))));
  const [kpiSetting, setKpiSetting] = useState(false);
  const [confirmPeople, setConfirmPeople] = useState<number | null>(null);
  const peopleRef = useRef<HTMLInputElement>(null);
  const native = workflow === 'assessment';
  const kind = parseHalf(half);
  const year = Number(from.slice(0, 4));

  function reset(nextHalf: string, nextFrom: string) {
    const h = parseHalf(nextHalf);
    setModules(startModules(h, Number(nextFrom.slice(0, 4))));
    setKpiSetting(h === 0);
  }

  function onStart() {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    const fd = new FormData(form);
    startTransition(async () => {
      const res = await previewEligibilityAction(fd);
      if (res.error != null) setPreview(res);
      else setConfirmPeople(res.count ?? 0);
    });
  }

  function onConfirm() {
    if (peopleRef.current) peopleRef.current.value = String(confirmPeople);
    setConfirmPeople(null);
    formRef.current?.requestSubmit();
  }

  function onPreview() {
    const form = formRef.current;
    if (!form) return;
    // Same FormData the submit would send — the preview runs the exact query openCycle will run.
    const fd = new FormData(form);
    startTransition(async () => {
      const res = await previewEligibilityAction(fd);
      setPreview(res);
    });
  }

  return (
    <form ref={formRef} action={createCycleAction} className="grid grid-cols-1 gap-4 border-t border-border p-4 sm:grid-cols-2">
      <Field label={ta('workflowKind')}><select name="workflow" value={workflow} onChange={(e) => setWorkflow(e.target.value)} className={inputCls}>{superAdmin && <option value="assessment">{ta('workflowNative')}</option>}<option value="standard">{ta('workflowStandard')}</option></select></Field>
      <Field label={t('fieldName')}>
        <input name="name" required value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder={t('namePlaceholder')} />
      </Field>
      <Field label={t('fieldScope')}>
        <select name="companyId" className={inputCls} defaultValue="">
          <option value="">{t('scopeAllCompanies')}</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('fieldPeriodStart')}>
        <input name="periodStart" type="date" required value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value.slice(0, 4) !== from.slice(0, 4)) reset(half, e.target.value); }} className={inputCls} />
      </Field>
      <Field label={t('fieldPeriodEnd')}>
        <input name="periodEnd" type="date" required value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
      </Field>
      <Field label={t('fieldMeritPool')}>
        <div className="flex gap-2">
          <select name="meritBudgetKind" className={inputCls} defaultValue="">
            <option value="">{t('meritNoPool')}</option>
            <option value="percent">{t('meritPercent')}</option>
            <option value="amount">{t('meritAmount')}</option>
          </select>
          <input name="meritBudgetValue" type="number" step="0.1" min="0" className={`${inputCls} w-28`} placeholder="3.5" />
        </div>
      </Field>
      <div className="sm:col-span-2">
        <Field label={tl('stagesField')}>
          <p className="mb-2 text-xs text-muted-foreground">{tl('stagesHint')}</p>
          <div className="flex flex-wrap gap-4 text-sm">
            {([
              ['goal_setting', tl('stageGoalSetting')],
              ['mid_year', tl('stageMidYear')],
              ['year_end', tl('stageYearEnd')],
            ] as const).map(([kind, label]) => (
              <label key={kind} className="flex items-center gap-2">
                <input type="checkbox" name="stage" value={kind} defaultChecked className="size-4" />
                {label}
              </label>
            ))}
          </div>
        </Field>
      </div>

      {native && (
        <div className="space-y-4 sm:col-span-2">
          <input ref={peopleRef} type="hidden" name="expectedPeople" defaultValue="" />
          <Field label={ta('cycleStart.kind')}>
            <select name="half" value={half} onChange={(e) => { setHalf(e.target.value); reset(e.target.value, from); }} className={inputCls}>
              <option value="">{ta('cycleStart.kindNone')}</option>
              <option value="0">{ta('cycleStart.kind0')}</option>
              <option value="1">{ta('cycleStart.kind1')}</option>
              <option value="2">{ta('cycleStart.kind2')}</option>
            </select>
          </Field>
          <fieldset className="flex flex-wrap gap-5">
            <legend className="mb-2 text-sm font-semibold">{ta('modules')}</legend>
            {cycleModuleKeys.map((k) => {
              const why = moduleUnused(k, kind, year);
              return (
                <label key={k} title={why ?? undefined} className={`flex items-center gap-2 text-sm ${why ? 'text-muted-foreground' : ''}`}>
                  <input type="checkbox" name={`module.${k}`} className="size-4" disabled={!!why} checked={!why && modules[k]} onChange={(e) => setModules({ ...modules, [k]: e.target.checked })} />
                  {ta(`modulesNames.${k}`)}
                </label>
              );
            })}
            {kind === 0 && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="kpiSetting" className="size-4" checked={kpiSetting} onChange={(e) => setKpiSetting(e.target.checked)} />
                {ta('cycleStart.kpiSetting')}
              </label>
            )}
          </fieldset>
        </div>
      )}

      {/* Eligibility rules — who the cycle snapshots at open. All AND-combined; leave a field empty to skip it. */}
      <div className="sm:col-span-2 rounded-lg border border-border bg-muted/20 p-4">
        <h3 className="mb-1 text-sm font-semibold">{te('eligibilityRulesTitle')}</h3>
        <p className="mb-3 text-xs text-muted-foreground">{te('fieldEligibility')}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* 4dc4c3a5 → 0af0729d: the bulk (Select-all / Clear-all) + collapsed-summary props are OPT-IN
              affordances of the shared ChipMultiSelect. This screen keeps all four on its three pickers because
              the company list is dynamic and unbounded (one-click select-all and the "{n} selected" summary
              genuinely matter here); the leave-type-panel eligibility pickers omit them — their short option
              lists read best as a plain checkbox popover with the chips always visible. */}
          <Field label={te('fieldCompany')}>
            <ChipMultiSelect
              name="eligibilityCompanyId"
              options={companies.map((c) => ({ value: c.id, label: c.name }))}
              addPlaceholder={te('chipAddPlaceholder')}
              removeLabelFor={(label) => te('chipRemoveLabel', { value: label })}
              selectAllLabel={te('chipSelectAll')}
              clearAllLabel={te('chipClearAll')}
              allSelectedLabel={te('chipAllSelected')}
              countLabelFor={(n) => te('chipNSelected', { count: n })}
            />
          </Field>
          <Field label={te('fieldStatus')}>
            <ChipMultiSelect
              name="eligibilityStatus"
              options={STATUS_OPTS.map((v) => ({ value: v, label: te(`status_${v}`) }))}
              addPlaceholder={te('chipAddPlaceholder')}
              removeLabelFor={(label) => te('chipRemoveLabel', { value: label })}
              selectAllLabel={te('chipSelectAll')}
              clearAllLabel={te('chipClearAll')}
              allSelectedLabel={te('chipAllSelected')}
              countLabelFor={(n) => te('chipNSelected', { count: n })}
            />
          </Field>
          <Field label={te('fieldEmploymentType')}>
            <ChipMultiSelect
              name="eligibilityEmploymentType"
              options={EMP_TYPE_OPTS.map((v) => ({ value: v, label: te(`employmentType_${v}`) }))}
              addPlaceholder={te('chipAddPlaceholder')}
              removeLabelFor={(label) => te('chipRemoveLabel', { value: label })}
              selectAllLabel={te('chipSelectAll')}
              clearAllLabel={te('chipClearAll')}
              allSelectedLabel={te('chipAllSelected')}
              countLabelFor={(n) => te('chipNSelected', { count: n })}
            />
          </Field>
          <div className="space-y-4">
            <Field label={te('fieldMinService')}>
              <input name="minServiceMonths" type="number" min="0" step="1" className={inputCls} placeholder="6" />
            </Field>
            <Field label={t('fieldHiredBefore')}>
              <input name="hiredBefore" type="date" className={inputCls} />
            </Field>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 sm:col-span-2">
        {preview?.error && <span className="text-sm text-destructive">{preview.error}</span>}
        {preview && preview.error == null && (
          <span className="text-sm text-muted-foreground">
            {te('eligibleCountLabel', { count: preview.count ?? 0 })}
          </span>
        )}
        <Button aria-busy={pending} type="button" variant="secondary" onClick={onPreview} disabled={pending}>
          {te('previewButtonLabel')}
        </Button>
        {native ? (
          <Button type="button" onClick={onStart} disabled={pending}>{ta('cycleStart.start')}</Button>
        ) : (
          <Button type="submit">{t('createCycle')}</Button>
        )}
      </div>
      {confirmPeople != null && (
        <ConfirmDialog
          title={ta('cycleStart.title', { name: name.trim() })}
          description={ta('cycleStart.body', { name: name.trim() })}
          confirmLabel={ta('cycleStart.start')}
          onConfirm={onConfirm}
          onCancel={() => setConfirmPeople(null)}
        >
          <ul className="mt-3 space-y-1 text-sm">
            <li>{ta('cycleStart.people', { count: confirmPeople })}</li>
            <li>{ta('cycleStart.dates', { from, to })}</li>
            <li>{ta('cycleStart.moduleList', { list: cycleModuleKeys.filter((k) => modules[k] && !moduleUnused(k, kind, year)).map((k) => ta(`modulesNames.${k}`)).join(', ') || ta('cycleStart.none') })}</li>
            {kind === 0 && kpiSetting && <li>{ta('cycleStart.kpiSetting')}</li>}
          </ul>
        </ConfirmDialog>
      )}
    </form>
  );
}
