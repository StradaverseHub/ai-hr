import {getTranslations} from 'next-intl/server';
import {getSession} from '@/lib/session';
import {Card,Field,inputCls} from '@/components/ui';
import {ConfirmSubmit} from '@/components/ui/confirm-submit';
import {getPanelRules} from '@/packs/performance/service';
import {panelRulesAction} from '../onehr-actions';

/** The 360 panel size and rater cap: the default for every cycle, and this cycle's own. 0 is the stored "No maximum". */
export async function PanelRulesAdmin({cycleId,closed,returnTo}:{cycleId:string;closed:boolean;returnTo?:string}){
 const [t,ctx]=await Promise.all([getTranslations('onehr.panelRules'),getSession()]),rules=await getPanelRules(ctx,cycleId),own=rules.own.size!==null||rules.own.cap!==null;
 const hidden=(scope:string)=><><input type="hidden" name="cycleId" value={cycleId}/>{returnTo&&<input type="hidden" name="returnTo" value={returnTo}/>}<input type="hidden" name="scope" value={scope}/></>;
 const pick=(name:'size'|'cap',value:number|null)=><Field label={t(name)}><select name={name} defaultValue={String(value??0)} className={inputCls}><option value="0">{t('none')}</option>{Array.from({length:20},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></Field>;
 const form=(scope:'default'|'cycle',value:{size:number|null;cap:number|null},writable:boolean)=><form action={panelRulesAction} className="space-y-3">{hidden(scope)}<fieldset disabled={!writable} className="grid gap-4 sm:grid-cols-2">{pick('size',value.size)}{pick('cap',value.cap)}</fieldset>{writable&&<div className="flex justify-end"><ConfirmSubmit title={t(`${scope}Title`)} description={t(`${scope}Confirm`)} confirmLabel={t('save')}>{t('save')}</ConfirmSubmit></div>}</form>;
 return <Card className="space-y-4 p-5"><h2 className="font-semibold">{t('title')}</h2><p className="text-sm text-muted-foreground">{t('help')}</p>{!rules.canEdit&&<p className="text-sm text-muted-foreground">{t('readonly')}</p>}
  <section className="space-y-3"><h3 className="text-sm font-medium">{t('defaultTitle')}</h3>{form('default',rules.fallback,rules.canEdit)}</section>
  <section className="space-y-3 border-t border-border pt-4"><h3 className="text-sm font-medium">{t('cycleTitle')}</h3><p className="text-sm text-muted-foreground">{closed?t('closed'):own?t('own'):t('follows')}</p>{form('cycle',rules.inForce,rules.canEdit&&!closed)}
   {own&&rules.canEdit&&!closed&&<form action={panelRulesAction} className="flex justify-end">{hidden('follow')}<ConfirmSubmit variant="outline" title={t('follow')} description={t('followConfirm')} confirmLabel={t('follow')}>{t('follow')}</ConfirmSubmit></form>}</section>
 </Card>;
}
