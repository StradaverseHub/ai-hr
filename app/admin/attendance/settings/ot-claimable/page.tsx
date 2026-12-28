import Link from 'next/link';
import Form from 'next/form';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { CRITERIA_VALUE_CAP } from '@/lib/entitlement-criteria-summary';
import { formatMoney } from '@/lib/money';
import { requireAdmin } from '@/lib/authz';
import { listOvertimeClaimTemplates, overtimeClaimForm, type OvertimeClaimLabels, type OvertimeClaimTemplateRow } from '@/packs/attendance/service';
import { OvertimeClaimApplications } from './applications';
import { overtimeClaimFilterNames } from './filter-fields';
import { OVERTIME_CLAIM_HREF, overtimeClaimHref } from './navigation';
import { TemplateForm } from './template-form';
import { TemplateList, type TemplateListRow } from './template-list';

/**
 * Board b0cdd1da — ATTENDANCE > SETTINGS > OT CLAIMABLE CONDITION: who may claim Overtime Pay, Replacement Leave, both or neither
 * (docs/adr/2026-12-28-ot-claimable-condition.md). One address: the ordered list, one template (`?edit=` or `?new=1`), and the record
 * of what decided each request (`?tab=applications`).
 *
 * NOTHING IS DECIDED HERE: the service returns only the templates of companies this administrator manages, says which of them they may
 * change, and hides a salary range from everybody else.
 */
export default async function OvertimeClaimPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requireAdmin();
  const asked = await searchParams, one = (key: string) => { const value = asked[key]; return typeof value === 'string' && value ? value : undefined; };
  const t = await getTranslations('overtimeClaim');
  if (one('new') || one('edit')) {
    const form = await overtimeClaimForm(s, one('edit') ?? null);
    if (!form) notFound();
    return (
      <div className={pageWideCls}>
        <PageHeader title={form.template ? t('form.editTitle', { name: form.template.name }) : t('form.newTitle')} description={t('subtitle')} back={{ href: OVERTIME_CLAIM_HREF, label: t('title') }} />
        <TemplateForm key={form.template?.versionId ?? 'new'} form={form} filterNames={await overtimeClaimFilterNames()} />
      </div>
    );
  }
  const applications = one('tab') === 'applications';
  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} description={t('subtitle')} back={{ href: '/admin/attendance/settings', label: t('back') }}
        actions={<Link href={overtimeClaimHref({ new: '1' })} className={btnPrimary}>{t('add')}</Link>} />
      <nav aria-label={t('title')} className="flex gap-1 overflow-x-auto border-b border-border">
        {(['templates', 'applications'] as const).map((tab) => {
          const current = (tab === 'applications') === applications;
          return <Link key={tab} href={overtimeClaimHref({ tab: tab === 'applications' ? tab : undefined })} aria-current={current ? 'page' : undefined}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${current ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>{t(`tabs.${tab}`)}</Link>;
        })}
      </nav>
      {applications
        ? <OvertimeClaimApplications session={s} asked={{ kind: one('kind'), company: one('company'), from: one('from'), to: one('to'), q: one('q'), after: one('after') }} />
        : <Templates session={s} asked={{ q: one('q'), company: one('company'), status: one('status'), after: one('after') }} />}
    </div>
  );
}

