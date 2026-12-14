import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { getAiConfigView } from '@/core/ai-config';
import { Card, ErrorBanner } from '@/components/ui';
import { aiManagementHref } from '@/app/control-tower/agents/sections';

const linkClass = 'inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline';

/** AI Centre › Provider (Administration › AI forwards there). AI-native S8 (ADR-0023 addendum, 14 December 2026):
 * one AI provider account, held by AI HR, serves every company, so this screen asks for no key. It says the AI is
 * provided by AI HR (or plainly that AI is unavailable) and links to the company's own controls. Permissions are
 * unchanged: requireAdmin here, and the page also requires a group administrator. */
export async function AiProviderScreen({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; toast?: string }>;
}) {
  const source=await requireAdmin(),s={...source,roles:source.roles?.slice(),grants:source.grants?.map(grant=>({...grant}))};
  const t = await getTranslations('admin.ai');
  const query=await searchParams,error=Object.prototype.hasOwnProperty.call(query,'error')?t('commandFailed'):undefined;
  const config = await getAiConfigView(s);

  return (
    <div className="max-w-3xl space-y-6">
      <div><h2 className="text-base font-semibold">{t('title')}</h2><p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p></div>
      <ErrorBanner message={error} />

      {config.operator ? (
        <Card className="p-4 text-sm" data-ai-provider-status="available">
          <p className="font-medium">{t('providedBy')}</p>
          <p className="mt-1 text-muted-foreground">{t('operatorModel', { provider: config.operator.label, model: config.operator.model })}</p>
        </Card>
      ) : (
        <Card role="status" data-ai-provider-status="unavailable" className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          {t('unavailable')}
        </Card>
      )}

      {config.operator && !config.operator.chatAvailable && (
        // Same rule as the chat turn: the chat cannot run, so the screen never implies it can.
        <Card role="status" data-ai-chat-status="off" className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
          {t('chatOff')}
        </Card>
      )}

      {config.legacyKeyStored &&<Card className="p-4 text-sm text-muted-foreground">{t('legacyKey')}</Card>}

      <Card className="p-4 text-sm">
        <h3 className="font-medium">{t('companyControlsTitle')}</h3>
        <p className="mt-1 text-muted-foreground">{t('companyControlsHelp')}</p>
        <ul className="mt-2 flex flex-wrap gap-x-6">
          <li><Link href={aiManagementHref('features')} className={linkClass}>{t('companyControlsFeatures')}</Link></li>
          <li><Link href={aiManagementHref('allowances')} className={linkClass}>{t('companyControlsAllowances')}</Link></li>
        </ul>
      </Card>

      <Card className="p-4 text-xs text-muted-foreground">{t('privacyNote')}</Card>
    </div>
  );
}
