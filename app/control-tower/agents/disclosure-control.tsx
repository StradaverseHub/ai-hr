import {getTranslations} from 'next-intl/server';
import {ActionButton} from '@/components/ui/action-button';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Card,SectionHeader,btnGhost,btnPrimary} from '@/components/ui';
import type {SessionContext} from '@/db/client';
import {readCompanyStrictDisclosure} from '@/core/ai-sensitivity';
import {setAiStrictDisclosureAction} from './disclosure-actions';

/**
 * AI-native S6b — "Send no names to the AI" (strict disclosure), one row per company, shown to a group administrator
 * beside the AI Centre controls. One read for every company (one statement through
 * app.ai_strict_disclosure_companies). A failed read shows "could not be confirmed" and offers no switch, like the stop
 * control above it. Off until an administrator turns it on for a company (coordinator rulings, 14 December 2026).
 */
export async function AiStrictDisclosureControl({session}:{session:SessionContext}){
 const t=await getTranslations('aiCentre.controls');
 const companies=await readCompanyStrictDisclosure(session).catch(()=>null);
 return <Card id="ai-strict-disclosure" className="scroll-mt-4 space-y-3 p-5">
  <SectionHeader title={t('strictTitle')}/>
  <p className="max-w-4xl text-sm text-muted-foreground">{t('strictHelp')}</p>
  {companies===null?<p role="status" className="text-sm" data-ai-strict-disclosure="unknown">{t('unknown')}</p>
   :companies.length===0?<p role="status" className="text-sm text-muted-foreground" data-ai-strict-disclosure="none">{t('strictNoCompanies')}</p>
   :<ul className="divide-y divide-border">{companies.map(row=><li key={row.companyId} className="flex flex-wrap items-center justify-between gap-3 py-3" data-ai-strict-disclosure-company={row.companyId}>
    <div className="min-w-0 space-y-1">
     <p className="text-sm font-medium">{row.name}</p>
     <p role="status" className="max-w-3xl text-sm text-muted-foreground" data-ai-strict-disclosure={row.strict?'on':'off'}>{t(row.strict?'strictOn':'strictOff')}</p>
    </div>
    <ActionNavigateForm action={setAiStrictDisclosureAction}>
     <input type="hidden" name="companyId" value={row.companyId}/><input type="hidden" name="strict" value={String(!row.strict)}/>
     <ActionButton actionKind="saving" type="submit" className={row.strict?btnGhost:btnPrimary} aria-label={`${t(row.strict?'strictTurnOff':'strictTurnOn')} · ${row.name}`}>{t(row.strict?'strictTurnOff':'strictTurnOn')}</ActionButton>
    </ActionNavigateForm>
   </li>)}</ul>}
 </Card>;
}