async function Templates({ session, asked }: { session: Parameters<typeof listOvertimeClaimTemplates>[0]; asked: { q?: string; company?: string; status?: string; after?: string } }) {
  const status = asked.status === 'active' || asked.status === 'inactive' ? asked.status : undefined;
  const after = asked.after && /^\d{1,9}$/.test(asked.after) ? Number(asked.after) : undefined;
  const [t, locale, names, list] = await Promise.all([
    getTranslations('overtimeClaim'), getLocale(), overtimeClaimFilterNames(),
    listOvertimeClaimTemplates(session, { search: asked.q, companyId: asked.company, status, after }),
  ]);
  const filtered = !!(asked.q || asked.company || status), view = { q: asked.q, company: asked.company, status };
  const say = (values: string[], label: string) => t('line', { label, values: values.length > CRITERIA_VALUE_CAP ? t('list.more', { names: values.slice(0, CRITERIA_VALUE_CAP).join(', '), count: values.length - CRITERIA_VALUE_CAP }) : values.join(', ') });
  const called = (key: keyof OvertimeClaimLabels, values: readonly string[], fixed: readonly { value: string; label: string }[] = []) =>
    values.map((value) => (list.labels[key] ?? fixed).find((option) => option.value === value)?.label ?? t('noLongerListed'));
  const rows = list.rows.map((row): TemplateListRow => ({
    id: row.id, versionId: row.versionId, place: row.place, aboveId: row.aboveId, belowId: row.belowId, name: row.name, code: row.code,
    entitlement: row.entitlement, active: row.active, legalNoteOpen: row.legalNoteOpen, writable: row.writable,
    companies: row.allCompanies ? t('allCompanies') : row.companyCount > row.companyNames.length ? t('list.more', { names: row.companyNames.join(', '), count: row.companyCount - row.companyNames.length }) : row.companyNames.join(', '),
    conditions: [
      ...(row.scheduleGroupIds.length > 0 ? [{ key: 'scheduleGroupIds', text: say(called('scheduleGroupIds', row.scheduleGroupIds), t('form.scheduleGroup')) }] : []),
      ...(row.shiftIds.length > 0 ? [{ key: 'shiftIds', text: say(called('shiftIds', row.shiftIds), t('form.shift')) }] : []),
      ...names.flatMap(({ name, label, options }) => { const values = row.criteria[name] ?? []; return values.length > 0 ? [{ key: name, text: say(called(name, values, options), label) }] : []; }),
      ...(row.salary ? [{ key: 'salary', text: salaryText(row.salary) }] : []),
    ],
  }));
  function salaryText(salary: NonNullable<OvertimeClaimTemplateRow['salary']>): string {
    if (salary === 'hidden') return t('list.salarySet');
    const money = (amount: string) => formatMoney(amount, salary.currency, locale);
    return salary.from !== null && salary.to !== null ? t('list.salaryBetween', { from: money(salary.from), to: money(salary.to) })
      : salary.from !== null ? t('list.salaryFrom', { from: money(salary.from) }) : t('list.salaryTo', { to: money(salary.to!) });
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Form action={OVERTIME_CLAIM_HREF} className="flex flex-wrap items-center gap-2" role="search">
          <input name="q" defaultValue={asked.q ?? ''} maxLength={120} placeholder={t('list.search')} aria-label={t('list.search')} className={`${inputCls} w-full sm:w-56`} />
          <select name="company" defaultValue={asked.company ?? ''} aria-label={t('list.companies')} className={`${inputCls} w-full sm:w-52`}>
            <option value="">{t('allCompanies')}</option>{list.companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
          <select name="status" defaultValue={status ?? ''} aria-label={t('list.status')} className={`${inputCls} w-full sm:w-40`}>
            <option value="">{t('list.allStatuses')}</option><option value="active">{t('status.active')}</option><option value="inactive">{t('status.inactive')}</option>
          </select>
          <button type="submit" className={btnGhost}>{t('list.show')}</button>
          {filtered && <Link href={OVERTIME_CLAIM_HREF} className="text-sm text-primary hover:underline">{t('list.clear')}</Link>}
        </Form>
        <p className="text-sm text-muted-foreground">{t('list.firstDecides')}</p>
      </div>
      {rows.length === 0 && <Card className="p-6 text-sm text-muted-foreground">{t(filtered || after !== undefined ? 'list.nothingFound' : 'list.empty')}</Card>}
      {(rows.length > 0 || !filtered) && <TemplateList rows={rows} last={list.next === null && !filtered} />}
      {(after !== undefined || list.next !== null) && (
        <nav aria-label={t('list.pages')} className="flex gap-4 text-sm">
          {after !== undefined && <Link href={overtimeClaimHref(view)} className="text-primary hover:underline">{t('list.firstPage')}</Link>}
          {list.next !== null && <Link href={overtimeClaimHref({ ...view, after: String(list.next) })} className="text-primary hover:underline">{t('list.nextPage')}</Link>}
        </nav>
      )}
      <p className="text-xs text-muted-foreground">{t('list.footer')}</p>
    </>
  );
}
