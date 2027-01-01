import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isModuleEnabled } from '@/core/entitlements';
import { supportTicketCompanyChoices } from '@/packs/support-tickets/service';
import { loadHelpLists } from '@/packs/performance/onehr/help-lists';
import { HELP_ABOUT, HELP_MAX_TEXT } from '@/packs/performance/onehr/help-report-model';
import { WorkspaceRail } from '../../workspace/workspace-rail';
import { reportProblemAction } from './actions';
import { ReportForm } from './report-form';

// Help: quick answers on the left, "Report a problem" beside them. Fixed words, never a model.
export default async function HelpPage() {
  const { s, scopeIds } = await scopedSession();
  const canReport = isModuleEnabled(s, 'support_tickets');
  const t = await getTranslations('onehr.help');
  const [lists, companies] = await Promise.all([
    loadHelpLists(s),
    canReport ? supportTicketCompanyChoices(s, scopeIds) : Promise.resolve([]),
  ]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
      <WorkspaceRail label={t('quickAnswers')}>
        <div className="space-y-4">
          {lists.length === 0 ? <p className="text-sm text-muted-foreground">{t('noAnswers')}</p> : null}
          {lists.map((list) => (
            <section key={list.name} className="space-y-2">
              <h2 className="text-sm font-semibold">{list.label}</h2>
              {list.items.map((item) => (
                <details key={item.key} className="fold rounded-md border border-border px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">{item.q}</summary>
                  <p className="mt-2 text-sm text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </section>
          ))}
          <p className="text-xs text-muted-foreground">{t('notHere')}</p>
        </div>
      </WorkspaceRail>
      <div className="min-w-0 space-y-4">
        <header>
          <h1 className="text-lg font-semibold">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('intro')}</p>
        </header>
        {canReport ? (
          <section className="space-y-4 rounded-md border border-border p-4">
            <div>
              <h2 className="text-sm font-semibold">{t('report')}</h2>
              <p className="text-sm text-muted-foreground">{t('reportIntro')}</p>
            </div>
            <ReportForm action={reportProblemAction} about={HELP_ABOUT.map(({ key }) => ({ key, label: t(`aboutOptions.${key}`) }))} companies={companies} maxText={HELP_MAX_TEXT} />
            <Link href="/support/tickets" className="text-sm">
              {t('yourReports')}
            </Link>
          </section>
        ) : null}
      </div>
    </div>
  );
}
