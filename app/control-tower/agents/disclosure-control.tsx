import {getTranslations} from 'next-intl/server';
import {ActionButton} from '@/components/ui/action-button';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {btnGhost,btnPrimary,inputCls} from '@/components/ui';
import {Fold} from '@/components/ai-centre/fold';
import type {SessionContext} from '@/db/client';
import {readCompanyStrictDisclosure} from '@/core/ai-sensitivity';
import {setAiStrictDisclosureAction} from './disclosure-actions';

/**
 * AI-native S6b — "Send no names to the AI" (strict disclosure), a group administrator's choice for each company. The
 * companies that have it on are listed, and any other is chosen in the picker, so a group of 70 stays one short list. One
 * read for every company (one statement through app.ai_strict_disclosure_companies). A failed read shows "could not be
 * confirmed" and offers no switch, like Stop all AI. Off until an administrator turns it on for a company (coordinator
 * rulings, 14 December 2026).
 */
export async function AiStrictDisclosureControl({session,open=false}:{session:SessionContext;open?:boolean}){
 const [t,ts,companies]=await Promise.all([getTranslations('aiCentre.controls'),getTranslations('aiCentre.settings.on'),readCompanyStrictDisclosure(session).catch(()=>null)]);
 const on=companies?.filter(row=>row.strict)??[],off=companies?.filter(row=>!row.strict)??[];
 return <Fold id="ai-strict-disclosure" className="scroll-mt-24" heading={t('strictTitle')} note={companies===null?undefined:ts('strictCount',{count:on.length})} open={open}><div className="space-y-3 p-4">
  <p className="max-w-prose text-xs text-muted-foreground">{ts('strictHelp')}</p>
  {companies===null?<p role="status" className="text-sm" data-ai-strict-disclosure="unknown">{t('unknown')}</p>
   :companies.length===0?<p role="status" className="text-sm text-muted-foreground" data-ai-strict-disclosure="none">{t('strictNoCompanies')}</p>
   :<>
    {on.length>0&&<ul className="divide-y divide-border">{on.map(row=><li key={row.companyId} className="flex flex-wrap items-center justify-between gap-3 py-2" data-ai-strict-disclosure-company={row.companyId}>
     <p className="min-w-0 text-sm font-medium">{row.name} <span role="status" className="font-normal text-muted-foreground" data-ai-strict-disclosure="on">· {ts('on')}</span></p>
     <ActionNavigateForm action={setAiStrictDisclosureAction}>
      <input type="hidden" name="companyId" value={row.companyId}/><input type="hidden" name="strict" value="false"/>
      <ActionButton actionKind="saving" type="submit" className={btnGhost} aria-label={`${t('strictTurnOff')} · ${row.name}`}>{t('strictTurnOff')}</ActionButton>
     </ActionNavigateForm>
    </li>)}</ul>}
    {off.length>0&&<ActionNavigateForm action={setAiStrictDisclosureAction} className="flex flex-wrap items-end gap-3" data-ai-strict-disclosure="add">
     <input type="hidden" name="strict" value="true"/>
     <label className="min-w-0 text-xs">{ts('strictPick')}<select name="companyId" required defaultValue="" className={`${inputCls} mt-1 min-w-56`}><option value="" disabled>{ts('choose')}</option>{off.map(row=><option key={row.companyId} value={row.companyId}>{row.name}</option>)}</select></label>
     <ActionButton actionKind="saving" type="submit" className={btnPrimary}>{t('strictTurnOn')}</ActionButton>
    </ActionNavigateForm>}
   </>}
 </div></Fold>;
}
