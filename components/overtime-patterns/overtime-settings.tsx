'use client';

import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {inputCls} from '@/components/ui';
import {blankOvertimeSettingsRow,overtimePayItemUnitFor,overtimeSettingsPreview,overtimeSettingsProblems,OVERTIME_REMARK_MAX,OVERTIME_SETTINGS_ROUNDING,OVERTIME_SETTINGS_UNITS,type OvertimeSettings,type OvertimeSettingsRow} from '@/lib/overtime-pattern-settings';
import type {OvertimePatternSetup} from '@/packs/attendance/service';

const cell='min-w-0 px-2 py-2 align-top';
const next=(to:string)=>/^\d{1,6}$/.test(to.trim())?String(Number(to.trim())+1):'';
/** Board 948d1662 (amends 4197534a) — Overtime Settings: a range table of overtime minutes. Each day's overtime falls into
 * one range; that range's Rounding decides the final minutes, Convert unit the unit posted, and Pay Item where it is
 * posted (the Pay Item's own setting decides the money in Payroll). Values stay as typed; the projection and the
 * activation checks own the meaning (lib/overtime-pattern-settings.ts). Pay Items offered: those that pay by hours
 * (Minutes, Hours) or by days (Days) and apply to every company chosen in Eligibility. */
export function OvertimeSettingsTable({value,onChange,payItems,companyIds,disabled=false}:{value:OvertimeSettings;onChange:(next:OvertimeSettings)=>void;payItems:OvertimePatternSetup['payItems'];companyIds:readonly string[];disabled?:boolean}) {
  const t=useTranslations('overtimePatterns.settingsTable');
  const problems=overtimeSettingsProblems(value);
  const applies=(item:OvertimePatternSetup['payItems'][number])=>item.appliedCompanyIds===null||companyIds.every(id=>item.appliedCompanyIds!.includes(id));
  const optionsFor=(row:OvertimeSettingsRow)=>payItems.filter(item=>applies(item)&&(!row.unit||item.unit===overtimePayItemUnitFor(row.unit)));
  const setRow=(index:number,patch:Partial<OvertimeSettingsRow>)=>onChange({...value,rows:value.rows.map((row,i)=>{
    if(i!==index)return row;
    const changed={...row,...patch};
    // A unit change keeps the Pay Item only when it can still price the new unit.
    if(patch.unit!==undefined&&changed.earningItemId&&!optionsFor(changed).some(item=>item.id===changed.earningItemId))changed.earningItemId='';
    return changed;
  })});
  const addRow=()=>onChange({...value,rows:[...value.rows,blankOvertimeSettingsRow(next(value.rows.at(-1)?.to??''))]});
  const removeRow=(index:number)=>onChange({...value,rows:value.rows.filter((_,i)=>i!==index)});
  const usesDays=value.rows.some(row=>row.unit==='days');
  const columns=['from','to','rounding','roundTo','unit','payItem','remark'] as const;
  return <section aria-labelledby="ot-settings-title" className="space-y-3 rounded-xl border border-border p-4">
    <div><h3 id="ot-settings-title" className="font-semibold">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('help')}</p></div>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>{columns.map(key=><th key={key} scope="col" className="px-2 py-2 font-medium">{t(`columns.${key}`)}</th>)}<th scope="col" className="px-2 py-2"><span className="sr-only">{t('columns.remove')}</span></th></tr></thead>
        <tbody>{value.rows.map((row,index)=>{const options=optionsFor(row),saved=row.earningItemId&&!options.some(item=>item.id===row.earningItemId);return <tr key={index} className="border-b border-border/60">
          <td className={cell}><input aria-label={t('aria.from',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" placeholder="0" maxLength={6} value={row.from} disabled={disabled} onChange={event=>setRow(index,{from:event.target.value})}/></td>
          <td className={cell}><input aria-label={t('aria.to',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" placeholder={t('noLimit')} maxLength={6} value={row.to} disabled={disabled} onChange={event=>setRow(index,{to:event.target.value})}/></td>
          <td className={cell}><select aria-label={t('aria.rounding',{row:index+1})} className={inputCls} value={row.rounding} disabled={disabled} onChange={event=>setRow(index,{rounding:event.target.value as OvertimeSettingsRow['rounding']})}>{OVERTIME_SETTINGS_ROUNDING.map(mode=><option key={mode} value={mode}>{t(`roundingModes.${mode}`)}</option>)}</select></td>
          <td className={cell}><input aria-label={t('aria.roundTo',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" placeholder="15" maxLength={6} value={row.roundTo} disabled={disabled||row.rounding==='none'} onChange={event=>setRow(index,{roundTo:event.target.value})}/></td>
          <td className={cell}><select aria-label={t('aria.unit',{row:index+1})} className={inputCls} value={row.unit} disabled={disabled} onChange={event=>setRow(index,{unit:event.target.value as OvertimeSettingsRow['unit']})}><option value="">{t('chooseUnit')}</option>{OVERTIME_SETTINGS_UNITS.map(unit=><option key={unit} value={unit}>{t(`units.${unit}`)}</option>)}</select></td>
          <td className={cell}><select aria-label={t('aria.payItem',{row:index+1})} className={inputCls} value={row.earningItemId} disabled={disabled} onChange={event=>setRow(index,{earningItemId:event.target.value})}><option value="">{t('choosePayItem')}</option>{saved?<option value={row.earningItemId}>{t('unavailablePayItem')}</option>:null}{options.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></td>
          <td className={cell}><input aria-label={t('aria.remark',{row:index+1})} className={inputCls} type="text" placeholder={t('optional')} maxLength={OVERTIME_REMARK_MAX} value={row.remark} disabled={disabled} onChange={event=>setRow(index,{remark:event.target.value})}/></td>
          <td className={cell}>{!disabled&&value.rows.length>1?<button type="button" className="min-h-10 rounded-lg px-2 text-sm text-muted-foreground hover:text-foreground" onClick={()=>removeRow(index)}>{t('remove')}</button>:null}</td>
        </tr>;})}</tbody>
      </table>
    </div>
    {!disabled?<button type="button" className="min-h-10 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent" onClick={addRow}>{t('addRow')}</button>:null}
    <div className="grid gap-4 sm:grid-cols-2">
      {usesDays||value.dayHours?<label className="space-y-1 text-sm"><span className="block font-medium">{t('dayHours')}</span>
        <span className="flex items-center gap-2"><input className={`${inputCls} w-28`} type="text" inputMode="decimal" placeholder="8" maxLength={5} value={value.dayHours} disabled={disabled} onChange={event=>onChange({...value,dayHours:event.target.value})}/><span className="shrink-0 text-muted-foreground">{t('hoursInADay')}</span></span>
        <span className="block text-xs text-muted-foreground">{t('dayHoursHelp')}</span>
      </label>:null}
      <p className="text-sm text-muted-foreground sm:col-start-2">{t('moneyFromPayItem')}</p>
    </div>
    {!payItems.length?<p className="text-xs text-muted-foreground">{t('noPayItems')}</p>:null}
    {problems.length?<ul className="space-y-1 text-xs text-muted-foreground" aria-live="polite">{problems.map(problem=><li key={problem}>{t(`problems.${problem}`)}</li>)}</ul>:null}
  </section>;
}

/** Board 948d1662 — "How a day's overtime is posted": a local illustration of the range table for one day's overtime
 * minutes and day type. Display only (quantity to two decimals); Payroll prices the exact quantity with the Pay Item. */
export function OvertimeSettingsPostingPreview({value,payItems,dayTypes,includedDayTypes}:{value:OvertimeSettings;payItems:OvertimePatternSetup['payItems'];dayTypes:{id:string;label:string}[];includedDayTypes:readonly string[]|null}) {
  const t=useTranslations('overtimePatterns.settingsTable.posting');
  const units=useTranslations('overtimePatterns.settingsTable.units');
  const [minutes,setMinutes]=useState('45');
  const [dayType,setDayType]=useState(()=>includedDayTypes?.[0]??dayTypes[0]?.id??'');
  const typed=/^\d{1,6}$/.test(minutes.trim())?Number(minutes.trim()):NaN;
  const result=Number.isInteger(typed)?overtimeSettingsPreview(value,typed,dayType,includedDayTypes):{state:'incomplete' as const};
  const item=result.state==='ready'?payItems.find(entry=>entry.id===result.earningItemId):undefined;
  return <section aria-labelledby="ot-posting-title" className="space-y-3 rounded-xl border border-border p-4">
    <div><h3 id="ot-posting-title" className="font-semibold">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('help')}</p></div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm"><span className="block font-medium">{t('minutes')}</span><input className={`${inputCls} w-28`} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={minutes} onChange={event=>setMinutes(event.target.value)}/></label>
      <label className="space-y-1 text-sm"><span className="block font-medium">{t('dayType')}</span><select className={inputCls} value={dayType} onChange={event=>setDayType(event.target.value)}>{dayTypes.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
    </div>
    <div role="status" aria-live="polite" className="text-sm">
      {result.state==='notIncluded'?<p>{t('notIncluded')}</p>:result.state==='incomplete'?<p className="text-muted-foreground">{t('incomplete')}</p>:<dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">{t('range')}</dt><dd>{t('rangeValue',{from:result.from,to:result.to.trim()||t('noLimit')})}</dd>
        <dt className="text-muted-foreground">{t('rounded')}</dt><dd>{t('roundedValue',{minutes:result.rounded})}</dd>
        <dt className="text-muted-foreground">{t('quantity')}</dt><dd>{`${result.quantity} ${units(result.unit)}`}</dd>
        <dt className="text-muted-foreground">{t('payItem')}</dt><dd>{result.rounded===0?t('nothingPosted'):item?item.label:result.earningItemId?t('unavailablePayItem'):t('noPayItem')}</dd>
      </dl>}
    </div>
  </section>;
}
