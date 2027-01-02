'use client';

import {Fragment,useState} from 'react';
import {useTranslations} from 'next-intl';
import {inputCls} from '@/components/ui';
import {blankOvertimeSettingsRow,overtimeDayMinutesToHours,overtimeDayHoursToMinutes,overtimeRowConversion,overtimeSettingsNeedDayHours,overtimeSettingsPreview,overtimeSettingsProblems,type OvertimePayItemPricing,OVERTIME_REMARK_MAX,OVERTIME_SETTINGS_ROUNDING,OVERTIME_SETTINGS_UNITS,type OvertimeSettings,type OvertimeSettingsRow} from '@/lib/overtime-pattern-settings';
import type {OvertimeMinuteDeduction} from '@/lib/overtime-pattern-calculation-rules';
import type {OvertimePatternSetup} from '@/packs/attendance/service';

const cell='min-w-0 px-2 py-2 align-top';
const next=(to:string)=>/^\d{1,6}$/.test(to.trim())?String(Number(to.trim())+1):'';
/** Board 948d1662 (amends 4197534a) — Overtime Settings: a range table of overtime minutes. Each day's overtime falls into
 * one range; that range's Rounding decides the final minutes, Convert unit the unit posted, and Pay Item where it is
 * posted (the Pay Item's own setting decides the money in Payroll). Values stay as typed; the projection and the
 * activation checks own the meaning (lib/overtime-pattern-settings.ts). Pay Items offered (b6acf424): every Pay Item whose
 * Payroll Category is Overtime and that applies to every company chosen in Eligibility, whatever its unit; each says
 * how Payroll prices it. A unit that differs is converted when posted (shown under the row); an item with no rate is
 * flagged, and activation refuses it. A saved item outside the Overtime category is kept and flagged. c6abbfa9: a Formula
 * ID item receives the row's own Convert Unit, never converted, and its formula works out the amount (shown under the row);
 * only an item with neither a rate nor a usable Formula ID is flagged. */
