import { todayInKualaLumpur } from '@/lib/hr-date';
import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { scopedAdmin } from '@/lib/scope';
import { listCompanies } from '@/core/read';
import { listPolicies, POLICY_TYPES } from '@/core/payroll-policy';
import { Card, ErrorBanner, PageHeader, SectionHeader, btnPrimary, inputCls, pageWideCls } from '@/components/ui';
import { settingsBack } from '@/app/payroll/setup/back';
import { Badge } from '@/components/ui/badge';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { copyPolicyAction, deletePolicyAction, setStatusAction } from './actions';
import { AutoSubmitSelect } from './auto-submit-select';
import { POLICY_LIST_HREF as PAGE, policyEditHref, policyNewHref } from './wizard-props';

/**
 * Payroll Policies — the LIST. 2b4ef17c: the list is the page. Search sits as one compact box in the toolbar
 * beside Create new policy (the Pay Items shape, app/admin/pay-components/page.tsx), with Type, Status and Sort as
 * small filters that apply on change; the matching is unchanged (name, code and description; type; status; sort).
 * Create and Edit open their own pages (new/page.tsx, [id]/edit/page.tsx) instead of unfolding the wizard under
 * the list. Old addresses (?new=1, ?edit=<id>) forward to those pages.
 */
type SortKey = 'name' | 'type' | 'status' | 'updated';

