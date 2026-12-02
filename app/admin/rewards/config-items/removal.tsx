/** Board 44c00a5d — "Deleting safely" on a Rewards set-up page, for Group Rewards, CTRO and HR Admin for the whole group:
 * the item's Delete panel (what will happen, a required reason, Delete or Archive) and the item's deleted and archived
 * list with Restore. The server decides and refuses anyone else; these panels are only drawn for the full set-up
 * authority. Mockup: 44c00a5d-full-rights.png. */
import {getTranslations} from 'next-intl/server';
import {Trash2,RotateCcw} from 'lucide-react';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,Card,Field,inputCls} from '@/components/ui';
import type {RewardConfigItemKind,RewardRemovedConfigItem} from '@/packs/rewards/full-config-model';
import {removeConfigItemAction,restoreConfigItemAction} from './actions';

export async function ConfigItemRemovalPanel({kind,itemId,name,usedBy,back}:{kind:RewardConfigItemKind;itemId:string;name:string;usedBy:number;back:string}){
 const t=await getTranslations('rewardSetup.removal'),archive=usedBy>0;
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
