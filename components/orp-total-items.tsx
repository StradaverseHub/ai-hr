'use client';
/**
 * db45b286 — what an ORP total (Unpaid Leave ORP, Overtime ORP) counts, in words. Two views, used on Pay Items and in
 * Pay Formula Builder:
 *   OrpTotalItems  the pay items the total adds to Basic Salary, and the ticked ones it cannot count;
 *   OrpTotalParts  how one employee's total was reached, amount by amount.
 * Neither works anything out: the item list is planOrpTotals and the amounts are sumOrpTotal (core/pay-rule.ts).
 */
import {useTranslations} from 'next-intl';
import {ORP_TOTAL_REFS,type OrpTotal,type OrpTotalRef} from '@/packs/payroll/client';

export type OrpNamedItem={code:string;name:string};
export type OrpTotalItemList={counted:OrpNamedItem[];leftOut:OrpNamedItem[]};
export type OrpTotalItemLists=Partial<Record<OrpTotalRef,OrpTotalItemList>>;

const itemText=(item:OrpNamedItem)=>item.name&&item.name!==item.code?`${item.name} (${item.code})`:item.code;
const money=(n:number)=>n.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});

/** `refs` are the totals the formula in front of the reader uses. */
export function OrpTotalItems({refs,lists}:{refs:readonly OrpTotalRef[];lists:OrpTotalItemLists}){
 const t=useTranslations('payRule');
 return <>{ORP_TOTAL_REFS.filter(ref=>refs.includes(ref)&&lists[ref]).map(ref=>{const list=lists[ref]!;
  return <section key={ref} data-testid={`orp-items-${ref}`} aria-label={t('orpItemsTitle',{total:t(`operand_${ref}`)})} className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-xs">
   <p className="font-semibold text-foreground">{t('orpItemsTitle',{total:t(`operand_${ref}`)})}</p>
   <ul className="flex flex-wrap gap-1.5">
    <li className="rounded-md border border-border bg-background px-2 py-1">{t('operand_basic')}</li>
    {list.counted.map(item=><li key={item.code} className="max-w-full break-words rounded-md border border-border bg-background px-2 py-1">{itemText(item)}</li>)}
   </ul>
   <p className="text-muted-foreground">{t(list.counted.length?'orpItemsHint':'orpItemsNone')}</p>
   {list.leftOut.length>0&&<p className="text-foreground">{t('orpItemsLeftOut',{items:list.leftOut.map(itemText).join(', ')})}</p>}
  </section>;})}</>;
}

/** Every amount of the total, then the total. An item with nothing entered has no line, and the note says it counts as 0. */
export function OrpTotalParts({totals,nameOf}:{totals:Partial<Record<OrpTotalRef,OrpTotal>>|undefined;nameOf?:(code:string)=>string|undefined}){
 const t=useTranslations('payRule');
 return <>{ORP_TOTAL_REFS.map(ref=>{const total=totals?.[ref];if(!total)return null;
  return <div key={ref} data-testid={`orp-parts-${ref}`} className="space-y-1 text-xs">
   <p className="font-semibold text-foreground">{t('orpPartsTitle',{total:t(`operand_${ref}`)})}</p>
   <dl className="space-y-0.5">
    <div className="flex items-baseline justify-between gap-3 border-b border-border/50 py-0.5"><dt>{t('operand_basic')}</dt><dd className="shrink-0 font-mono tabular-nums">{money(total.basic)}</dd></div>
    {total.parts.map(part=><div key={part.code} className="flex items-baseline justify-between gap-3 border-b border-border/50 py-0.5"><dt className="min-w-0 break-words">{itemText({code:part.code,name:nameOf?.(part.code)??part.code})}</dt><dd className="shrink-0 font-mono tabular-nums">{money(part.amount)}</dd></div>)}
    <div className="flex items-baseline justify-between gap-3 py-0.5 font-semibold text-foreground"><dt>{t(`operand_${ref}`)}</dt><dd className="shrink-0 font-mono tabular-nums">{money(total.total)}</dd></div>
   </dl>
   <p className="text-muted-foreground">{t('orpPartsNote')}</p>
  </div>;})}</>;
}
