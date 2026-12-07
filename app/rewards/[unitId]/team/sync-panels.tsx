import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Field,inputCls} from '@/components/ui';
import type {ActionNavigation} from '@/lib/action-navigation';
import {rewardRefreshCategories} from '@/packs/rewards/source-changes';
import type {RewardDataCorrectionPreview} from '@/packs/rewards/service';

const dayText=(tag:string,iso:string)=>new Intl.DateTimeFormat(tag,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(`${iso.slice(0,10)}T00:00:00Z`));

/** Board fc1ce5ce — "Left the review": people who left the company, moved to another company in the group or whose
 *  record HR deleted, below the People table (collapsed), with the date and the reason. Nothing is paid or pooled for
 *  them (engine); their earlier recommendation stays on record. */
export async function TeamLeftList({rows}:{rows:{id:string;name:string;employeeCode:string;leftOn:string;reason:'terminated'|'moved'|'deleted'}[]}){
 const t=await getTranslations('rewardTeamReview.left'),locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 return <details id="left-review" data-left-review className="rounded-lg border border-border px-4 py-3 text-sm">
  <summary className="cursor-pointer font-semibold">{t('title',{count:rows.length})}</summary>
  <p className="mt-1 text-xs text-muted-foreground">{t('help')}</p>
  <ul className="mt-2 divide-y divide-border">{rows.map(row=><li key={row.id} data-left-person={row.id} className="flex flex-wrap justify-between gap-2 py-1.5">
   <span><b>{row.name}</b> <span className="text-muted-foreground">· {row.employeeCode}</span></span>
   <span className="text-muted-foreground">{t(`reason.${row.reason}`,{date:dayText(tag,row.leftOn)})}</span>
  </li>)}</ul>
 </details>;
}

/** Board fc1ce5ce — the correction from Team Review's Refresh data, for Group Rewards, the CTRO and HR Admin (Rewards)
 *  on a review past the BU CEO (or after the final data): the changes first (only people the viewer may see are named),
 *  then a reason of at least 10 characters. The owner (applyRewardDataCorrection) authorizes and applies it in one
 *  transaction, with the final run's rules. */
export async function TeamCorrectionPanel({correction,unitId,cancelHref,action}:{correction:{preview:RewardDataCorrectionPreview|null;error:string|null};unitId:string;cancelHref:string;
 action:(data:FormData)=>Promise<ActionNavigation>}){
 const t=await getTranslations('rewardTeamReview.sync'),c=await getTranslations('rewardDataCentre'),locale=await getLocale(),tag=locale==='en'?'en-GB':locale;
 const category=(key:string)=>c(`refresh.categories.${(rewardRefreshCategories as readonly string[]).includes(key)?key:'other'}`);
 const p=correction.preview;
 return <section aria-labelledby="team-correct-title" data-team-correct={p?.stage??'error'} className="space-y-3 rounded-lg border border-border p-4 text-sm">
  <h3 id="team-correct-title" className="font-semibold">{t('correctTitle')}</h3>
  {correction.error&&<p role="alert" className="text-destructive">{correction.error}</p>}
  {p&&<>
   <p>{t('correctAsOf',{date:dayText(tag,p.asOf)})}</p>
   <p className="text-muted-foreground">{c(`correct.stage.${p.stage}`)}</p>
   {p.people.length+p.hidden===0?<p>{t('correctNothing')}</p>:<>
    <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">{p.people.map(person=><li key={person.employmentId} className="flex flex-wrap justify-between gap-2 px-3 py-1.5">
     <span>{person.name} <span className="text-muted-foreground">· {person.employeeCode}</span></span><span className="text-muted-foreground">{person.categories.map(category).join(' · ')}</span></li>)}</ul>
    {p.hidden>0&&<p className="text-xs text-muted-foreground">{c('correct.hidden',{count:p.hidden})}</p>}
    <ActionNavigateForm action={action} className="grid max-w-3xl gap-3">
     <input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={p.revision}/><input type="hidden" name="digest" value={p.digest}/>
     <Field label={c('correct.reason')}><textarea name="reason" required minLength={10} maxLength={4000} rows={3} className={`${inputCls} h-auto py-2`}/></Field>
     <div className="flex gap-2"><Button type="submit" size="sm">{t('correctApply')}</Button>
      <Link href={cancelHref} scroll={false} className="inline-flex items-center rounded-md border border-border px-3 text-sm font-semibold">{t('cancel')}</Link></div>
    </ActionNavigateForm>
   </>}
  </>}
  {!p&&<Link href={cancelHref} scroll={false} className="text-primary hover:underline">{t('cancel')}</Link>}
 </section>;
}
