'use client';
import Link from 'next/link';
import {useEffect,useRef,useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {formatMoney} from '@/lib/money';
import {rewardReviewYears} from '@/packs/rewards/team-review-model';
import type {DeskRow} from '../desk/desk-model';
import {CurrentGrade,EditCell,PromotionCell,usePromotionOptionText} from '../desk/fields';
import {SuccessorPicker} from './person-card';
import {useReviewDesk} from '../desk/review-desk';

export type TeamPersonFacts={title:string|null;department:string|null;location:string|null;costCentre:string|null;
 ratings:{year:number;talent:string|null;performance:string|null}[];successor:string|null};
export type TeamSortKey='name'|'grade'|'basic'|'merit'|'total'|'newBasic'|'bonus';

/** 251eb59b — optional columns a viewer may hide (Columns menu); the choice is kept in this browser only. Special
 *  adjustment starts hidden so the default table fits a laptop screen without scrolling sideways. Rev 2: Lump sum is its
 *  own column (the Bonus column shows the bonus only), offered while a plan pays a lump sum. */
export const TEAM_OPTIONAL_COLUMNS=['history','currentBasic','promotion','special','bonus','lump'] as const;
export type TeamOptionalColumn=typeof TEAM_OPTIONAL_COLUMNS[number];
export const TEAM_DEFAULT_HIDDEN:readonly TeamOptionalColumn[]=['special'];
export const TEAM_COLUMNS_KEY='aihr.rewards.team.columns.v1';
function readHidden():TeamOptionalColumn[]{
 try{const raw=window.localStorage.getItem(TEAM_COLUMNS_KEY);const parsed:unknown=raw?JSON.parse(raw):null;
  if(Array.isArray(parsed))return parsed.filter((c):c is TeamOptionalColumn=>(TEAM_OPTIONAL_COLUMNS as readonly string[]).includes(c));}catch{/* storage unavailable: keep the defaults */}
 return [...TEAM_DEFAULT_HIDDEN];
}

const money=(cents:number|null,locale:string)=>cents==null?'—':formatMoney(cents===0?0:cents/100,'MYR',locale);
const pct=(bp:number|null,locale:string)=>bp==null?'—':`${new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:2}).format(bp/100)}%`;
const ratio=(bp:number|null,locale:string)=>bp==null?'—':new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(bp/10000);

/**
 * 6cf6ad1c — Section 3 People, as v42's Team Review table: one row per person with the three-year ratings, current basic
 * (with compa-ratio), merit, promotion, special adjustment, total, new basic and bonus (or lump sum), editable in the row
 * where the viewer may. Every figure is the server's calculated projection; a save returns the recalculated row.
 */
export function TeamPeopleTable({order,personHrefs,facts,year,sortHrefs,sort,emptyText,lumpColumn=false}:{order:readonly string[];personHrefs:Readonly<Record<string,string>>;
 facts:Readonly<Record<string,TeamPersonFacts>>;year:number;sortHrefs:Readonly<Record<TeamSortKey,string>>;sort:{key:TeamSortKey;dir:1|-1}|null;emptyText:string;
 /** 251eb59b rev 2: a plan pays a lump sum and someone in the review qualifies (the page decides). */
 lumpColumn?:boolean}){
 const {rows,totals}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards');
 const locale=useLocale(),optionText=usePromotionOptionText();
 const list=order.map(id=>rows[id]).filter((row):row is DeskRow=>!!row);
 // 4f76a39f: the review's own reward year last ("This review": this cycle's calibrated ratings), the two before it final.
 const years=rewardReviewYears(year);
 const [hidden,setHidden]=useState<TeamOptionalColumn[]>([...TEAM_DEFAULT_HIDDEN]);
 const [menu,setMenu]=useState(false);
 const loaded=useRef(false);
 useEffect(()=>{if(!loaded.current){loaded.current=true;setHidden(readHidden());}},[]);
 const toggle=(column:TeamOptionalColumn)=>setHidden(previous=>{
  const next=previous.includes(column)?previous.filter(c=>c!==column):[...previous,column];
  try{window.localStorage.setItem(TEAM_COLUMNS_KEY,JSON.stringify(next));}catch{/* per-viewer convenience only */}
  return next;
 });
 const show=(column:TeamOptionalColumn)=>!hidden.includes(column)&&(column!=='lump'||lumpColumn);
 const columns=TEAM_OPTIONAL_COLUMNS.filter(column=>column!=='lump'||lumpColumn);
 // The Employee column stays in place while scrolling sideways (and the header row while scrolling down).
 const stickyCell='sticky left-0 z-10 bg-card';
 const head=(key:TeamSortKey,label:string,right=false,extra='')=><th scope="col" aria-sort={sort?.key===key?(sort.dir>0?'ascending':'descending'):undefined} className={`px-1.5 py-2 text-xs font-semibold text-muted-foreground ${right?'text-right':'text-left'} ${extra}`}>
  <Link scroll={false} href={sortHrefs[key]} className="hover:text-foreground">{label}{sort?.key===key?(sort.dir>0?' ▲':' ▼'):''}</Link></th>;
 const th='px-1.5 py-2 text-left text-xs font-semibold text-muted-foreground';
 return <div className="space-y-2">
  <div className="relative flex justify-end">
   <button type="button" aria-expanded={menu} aria-controls="team-people-columns" onClick={()=>setMenu(open=>!open)} className="rounded-md border border-border px-3 py-1 text-sm font-medium hover:bg-accent">{t('people.columns')}</button>
   {menu&&<fieldset id="team-people-columns" className="absolute right-0 top-full z-40 mt-1 w-60 space-y-1 rounded-md border border-border bg-popover p-3 shadow-lg"><legend className="sr-only">{t('people.columns')}</legend>
    {columns.map(column=><label key={column} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={show(column)} onChange={()=>toggle(column)}/>{t(`people.column.${column}`)}</label>)}
   </fieldset>}
  </div>
  <div data-team-people className="max-h-[75vh] overflow-auto rounded-lg border border-border bg-card">
   <table className="w-full border-separate border-spacing-0 text-[13px]">
    <caption className="sr-only">{r('people')}</caption>
    <thead className="sticky top-0 z-20 bg-card"><tr className="align-bottom">
     {head('name',t('people.employee'),false,'sticky left-0 z-30 bg-card')}{head('grade',t('people.currentGrade'))}
     <th scope="col" className={th}>{t('people.newGrade')}</th>
     {show('history')&&<th scope="col" className={th}><span className="text-primary">{t('people.talentPerf')}</span><span className="mt-0.5 grid grid-cols-3 gap-2 font-normal">{years.map(y=><span key={y} data-history-year={y}>’{String(y).slice(2)}{y===year&&<span className="block text-[10px] font-semibold text-primary">{t('people.thisReview')}</span>}</span>)}</span></th>}
     {show('currentBasic')&&head('basic',t('people.currentBasic'),true)}{head('merit',t('people.merit'),true)}
     {show('promotion')&&<th scope="col" className={`${th} text-right`}>{t('people.promotion')}</th>}{show('special')&&<th scope="col" className={`${th} text-right`}>{t('people.special')}</th>}
     {head('total',t('people.total'),true)}{head('newBasic',t('people.newBasic'),true)}{show('bonus')&&head('bonus',t('people.bonus'),true)}{show('lump')&&<th scope="col" className={`${th} text-right`}>{t('people.lump')}</th>}
    </tr></thead>
    <tbody>{list.map(row=>{const f=facts[row.id],history=new Map((f?.ratings??[]).map(x=>[x.year,x]));
     return <tr key={row.id} className="align-top hover:bg-muted/30">
      <th scope="row" className={`${stickyCell} min-w-36 max-w-52 border-t border-border px-1.5 py-2 text-left font-normal ${row.flag==='block'?'border-l-2 border-l-destructive':''}`}>
       <Link scroll={false} href={personHrefs[row.id]??'#'} className="font-semibold text-foreground hover:text-primary hover:underline">{row.name}</Link>
       {/* 251eb59b: the flag dot sits beside the name (red: blocking; amber: other flags), so no extra column is needed. */}
       {row.flag&&<span role="img" aria-label={t('people.flags',{count:row.flagCount})} className={`ml-1 inline-block size-2 rounded-full align-middle ${row.flag==='block'?'bg-destructive':'bg-amber-500'}`}/>}
       {/* fc1ce5ce: "Data changed since recommendation" (DATA-06) first, else "New" (joined in an update), else "Updated". */}
       {row.dataUnchecked?<span className="ml-1 rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold text-amber-950 dark:bg-amber-500/15 dark:text-amber-100" data-testid="reward-person-data-unchecked">{t('dataUpdate.uncheckedTag')}</span>
        :row.dataNew?<span className="ml-1 rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" data-testid="reward-person-data-new">{t('dataUpdate.newTag')}</span>
        :row.dataUpdated&&<span className="ml-1 rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-semibold text-sky-900 dark:bg-sky-500/15 dark:text-sky-200" data-testid="reward-person-data-updated">{t('dataUpdate.personTag')}</span>}
       {row.tags.map(tag=><span key={tag} className="ml-1 rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t(`tags.${tag}`)}</span>)}
       <span className="block max-w-48 truncate text-[11px] text-muted-foreground">{[f?.title,f?.department].filter(Boolean).join(' · ')||row.employeeCode}</span>
       <span className="block max-w-48 truncate text-[11px] text-muted-foreground">{[f?.location,f?.costCentre].filter(Boolean).join(' · ')}</span>
      </th>
      <td className="min-w-16 max-w-28 border-t border-border px-1.5 py-2 text-[12px] leading-4"><CurrentGrade row={row}/></td>
      {/* 045cfc16: the New grade dropdown, then the successor picker (required from Limit Controls' grade) and, outside
          talent calibration, a link to the business case in the person card. */}
      <td className="border-t border-border px-1.5 py-2">{row.editable.increase&&row.promotionOptions.length?<PromotionCell row={row}/>:row.promotionGrade?<span className="rounded border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-violet-800 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200">{(()=>{const option=row.promotionOptions.find(o=>o.grade===row.promotionGrade);return option?optionText(option):t('people.jg',{grade:row.promotionGrade});})()}</span>:<span className="text-muted-foreground">—</span>}
       {row.promotionGrade&&(row.editable.increase?<span className="mt-1 block"><SuccessorPicker row={row} label={f?.successor??null} compact/></span>:<span className={`mt-1 block max-w-40 truncate text-[11px] ${!f?.successor&&row.successorRequired?'font-semibold text-destructive':'text-muted-foreground'}`}>{f?.successor??(row.successorRequired?t('people.successorMissing'):t('people.successorOptional'))}</span>)}
       {row.promotionGrade&&!row.calibrated&&row.businessCase.trim().length<30&&<Link scroll={false} href={`${personHrefs[row.id]??'#'}#reward-business-case`} data-case-needed className="mt-1 block text-[11px] font-semibold text-destructive underline">{t('people.caseNeeded')}</Link>}</td>
      {show('history')&&<td className="border-t border-border px-1.5 py-2"><span className="grid grid-cols-3 gap-2 text-[11px] leading-4">{years.map(y=>{const x=y===year?{talent:row.talent,performance:row.performance}:history.get(y);
       return <span key={y} className={y===year?'font-semibold':'text-muted-foreground'}>{x?.talent??'—'}<br/>{x?.performance??'—'}</span>;})}</span></td>}
      {show('currentBasic')&&<td className="border-t border-border px-1.5 py-2 text-right tabular-nums">{money(row.basicCents,locale)}<span className="block text-[11px] text-muted-foreground">{t('people.cr',{value:ratio(row.crBeforeBp,locale)})}</span></td>}
      <td className="border-t border-border px-1.5 py-2 text-right tabular-nums">{row.rangeMissing?<span data-range-missing title={t('people.rangeMissingHelp')} className="whitespace-nowrap font-semibold text-destructive">{t('people.rangeMissing')}</span>:row.editable.increase?<EditCell row={row} field="meritBp" label={t('people.merit')} placeholder={pct(row.meritBp,locale).replace('%','')} step="0.01"/>:<>{row.meritBp?`+${pct(row.meritBp,locale)}`:'—'}{row.meritCents?<span className="block text-[11px] text-muted-foreground">+{money(row.meritCents,locale)}</span>:null}</>}</td>
      {show('promotion')&&<td className="border-t border-border px-1.5 py-2 text-right tabular-nums">{row.promotionGrade?<>{`+${pct(row.promotionBp,locale)}`}{row.promotionCents?<span className="block text-[11px] text-muted-foreground">+{money(row.promotionCents,locale)}</span>:null}</>:'—'}</td>}
      {show('special')&&<td className="border-t border-border px-1.5 py-2 text-right tabular-nums">{row.editable.increase?<EditCell row={row} field="specialBp" label={t('people.special')} placeholder={pct(row.specialBp,locale).replace('%','')} step="0.01"/>:row.specialBp?`+${pct(row.specialBp,locale)}`:'—'}</td>}
      <td className="border-t border-border px-1.5 py-2 text-right font-semibold tabular-nums">{row.withhold?.increase?t('people.withheld'):row.totalIncreaseBp?`+${pct(row.totalIncreaseBp,locale)}`:'—'}</td>
      <td className="border-t border-border px-1.5 py-2 text-right font-semibold tabular-nums">{money(row.newBasicCents,locale)}<span className="block text-[11px] font-normal text-muted-foreground">{t('people.cr',{value:ratio(row.crAfterBp,locale)})}</span></td>
      {show('bonus')&&<td className="border-t border-border px-1.5 py-2 text-right tabular-nums">{row.withhold?.bonus?t('people.withheld'):row.bonusCents?money(row.bonusCents,locale):'—'}
       {row.bonusCents!=null&&row.bonusCents>0&&row.multiplierBp!=null&&<span className="block text-[11px] text-muted-foreground">{t('people.months',{months:ratio(row.bonusMonthsBp,locale)})}</span>}</td>}
      {/* 251eb59b rev 2: the lump sum in its own column; an input for people who qualify where the viewer may change it. */}
      {show('lump')&&<td className="border-t border-border px-1.5 py-2 text-right tabular-nums" data-lump-cell>{row.withhold?.lump?t('people.withheld'):row.editable.lump?<EditCell row={row} field="lumpCents" label={t('people.lump')} placeholder={(row.lumpCents/100).toFixed(2)} step="0.01"/>:row.lumpCents?money(row.lumpCents,locale):'—'}</td>}
     </tr>;})}</tbody>
    {list.length>0&&<tfoot className="sticky bottom-0 z-20 bg-muted"><tr className="font-semibold">
     <th scope="row" colSpan={show('history')?4:3} className="sticky left-0 z-10 bg-muted px-1.5 py-2 text-left">{t('people.totalRow',{count:totals.people})}</th>
     {show('currentBasic')&&<td className="px-1.5 py-2 text-right tabular-nums">{money(totals.basicCents,locale)}</td>}<td colSpan={2+(show('promotion')?1:0)+(show('special')?1:0)}/>
     <td className="px-1.5 py-2 text-right tabular-nums">{money(totals.newBasicCents,locale)}</td>
     {show('bonus')&&<td className="px-1.5 py-2 text-right tabular-nums">{money(lumpColumn?totals.bonusCents:totals.bonusCents+totals.lumpCents,locale)}</td>}
     {show('lump')&&<td className="px-1.5 py-2 text-right tabular-nums">{money(totals.lumpCents,locale)}</td>}
    </tr></tfoot>}
   </table>
   {!list.length&&<p className="p-6 text-sm text-muted-foreground">{emptyText}</p>}
  </div>
  <details className="text-xs text-muted-foreground"><summary className="cursor-pointer text-sm font-medium text-primary">{t('people.howToRead')}</summary>
   <ul className="mt-1 list-disc space-y-0.5 pl-5">{['money','cr','click','dot'].map(k=><li key={k}>{t(`people.notes.${k}`)}</li>)}</ul></details>
 </div>;
}
