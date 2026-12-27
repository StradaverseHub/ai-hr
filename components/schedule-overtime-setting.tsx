'use client';
/** 2f803985 — Schedule Group › Overtime › Overtime Setting. One client island used by Add Schedule (inside
 * the create form) and Edit Schedule (inside its own section form). Conditional fields are HIDDEN, not just
 * disabled: Auto Overtime Approval Method appears only with Auto chosen, and the backdate day count only with its box
 * ticked. Hidden fields are not posted, and the server drops a stale dependent value as well
 * (lib/schedule-overtime-setting.ts). 87bd9656 — boxed sections; the submission owner enforces the backdate limit.
 *
 * 94b2edd0 — the calculation rules, the pattern per day type, Applies to and Start date are gone: rules live in each
 * Overtime Pattern, and a save starts tomorrow for every company of the administrator that uses the group, leaving a change
 * that is already scheduled as it is. ScheduleOvertimeOwnSettings shows what a company that is not switched over still
 * holds: its values as saved, never editable, with a link to the check that switches it over.
 *
 * e51a0471 — Limitation of Overtime Work. Its hours and pay item keep their place while the box is unticked, disabled and so
 * not posted: ticking the box moves nothing on the page. */
import {useState} from 'react';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
import {inputCls} from '@/components/ui';
import {ATTENDANCE_POLICY_DAY_CLASSES,type AttendancePolicyDayClass} from '@/lib/attendance-group-policy';
import {formatDmy} from '@/lib/date-display';
import type {OvertimePatternCalculationRules} from '@/lib/overtime-pattern-calculation-rules';
import {SCHEDULE_OVERTIME_AUTO_METHODS,SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS,SCHEDULE_OVERTIME_DAY_MAX_MINUTES,SCHEDULE_OVERTIME_LIMIT_DEFAULT_HOURS,SCHEDULE_OVERTIME_LIMIT_MAX_HOURS,scheduleOvertimeCanSave,scheduleOvertimeLimitHours,type ScheduleOvertimeSetting} from '@/lib/schedule-overtime-setting';

const PATTERNS='/admin/attendance/settings/overtime-patterns';
type Named={id:string;name:string};
export type ScheduleOvertimeSettingIslandProps={
 editing:boolean;
 initial:ScheduleOvertimeSetting;
 /** The companies a save covers. */
 companies:Named[];
 /** The day a save starts (tomorrow), ISO. */
 startsOn:string;
 token:string;
 saved:{effectiveFrom:string;differingCount:number}|null;
 /** Companies whose next change is already scheduled: a save leaves them as they are. */
 scheduled:(Named&{effectiveFrom:string})[];
 /** Of the companies a save writes, those with no active Overtime Pattern that carries Calculation Rules. */
 withoutPattern:Named[];
 /** A company uses the group: Auto is then refused while `withoutPattern` names one. While nobody does, they are left out. */
 used:boolean;
 /** The Pay Items for the overtime above the monthly maximum. One that does not fit is listed and cannot be chosen. */
 excessPayItems:{id:string;code:string;name:string;fits:boolean}[];
};
export type ScheduleOvertimeOwnSettingProps={setting:ScheduleOvertimeSetting;rules:OvertimePatternCalculationRules;
 patternNames:Record<AttendancePolicyDayClass,string|null>;companies:(Named&{effectiveFrom:string;href:string})[]};
const DAY_KEY:Record<AttendancePolicyDayClass,string>={normal:'dayNormal',off:'dayOff',rest:'dayRest',publicHoliday:'dayPublicHoliday',replacementHoliday:'dayReplacementHoliday'};
const METHOD_KEY={intersect:'methodIntersect',actual:'methodActual',preApproved:'methodPreApproved'} as const;
const HINT_KEY={intersect:'methodIntersectHint',actual:'methodActualHint',preApproved:'methodPreApprovedHint'} as const;
const MODE_KEY={none:'roundNone',up:'roundUp',down:'roundDown',nearest:'roundNearest'} as const;
const CARD='space-y-3 rounded-lg border border-border p-4';
const NOTE='text-sm text-amber-800 dark:text-amber-200';

