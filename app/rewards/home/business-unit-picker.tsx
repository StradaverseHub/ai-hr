'use client';
import {useId} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import type {RewardHomeBusinessUnit} from '@/packs/rewards/home-model';

/** v42 Business unit picker (viewers covering more than one business unit). The choice is the `bu` URL parameter;
 * the server filters the rows it returns to the picked unit. A picked company (`co`, off-cycle side) is cleared with it. */
export function RewardHomeBusinessUnitPicker({units,value,query:current}:{units:RewardHomeBusinessUnit[];value:string|null;query:Record<string,string>}){
 const t=useTranslations('rewardHome'),id=useId(),router=useRouter();
 const pick=(next:string)=>{
  const query=new URLSearchParams(current);query.delete('co');
  if(next)query.set('bu',next);else query.delete('bu');
  const text=query.toString();router.replace(text?`/rewards?${text}`:'/rewards',{scroll:false});
 };
 return <div className="space-y-2"><label htmlFor={id} className="block text-sm">{t('businessUnit')}</label>
  <select id={id} value={value??''} onChange={event=>pick(event.target.value)}
   className="min-h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
   <option value="">{t('allBusinessUnits')}</option>
   {units.map(unit=><option key={unit.id} value={unit.id}>{t('businessUnitOption',{label:unit.label,count:unit.companies})}</option>)}
  </select></div>;
}
