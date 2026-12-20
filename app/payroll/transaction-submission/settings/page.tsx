import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { canManagePayroll, requireModule } from '@/lib/authz';
import { payrollAdminCompanies } from '@/core/read';
import { grantablePayItems, submissionSettings } from '@/packs/payroll/service';
import { Button, Card, Field, PageHeader, inputCls, pageWideCls } from '@/components/ui';
import { CutoffEditor, SettingsEditor } from '../submission-client';

/**
 * Board 6e7d2d2f — Payroll › Transaction Submission › Settings, for payroll administrators: per company, who may submit
 * (a login of a person employed by the company) with exactly which Pay Items, and who reviews. A grant gives no other
 * payroll screen or data. The company's optional monthly cut-off day marks later submissions Late (owner, 19 Dec 2026). Contribution and Pay Formula Builder items are not offered (they need Individual Transaction).
 *
 * READS: the companies the caller administers payroll for (one statement), then for the chosen company its grants with
 * their Pay Items and its reviewers (two bounded statements) and its grantable Pay Items (one statement).
 */
const BASE = '/payroll/transaction-submission/settings';

export default async function TransactionSubmissionSettingsPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const { s } = await scopedSession();
  await requireModule('payroll', s);
  const t = await getTranslations('payroll.transactionSubmission');
  const back = { href: '/payroll/transaction-submission', label: t('title') };
  if (!canManagePayroll(s)) {
    return (
      <div className={pageWideCls}>
        <PageHeader title={t('settings.title')} back={back} />
        <Card className="p-4 text-sm">{t('settings.noAccess')}</Card>
      </div>
    );
  }
  const sp = await searchParams;
  const companies = await payrollAdminCompanies(s);
  const companyId = companies.find((c) => c.id === sp.company)?.id ?? companies[0]?.id ?? null;
  const [settings, items] = companyId
    ? await Promise.all([submissionSettings(s, companyId), grantablePayItems(s, companyId)])
    : [{ grants: [], reviewers: [], truncated: false, cutoffDay: null }, []];

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('settings.title')} description={t('settings.description')} back={back} />
      <form className="flex flex-wrap items-end gap-2" action={BASE}>
        <Field label={t('company')}>
          <select name="company" className={inputCls} defaultValue={companyId ?? ''}>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Button type="submit" variant="outline">{t('filter')}</Button>
      </form>
      {companyId ? (
        <Card className="space-y-4 p-4">
          <CutoffEditor key={companyId} companyId={companyId} cutoffDay={settings.cutoffDay} />
          <SettingsEditor companyId={companyId} payItems={items.map(({ id, code, name }) => ({ id, code, name }))}
            grants={settings.grants.map((g) => ({ appUserId: g.appUserId, name: g.name, employeeCode: g.employeeCode, active: g.active, payItemIds: g.payItems.map((p) => p.id) }))}
            reviewers={settings.reviewers.map((r) => ({ id: r.id, name: r.name, employeeCode: r.employeeCode }))} />
          {settings.truncated && <p className="mt-2 text-xs text-muted-foreground">{t('settings.truncated')}</p>}
        </Card>
      ) : <p className="text-sm text-muted-foreground">{t('settings.noCompanies')}</p>}
    </div>
  );
}
