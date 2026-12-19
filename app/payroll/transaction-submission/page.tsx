import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule, canManagePayroll } from '@/lib/authz';
import { listSubmissions, submissionAccess } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Button, Card, ErrorBanner, Field, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { createSubmissionAction } from './actions';
import { SubmissionTable } from './submission-list';

/**
 * Board 6e7d2d2f (stage 1) — Payroll › Transaction Submission: where a login an administrator granted (a "submitter",
 * usually not HR) keys payroll transactions for its companies and Pay Items, and follows them through review. This page:
 * start a submission (company and payroll month), and My submissions (drafts, open and past, one keyset page with a
 * capped count). Review is /payroll/transaction-submission/review; settings /payroll/transaction-submission/settings.
 *
 * READS (ADR 0181): the caller's access (one statement: active-grant companies and reviewer companies) and one keyset
 * page of the caller's own submissions with its bounded count. GUARD: any signed-in session with the Payroll module; the
 * page shows its content only to a submitter, a reviewer or a payroll administrator, and every write re-checks.
 */
const BASE = '/payroll/transaction-submission';

export default async function TransactionSubmissionPage({ searchParams }: {
  searchParams: Promise<{ status?: string; month?: string; q?: string; error?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
}) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const sp = await searchParams;
  const access = await submissionAccess(s);
  const admin = canManagePayroll(s);
  const reviewer = access.reviewCompanyIds.length > 0;
  if (!access.submitCompanies.length && !reviewer && !admin) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('title')} />
        <Card className="p-4 text-sm">{t('noAccess')}</Card>
      </div>
    );
  }
  const pq = parseKeysetPageQuery(sp);
  const status = sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const q = (sp.q ?? '').trim().slice(0, 60);
  const { rows, ...read } = await listSubmissions(s, { scope: 'mine', payPeriod: month, q, statuses: status ? [status] : null, page: pq });
  const state = keysetPageState(pq, read, rows.map((r) => r.id));
  const params: Record<string, string> = { ...(status ? { status } : {}), ...(month ? { month } : {}), ...(q ? { q } : {}) };
  const thisMonth = todayInKualaLumpur().slice(0, 7);

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} description={t('description')} actions={
        <div className="flex flex-wrap gap-2">
          {(reviewer || admin) && <Link className="text-sm text-primary hover:underline" href={`${BASE}/review`}>{t('reviewQueue')}</Link>}
          {admin && <Link className="text-sm text-primary hover:underline" href={`${BASE}/settings`}>{t('settingsLink')}</Link>}
        </div>
      } />
      {sp.error && <ErrorBanner message={t(`error.${['forbidden', 'invalid', 'module'].includes(sp.error) ? sp.error : 'unexpected'}` as never)} />}
      {access.submitCompanies.length > 0 ? (
        <Card className="p-4">
          <ActionNavigateForm action={createSubmissionAction} className="grid gap-3 md:grid-cols-4">
            <Field label={t('company')} required>
              <select name="companyId" className={inputCls} required defaultValue={access.submitCompanies[0]?.id}>
                {access.submitCompanies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t('payMonth')} required>
              <input type="month" name="payPeriod" className={inputCls} required defaultValue={thisMonth} />
            </Field>
            <Field label={t('descriptionLabel')}>
              <input name="description" className={inputCls} maxLength={500} />
            </Field>
            <div className="flex items-end"><Button type="submit">{t('newSubmission')}</Button></div>
          </ActionNavigateForm>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">{t('noSubmitGrant')}</p>
      )}
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t('mySubmissions')}</h2>
        <form className="flex flex-wrap items-end gap-2" action={BASE}>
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
        <SubmissionTable rows={rows} state={state} basePath={BASE} params={params} showSubmitter={false} />
      </section>
    </div>
  );
}
