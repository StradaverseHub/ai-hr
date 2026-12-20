'use client';
import {useEffect,useState} from 'react';
import {useTranslations} from 'next-intl';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import {Button} from '@/components/ui';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {useReviewDesk} from '../desk/review-desk';
import {decideTeamAction} from './team-actions';

type Forward='submit'|'approve';
export type TeamDecisionProps={
 /** The viewer's step action and its v42 label key (Submit to BU CEO, Approve, Send to CTRO, Send to Executive Chairman, Approve). */
 forward:{action:Forward;label:string}|null;
 /** Where a Return may go: the Company CEO ('bu') and, from Group Rewards, CTRO or EC, the BU CEO ('bg'). */
 returnTargets:('bu'|'bg')[];
 /** Opened from Approvals with ?decide=approve|return. */
 open?:'forward'|'return'|null;
};

/**
 * 6cf6ad1c — the company form's role actions, on the right of the header as in v42. Submit, Approve and Send stay disabled
 * while the company has blocking flags, with the reason shown; Return needs a written reason of at least 10 characters
 * (the service, decideRewardUnit, enforces both). Group Rewards, CTRO and EC choose whether the return goes to the BU CEO
 * or the Company CEO. The decision posts the newest revision this page has saved.
 */
export function TeamDecisionActions({forward,returnTargets,open=null}:TeamDecisionProps){
 const {unitId,revision,summary,saveState,stale}=useReviewDesk();
 const t=useTranslations('rewardTeamReview');
 const unsettled=saveState==='saving'||saveState==='failed'||stale;
 const [chosen,setChosen]=useState<'forward'|'return'|null>(null);
 const [reason,setReason]=useState('');
 const [target,setTarget]=useState<'bu'|'bg'>(returnTargets.includes('bg')?'bg':'bu');
 const blocked=summary.blocks>0;
 useEffect(()=>{if(open==='return'&&returnTargets.length)setChosen('return');else if(open==='forward'&&forward&&!blocked)setChosen('forward');},[open,forward,returnTargets.length,blocked]);
 if(!forward&&!returnTargets.length)return null;
 const isReturn=chosen==='return',short=reason.trim().length<10,needsReason=isReturn||summary.warnings>0;
 return <div className="flex flex-col items-end gap-1">
  <div className="flex flex-wrap justify-end gap-2">
   {returnTargets.length>0&&<Button type="button" size="sm" variant="outline" disabled={unsettled} className="border-destructive/40 text-destructive hover:bg-destructive/5"
    onClick={()=>{setChosen('return');setReason('');}}>{returnTargets.length>1?t('actions.return'):t(`actions.returnTo.${returnTargets[0]}`)}</Button>}
   {forward&&<Button type="button" size="sm" disabled={blocked||unsettled} aria-describedby={blocked?'team-decision-blocked':undefined}
    title={blocked?t('actions.blocked',{count:summary.blocks}):undefined} onClick={()=>{setChosen('forward');setReason('');}}>{t(`actions.${forward.label}`)}</Button>}
  </div>
  {forward&&blocked&&<p id="team-decision-blocked" role="status" className="text-xs text-destructive">{t('actions.blocked',{count:summary.blocks})}</p>}
  <AlertDialog.Root open={!!chosen} onOpenChange={value=>{if(!value)setChosen(null);}}>
   <AlertDialog.Portal>
    <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50"/>
    {chosen&&<AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
     <ActionNavigateForm action={decideTeamAction} className="space-y-3">
      <input type="hidden" name="unitId" value={unitId}/><input type="hidden" name="revision" value={revision}/>
      <input type="hidden" name="action" value={isReturn?'return':forward!.action}/>
      {isReturn&&<input type="hidden" name="returnTo" value={target}/>}
      <AlertDialog.Title className="text-base font-semibold">{isReturn?t('dialog.returnTitle'):t(`actions.${forward!.label}`)}</AlertDialog.Title>
      <AlertDialog.Description className="text-sm text-muted-foreground">{isReturn?t('dialog.returnHelp'):t('dialog.forwardHelp')}</AlertDialog.Description>
      {isReturn&&returnTargets.length>1&&<fieldset className="space-y-1"><legend className="mb-1 text-xs font-medium">{t('dialog.returnTo')}</legend>
       {returnTargets.map(to=><label key={to} className="flex items-center gap-2 text-sm"><input type="radio" name="returnToChoice" value={to} checked={target===to} onChange={()=>setTarget(to)}/>{t(`actions.returnTo.${to}`)}</label>)}
      </fieldset>}
      <label className="block"><span className="mb-1 block text-xs font-medium">{isReturn?t('dialog.returnReason'):t('dialog.note')}</span>
       <textarea name="reason" rows={3} maxLength={4000} value={reason} onChange={e=>setReason(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"/></label>
      {needsReason&&short&&<p className="text-xs text-muted-foreground">{isReturn?t('dialog.reasonMin'):t('dialog.warningsReason',{count:summary.warnings})}</p>}
      <div className="flex justify-end gap-2">
       <AlertDialog.Cancel asChild><Button type="button" variant="outline" size="sm">{t('dialog.cancel')}</Button></AlertDialog.Cancel>
       <Button type="submit" size="sm" variant={isReturn?'outline':'default'} disabled={unsettled||(needsReason&&short)||(!isReturn&&blocked)}>{isReturn?t(`actions.returnTo.${target}`):t(`actions.${forward!.label}`)}</Button>
      </div>
     </ActionNavigateForm>
    </AlertDialog.Content>}
   </AlertDialog.Portal>
  </AlertDialog.Root>
 </div>;
}

/** 6cf6ad1c — at the CTRO step every figure change is an override with a short reason, kept with it in Activity. */
export function OverrideReason(){
 const {override,overrideReason,setOverrideReason}=useReviewDesk();
 const t=useTranslations('rewardTeamReview');
 if(!override)return null;
 const short=overrideReason.trim().length<10;
 return <div role="note" className="space-y-2 rounded-md border border-violet-300 bg-violet-50 px-4 py-3 text-sm text-violet-900 dark:border-violet-800 dark:bg-violet-950 dark:text-violet-100">
  <p>{t('override.note')}</p>
  <label className="block"><span className="mb-1 block text-xs font-medium">{t('override.reason')}</span>
   <input value={overrideReason} onChange={e=>setOverrideReason(e.target.value)} maxLength={2000} className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"/></label>
  {short&&<p className="text-xs">{t('override.reasonMin')}</p>}
 </div>;
}
