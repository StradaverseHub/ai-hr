/** Board 44c00a5d — "Deleting safely" on a Rewards set-up page, for Group Rewards, CTRO and HR Admin for the whole group:
 * the item's Delete panel (what will happen, a required reason, Delete or Archive) and the item's deleted and archived
 * list with Restore. The server decides and refuses anyone else; these panels are only drawn for the full set-up
 * authority. Mockup: 44c00a5d-full-rights.png. */
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {Trash2,RotateCcw} from 'lucide-react';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,Field,inputCls} from '@/components/ui';
import type {RewardConfigItemKind,RewardRemovedConfigItem} from '@/packs/rewards/full-config-model';
import type {RewardConfigItemReview} from '@/packs/rewards/full-config';
import {removeConfigItemAction,restoreConfigItemAction} from './actions';

/** 6ea6a6fc: a review plan with reviews still live (Draft to EC) lists each one (company, status and step) and offers Keep the
 *  plan, or Remove the plan and cancel these reviews with the one reason; Approved and Posted reviews are listed as
 *  staying. The service refuses a removal that would leave live reviews behind. */
type PlanReviews={cancel:readonly RewardConfigItemReview[];stay:readonly RewardConfigItemReview[];cancelCount:number};
export async function ConfigItemRemovalPanel({kind,itemId,name,usedBy,back,reviews}:{kind:RewardConfigItemKind;itemId:string;name:string;usedBy:number;back:string;reviews?:PlanReviews}){
 const t=await getTranslations('rewardSetup.removal'),archive=usedBy>0;
 if(reviews&&reviews.cancel.length>0)return <PlanReviewsRemoval kind={kind} itemId={itemId} name={name} back={back} reviews={reviews}/>;
 return<details className="rounded-md border border-border p-4" data-testid="config-item-removal">
  <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-destructive"><Trash2 aria-hidden className="size-4"/>{t('title')}</summary>
  <ActionNavigateForm action={removeConfigItemAction} className="mt-3 space-y-3">
   <input type="hidden" name="kind" value={kind}/><input type="hidden" name="itemId" value={itemId}/><input type="hidden" name="back" value={back}/>
   <h3 className="font-semibold">{t('confirm',{name})}</h3>
   <p role="status" className={archive?'rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm':'text-sm text-muted-foreground'}>{archive?t('archived',{count:usedBy}):t('help')}</p>
   <Field label={t('reason')}><input name="reason" required minLength={10} maxLength={2000} className={inputCls}/></Field>
   <Button variant="destructive">{archive?t('archive'):t('title')}</Button>
   <p className="text-xs text-muted-foreground">{t('logged')}</p>
  </ActionNavigateForm>
 </details>;
}

export async function RemovedConfigItems({kind,items,back}:{kind:RewardConfigItemKind;items:readonly RewardRemovedConfigItem[];back:string}){
 const t=await getTranslations('rewardSetup.removal');
 return<Card className="space-y-3 p-5" data-testid="config-items-removed"><h2 className="font-semibold">{t('removedTitle')}</h2>
  {items.length?<ul className="divide-y divide-border">{items.map(item=><li key={item.itemId} className="space-y-2 py-3 text-sm">
   <p><span className="font-medium">{item.label}</span> · {item.state==='archived'?t('stateArchived',{count:item.usedBy}):t('stateDeleted')} · {item.changedBy??'—'} · {item.changedAt.slice(0,16)}</p>
   <p className="text-muted-foreground">{item.reason}</p>
   <ActionNavigateForm action={restoreConfigItemAction} className="flex flex-wrap items-end gap-2">
    <input type="hidden" name="kind" value={kind}/><input type="hidden" name="itemId" value={item.itemId}/><input type="hidden" name="back" value={back}/>
    <div className="min-w-56 flex-1"><Field label={t('reason')}><input name="reason" required minLength={10} maxLength={2000} className={inputCls}/></Field></div>
    <Button variant="outline"><RotateCcw aria-hidden className="size-4"/>{t('restore')}</Button>
   </ActionNavigateForm>
  </li>)}</ul>:<p className="text-sm text-muted-foreground">{t('removedEmpty')}</p>}
 </Card>;
}

