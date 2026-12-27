import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listSubmissions, reviewFilters } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, REVIEW_QUEUE_STATUSES, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { Button, Card, Field, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { SubmissionTable } from './submission-list';

/**
 * Board 6e7d2d2f (plan revision 2) — Payroll > Transaction Submission: HR's review list, for every payroll administrator of
 * the companies (owner, 22 Dec 2026). It opens on what waits for HR (Submitted, Resubmitted, In review, Confirmed, Transfer
 * Failed, Partly transferred with rows left over); any other status on request. Drafts and withdrawn submissions are never listed. Someone who administers no
 * payroll and has a page of their own is taken there, so an address or notice from before still opens their own view.
 *
 * READS (ADR 0181): the filters (one statement) and one keyset page with its capped count. Row security limits every read.
 */
const BASE = '/payroll/transaction-submission';
/** The Payroll cycle filter: submissions for which HR has not chosen one yet. */
const NOT_CHOSEN = 'none';

export default async function TransactionSubmissionPage({ searchParams }: {
  searchParams: Promise<{ company?: string; month?: string; cycle?: string; q?: string; by?: string; status?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const sp = await searchParams;
  const offered = await reviewFilters(s);
  if (!offered.companies.length) {
    if (offered.myPage) redirect('/payroll/my-transaction-submission');
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('title')} />
        <Card className="p-4 text-sm">{t('noReviewAccess')}</Card>
      </div>
    );
  }
  const pq = parseKeysetPageQuery(sp);
  const company = offered.companies.find((c) => c.id === sp.company)?.id ?? null;
  const cyclePending = sp.cycle === NOT_CHOSEN, cycle = cyclePending ? NOT_CHOSEN : offered.cycles.find((c) => c === sp.cycle) ?? null;
  const status = sp.status === 'all' ? 'all' : sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const q = (sp.q ?? '').trim().slice(0, 60), by = (sp.by ?? '').trim().slice(0, 100);
  const statuses = status === 'all' ? null : status ? [status] : [...REVIEW_QUEUE_STATUSES];
  const { rows, ...read } = await listSubmissions(s, { scope: 'review', companyIds: company ? [company] : undefined, payPeriod: month, cycleName: cyclePending ? null : cycle, cyclePending, q, submittedBy: by, statuses, openOnly: !status, page: pq });
  const state = keysetPageState(pq, read, rows.map((r) => r.id));
  const params: Record<string, string> = { ...(company ? { company } : {}), ...(month ? { month } : {}), ...(cycle ? { cycle } : {}), ...(q ? { q } : {}), ...(by ? { by } : {}), ...(status ? { status } : {}) };

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} description={t('reviewDescription')} actions={
        <div className="flex flex-wrap gap-4">
          {offered.myPage && <Link className="text-sm text-primary hover:underline" href="/payroll/my-transaction-submission">{t('myTitle')}</Link>}
          <Link className="text-sm text-primary hover:underline" href="/payroll/setup/transaction-submission">{t('settingsLink')}</Link>
        </div>
      } />
      <form className="flex flex-wrap items-end gap-2" action={BASE} data-review-filters>
        <Field label={t('company')}>
          <select name="company" className={inputCls} defaultValue={company ?? ''}>
            <option value="">{t('allCompanies')}</option>
            {offered.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t('payMonth')}><input type="month" name="month" className={inputCls} defaultValue={month ?? ''} /></Field>
        <Field label={t('payCycle')}>
          <select name="cycle" className={inputCls} defaultValue={cycle ?? ''}>
            <option value="">{t('allCycles')}</option>
            <option value={NOT_CHOSEN}>{t('cycleNotChosen')}</option>
            {offered.cycles.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label={t('reference')}><input name="q" className={inputCls} defaultValue={q} maxLength={60} /></Field>
        <Field label={t('submittedBy')}><input name="by" className={inputCls} defaultValue={by} maxLength={100} /></Field>
        <Field label={t('statusLabel')}>
          <select name="status" className={inputCls} defaultValue={status ?? ''}>
            <option value="">{t('openStatuses')}</option>
            <option value="all">{t('allStatuses')}</option>
            {SUBMISSION_STATUSES.filter((st) => st !== 'draft' && st !== 'withdrawn').map((st) => <option key={st} value={st}>{t(`status.${st}` as never)}</option>)}
          </select>
        </Field>
        <Button type="submit" variant="outline">{t('filter')}</Button>
      </form>
      <SubmissionTable rows={rows} state={state} basePath={BASE} params={params} view="review" />
    </div>
  );
}
