import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {Card,Field,inputCls} from '@/components/ui';
import {ConfirmSubmit} from '@/components/ui/confirm-submit';
import {leadershipPrinciples} from '@/packs/performance/onehr/framework-model';
import type {Policy} from '@/packs/performance/onehr/model';
import {isSuperSession} from '@/packs/performance/onehr/role-admin-service';
import {frameworkSubmittedCount} from '@/packs/performance/onehr/service';
import {onehrCycleAction} from '../onehr-actions';

export async function FrameworkAdmin({cycleId,cycleName,revision,policy,closed,returnTo}:{cycleId:string;cycleName:string;revision:number;policy:Policy;closed:boolean;returnTo?:string}){
 const ctx=await getSession();
 // The super admin's page, as OneHR.
 if(!isSuperSession(ctx))return null;
 const [t,submitted]=await Promise.all([getTranslations('onehr.frameworkAdmin'),closed?0:frameworkSubmittedCount(ctx,cycleId)]),writable=!closed,principles=leadershipPrinciples(policy).filter(p=>!p.archived);
 const fields=(edit:string,principleId?:string,statementId?:string)=><><input type="hidden" name="cycleId" value={cycleId}/><input type="hidden" name="revision" value={revision}/>{returnTo&&<input type="hidden" name="returnTo" value={returnTo}/>}<input type="hidden" name="action" value="framework"/><input type="hidden" name="edit" value={edit}/>{principleId&&<input type="hidden" name="principleId" value={principleId}/>} {statementId&&<input type="hidden" name="statementId" value={statementId}/>}</>;
 const warning=submitted>0&&<p className="text-sm text-muted-foreground"><strong>{t('submitted',{count:submitted})}</strong> {t('submittedHelp')}</p>;
 const row='flex flex-wrap items-center justify-end gap-2';
 return <Card className="space-y-3 p-5"><h2 className="font-semibold">{t('title')}</h2><p className="text-sm text-muted-foreground">{t('help')}</p>{closed&&<p className="text-sm text-muted-foreground">{t('closed')}</p>}
  <details><summary className="cursor-pointer font-medium">{t('edit')}</summary><div className="mt-4 space-y-4">
   {warning}
   {principles.map(principle=><details key={principle.id} className="rounded-lg border border-border p-3"><summary className="cursor-pointer font-medium">{principle.name}</summary><div className="mt-3 space-y-4">
    <div className={row}>
     <form action={onehrCycleAction} className="contents">{fields('edit_principle',principle.id)}<fieldset disabled={!writable} className="basis-full space-y-3"><Field label={t('name')}><input required name="name" maxLength={200} defaultValue={principle.name} className={inputCls}/></Field><Field label={t('description')}><textarea name="description" maxLength={2000} defaultValue={principle.description} className={inputCls}/></Field></fieldset>{writable&&<ConfirmSubmit variant="secondary" className="order-last" description={t('confirmEditPrinciple',{name:principle.name,cycle:cycleName})} confirmLabel={t('save')}>{t('save')}</ConfirmSubmit>}</form>
     {writable&&<form action={onehrCycleAction}>{fields('remove_principle',principle.id)}<ConfirmSubmit variant="outline" title={t('removePrincipleTitle')} description={`${t('confirmRemovePrinciple',{name:principle.name,cycle:cycleName})} ${t('removeHelp')}`} confirmVariant="destructive" confirmLabel={t('removePrinciple')}>{t('removePrinciple')}</ConfirmSubmit></form>}
    </div>
    {policy.framework.map((tier,index)=>{const statements=tier.statements.filter(s=>s.principleId?s.principleId===principle.id:s.principle===principle.name),level=t('tier',{n:index+1,min:tier.gradeMin,max:tier.gradeMax}),named={name:principle.name,tier:level,cycle:cycleName};return <fieldset key={index} className="space-y-3 border-t border-border pt-3"><legend className="text-sm font-medium">{level}</legend>
     {!statements.length&&<p className="text-sm text-muted-foreground">{t('empty')}</p>}
     {statements.map(statement=><div key={statement.id} className={`${row} rounded-md border border-border p-3`}>
      <form action={onehrCycleAction} className="contents">{fields('edit_behaviour',undefined,statement.id)}<div className="basis-full"><Field label={statement.future?t('future'):t('current')}><textarea required name="text" maxLength={2000} defaultValue={statement.text} disabled={!writable} className={inputCls}/></Field></div>{writable&&<ConfirmSubmit size="sm" variant="secondary" className="order-last" description={t('confirmEditBehaviour',named)} confirmLabel={t('save')}>{t('save')}</ConfirmSubmit>}</form>
      {writable&&<form action={onehrCycleAction}>{fields('remove_behaviour',undefined,statement.id)}<ConfirmSubmit size="sm" variant="outline" title={t('removeBehaviourTitle')} description={`${t('confirmRemoveBehaviour',named)} ${t('removeHelp')}`} confirmVariant="destructive" confirmLabel={t('removeBehaviour')}>{t('removeBehaviour')}</ConfirmSubmit></form>}
     </div>)}
     {writable&&<details><summary className="cursor-pointer text-sm font-medium">{t('addBehaviour')}</summary><form action={onehrCycleAction} className="mt-3 space-y-3">{fields('add_behaviour',principle.id)}<input type="hidden" name="tier" value={index}/><Field label={t('behaviour')}><textarea required name="text" maxLength={2000} className={inputCls}/></Field><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="future"/>{t('future')}</label><div className={row}><ConfirmSubmit variant="secondary" description={t('confirmAddBehaviour',named)} confirmLabel={t('addBehaviour')}>{t('addBehaviour')}</ConfirmSubmit></div></form></details>}
    </fieldset>;})}
   </div></details>)}
   {writable&&<details><summary className="cursor-pointer font-medium">{t('addPrinciple')}</summary><form action={onehrCycleAction} className="mt-3 space-y-3">{fields('add_principle')}<Field label={t('name')}><input required name="name" maxLength={200} className={inputCls}/></Field><Field label={t('description')}><textarea name="description" maxLength={2000} className={inputCls}/></Field><div className={row}><ConfirmSubmit variant="secondary" description={t('confirmAddPrinciple',{cycle:cycleName})} confirmLabel={t('addPrinciple')}>{t('addPrinciple')}</ConfirmSubmit></div></form></details>}
  </div></details>
 </Card>;
}
