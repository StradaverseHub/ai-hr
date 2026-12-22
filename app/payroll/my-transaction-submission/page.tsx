import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { requireModule } from '@/lib/authz';
import { listMasterSubmissions, listSubmissions, submissionAccess, submissionPeriodChoices } from '@/packs/payroll/service';
import { isSubmissionStatus, PAY_PERIOD_RE, SUBMISSION_STATUSES } from '@/lib/payroll-txn-submission-model';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Card, ErrorBanner, Field, PageHeader, buttonVariants, inputCls, pageWideCls, Button } from '@/components/ui';
import { NewSubmissionForm } from '../transaction-submission/submission-client';
import { MasterSubmissionTable, SubmissionTable } from '../transaction-submission/submission-list';

/**
 * Board 6e7d2d2f (plan revision 2) — Payroll > My Payroll Transaction Submission: the one page of a person a payroll
 * administrator named in a configuration.
 *  - A submitter starts a submission (company, payroll month and payroll cycle) and follows their own, drafts and past.
 *  - A Master Person follows, on "Submissions I coordinate", those sent under their configuration: header columns only.
 * It stays available to read after the access ends, while there is a submission of one's own (point 9 of the plan).
 *
 * READS (ADR 0181): the caller's access (one statement), one keyset page with its capped count, and with ?create=1 the
 * payroll cycles of the first company this month (one statement). GUARD: any signed-in session with the Payroll module; the
 * content is the caller's own, and every write re-checks.
 */
const BASE = '/payroll/my-transaction-submission';
/** Refusals the create form comes back with (actions.ts createSubmissionAction). */
const CREATE_ERRORS = ['forbidden', 'invalid', 'module', 'periodClosed', 'cycleRequired', 'cycle'];

export default async function MyTransactionSubmissionPage({ searchParams }: {
  searchParams: Promise<{ view?: string; create?: string; status?: string; month?: string; q?: string; error?: string; page?: string; size?: string; after?: string; before?: string; last?: string; count?: string }>;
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
  const canSubmit = access.submitCompanies.length > 0;
  // Someone who only coordinates opens on what they coordinate; a submitter (also one who coordinates) on their own.
  const coordinate = access.coordinates && (sp.view === 'coordinate' || (sp.view !== 'mine' && !canSubmit));
  const pq = parseKeysetPageQuery(sp);
  const status = sp.status && isSubmissionStatus(sp.status) ? sp.status : null;
  const month = sp.month && PAY_PERIOD_RE.test(sp.month) ? sp.month : null;
  const q = (sp.q ?? '').trim().slice(0, 60);
  const filter = { payPeriod: month, q, statuses: status ? [status] : null, page: pq };
  const params: Record<string, string> = { ...(access.coordinates ? { view: coordinate ? 'coordinate' : 'mine' } : {}), ...(status ? { status } : {}), ...(month ? { month } : {}), ...(q ? { q } : {}) };
  const creating = canSubmit && !coordinate && sp.create === '1';
  const thisMonth = todayInKualaLumpur().slice(0, 7);
  const choices = creating ? await submissionPeriodChoices(s, { companyId: access.submitCompanies[0].id, payPeriod: thisMonth }) : null;
  const tab = (active: boolean) => `border-b-2 px-3 py-2 text-sm ${active ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`;

  let table;
  if (coordinate) {
    const { rows, ...read } = await listMasterSubmissions(s, filter);
    table = <MasterSubmissionTable rows={rows} state={keysetPageState(pq, read, rows.map((r) => r.id))} basePath={BASE} params={params} />;
  } else {
    const { rows, ...read } = await listSubmissions(s, { scope: 'mine', ...filter });
    table = <SubmissionTable rows={rows} state={keysetPageState(pq, read, rows.map((r) => r.id))} basePath={BASE} params={params} view="mine" />;
  }

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('myTitle')} description={canSubmit || !access.coordinates ? t('description') : t('coordinateDescription')}
        actions={canSubmit && !creating ? <Link className={buttonVariants({})} href={`${BASE}?create=1`}>{t('newSubmission')}</Link> : undefined} />
      {sp.error && <ErrorBanner message={t(`error.${CREATE_ERRORS.includes(sp.error) ? sp.error : 'unexpected'}` as never)} />}
      {creating && <Card className="p-4"><NewSubmissionForm companies={access.submitCompanies} payPeriod={thisMonth} choices={choices} /></Card>}
      {!canSubmit && !coordinate && <p className="text-sm text-muted-foreground" data-submit-access-ended>{t('noSubmitGrant')}</p>}
      {access.coordinates && (
        <nav className="flex gap-1 border-b border-border" aria-label={t('myTitle')}>
          <Link className={tab(!coordinate)} aria-current={!coordinate ? 'page' : undefined} href={`${BASE}?view=mine`}>{t('mySubmissions')}</Link>
          <Link className={tab(coordinate)} aria-current={coordinate ? 'page' : undefined} href={`${BASE}?view=coordinate`}>{t('coordinated')}</Link>
        </nav>
      )}
      <section className="space-y-3">
        {!access.coordinates && <h2 className="text-base font-semibold">{t('mySubmissions')}</h2>}
        {coordinate && <p className="text-sm text-muted-foreground">{t('coordinateHelp')}</p>}
        <form className="flex flex-wrap items-end gap-2" action={BASE}>
          {access.coordinates && <input type="hidden" name="view" value={coordinate ? 'coordinate' : 'mine'} />}
          <Field label={t('statusLabel')}>
            <select name="status" className={inputCls} defaultValue={status ?? ''}>
              <option value="">{t('allStatuses')}</option>
              {SUBMISSION_STATUSES.filter((st) => !coordinate || st !== 'draft').map((st) => <option key={st} value={st}>{t(`status.${st}` as never)}</option>)}
            </select>
          </Field>
          <Field label={t('payMonth')}><input type="month" name="month" className={inputCls} defaultValue={month ?? ''} /></Field>
          <Field label={t('reference')}><input name="q" className={inputCls} defaultValue={q} maxLength={60} /></Field>
          <Button type="submit" variant="outline">{t('filter')}</Button>
        </form>
        {table}
      </section>
    </div>
  );
}
