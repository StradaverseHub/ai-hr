'use client';
/** Board c0d8f827 — "Open the cycle" (or "Open the cycle anyway") on the Window opens card: a button that opens a
 * confirmation. It says how many items are not signed off, lists each live check with an issue, asks for a reason while
 * any item is open (10 to 2,000 characters), and only then opens the cycle. The owner (openRewardCycle, migration 7630)
 * re-checks the authority, the sign-offs and the reason; the opening is logged with today's date. */
import {useEffect,useRef,useState} from 'react';
import {useFormStatus} from 'react-dom';
import {useTranslations} from 'next-intl';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Button,inputCls} from '@/components/ui';
import {openRewardCycleAction} from './actions';

export type OpenCycleIssue={code:string;task:string;message:string};
export function OpenCycleButton({cycleId,filter,open,issues,startOpen}:{cycleId:string;filter:string;open:number;issues:OpenCycleIssue[];startOpen?:boolean}){
 const t=useTranslations('rewardReadiness'),dialog=useRef<HTMLDialogElement>(null),[reason,setReason]=useState('');
 const ready=!open||reason.trim().length>=10;
 // A refused opening comes back to the page with its message: the confirmation opens again.
 useEffect(()=>{if(startOpen&&!dialog.current?.open)dialog.current?.showModal();},[startOpen]);
 return<div className="mt-2 border-t border-border pt-2 text-sm">
  <Button type="button" size="sm" variant={open?'outline':'default'} onClick={()=>dialog.current?.showModal()}>{open?t('openCycle.anyway'):t('openCycle.open')}</Button>
  <p className="mt-2 text-xs text-muted-foreground">{t('openCycle.closed')}</p>
  <dialog ref={dialog} aria-labelledby="rd-open-cycle-title" className="m-0 h-full max-h-none w-full max-w-none overflow-auto bg-card p-0 text-foreground backdrop:bg-black/40 sm:m-auto sm:h-auto sm:max-h-[90vh] sm:max-w-2xl sm:rounded-lg">
   <ActionNavigateForm action={openRewardCycleAction} className="space-y-4 p-6">
    <input type="hidden" name="cycleId" value={cycleId}/><input type="hidden" name="filter" value={filter}/>
    <h2 id="rd-open-cycle-title" className="text-lg font-semibold">{t('openCycle.dialogTitle')}</h2>
    <p className="text-sm">{open?t('openCycle.openItems',{count:open}):t('openCycle.complete')}</p>
    {issues.length>0?<div className="space-y-1"><p className="text-sm font-semibold">{t('openCycle.liveIssues',{count:issues.length})}</p>
     <ul className="list-disc space-y-1 pl-6 text-sm">{issues.map(i=><li key={i.code}><span className="font-mono text-xs text-muted-foreground">{i.code}</span> {i.task}: <span className="text-destructive">{i.message}</span></li>)}</ul></div>
     :<p className="text-sm text-muted-foreground">{t('openCycle.noLiveIssues')}</p>}
    {open>0&&<label className="grid gap-1 text-sm font-medium">{t('openCycle.reason')}
     <textarea name="reason" aria-label={t('openCycle.reason')} value={reason} onChange={e=>setReason(e.target.value)} required minLength={10} maxLength={2000} rows={3} className={inputCls}
      placeholder={t('openCycle.reasonPlaceholder')}/></label>}
    <p className="text-xs text-muted-foreground">{open?t('openCycle.reasonHelp',{count:open}):t('openCycle.logged')}</p>
    <div className="flex flex-wrap justify-end gap-2"><Button type="button" variant="outline" onClick={()=>dialog.current?.close()}>{t('openCycle.cancel')}</Button>
     <Submit disabled={!ready} label={t('openCycle.confirm')}/></div>
   </ActionNavigateForm>
  </dialog>
 </div>;
}
function Submit({disabled,label}:{disabled:boolean;label:string}){
 const {pending}=useFormStatus();
 return<Button type="submit" disabled={disabled||pending}>{label}</Button>;
}
