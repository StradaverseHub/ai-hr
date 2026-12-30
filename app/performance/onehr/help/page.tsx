import Link from 'next/link';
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
  const [lists, companies] = await Promise.all([
    loadHelpLists(s),
    canReport ? supportTicketCompanyChoices(s, scopeIds) : Promise.resolve([]),
  ]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
      <WorkspaceRail label="Quick answers">
        <div className="space-y-4">
          {lists.length === 0 ? <p className="text-sm text-muted-foreground">No quick answers for you just now.</p> : null}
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
          <p className="text-xs text-muted-foreground">Not here? Ask Group People.</p>
        </div>
      </WorkspaceRail>
      <div className="min-w-0 space-y-4">
        <header>
          <h1 className="text-lg font-semibold">Help</h1>
          <p className="text-sm text-muted-foreground">Find an answer, or tell us what went wrong.</p>
        </header>
        {canReport ? (
          <section className="space-y-4 rounded-md border border-border p-4">
            <div>
              <h2 className="text-sm font-semibold">Report a problem</h2>
              <p className="text-sm text-muted-foreground">
                Something not working, or a figure that looks wrong? Tell Group People and get a reference.
              </p>
            </div>
            <ReportForm action={reportProblemAction} about={HELP_ABOUT.map(({ key, label }) => ({ key, label }))} companies={companies} maxText={HELP_MAX_TEXT} />
            <Link href="/support/tickets" className="text-sm">
              Your reports
            </Link>
          </section>
        ) : null}
      </div>
    </div>
  );
}