/** A page that lists many versions (PAT inputs): choose one version, give the reason, and the server deletes it (unused)
 * or archives it (used by a review past Draft), as the panel above does for one item. */
export async function ConfigItemRemovalChooser({kind,items,back}:{kind:RewardConfigItemKind;items:readonly{id:string;label:string}[];back:string}){
 const t=await getTranslations('rewardSetup.removal'),setup=await getTranslations('rewardSetup');
 if(!items.length)return null;
 return<details className="rounded-md border border-border p-4" data-testid="config-item-removal">
  <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-destructive"><Trash2 aria-hidden className="size-4"/>{t('title')}</summary>
  <ActionNavigateForm action={removeConfigItemAction} className="mt-3 space-y-3">
   <input type="hidden" name="kind" value={kind}/><input type="hidden" name="back" value={back}/>
   <Field label={setup('choose')}><select name="itemId" required className={inputCls} defaultValue=""><option value="" disabled>{setup('choose')}</option>{items.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></Field>
   <p className="text-sm text-muted-foreground">{t('help')}</p>
   <Field label={t('reason')}><input name="reason" required minLength={10} maxLength={2000} className={inputCls}/></Field>
   <Button variant="destructive">{t('title')}</Button>
   <p className="text-xs text-muted-foreground">{t('logged')}</p>
  </ActionNavigateForm>
 </details>;
}

async function PlanReviewsRemoval({kind,itemId,name,back,reviews}:{kind:RewardConfigItemKind;itemId:string;name:string;back:string;reviews:PlanReviews}){
 const [t,h]=await Promise.all([getTranslations('rewardSetup.removal'),getTranslations('rewardApprovals')]);
 const line=(review:RewardConfigItemReview)=><li key={review.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
  <span><span className="font-medium">{review.company}</span> · {review.businessUnit} · {review.cycle}</span>
  <span className="text-muted-foreground" data-status={review.status}>{h.has(`status.${review.status}`)?h(`status.${review.status}`):review.status}</span></li>;
 return<details className="rounded-md border border-border p-4" data-testid="config-item-removal">
  <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 font-medium text-destructive"><Trash2 aria-hidden className="size-4"/>{t('title')}</summary>
  <ActionNavigateForm action={removeConfigItemAction} className="mt-3 space-y-3" data-testid="config-item-removal-reviews">
   <input type="hidden" name="kind" value={kind}/><input type="hidden" name="itemId" value={itemId}/><input type="hidden" name="back" value={back}/><input type="hidden" name="cancelReviews" value="1"/>
   <h3 className="font-semibold">{t('confirm',{name})}</h3>
   <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">{t('reviewsHelp',{count:reviews.cancelCount})}</p>
   <ul className="divide-y divide-border text-sm" aria-label={t('reviewsCancelTitle')}>{reviews.cancel.map(line)}</ul>
   {reviews.cancelCount>reviews.cancel.length&&<p className="text-xs text-muted-foreground">{t('reviewsMore',{count:reviews.cancelCount-reviews.cancel.length})}</p>}
   {reviews.stay.length>0&&<><p className="text-sm font-medium">{t('reviewsStayTitle')}</p><ul className="divide-y divide-border text-sm" aria-label={t('reviewsStayTitle')}>{reviews.stay.map(line)}</ul></>}
   <Field label={t('reason')}><input name="reason" required minLength={10} maxLength={2000} className={inputCls}/></Field>
   <div className="flex flex-wrap items-center gap-2">
    <Button variant="destructive">{t('removeAndCancel',{count:reviews.cancelCount})}</Button>
    <Button asChild variant="outline"><Link href={`${back}${back.includes('?')?'&':'?'}group=${encodeURIComponent(itemId)}`}>{t('keepPlan')}</Link></Button>
   </div>
   <p className="text-xs text-muted-foreground">{t('logged')}</p>
  </ActionNavigateForm>
 </details>;
}
