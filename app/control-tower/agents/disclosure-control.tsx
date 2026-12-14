import {getTranslations} from 'next-intl/server';
import {ActionButton} from '@/components/ui/action-button';
import {ActionNavigateForm} from '@/components/action-navigate-form';
import {Card,SectionHeader,btnGhost,btnPrimary} from '@/components/ui';
import type {SessionContext} from '@/db/client';
import {readAiStrictDisclosure} from '@/core/ai-sensitivity';
import {setAiStrictDisclosureAction} from './disclosure-actions';

/**
 * AI-native S6b — "Send no names to the AI" (strict disclosure), shown to a group administrator beside the AI Centre
 * controls. One read (app.ai_strict_disclosure()). A failed read shows "could not be confirmed" and offers no switch,
 * like the stop control above it. Off until an administrator turns it on (coordinator ruling 2, 14 December 2026).
 */
export async function AiStrictDisclosureControl({session}:{session:SessionContext}){
 const t=await getTranslations('aiCentre.controls');
 const strict=await readAiStrictDisclosure(session).catch(()=>null);
 return <Card id="ai-strict-disclosure" className="scroll-mt-4 space-y-3 p-5">
  <SectionHeader title={t('strictTitle')}/>
  <p role="status" className="text-sm" data-ai-strict-disclosure={strict===null?'unknown':strict?'on':'off'}>{strict===null?t('unknown'):t(strict?'strictOn':'strictOff')}</p>
  <p className="max-w-4xl text-sm text-muted-foreground">{t('strictHelp')}</p>
  {strict!==null&&<ActionNavigateForm action={setAiStrictDisclosureAction}>
   <input type="hidden" name="strict" value={String(!strict)}/>
   <ActionButton actionKind="saving" type="submit" className={strict?btnGhost:btnPrimary}>{t(strict?'strictTurnOff':'strictTurnOn')}</ActionButton>
  </ActionNavigateForm>}
 </Card>;
}
