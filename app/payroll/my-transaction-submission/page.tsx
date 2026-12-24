import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listSubmissions, submissionAccess, submissionEntry } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Button, Card, Field, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { SubmissionTable } from '../transaction-submission/submission-list';
import { EnterTransactions } from './submission-workspace';

/**
 * Boards 6e7d2d2f and aa66fa72 — Payroll > Management Transaction Submission: the one page of a Master Employee, someone a
 * payroll administrator named in a configuration. Two tabs: Enter Transactions (the configuration, company, payroll month and
 * cycle at the top, its employees and their rows below) and My Submissions, drafts and past; never anyone else's, also of the
 * same configuration (plan aa66fa72, D7). The list stays available to read after the access ends, while there is a submission
 * of one's own.
 *
 * READS (ADR 0181): the caller's access (one statement), then one tab: what the four choices open (submissionEntry, one
 * transaction of two statements, one page of the employees), or one keyset page of submissions with its capped count. GUARD:
 * any signed-in session with the Payroll module; the content is the caller's own, and every write re-checks.
 */
const BASE = '/payroll/my-transaction-submission';

export default async function MyTransactionSubmissionPage({ searchParams }: {
  searchParams: Promise<{ tab?: string; config?: string; company?: string; cycle?: string; status?: string; month?: string; q?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const sp = await searchParams;
  const access = await submissionAccess(s);
  if (!access.myPage) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('myTitle')} />
        <Card className="p-4 text-sm">{t('noAccess')}</Card>
      </div>
    );
  }
  const canSubmit = access.configs.length > 0, listing = !canSubmit || sp.tab === 'submissions';
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const tab = (key: 'enter' | 'submissions', href: string, label: string) => {
    const active = (key === 'submissions') === listing;
    return <Link href={href} aria-current={active ? 'page' : undefined} data-submission-tab={key}
      className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${active ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{label}</Link>;
  };
  /** What was chosen before (?config=, ?company=, ?month=, ?cycle=), else the only configuration and the only company there is. */
  const entering = async () => {
    const today = todayInKualaLumpur();
    const config = access.configs.find((c) => c.id === sp.config) ?? (access.configs.length === 1 ? access.configs[0] : null), companies = config?.companyIds ?? [];
    const choice = { configId: config?.id ?? '', companyId: companies.find((id) => id === sp.company) ?? (companies.length === 1 ? companies[0] : ''), payPeriod: month ?? today.slice(0, 7), cycle: sp.cycle ?? '' };
    const entry = choice.configId && choice.companyId ? await submissionEntry(s, choice) : null;
    return <EnterTransactions configs={access.configs} companies={access.submitCompanies} today={today} choice={choice} entry={entry} />;
  };

  const submissions = async () => {
    const pq = parseKeysetPageQuery(sp);
    const status = sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
    const q = (sp.q ?? '').trim().slice(0, 60);
    const { rows, ...read } = await listSubmissions(s, { scope: 'mine', payPeriod: month, q, statuses: status ? [status] : null, page: pq });
    const params: Record<string, string> = { tab: 'submissions', ...(status ? { status } : {}), ...(month ? { month } : {}), ...(q ? { q } : {}) };
    return (
      <section className="space-y-3" aria-label={t('mySubmissions')}>
        {!canSubmit && <p className="text-sm text-muted-foreground" data-submit-access-ended>{t('noSubmitGrant')}</p>}
        <form className="flex flex-wrap items-end gap-2" action={BASE}>
          <input type="hidden" name="tab" value="submissions" />
          <Field label={t('statusLabel')}>
            <select name="status" className={inputCls} defaultValue={status ?? ''}>
              <option value="">{t('allStatuses')}</option>
              {SUBMISSION_STATUSES.map((st) => <option key={st} value={st}>{t(`status.${st}` as never)}</option>)}
            </select>
          </Field>
          <Field label={t('payMonth')}><input type="month" name="month" className={inputCls} defaultValue={month ?? ''} /></Field>
          <Field label={t('reference')}><input name="q" className={inputCls} defaultValue={q} maxLength={60} /></Field>
          <Button type="submit" variant="outline">{t('filter')}</Button>
        </form>
        <SubmissionTable rows={rows} state={keysetPageState(pq, read, rows.map((r) => r.id))} basePath={BASE} params={params} view="mine" />
      </section>
    );
  };

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('myTitle')} description={<span className="block max-w-2xl">{t('description')}</span>} />
      <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label={t('myTitle')}>
        {canSubmit && tab('enter', BASE, t('enterTransactions'))}
        {tab('submissions', `${BASE}?tab=submissions`, t('mySubmissions'))}
      </nav>
      {listing ? await submissions() : await entering()}
    </div>
  );
}
