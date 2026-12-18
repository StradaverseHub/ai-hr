'use client';
/** Board 24f1f0c9 (Stage 1) — Overtime Patterns Step 3 "Calculation Rules". The same options and meanings as Schedule >
 * Overtime (its labels and hints are reused), kept in this pattern version's definition. They are saved with the draft
 * through the existing Overtime Patterns owner (same administrator, company scope and revision checks) and are read by
 * the overtime calculation only after a company is switched over (Stage 2). A pattern without rules shows that plainly;
 * nothing is stored until HR adds them, and Remove takes them out of the draft again. */
import {useTranslations} from 'next-intl';
import {inputCls} from '@/components/ui';
import {defaultOvertimePatternCalculationRules,overtimeCalculationRoundingOffered,OVERTIME_CALCULATION_OFFERED_MODES,OVERTIME_CALCULATION_OFFERED_STEPS,
 type OvertimeCalculationRoundingStep,type OvertimePatternCalculationRules} from '@/lib/overtime-pattern-calculation-rules';

const MODE_KEY={none:'roundNone',up:'roundUp',down:'roundDown'} as const;
const CARD='space-y-3 rounded-lg border border-border p-4';
const button='min-h-10 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent disabled:opacity-50';

/** One line for Preview: the rules that are on, and the rounding. */
export function useCalculationRulesSummary(){
  const t=useTranslations('overtimePatterns.calculationRules'),ts=useTranslations('scheduleOvertimeSetting');
  return (rules:OvertimePatternCalculationRules|undefined):string=>{
    if(!rules)return t('notSet');
    const on=[rules.beforeShift&&ts('beforeShift'),rules.afterShift&&ts('afterShift'),rules.splitAtMidnight&&ts('splitAtMidnight'),
      rules.offsetLateness&&ts('offsetLateness'),rules.offsetLateness&&rules.showLatenessExceptionAfterOffset&&ts('showLatenessException')].filter(Boolean) as string[];
    const mode=rules.rounding.mode;
    const rounding=mode==='none'?ts('roundNone'):mode==='up'||mode==='down'?`${ts(MODE_KEY[mode])} · ${rules.rounding.step===null?'—':ts('stepMinutes',{n:rules.rounding.step})}`:t('savedRounding',{mode,step:String(rules.rounding.step??'—')});
    return [...on,rounding].join(' · ');
  };
}

export function OvertimeCalculationRulesStep({value,onChange,disabled}:{value:OvertimePatternCalculationRules|undefined;onChange:(next:OvertimePatternCalculationRules|null)=>void;disabled:boolean}){
  const t=useTranslations('overtimePatterns.calculationRules'),ts=useTranslations('scheduleOvertimeSetting');
  const intro=<div className="space-y-1"><p className="text-sm text-muted-foreground">{t('intro')}</p><p className="text-xs text-muted-foreground">{t('order')}</p></div>;
  if(!value)return <div className="space-y-4" data-ot-calculation-rules="unset">
    {intro}
    <p className="text-sm">{t('notSet')}</p>
    {!disabled?<button type="button" className={button} onClick={()=>onChange(defaultOvertimePatternCalculationRules())}>{t('add')}</button>:null}
  </div>;
  const set=<K extends keyof OvertimePatternCalculationRules>(key:K,next:OvertimePatternCalculationRules[K])=>onChange({...value,[key]:next});
  const check=(key:'beforeShift'|'afterShift'|'splitAtMidnight'|'offsetLateness'|'showLatenessExceptionAfterOffset',label:string,hint:string)=>
    <label className="flex items-start gap-2 text-sm" data-ot-rule={key}>
      <input type="checkbox" checked={value[key]} disabled={disabled} className="mt-0.5 h-3.5 w-3.5 accent-primary"
        onChange={event=>key==='offsetLateness'&&!event.target.checked?onChange({...value,offsetLateness:false,showLatenessExceptionAfterOffset:false}):set(key,event.target.checked)}/>
      <span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
    </label>;
  const offered=overtimeCalculationRoundingOffered(value);
  const mode=value.rounding.mode;
  const step=value.rounding.step;
  return <div className="space-y-4" data-ot-calculation-rules="set">
    {intro}
    {!disabled?<button type="button" className={button} onClick={()=>onChange(null)}>{t('remove')}</button>:null}
    <section className={CARD} aria-label={ts('applicabilityTitle')}>
      <h4 className="text-sm font-semibold">{ts('applicabilityTitle')}</h4>
      {check('beforeShift',ts('beforeShift'),ts('beforeShiftHint'))}
      {check('afterShift',ts('afterShift'),ts('afterShiftHint'))}
      {check('splitAtMidnight',ts('splitAtMidnight'),ts('splitAtMidnightHint'))}
      <p className="text-xs text-muted-foreground">{t('midnightSource')}</p>
    </section>
    <section className={CARD} aria-label={ts('offsetTitle')}>
      <h4 className="text-sm font-semibold">{ts('offsetTitle')}</h4>
      {check('offsetLateness',ts('offsetLateness'),ts('offsetHint'))}
      {value.offsetLateness?<div className="pl-6">{check('showLatenessExceptionAfterOffset',ts('showLatenessException'),ts('showLatenessExceptionHint'))}</div>:null}
    </section>
    <section className={CARD} aria-label={ts('roundingTitle')}>
      <h4 className="text-sm font-semibold">{ts('roundingTitle')}</h4>
      {!offered?<p className="text-sm text-amber-800 dark:text-amber-200" role="note">{t('unsupportedRounding',{rounding:`${mode} ${step??''}`.trim()})}</p>:null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm"><span className="font-medium">{ts('roundingMethod')}</span>
          <select className={inputCls} disabled={disabled} value={offered?mode:''}
            onChange={event=>{const next=event.target.value as typeof OVERTIME_CALCULATION_OFFERED_MODES[number];
              set('rounding',next==='none'?{mode:'none',step:null}:{mode:next,step:step!==null&&(OVERTIME_CALCULATION_OFFERED_STEPS as readonly number[]).includes(step)?step:15});}}>
            {!offered?<option value="" disabled>—</option>:null}
            {OVERTIME_CALCULATION_OFFERED_MODES.map(key=><option key={key} value={key}>{ts(MODE_KEY[key])}</option>)}
          </select></label>
        <label className="text-sm"><span className={mode==='none'?'font-medium text-muted-foreground':'font-medium'}>{ts('roundingStep')}</span>
          <select className={inputCls+' disabled:cursor-not-allowed disabled:opacity-60'} disabled={disabled||mode==='none'||!offered} value={step===null?'':String(step)}
            onChange={event=>set('rounding',{mode,step:Number(event.target.value) as OvertimeCalculationRoundingStep})}>
            {step===null?<option value="">—</option>:null}
            {OVERTIME_CALCULATION_OFFERED_STEPS.map(n=><option key={n} value={n}>{ts('stepMinutes',{n})}</option>)}
          </select>
          {mode==='none'?<span className="block text-xs text-muted-foreground">{ts('roundingNoneHint')}</span>:null}</label>
      </div>
      <p className="text-xs text-muted-foreground">{ts('roundingHint')}</p>
    </section>
  </div>;
}