export function ScheduleOvertimeSettingFields(props:ScheduleOvertimeSettingIslandProps){
 const {initial,companies,startsOn,token,saved,scheduled,withoutPattern,used}=props;
 const t=useTranslations('scheduleOvertimeSetting');
 const [value,setValue]=useState(initial);
 const [daysText,setDaysText]=useState(initial.backdateDays===null?'':String(initial.backdateDays));
 // Nothing can be saved while every company waits for a scheduled change: the values are then shown, not offered.
 const editing=props.editing&&scheduleOvertimeCanSave(props);
 // The server refuses Auto while a company that uses the group, or every company of a new one, has no usable pattern.
 const autoRefused=used||withoutPattern.length>=companies.length-scheduled.length;
 const set=<K extends keyof ScheduleOvertimeSetting>(key:K,next:ScheduleOvertimeSetting[K])=>setValue(current=>({...current,[key]:next}));
 const check=(key:'allowBackdatedWithoutClock'|'backdateControl',name:string,label:string,hint:string)=><label className="flex items-start gap-2 text-sm" data-ot-setting={key}>
   {editing?<input type="checkbox" name={name} checked={value[key]} onChange={event=>set(key,event.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-primary"/>
    :<span className="min-w-8 font-medium">{value[key]?t('on'):t('off')}</span>}
   <span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
  </label>;
 const read=(text:string)=><p className="text-sm">{text}</p>;
 const limit=(day:AttendancePolicyDayClass,key:'minimumMinutes'|'maximumMinutes')=>{
  const stored=initial.days[day][key],label=`${t(DAY_KEY[day])} · ${t(key==='minimumMinutes'?'minimumMinutes':'maximumMinutes')}`,blank=stored===null||key==='minimumMinutes'&&stored===0;
  // Uncontrolled: the posted text is read by the server, which refuses anything but whole minutes. Blank is no limit.
  return editing?<input type="number" name={`${key==='minimumMinutes'?'otMinimum':'otMaximum'}_${day}`} min={0} max={SCHEDULE_OVERTIME_DAY_MAX_MINUTES} step={1} inputMode="numeric" aria-label={label}
    defaultValue={blank?'':String(stored)} placeholder={t('noLimit')} className={inputCls+' max-w-32'}/>
   :<span>{blank?t('noLimit'):t('minutesValue',{n:stored})}</span>;
 };
 return <div className="space-y-5" data-schedule-overtime-setting="">
  {editing&&<input type="hidden" name="otSettingEditor" value="1"/>}
  {editing&&<input type="hidden" name="otSettingToken" value={token}/>}
  <p className="text-sm text-muted-foreground">{t('intro')}</p>
  {saved?<p className="text-sm" data-ot-setting-saved="">{t('savedFrom',{date:formatDmy(saved.effectiveFrom)})}</p>:<p className="text-sm text-muted-foreground">{t('none')}</p>}
  {saved&&saved.differingCount>0&&<p className={NOTE} role="note">{t('differs',{n:saved.differingCount})}</p>}
  {editing&&<div className="space-y-1 text-sm" data-ot-setting-start="">
   <p>{t('startsNote',{date:formatDmy(startsOn)})}</p>
   <details><summary className="cursor-pointer text-primary">{t('coveredCompanies',{n:companies.length-scheduled.length})}</summary>
    <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5">{companies.filter(row=>!scheduled.some(item=>item.id===row.id)).map(row=><li key={row.id}>{row.name}</li>)}</ul></details>
  </div>}
  {scheduled.length>0&&<div className={NOTE} role="note" data-ot-setting-scheduled=""><p>{t(props.editing&&!editing?'scheduledAll':'scheduledNote')}</p>
   <ul className="mt-1 max-h-48 list-disc overflow-y-auto pl-5">{scheduled.map(row=><li key={row.id}>{t('companyFrom',{name:row.name,date:formatDmy(row.effectiveFrom)})}</li>)}</ul></div>}

  <section className={CARD} aria-label={t('requestsTitle')} data-ot-section="requests">
   <h4 className="text-sm font-semibold">{t('requestsTitle')}</h4>
   {check('allowBackdatedWithoutClock','otAllowBackdated',t('allowBackdated'),t('allowBackdatedHint'))}
  </section>

  <section className={CARD} aria-label={t('approvalTitle')} data-ot-section="approval">
   <div><h4 className="text-sm font-semibold">{t('approvalTitle')}</h4><p className="text-xs text-muted-foreground">{t('approvalIntro')}</p></div>
   <label className="block text-sm"><span className="font-medium">{t('approvalMethod')}</span>
    {editing?<select name="otApproval" value={value.approval} onChange={event=>set('approval',event.target.value as ScheduleOvertimeSetting['approval'])} className={inputCls}>
     <option value="manual">{t('approvalManual')}</option><option value="auto">{t('approvalAuto')}</option></select>
     :read(t(value.approval==='auto'?'approvalAuto':'approvalManual'))}</label>
   {value.approval==='manual'&&<p className="text-xs text-muted-foreground">{t('approvalManualHint')}</p>}
   {value.approval==='auto'&&<div className="space-y-3" data-ot-setting="autoMethod">
    <label className="block text-sm"><span className="font-medium">{t('autoMethod')}</span>
     {editing?<select name="otAutoMethod" value={value.autoMethod} onChange={event=>set('autoMethod',event.target.value as ScheduleOvertimeSetting['autoMethod'])} className={inputCls}>
      {SCHEDULE_OVERTIME_AUTO_METHODS.map(key=><option key={key} value={key}>{t(METHOD_KEY[key])}</option>)}</select>
      :read(t(METHOD_KEY[value.autoMethod]))}
     <span className="block text-xs text-muted-foreground">{t(HINT_KEY[value.autoMethod])}</span></label>
    <p className="text-xs text-muted-foreground" data-ot-setting="rulesMoved">{t('rulesMoved')} <Link href={PATTERNS} className="text-primary hover:underline">{t('openPatterns')}</Link></p>
    {withoutPattern.length>0&&<p className={NOTE} role="note" data-ot-setting="withoutPattern">{t(autoRefused?'autoRefused':'autoNotCovered',{names:withoutPattern.map(row=>row.name).join(', ')})}</p>}
   </div>}
   <div className="overflow-x-auto" data-ot-setting="limits">
    <table className="w-full text-left text-sm">
     <caption className="pb-2 text-left"><span className="block font-medium">{t('limitsTitle')}</span><span className="block text-xs text-muted-foreground">{t('limitsHint')}</span></caption>
     <thead><tr className="border-b border-border text-xs"><th scope="col" className="px-2 py-1.5 font-medium">{t('dayType')}</th><th scope="col" className="px-2 py-1.5 font-medium">{t('minimumMinutes')}</th>
      <th scope="col" className="px-2 py-1.5 font-medium">{t('maximumMinutes')}</th></tr></thead>
     <tbody>{ATTENDANCE_POLICY_DAY_CLASSES.map(day=><tr key={day} className="border-b border-border/60"><th scope="row" className="px-2 py-1.5 font-normal">{t(DAY_KEY[day])}</th>
      <td className="px-2 py-1.5">{limit(day,'minimumMinutes')}</td><td className="px-2 py-1.5">{limit(day,'maximumMinutes')}</td></tr>)}</tbody>
    </table>
   </div>
  </section>

  <MonthlyLimit limit={initial.monthlyLimit} items={props.excessPayItems} editing={editing}/>

  <section className={CARD} aria-label={t('backdateTitle')} data-ot-section="backdate">
   <div><h4 className="text-sm font-semibold">{t('backdateTitle')}</h4><p className="text-xs text-muted-foreground">{t('backdateIntro')}</p></div>
   {check('backdateControl','otBackdateControl',t('backdateControl'),t('backdateControlHint'))}
   {value.backdateControl&&<label className="block pl-6 text-sm" data-ot-setting="backdateDays"><span className="font-medium">{t('backdateDays')}</span>
    {editing?<input type="number" name="otBackdateDays" required min={1} max={SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS} step={1} inputMode="numeric"
      value={daysText} onChange={event=>{setDaysText(event.target.value);const n=Number(event.target.value);
       set('backdateDays',/^\d+$/.test(event.target.value)&&n>=1&&n<=SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS?n:null);}} className={inputCls+' max-w-40'}/>
     :read(value.backdateDays===null?'—':t('backdateDaysValue',{n:value.backdateDays}))}
    <span className="block text-xs text-muted-foreground">{t('backdateDaysHint',{max:SCHEDULE_OVERTIME_BACKDATE_MAX_DAYS})}</span></label>}
  </section>
  <p className="border-l-2 border-border pl-3 text-sm">{t('payrollNote')}</p>
 </div>;
}

/** The maximum of working-day overtime in one cut-off period, and the pay item that takes the hours above it. */
function MonthlyLimit({limit,items,editing}:{limit:ScheduleOvertimeSetting['monthlyLimit'];items:ScheduleOvertimeSettingIslandProps['excessPayItems'];editing:boolean}){
 const t=useTranslations('scheduleOvertimeSetting');
 const [on,setOn]=useState(!!limit);
 const [hours,setHours]=useState(limit?scheduleOvertimeLimitHours(limit.maximumMinutes):SCHEDULE_OVERTIME_LIMIT_DEFAULT_HOURS);
 const [item,setItem]=useState(limit?.excessPayItemId??'');
 const saved=items.find(row=>row.id===limit?.excessPayItemId),name=(row:{code:string;name:string})=>`${row.code} · ${row.name}`;
 return <section className={CARD} aria-label={t('limitTitle')} data-ot-section="monthlyLimit">
  <h4 className="text-sm font-semibold">{t('limitTitle')}</h4>
  <label className="flex items-start gap-2 text-sm">
   {editing?<input type="checkbox" name="otMonthlyLimit" checked={on} onChange={event=>setOn(event.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-primary"/>:<span className="min-w-8 font-medium">{limit?t('on'):t('off')}</span>}
   <span><span className="font-medium">{t('limitEnable')}</span><span className="block text-xs text-muted-foreground">{t('limitEnableHint')}</span></span>
  </label>
  {(editing||limit)&&<div className="space-y-3 pl-6">
   <div className="text-sm"><p className="flex flex-wrap items-center gap-x-2 gap-y-1">{t.rich('limitHours',{hours:()=>editing
     ?<input key="hours" type="number" name="otMonthlyLimitHours" aria-label={t('limitHoursLabel')} required min={0.01} max={SCHEDULE_OVERTIME_LIMIT_MAX_HOURS} step={0.01} inputMode="decimal" value={hours} disabled={!on}
       onChange={event=>setHours(event.target.value)} className={inputCls+' w-28 disabled:opacity-60'} style={{width:'7rem'}}/>
     :<strong key="hours" className="tabular-nums">{hours}</strong>})}</p>
    <span className="block text-xs text-muted-foreground">{t('limitHoursHint')}</span></div>
   <label className="block text-sm"><span className="font-medium">{t('limitItem')}</span>
    {editing?<select name="otExcessPayItem" required value={item} disabled={!on} onChange={event=>setItem(event.target.value)} className={inputCls+' disabled:opacity-60'}>
      <option value="">{t('limitItemChoose')}</option>
      {items.map(row=><option key={row.id} value={row.id} disabled={!row.fits}>{row.fits?name(row):t('limitItemUnfit',{item:name(row)})}</option>)}</select>
     :<span className="block">{saved?name(saved):t('limitItemUnavailable')}</span>}
    <span className="block text-xs text-muted-foreground">{t('limitItemHint')}</span></label>
   {editing&&!items.some(row=>row.fits)&&<p className={NOTE} role="note" data-ot-setting="limitItemNone">{t('limitItemNone')}</p>}
   {limit&&!saved?.fits&&<p className={NOTE} role="note" data-ot-setting="limitItemUnfit">{t('limitItemStopped',{item:saved?name(saved):t('limitItemUnavailable')})}</p>}
   {/* Shown whichever method is chosen: the form holds still when the method changes. */}
   <p className="text-xs text-muted-foreground" data-ot-setting="limitManual">{t('limitManual')}</p>
   <p className="border-l-2 border-border pl-3 text-sm">{t('limitStarts')}</p>
  </div>}
 </section>;
}

/** Companies that are not switched over: the setting as saved, once per distinct setting, and the way to switch each over. */
export function ScheduleOvertimeOwnSettings({own}:{own:ScheduleOvertimeOwnSettingProps[]}){
 const t=useTranslations('scheduleOvertimeSetting');
 const yes=(on:boolean)=>t(on?'on':'off');
 return <div className="space-y-4" data-schedule-overtime-own="">
  <div><h4 className="text-sm font-semibold">{t('ownTitle')}</h4><p className="text-sm text-muted-foreground">{t('ownIntro')}</p></div>
  {own.map(({setting,rules,patternNames,companies},index)=>{
   const rows:[string,string][]=[[t('beforeShift'),yes(rules.beforeShift)],[t('afterShift'),yes(rules.afterShift)],[t('splitAtMidnight'),yes(rules.splitAtMidnight)],
    [t('offsetLateness'),yes(rules.offsetLateness)],...(rules.offsetLateness?[[t('showLatenessException'),yes(rules.showLatenessExceptionAfterOffset)] as [string,string]]:[]),
    [t('roundingMethod'),t(MODE_KEY[rules.rounding.mode])],[t('roundingStep'),rules.rounding.step===null?t('notApplicable'):t('stepMinutes',{n:rules.rounding.step})],
    [t('allowBackdated'),yes(setting.allowBackdatedWithoutClock)],[t('approvalMethod'),t(setting.approval==='auto'?'approvalAuto':'approvalManual')],
    ...(setting.approval==='auto'?[[t('autoMethod'),t(METHOD_KEY[setting.autoMethod])] as [string,string]]:[]),
    [t('backdateDays'),setting.backdateDays===null?t('off'):t('backdateDaysValue',{n:setting.backdateDays})]];
   return <section key={index} className={CARD} aria-label={companies.map(row=>row.name).join(', ')} data-ot-own="">
    <ul className="max-h-60 space-y-1 overflow-y-auto">{companies.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
     <span className="font-medium">{t('companyFrom',{name:row.name,date:formatDmy(row.effectiveFrom)})}</span>
     <Link href={row.href} className="text-primary hover:underline" aria-label={t('switchOverFor',{name:row.name})}>{t('switchOver')}</Link></li>)}</ul>
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map(([label,text])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm font-medium">{text}</dd></div>)}</dl>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
     <thead><tr className="border-b border-border text-xs"><th scope="col" className="px-2 py-1.5 font-medium">{t('dayType')}</th>{setting.approval==='auto'&&<th scope="col" className="px-2 py-1.5 font-medium">{t('patternColumn')}</th>}
      <th scope="col" className="px-2 py-1.5 font-medium">{t('minimumMinutes')}</th><th scope="col" className="px-2 py-1.5 font-medium">{t('maximumMinutes')}</th></tr></thead>
     <tbody>{ATTENDANCE_POLICY_DAY_CLASSES.map(day=>{const limits=setting.days[day];return <tr key={day} className="border-b border-border/60"><th scope="row" className="px-2 py-1.5 font-normal">{t(DAY_KEY[day])}</th>
      {setting.approval==='auto'&&<td className="px-2 py-1.5">{patternNames[day]??'—'}</td>}
      <td className="px-2 py-1.5">{limits.minimumMinutes?t('minutesValue',{n:limits.minimumMinutes}):t('noLimit')}</td>
      <td className="px-2 py-1.5">{limits.maximumMinutes===null?t('noLimit'):t('minutesValue',{n:limits.maximumMinutes})}</td></tr>;})}</tbody>
    </table></div>
   </section>;
  })}
 </div>;
}
