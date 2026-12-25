import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { canManagePayroll, isAdmin, requireModule } from '@/lib/authz';
import { submissionCompanySettings, submissionConfig, submissionConfigChoices, submissionConfigs, type SubmissionConfigSummary } from '@/packs/payroll/service';
import type { CriteriaField } from '@/core/org-criteria-form';
import { formatDmy } from '@/lib/date-display';
import { isEveryoneCriteria, summariseOrgCriteria } from '@/lib/entitlement-criteria-summary';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Badge, Button, Card, Field, PageHeader, btnPrimary, inputCls, pageWideCls, tableWrapCls, tbodyCls, theadCls } from '@/components/ui';
import { ConfigEditor, ConfigStatusButton, NoticeEditor } from './config-client';
import { eligibilityFields } from './eligibility-fields';

/**
 * Board aa66fa72 (6e7d2d2f before it) — Payroll > Settings > Transaction Submission Settings, for payroll administrators (an
 * HR Admin or a payroll partner; a partner arrives from Payroll > Transaction Submission). One configuration says who may
 * submit payroll transactions, for which employees, with which Pay Items and until which day of the payroll month. The list
 * shows every configuration with the caller's companies; `?config=new` or `?config=<id>` opens the one form of it, as a full
 * page. Below the list, per company: who is told about its submissions.
 *
 * READS: the list with the names its eligibility fields hold and today's number of matching employees (two statements), and
 * one company's notices (one). The form: the configuration (two statements) and what it can offer (two). A company outside
 * the caller's administration is a count, never a name. Every write re-checks.
 */