export function OvertimeSettingsTable({value,onChange,payItems,companyIds,disabled=false}:{value:OvertimeSettings;onChange:(next:OvertimeSettings)=>void;payItems:OvertimePatternSetup['payItems'];companyIds:readonly string[];disabled?:boolean}) {
  const t=useTranslations('overtimePatterns.settingsTable');
  const pricing:OvertimePayItemPricing=id=>payItems.find(item=>item.id===id)?.pricedBy;
  const problems=overtimeSettingsProblems(value,pricing);
  const applies=(item:OvertimePatternSetup['payItems'][number])=>item.appliedCompanyIds===null||companyIds.every(id=>item.appliedCompanyIds!.includes(id));
  // The unit never hides an item; a saved item outside the Overtime category stays selectable (flagged).
  const optionsFor=(row:OvertimeSettingsRow)=>payItems.filter(item=>applies(item)&&(item.overtimeCategory||item.id===row.earningItemId));
  const optionText=(item:OvertimePatternSetup['payItems'][number])=>{
    const text=t('payItemOption',{item:item.label,pricing:t(`pricedBy.${item.pricedBy??'none'}`)});
    return item.overtimeCategory?text:t('notOvertimeCategory',{item:text});
  };
  const dayHours=overtimeDayMinutesToHours(overtimeDayHoursToMinutes(value.dayHours));
  const rowNotice=(row:OvertimeSettingsRow)=>{
    const item=payItems.find(entry=>entry.id===row.earningItemId);if(!item)return null;
    if(item.pricedBy===null)return t('rowNotice.noRate',{item:item.label});
    if(item.pricedBy==='formula')return row.unit?t(row.unit==='minutes'?'rowNotice.formulaMinutes':row.unit==='hours'?'rowNotice.formulaHours':'rowNotice.formulaDays',{item:item.label}):null;
    const converted=overtimeRowConversion(row,pricing);if(!converted)return null;
    if(!dayHours)return t('rowNotice.convertNeedsDayHours',{item:item.label,unit:t(`units.${converted}`)});
    return t(converted==='hours'?'rowNotice.convertToHours':'rowNotice.convertToDays',{item:item.label,hours:dayHours});
  };
  const setRow=(index:number,patch:Partial<OvertimeSettingsRow>)=>onChange({...value,rows:value.rows.map((row,i)=>{
    if(i!==index)return row;
    // No Rounding has no interval: anything typed before is cleared, and nothing is saved for it.
    return patch.rounding==='none'?{...row,...patch,roundTo:''}:{...row,...patch};
  })});
  const addRow=()=>onChange({...value,rows:[...value.rows,blankOvertimeSettingsRow(next(value.rows.at(-1)?.to??''))]});
  const removeRow=(index:number)=>onChange({...value,rows:value.rows.filter((_,i)=>i!==index)});
  const usesDays=overtimeSettingsNeedDayHours(value,pricing);
  const columns=['from','to','rounding','roundTo','unit','payItem','remark'] as const;
  return <section aria-labelledby="ot-settings-title" className="space-y-3 rounded-xl border border-border p-4">
    <div><h3 id="ot-settings-title" className="font-semibold">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('help')}</p></div>
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[960px] text-left text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>{columns.map(key=><th key={key} scope="col" className="px-2 py-2 font-medium">{t(`columns.${key}`)}</th>)}<th scope="col" className="px-2 py-2"><span className="sr-only">{t('columns.remove')}</span></th></tr></thead>
        <tbody>{value.rows.map((row,index)=>{const options=optionsFor(row),saved=row.earningItemId&&!options.some(item=>item.id===row.earningItemId),notice=rowNotice(row);return <Fragment key={index}><tr className={notice?'':'border-b border-border/60'}>
          <td className={cell}><input aria-label={t('aria.from',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" placeholder="0" maxLength={6} value={row.from} disabled={disabled} onChange={event=>setRow(index,{from:event.target.value})}/></td>
          <td className={cell}><input aria-label={t('aria.to',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" placeholder={t('noLimit')} maxLength={6} value={row.to} disabled={disabled} onChange={event=>setRow(index,{to:event.target.value})}/></td>
          <td className={cell}><select aria-label={t('aria.rounding',{row:index+1})} className={inputCls} value={row.rounding} disabled={disabled} onChange={event=>setRow(index,{rounding:event.target.value as OvertimeSettingsRow['rounding']})}>{OVERTIME_SETTINGS_ROUNDING.map(mode=><option key={mode} value={mode}>{t(`roundingModes.${mode}`)}</option>)}</select></td>
          <td className={cell}><input aria-label={t('aria.roundTo',{row:index+1})} className={inputCls} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={row.rounding==='none'?'':row.roundTo} disabled={disabled||row.rounding==='none'} onChange={event=>setRow(index,{roundTo:event.target.value})}/></td>
          <td className={cell}><select aria-label={t('aria.unit',{row:index+1})} className={inputCls} value={row.unit} disabled={disabled} onChange={event=>setRow(index,{unit:event.target.value as OvertimeSettingsRow['unit']})}><option value="">{t('chooseUnit')}</option>{OVERTIME_SETTINGS_UNITS.map(unit=><option key={unit} value={unit}>{t(`units.${unit}`)}</option>)}</select></td>
          <td className={cell}><select aria-label={t('aria.payItem',{row:index+1})} className={inputCls} value={row.earningItemId} disabled={disabled} onChange={event=>setRow(index,{earningItemId:event.target.value})}><option value="">{t('choosePayItem')}</option>{saved?<option value={row.earningItemId}>{t('unavailablePayItem')}</option>:null}{options.map(item=><option key={item.id} value={item.id}>{optionText(item)}</option>)}</select></td>
          <td className={cell}><input aria-label={t('aria.remark',{row:index+1})} className={inputCls} type="text" placeholder={t('optional')} maxLength={OVERTIME_REMARK_MAX} value={row.remark} disabled={disabled} onChange={event=>setRow(index,{remark:event.target.value})}/></td>
          <td className={cell}>{!disabled&&value.rows.length>1?<button type="button" className="min-h-10 rounded-lg px-2 text-sm text-muted-foreground hover:text-foreground" onClick={()=>removeRow(index)}>{t('remove')}</button>:null}</td>
        </tr>{notice?<tr className="border-b border-border/60"><td colSpan={columns.length+1} className="px-2 pb-2 text-xs text-muted-foreground" data-row-notice={index+1}>{notice}</td></tr>:null}</Fragment>;})}</tbody>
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
    {!payItems.some(item=>item.overtimeCategory&&applies(item))?<p className="text-xs text-muted-foreground">{t('noPayItems')}</p>:null}
    {problems.length?<ul className="space-y-1 text-xs text-muted-foreground" aria-live="polite">{problems.map(problem=><li key={problem}>{t(`problems.${problem}`)}</li>)}</ul>:null}
  </section>;
}

/** Board 948d1662 — "How a day's overtime is posted": a local illustration of the range table for one day's overtime
 * minutes and day type. Display only (quantity to two decimals); Payroll prices the exact quantity with the Pay Item. */
/** `deduction` (67038202): the pattern's Overtime Minute Deduction; absent when it is off, null while it is not complete. */
export function OvertimeSettingsPostingPreview({value,payItems,dayTypes,includedDayTypes,deduction}:{value:OvertimeSettings;payItems:OvertimePatternSetup['payItems'];dayTypes:{id:string;label:string}[];includedDayTypes:readonly string[]|null;deduction?:OvertimeMinuteDeduction|null}) {
  const t=useTranslations('overtimePatterns.settingsTable.posting');
  const units=useTranslations('overtimePatterns.settingsTable.units');
  const [minutes,setMinutes]=useState('45');
  const [dayType,setDayType]=useState(()=>includedDayTypes?.[0]??dayTypes[0]?.id??'');
  const typed=/^\d{1,6}$/.test(minutes.trim())?Number(minutes.trim()):NaN;
  const result=Number.isInteger(typed)?overtimeSettingsPreview(value,typed,dayType,includedDayTypes,id=>payItems.find(item=>item.id===id)?.pricedBy,deduction??undefined):{state:'incomplete' as const};
  const item=result.state==='ready'?payItems.find(entry=>entry.id===result.earningItemId):undefined;
  return <section aria-labelledby="ot-posting-title" className="space-y-3 rounded-xl border border-border p-4">
    <div><h3 id="ot-posting-title" className="font-semibold">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('help')}</p></div>
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm"><span className="block font-medium">{t('minutes')}</span><input className={`${inputCls} w-28`} type="text" inputMode="numeric" pattern="[0-9]*" maxLength={6} value={minutes} onChange={event=>setMinutes(event.target.value)}/></label>
      <label className="space-y-1 text-sm"><span className="block font-medium">{t('dayType')}</span><select className={inputCls} value={dayType} onChange={event=>setDayType(event.target.value)}>{dayTypes.map(option=><option key={option.id} value={option.id}>{option.label}</option>)}</select></label>
    </div>
    <div role="status" aria-live="polite" className="text-sm">
      {result.state==='notIncluded'?<p>{t('notIncluded')}</p>:deduction===null?<p className="text-muted-foreground">{t('deductionIncomplete')}</p>:result.state==='incomplete'?<p className="text-muted-foreground">{t('incomplete')}</p>:<dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        {result.afterDeduction!==undefined?<><dt className="text-muted-foreground">{t('afterDeduction')}</dt><dd>{t('afterDeductionValue',{minutes:result.afterDeduction})}</dd></>:null}
        <dt className="text-muted-foreground">{t('range')}</dt><dd>{t('rangeValue',{from:result.from,to:result.to.trim()||t('noLimit')})}</dd>
        <dt className="text-muted-foreground">{t('rounded')}</dt><dd>{t('roundedValue',{minutes:result.rounded})}</dd>
        <dt className="text-muted-foreground">{t('quantity')}</dt><dd>{`${result.quantity} ${units(result.unit)}`}</dd>
        {result.posted?<><dt className="text-muted-foreground">{t('postedAs')}</dt><dd>{`${result.posted.quantity} ${units(result.posted.unit)}`}</dd></>:null}
        <dt className="text-muted-foreground">{t('payItem')}</dt><dd>{result.rounded===0?t('nothingPosted'):item?item.label:result.earningItemId?t('unavailablePayItem'):t('noPayItem')}</dd>
      </dl>}
    </div>
  </section>;
}