export default async function PayrollPolicyPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; toast?: string; edit?: string; new?: string; q?: string; type?: string; status?: string; sort?: string }>;
}) {
  const { s, scopeIds } = await scopedAdmin();
  const t = await getTranslations('payrollPolicy');
  const { error, edit, new: newParam, q, type, status, sort } = await searchParams;
  // 2b4ef17c — links saved from the old screen open the new Create / Edit pages.
  if (edit) redirect(policyEditHref(edit));
  if (newParam) redirect(policyNewHref());

  const all = await listCompanies(s);
  const companies = all.filter((c) => scopeIds.includes(c.id));
  const policies = await listPolicies(s, scopeIds);

  // Search / filter / sort (the catalog is small — applied in-page over the server-rendered list).
  const sortKey: SortKey = (['name', 'type', 'status', 'updated'] as const).includes(sort as SortKey) ? (sort as SortKey) : 'name';
  const companyName = (id: string) => companies.find((c) => c.id === id)?.name ?? '—';
  let rows = policies.filter((p) => {
    // 61d77e82 — search also matches the Policy Code.
    if (q && !`${p.name} ${p.code ?? ''} ${p.description ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (type && p.policyType !== type) return false;
    if (status && p.status !== status) return false;
    return true;
  });
  rows = [...rows].sort((a, b) => {
    if (sortKey === 'type') return a.policyType.localeCompare(b.policyType);
    if (sortKey === 'status') return a.status.localeCompare(b.status);
    if (sortKey === 'updated') return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    return a.name.localeCompare(b.name);
  });

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('title')} description={t('description')} back={await settingsBack()} />
      {error && <ErrorBanner message={error} />}

      <p className="rounded-[1.25rem] border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">
        {t('previewNotice')}
      </p>

      {/* ADR-0078 (642ecc55) — policy_type / frequency are TEMPLATE DEFAULTS for new assignments; an
          existing employee's Pay Mode and Payment Term live on their own Basic Salary record. One hint
          string, fields untouched (policy-wizard.tsx is deliberately out of scope). */}
      <p className="rounded-[1.25rem] border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        {t('typeDefaultHint')}
      </p>

      {companies.length === 0 ? (
        <Card>
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('emptyScope')}</p>
        </Card>
      ) : (
        <>
          <Card className="overflow-hidden">
            <SectionHeader title={t('catalogTitle')} count={rows.length} />

            {/* 2b4ef17c — one compact toolbar (the Pay Items shape): Create, then a small search box and three small
                filters in one GET form. Enter in the box searches; a filter applies as soon as it changes. */}
            <div className="flex flex-wrap items-center gap-3 px-4 pb-3">
              <Link href={policyNewHref()} className={btnPrimary}>
                {t('createNewPolicy')}
              </Link>
              <form action={PAGE} method="get" role="search" className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  name="q"
                  defaultValue={q ?? ''}
                  placeholder={t('searchPlaceholder')}
                  aria-label={t('searchLabel')}
                  className={`${inputCls} w-56`}
                />
                <AutoSubmitSelect name="type" defaultValue={type ?? ''} aria-label={t('filterType')} className={`${inputCls} w-auto text-xs`}>
                  <option value="">{t('filterTypeAll')}</option>
                  {POLICY_TYPES.map((ty) => (
                    <option key={ty} value={ty}>{t(`types.${ty}`)}</option>
                  ))}
                </AutoSubmitSelect>
                <AutoSubmitSelect name="status" defaultValue={status ?? ''} aria-label={t('filterStatus')} className={`${inputCls} w-auto text-xs`}>
                  <option value="">{t('filterStatusAll')}</option>
                  <option value="active">{t('status.active')}</option>
                  <option value="inactive">{t('status.inactive')}</option>
                  <option value="draft">{t('status.draft')}</option>
                </AutoSubmitSelect>
                <AutoSubmitSelect name="sort" defaultValue={sortKey} aria-label={t('sortLabel')} className={`${inputCls} w-auto text-xs`}>
                  <option value="name">{t('sortName')}</option>
                  <option value="type">{t('sortType')}</option>
                  <option value="status">{t('sortStatus')}</option>
                  <option value="updated">{t('sortUpdated')}</option>
                </AutoSubmitSelect>
              </form>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t('colName')}</th>
                    <th className="px-4 py-2 font-medium">{t('colCompany')}</th>
                    <th className="px-4 py-2 font-medium">{t('colType')}</th>
                    <th className="px-4 py-2 font-medium">{t('colStatus')}</th>
                    <th className="px-4 py-2 text-center font-medium">{t('colAssigned')}</th>
                    <th className="px-4 py-2 font-medium">{t('colUpdated')}</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-medium">
                        {p.name}
                        {p.code && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{p.code}</span>}
                        {p.description && <span className="ml-2 text-xs text-muted-foreground">{p.description}</span>}
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">{companyName(p.companyId)}</td>
                      <td className="px-4 py-2.5 text-muted-foreground">{t(`types.${p.policyType}`)}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={p.status === 'active' ? 'success' : p.status === 'draft' ? 'warning' : 'default'}>{t(`status.${p.status}`)}</Badge>
                      </td>
                      <td className="px-4 py-2.5 text-center tabular-nums">{p.assignedCount}</td>
                      <td className="px-4 py-2.5 text-muted-foreground tabular-nums">{todayInKualaLumpur(new Date(p.updatedAt))}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-3">
                          <Link href={policyEditHref(p.id)} className="text-xs font-medium text-primary hover:underline">
                            {t('edit')}
                          </Link>
                          {/* 2.1.2 — Copy: duplicate the policy (type + rate + config) under a "(copy)" name. */}
                          <form action={copyPolicyAction}>
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="name" value={`${p.name} ${t('copySuffix')}`} />
                            <ActionButton actionKind="saving" className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">
                              {t('copy')}
                            </ActionButton>
                          </form>
                          <form action={setStatusAction}>
                            <input type="hidden" name="id" value={p.id} />
                            <input type="hidden" name="status" value={p.status === 'active' ? 'inactive' : 'active'} />
                            <ActionButton actionKind="saving" className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">
                              {p.status === 'active' ? t('deactivate') : t('activate')}
                            </ActionButton>
                          </form>
                          <form action={deletePolicyAction}>
                            <input type="hidden" name="id" value={p.id} />
                            <ConfirmSubmit
                              title={t('deleteTitle')}
                              description={t('deleteDescription', { name: p.name })}
                              confirmLabel={t('delete')}
                              size="sm"
                            >
                              {t('delete')}
                            </ConfirmSubmit>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">{t('empty')}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

        </>
      )}
    </div>
  );
}
