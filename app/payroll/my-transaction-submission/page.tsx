import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listSubmissions, submissionAccess, submissionPeriodChoices } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Button, Card, ErrorBanner, Field, PageHeader, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { NewSubmissionForm } from '../transaction-submission/submission-client';
import { SubmissionTable } from '../transaction-submission/submission-list';

/**
 * Boards 6e7d2d2f and aa66fa72 — Payroll > My Payroll Transaction Submission: the one page of a Master Employee, someone a
 * payroll administrator named in a configuration. They start a submission (configuration, company, payroll month and payroll
 * cycle) and follow their own, drafts and past; never anyone else's, also of the same configuration (plan aa66fa72, D7).
 * It stays available to read after the access ends, while there is a submission of one's own.
 *
 * READS (ADR 0181): the caller's access (one statement), one keyset page with its capped count, and with ?create=1 the
 * payroll cycles of the first company this month (one statement). GUARD: any signed-in session with the Payroll module; the
 * content is the caller's own, and every write re-checks.
 */
const BASE = '/payroll/my-transaction-submission';
/** Refusals the create form comes back with (actions.ts createSubmissionAction). */
const CREATE_ERRORS = ['forbidden', 'invalid', 'module', 'periodClosed', 'cycleRequired', 'cycle', 'configRequired'];

export default async function MyTransactionSubmissionPage({ searchParams }: {
  searchParams: Promise<{ create?: string; status?: string; month?: string; q?: string; error?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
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
  const canSubmit = access.configs.length > 0;
  const pq = parseKeysetPageQuery(sp);
  const status = sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const q = (sp.q ?? '').trim().slice(0, 60);
  const filter = { payPeriod: month, q, statuses: status ? [status] : null, page: pq };
  const params: Record<string, string> = { ...(status ? { status } : {}), ...(month ? { month } : {}), ...(q ? { q } : {}) };
  const creating = canSubmit && sp.create === '1';
  const today = todayInKualaLumpur(), thisMonth = today.slice(0, 7);
  // The form opens on the first configuration and the first of its companies, in the order the lists show them.
  const firstCompany = access.submitCompanies.find((c) => access.configs[0]?.companyIds.includes(c.id))?.id ?? '';
  const choices = creating ? await submissionPeriodChoices(s, { companyId: firstCompany, payPeriod: thisMonth }) : null;
  const { rows, ...read } = await listSubmissions(s, { scope: 'mine', ...filter });

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('myTitle')} description={t('description')}
        actions={canSubmit && !creating ? <Link className={btnPrimary} href={`${BASE}?create=1`}>{t('newSubmission')}</Link> : undefined} />
      {sp.error && <ErrorBanner message={t(`error.${CREATE_ERRORS.includes(sp.error) ? sp.error : 'unexpected'}` as never)} />}
      {creating && <Card className="p-4"><NewSubmissionForm configs={access.configs} companies={access.submitCompanies} companyId={firstCompany} payPeriod={thisMonth} today={today} choices={choices} /></Card>}
      {!canSubmit && <p className="text-sm text-muted-foreground" data-submit-access-ended>{t('noSubmitGrant')}</p>}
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
        <SubmissionTable rows={rows} state={keysetPageState(pq, read, rows.map((r) => r.id))} basePath={BASE} params={params} view="mine" />
      </section>
    </div>
  );
}
