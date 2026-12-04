'use client';
import Link from 'next/link';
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

const money=(cents:number|null,locale:string)=>cents==null?'—':formatMoney(cents===0?0:cents/100,'MYR',locale);
const pct=(bp:number|null,locale:string)=>bp==null?'—':`${new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:2}).format(bp/100)}%`;
const ratio=(bp:number|null,locale:string)=>bp==null?'—':new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(bp/10000);

/**
 * 6cf6ad1c — Section 3 People, as v42's Team Review table: one row per person with the three-year ratings, current basic
 * (with compa-ratio), merit, promotion, special adjustment, total, new basic and bonus (or lump sum), editable in the row
 * where the viewer may. Every figure is the server's calculated projection; a save returns the recalculated row.
 */
export function TeamPeopleTable({order,personHrefs,facts,year,sortHrefs,sort,emptyText}:{order:readonly string[];personHrefs:Readonly<Record<string,string>>;
 facts:Readonly<Record<string,TeamPersonFacts>>;year:number;sortHrefs:Readonly<Record<TeamSortKey,string>>;sort:{key:TeamSortKey;dir:1|-1}|null;emptyText:string}){
 const {rows,totals}=useReviewDesk();
 const t=useTranslations('rewardTeamReview'),r=useTranslations('rewards');
 const locale=useLocale(),optionText=usePromotionOptionText();
 const list=order.map(id=>rows[id]).filter((row):row is DeskRow=>!!row);
 // 4f76a39f: the review's own reward year last ("This review": this cycle's calibrated ratings), the two before it final.
 const years=rewardReviewYears(year);
 const head=(key:TeamSortKey,label:string,right=false)=><th scope="col" aria-sort={sort?.key===key?(sort.dir>0?'ascending':'descending'):undefined} className={`px-2 py-2 text-xs font-semibold text-muted-foreground ${right?'text-right':'text-left'}`}>
  <Link scroll={false} href={sortHrefs[key]} className="hover:text-foreground">{label}{sort?.key===key?(sort.dir>0?' ▲':' ▼'):''}</Link></th>;
 const th='px-2 py-2 text-left text-xs font-semibold text-muted-foreground';
 return <div className="space-y-2">
  <div data-team-people className="max-h-[75vh] overflow-auto rounded-lg border border-border bg-card">
   <table className="w-full border-separate border-spacing-0 text-[13px]">
    <caption className="sr-only">{r('people')}</caption>
    <thead className="sticky top-0 z-20 bg-card"><tr className="align-bottom">
     {head('name',t('people.employee'))}{head('grade',t('people.currentGrade'))}
     <th scope="col" className={th}>{t('people.newGrade')}</th>
     <th scope="col" className={th}><span className="text-primary">{t('people.talentPerf')}</span><span className="mt-0.5 grid grid-cols-3 gap-2 font-normal">{years.map(y=><span key={y} data-history-year={y}>’{String(y).slice(2)}{y===year&&<span className="block text-[10px] font-semibold text-primary">{t('people.thisReview')}</span>}</span>)}</span></th>
     {head('basic',t('people.currentBasic'),true)}{head('merit',t('people.merit'),true)}
     <th scope="col" className={`${th} text-right`}>{t('people.promotion')}</th><th scope="col" className={`${th} text-right`}>{t('people.special')}</th>
     {head('total',t('people.total'),true)}{head('newBasic',t('people.newBasic'),true)}{head('bonus',t('people.bonus'),true)}
     <th scope="col" className={th}><span className="sr-only">{t('people.flag')}</span></th>
    </tr></thead>
    <tbody>{list.map(row=>{const f=facts[row.id],history=new Map((f?.ratings??[]).map(x=>[x.year,x]));
     return <tr key={row.id} className="align-top hover:bg-muted/30">
      <th scope="row" className={`min-w-52 border-t border-border px-2 py-2 text-left font-normal ${row.flag==='block'?'border-l-2 border-l-destructive':''}`}>
       <Link scroll={false} href={personHrefs[row.id]??'#'} className="font-semibold text-foreground hover:text-primary hover:underline">{row.name}</Link>
       {row.flag==='block'&&<span aria-hidden className="ml-1 inline-block size-1.5 rounded-full bg-destructive align-middle"/>}
       {row.tags.map(tag=><span key={tag} className="ml-1 rounded-full bg-emerald-100 px-1.5 py-px text-[10px] font-semibold text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300">{t(`tags.${tag}`)}</span>)}
       <span className="block max-w-56 truncate text-[11px] text-muted-foreground">{[f?.title,f?.department].filter(Boolean).join(' · ')||row.employeeCode}</span>
       <span className="block max-w-56 truncate text-[11px] text-muted-foreground">{[f?.location,f?.costCentre].filter(Boolean).join(' · ')}</span>
      </th>
      <td className="border-t border-border px-2 py-2 whitespace-nowrap"><CurrentGrade row={row}/></td>
      {/* 045cfc16: the New grade dropdown, then the successor picker (required from Limit Controls' grade) and, outside
          talent calibration, a link to the business case in the person card. */}
      <td className="border-t border-border px-2 py-2">{row.editable.increase&&row.promotionOptions.length?<PromotionCell row={row}/>:row.promotionGrade?<span className="rounded border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-violet-800 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-200">{(()=>{const option=row.promotionOptions.find(o=>o.grade===row.promotionGrade);return option?optionText(option):t('people.jg',{grade:row.promotionGrade});})()}</span>:<span className="text-muted-foreground">—</span>}
       {row.promotionGrade&&(row.editable.increase?<span className="mt-1 block"><SuccessorPicker row={row} label={f?.successor??null} compact/></span>:<span className={`mt-1 block max-w-48 truncate text-[11px] ${!f?.successor&&row.successorRequired?'font-semibold text-destructive':'text-muted-foreground'}`}>{f?.successor??(row.successorRequired?t('people.successorMissing'):t('people.successorOptional'))}</span>)}
       {row.promotionGrade&&!row.calibrated&&row.businessCase.trim().length<30&&<Link scroll={false} href={`${personHrefs[row.id]??'#'}#reward-business-case`} data-case-needed className="mt-1 block text-[11px] font-semibold text-destructive underline">{t('people.caseNeeded')}</Link>}</td>
      <td className="border-t border-border px-2 py-2"><span className="grid grid-cols-3 gap-2 text-[11px] leading-4">{years.map(y=>{const x=y===year?{talent:row.talent,performance:row.performance}:history.get(y);
       return <span key={y} className={y===year?'font-semibold':'text-muted-foreground'}>{x?.talent??'—'}<br/>{x?.performance??'—'}</span>;})}</span></td>
      <td className="border-t border-border px-2 py-2 text-right tabular-nums">{money(row.basicCents,locale)}<span className="block text-[11px] text-muted-foreground">{t('people.cr',{value:ratio(row.crBeforeBp,locale)})}</span></td>
      <td className="border-t border-border px-2 py-2 text-right tabular-nums">{row.rangeMissing?<span data-range-missing title={t('people.rangeMissingHelp')} className="whitespace-nowrap font-semibold text-destructive">{t('people.rangeMissing')}</span>:row.editable.increase?<EditCell row={row} field="meritBp" label={t('people.merit')} placeholder={pct(row.meritBp,locale).replace('%','')} step="0.01"/>:<>{row.meritBp?`+${pct(row.meritBp,locale)}`:'—'}{row.meritCents?<span className="block text-[11px] text-muted-foreground">+{money(row.meritCents,locale)}</span>:null}</>}</td>
      <td className="border-t border-border px-2 py-2 text-right tabular-nums">{row.promotionGrade?<>{`+${pct(row.promotionBp,locale)}`}{row.promotionCents?<span className="block text-[11px] text-muted-foreground">+{money(row.promotionCents,locale)}</span>:null}</>:'—'}</td>
      <td className="border-t border-border px-2 py-2 text-right tabular-nums">{row.editable.increase?<EditCell row={row} field="specialBp" label={t('people.special')} placeholder={pct(row.specialBp,locale).replace('%','')} step="0.01"/>:row.specialBp?`+${pct(row.specialBp,locale)}`:'—'}</td>
      <td className="border-t border-border px-2 py-2 text-right font-semibold tabular-nums">{row.withhold?.increase?t('people.withheld'):row.totalIncreaseBp?`+${pct(row.totalIncreaseBp,locale)}`:'—'}</td>
      <td className="border-t border-border px-2 py-2 text-right font-semibold tabular-nums">{money(row.newBasicCents,locale)}<span className="block text-[11px] font-normal text-muted-foreground">{t('people.cr',{value:ratio(row.crAfterBp,locale)})}</span></td>
      <td className="border-t border-border px-2 py-2 text-right tabular-nums">{row.withhold?.bonus?t('people.withheld'):row.bonusCents?money(row.bonusCents,locale):row.lumpCents?<>{row.editable.lump?<EditCell row={row} field="lumpCents" label={t('people.lump')} placeholder={(row.lumpCents/100).toFixed(2)} step="0.01"/>:money(row.lumpCents,locale)}<span className="block text-[11px] text-muted-foreground">{t('people.lump')}</span></>:'—'}
       {row.bonusCents!=null&&row.bonusCents>0&&row.multiplierBp!=null&&<span className="block text-[11px] text-muted-foreground">{t('people.months',{months:ratio(row.bonusMonthsBp,locale)})}</span>}</td>
      <td className="border-t border-border px-2 py-2 text-center">{row.flag?<span aria-label={t('people.flags',{count:row.flagCount})} className={`inline-block size-2 rounded-full ${row.flag==='block'?'bg-destructive':'bg-amber-500'}`}/>:null}</td>
     </tr>;})}</tbody>
    {list.length>0&&<tfoot className="sticky bottom-0 z-20 bg-muted"><tr className="font-semibold">
     <th scope="row" colSpan={4} className="px-2 py-2 text-left">{t('people.totalRow',{count:totals.people})}</th>
     <td className="px-2 py-2 text-right tabular-nums">{money(totals.basicCents,locale)}</td><td colSpan={4}/>
     <td className="px-2 py-2 text-right tabular-nums">{money(totals.newBasicCents,locale)}</td>
     <td className="px-2 py-2 text-right tabular-nums">{money(totals.bonusCents+totals.lumpCents,locale)}</td><td/>
    </tr></tfoot>}
   </table>
   {!list.length&&<p className="p-6 text-sm text-muted-foreground">{emptyText}</p>}
  </div>
  <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{['money','cr','click','dot'].map(k=><li key={k}>{t(`people.notes.${k}`)}</li>)}</ul>
 </div>;
}
