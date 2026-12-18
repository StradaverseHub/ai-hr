import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listSubmissions, submissionAccess, submissionOfLine } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, REVIEW_QUEUE_STATUSES, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { Button, Card, Field, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { SubmissionTable } from '../submission-list';

/**
 * Board 6e7d2d2f — Payroll › Transaction Submission › Review: the submissions of the companies the caller reviews
 * (payroll_txn_submission_reviewer), open ones first by default (Submitted, Resubmitted, In review, Confirmed, Partly
 * transferred), any status on request. Drafts and withdrawn submissions are never shown to reviewers.
 *
 * ?line=<submission row id> (the reference an Individual Transaction row carries) opens that row's submission.
 * READS: the caller's access (one statement), one keyset page with its bounded count. Row security limits every read.
 */
const BASE = '/payroll/transaction-submission/review';

export default async function TransactionSubmissionReviewPage({ searchParams }: {
  searchParams: Promise<{ line?: string; company?: string; status?: string; month?: string; q?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const sp = await searchParams;
  if (sp.line) {
    const id = await submissionOfLine(s, sp.line);
    if (id) redirect(`/payroll/transaction-submission/${id}`);
  }
  const access = await submissionAccess(s);
  const back = { href: '/payroll/transaction-submission', label: t('title') };
  if (!access.reviewCompanyIds.length) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('reviewTitle')} back={back} />
        <Card className="p-4 text-sm">{t('noReviewAccess')}</Card>
      </div>
    );
  }
  const pq = parseKeysetPageQuery(sp);
  const company = sp.company && access.reviewCompanyIds.includes(sp.company) ? sp.company : null;
  const status = sp.status === 'all' ? 'all' : sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const q = (sp.q ?? '').trim().slice(0, 60);
  const statuses = status === 'all' ? null : status ? [status] : [...REVIEW_QUEUE_STATUSES];
  const { rows, ...read } = await listSubmissions(s, { scope: 'review', companyIds: company ? [company] : undefined, payPeriod: month, q, statuses, page: pq });
  const state = keysetPageState(pq, read, rows.map((r) => r.id));
  const params: Record<string, string> = { ...(company ? { company } : {}), ...(status ? { status } : {}), ...(month ? { month } : {}), ...(q ? { q } : {}) };

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('reviewTitle')} description={t('reviewDescription')} back={back} />
      <form className="flex flex-wrap items-end gap-2" action={BASE}>
        <Field label={t('statusLabel')}>
          <select name="status" className={inputCls} defaultValue={status ?? ''}>
            <option value="">{t('openStatuses')}</option>
            <option value="all">{t('allStatuses')}</option>
            {SUBMISSION_STATUSES.filter((st) => st !== 'draft' && st !== 'withdrawn').map((st) => <option key={st} value={st}>{t(`status.${st}` as never)}</option>)}
          </select>
        </Field>
        <Field label={t('payMonth')}><input type="month" name="month" className={inputCls} defaultValue={month ?? ''} /></Field>
        <Field label={t('reference')}><input name="q" className={inputCls} defaultValue={q} maxLength={60} /></Field>
        {company && <input type="hidden" name="company" value={company} />}
        <Button type="submit" variant="outline">{t('filter')}</Button>
      </form>
      <SubmissionTable rows={rows} state={state} basePath={BASE} params={params} showSubmitter />
    </div>
  );
}
