import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { canManagePayroll, isAdmin, requireModule } from '@/lib/authz';
import { submissionCompanySettings, submissionConfig, submissionConfigChoices, submissionConfigs } from '@/packs/payroll/service';
import { formatDmy } from '@/lib/date-display';
import { Badge, Button, Card, Field, PageHeader, btnPrimary, inputCls, pageWideCls, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { ConfigEditor, ConfigStatusButton, CutoffEditor, NoticeEditor } from './config-client';

/**
 * Board 6e7d2d2f (plan revision 2) — Payroll > Settings > Transaction Submission Settings, for payroll administrators (an HR
 * Admin or a payroll partner; a partner arrives from Payroll > Transaction Submission). Named configurations say who may
 * submit payroll transactions, for which companies, with which Pay Items, and who coordinates them. Below them, per
 * company: who is told about its submissions, and its monthly cut-off day.
 *
 * READS: the configurations of the companies the caller administers payroll for (one statement); then either the
 * configuration being edited (two statements) with what it can offer (one), or that offer and one company's notices and
 * cut-off day (one). A company outside the caller's administration is a count, never a name. Every write re-checks.
 */
const BASE = '/payroll/setup/transaction-submission';

export default async function TransactionSubmissionConfigurationsPage({ searchParams }: { searchParams: Promise<{ config?: string; company?: string }> }) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  if (!canManagePayroll(s)) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('settings.title')} back={{ href: '/payroll/transaction-submission', label: t('title') }} />
        <Card className="p-4 text-sm">{t('settings.noAccess')}</Card>
      </div>
    );
  }
  const back = isAdmin(s) ? { href: '/payroll/setup', label: t('settings.payrollSettings') } : { href: '/payroll/transaction-submission', label: t('title') };
  const sp = await searchParams;
  const { configs, truncated } = await submissionConfigs(s);
  const { companies, payItems } = await submissionConfigChoices(s);
  if (!companies.length) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('settings.title')} back={back} />
        <Card className="p-4 text-sm">{t('settings.noCompanies')}</Card>
      </div>
    );
  }
  const editing = sp.config && sp.config !== 'new' ? await submissionConfig(s, sp.config) : null;
  if (sp.config && sp.config !== 'new' && !editing) notFound();
  const editorOpen = sp.config === 'new' || editing !== null;
  const companyId = companies.find((c) => c.id === sp.company)?.id ?? companies[0].id;
  const notices = editorOpen ? null : await submissionCompanySettings(s, companyId);

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('settings.title')} description={t('settings.description')} back={back} />
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{t('settings.configurations')}</h2>
          {sp.config !== 'new' && <Link className={btnPrimary} href={`${BASE}?config=new`}>{t('settings.create')}</Link>}
        </div>
        {!configs.length ? <p className="text-sm text-muted-foreground">{t('settings.empty')}</p> : (
          <div className={tableWrapCls}>
            <table className="w-full text-sm" data-config-table>
              <thead className={theadCls}>
                <tr>
                  <th className="px-3 py-2">{t('settings.configuration')}</th>
                  <th className="px-3 py-2 text-right">{t('settings.masters')}</th>
                  <th className="px-3 py-2 text-right">{t('settings.submitters')}</th>
                  <th className="px-3 py-2 text-right">{t('settings.companies')}</th>
                  <th className="px-3 py-2 text-right">{t('settings.payItems')}</th>
                  <th className="px-3 py-2">{t('statusLabel')}</th>
                  <th className="px-3 py-2">{t('settings.created')}</th>
                  <th className="px-3 py-2">{t('actionColumn')}</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {configs.map((c) => (
                  <tr key={c.id} data-config-id={c.id} aria-current={editing?.id === c.id ? 'true' : undefined} className={editing?.id === c.id ? 'bg-accent/50' : undefined}>
                    <td className="px-3 py-2"><div className="font-medium">{c.name}</div>
                      {c.description && <div className="text-xs text-muted-foreground">{c.description}</div>}
                      {c.outsideCompanies > 0 && <div className="text-xs text-muted-foreground" data-outside-companies>{t('settings.otherCompanies', { count: c.outsideCompanies })}</div>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.masters}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.submitters}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.companies}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.payItems}</td>
                    <td className="px-3 py-2"><Badge variant={c.active ? 'success' : 'default'}>{t(c.active ? 'settings.active' : 'settings.inactive')}</Badge></td>
                    <td className="px-3 py-2">{c.createdBy ?? '—'}<div className="text-xs text-muted-foreground">{formatDmy(c.createdAt)}</div></td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Link className="text-primary hover:underline" href={`${BASE}?config=${c.id}`}>{t(c.manageable ? 'editSubmission' : 'viewSubmission')}</Link>
                      {c.manageable && <>{' · '}<ConfigStatusButton id={c.id} version={c.version} active={c.active} /></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {truncated && <p className="text-xs text-muted-foreground">{t('settings.truncated')}</p>}
      </Card>

      {editorOpen && (
        <Card className="p-4">
          <ConfigEditor key={editing ? `${editing.id}-${editing.version}` : 'new'} config={editing} companies={companies} payItems={payItems.map(({ id, code, name }) => ({ id, code, name }))} />
        </Card>
      )}

      {notices && (
        <Card className="space-y-4 p-4" data-company-settings>
          <h2 className="text-base font-semibold">{t('settings.companySection')}</h2>
          <form className="flex flex-wrap items-end gap-2" action={BASE}>
            <Field label={t('company')}>
              <select key={companyId} name="company" className={inputCls} defaultValue={companyId}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Button type="submit" variant="outline">{t('filter')}</Button>
          </form>
          <NoticeEditor key={`notice-${companyId}`} companyId={companyId} recipients={notices.recipients} candidates={notices.candidates} />
          <CutoffEditor key={`cutoff-${companyId}`} companyId={companyId} cutoffDay={notices.cutoffDay} />
        </Card>
      )}
    </div>
  );
}