const BASE = '/payroll/setup/transaction-submission';
/** Values of the eligibility fields named in the list; the rest are counted. */
const VALUES_NAMED = 6;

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
  const noCompanies = (
    <div className={pageWideCls}>
      <PageHeader title={t('settings.title')} back={back} />
      <Card className="p-4 text-sm">{t('settings.noCompanies')}</Card>
    </div>
  );

  if (sp.config) {
    const config = sp.config === 'new' ? null : await submissionConfig(s, sp.config);
    if (sp.config !== 'new' && !config) notFound();
    const choices = await submissionConfigChoices(s, config?.criteria);
    if (!choices.companies.length) return noCompanies;
    const fields = await eligibilityFields(choices.catalogues);
    const title = !config ? t('settings.create') : t(config.manageable ? 'settings.editTitle' : 'settings.viewTitle', { name: config.name });
    return (
      <div className={pageWideCls}>
        <PageHeader title={title} back={{ href: BASE, label: t('settings.title') }} />
        {config && (config.review || config.switchedOff.length > 0) && <ReviewNotes review={config.review} switchedOff={config.switchedOff.map((p) => p.name)} />}
        <ConfigEditor key={config ? `${config.id}-${config.version}` : 'new'} config={config} companies={choices.companies}
          payItems={choices.payItems.map(({ id, code, name }) => ({ id, code, name }))} fields={fields.main} moreFields={fields.more} />
      </div>
    );
  }

  const { configs, truncated, companies, catalogues } = await submissionConfigs(s, todayInKualaLumpur());
  if (!companies.length) return noCompanies;
  const { all } = await eligibilityFields(catalogues);
  const companyId = companies.find((c) => c.id === sp.company)?.id ?? companies[0].id;
  const notices = await submissionCompanySettings(s, companyId);

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('settings.title')} description={<span className="block max-w-2xl">{t('settings.description')}</span>} back={back} actions={<Link className={btnPrimary} href={`${BASE}?config=new`}>{t('settings.create')}</Link>} />
      <Card className="space-y-3 p-4">
        {!configs.length ? <p className="text-sm text-muted-foreground">{t('settings.empty')}</p> : (
          <div className={tableWrapCls}>
            <table className="w-full text-sm" data-config-table>
              <thead className={theadCls}>
                <tr>
                  <th className="px-3 py-2">{t('settings.configuration')}</th>
                  <th className="px-3 py-2">{t('settings.companies')}</th>
                  <th className="px-3 py-2">{t('settings.masterEmployees')}</th>
                  <th className="px-3 py-2">{t('settings.employeesCovered')}</th>
                  <th className="px-3 py-2 text-right">{t('settings.payItems')}</th>
                  <th className="px-3 py-2">{t('settings.cutoffColumn')}</th>
                  <th className="px-3 py-2">{t('statusLabel')}</th>
                  <th className="px-3 py-2">{t('actionColumn')}</th>
                </tr>
              </thead>
              <tbody className={tbodyCls}>
                {configs.map((c) => (
                  <tr key={c.id} data-config-id={c.id} className="align-top">
                    <td className="px-3 py-2"><div className="font-medium">{c.name}</div>
                      {c.description && <div className="text-xs text-muted-foreground">{c.description}</div>}
                      {c.needsReview && <div className="mt-1"><Badge variant="warning" data-needs-review>{t('settings.needsReview')}</Badge></div>}</td>
                    <td className="px-3 py-2"><Names names={c.companyNames} count={c.companies} />
                      {c.outsideCompanies > 0 && <div className="text-xs text-muted-foreground" data-outside-companies>{t('settings.otherCompanies', { count: c.outsideCompanies })}</div>}</td>
                    <td className="px-3 py-2"><Names names={c.employeeNames} count={c.masterEmployees} /></td>
                    <td className="max-w-xs px-3 py-2" data-eligible={c.eligibleToday}><Covered config={c} fields={all} />
                      <div className="text-xs text-muted-foreground">{t('settings.employeesToday', { count: c.eligibleToday })}</div></td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.payItems}</td>
                    <td className="px-3 py-2"><span className="tabular-nums">{c.cutoffDay ?? t('settings.cutoffNone')}</span>
                      {c.cutoffDay !== null && <div className="text-xs text-muted-foreground">{t(`settings.cutoffShort.${c.afterCutoff}`)}</div>}</td>
                    <td className="px-3 py-2"><Badge variant={c.active ? 'success' : 'default'}>{t(c.active ? 'settings.active' : 'settings.inactive')}</Badge></td>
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

      <Card className="space-y-4 p-4" data-company-settings>
        <h2 className="text-base font-semibold">{t('settings.noticeTitle')}</h2>
        <form className="flex flex-wrap items-end gap-2" action={BASE}>
          <Field label={t('company')}>
            <select key={companyId} name="company" className={inputCls} defaultValue={companyId}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Button type="submit" variant="outline">{t('filter')}</Button>
        </form>
        <NoticeEditor key={companyId} companyId={companyId} recipients={notices.recipients} candidates={notices.candidates} />
      </Card>
    </div>
  );
}

async function Names({ names, count }: { names: string[]; count: number }) {
  const t = await getTranslations('payroll.transactionSubmission');
  if (!count) return <>—</>;
  return <>{names.map((n, i) => <div key={i}>{n}</div>)}{count > names.length && <div className="text-xs text-muted-foreground">{t('settings.namesMore', { count: count - names.length })}</div>}</>;
}

/** "Sales and Marketing, Active, Full time": the values of the fields in use, in the form's own words. */
async function Covered({ config, fields }: { config: SubmissionConfigSummary; fields: CriteriaField[] }) {
  const t = await getTranslations('payroll.transactionSubmission');
  if (isEveryoneCriteria(config.criteria)) return <>{t('settings.everyone', { count: config.companies + config.outsideCompanies })}</>;
  const kind = new Map(fields.map((f) => [f.name, f.kind]));
  // In the order of the shared filters, not the order the database keeps the fields in.
  const at = new Map(fields.map((f, i) => [f.name, i]));
  const axes = summariseOrgCriteria(config.criteria, [{ fields }]).sort((a, b) => (at.get(a.axis) ?? 0) - (at.get(b.axis) ?? 0));
  const named = axes.flatMap((a) => (a.scalar === null ? a.values : [`${a.label} ${kind.get(a.axis) === 'date' ? formatDmy(a.scalar) : a.scalar}`]));
  const left = Math.max(0, named.length - VALUES_NAMED) + axes.reduce((n, a) => n + a.unresolved, 0);
  return <>{named.slice(0, VALUES_NAMED).join(', ')}{left > 0 && ` ${t('settings.namesMore', { count: left })}`}</>;
}

/** What the change to one form per configuration left to look at (migration 10690), until the configuration is saved. */
async function ReviewNotes({ review, switchedOff }: { review: { formerMasters: string[]; splitFrom: string | null; cutoffDays: { company: string; day: number | null }[] } | null; switchedOff: string[] }) {
  const t = await getTranslations('payroll.transactionSubmission');
  return (
    <Card className="space-y-2 border-l-4 border-l-amber-500 p-4 text-sm" data-config-review>
      <h2 className="font-semibold">{t('settings.reviewTitle')}</h2>
      <ul className="list-disc space-y-1 pl-5">
        {review?.splitFrom && <li data-review-split>{t('settings.reviewSplit', { name: review.splitFrom })}</li>}
        {review && review.cutoffDays.length > 0 && <li data-review-cutoff>{t('settings.reviewCutoff', { list: review.cutoffDays.map((d) => `${d.company}: ${d.day ?? t('settings.cutoffNone')}`).join('; ') })}</li>}
        {review && review.formerMasters.length > 0 && <li data-review-masters>{t('settings.reviewMasters', { names: review.formerMasters.join(', ') })}</li>}
        {switchedOff.length > 0 && <li data-review-switched-off>{t('settings.reviewSwitchedOff', { names: switchedOff.join(', ') })}</li>}
      </ul>
      <p className="text-muted-foreground">{t('settings.reviewUntilSaved')}</p>
    </Card>
  );
}
