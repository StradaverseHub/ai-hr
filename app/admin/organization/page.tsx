import { companyDisplayGroups } from '@/core/company-display-group';
import Link from 'next/link';
import { companyRegistrationOverview } from '@/core/company-registration-readiness';
import type { CompanyRegistrationStatus } from '@/lib/company-registration-readiness';
import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { formatDmy } from '@/lib/date-display';
import { BulkJobWatch } from '@/components/bulk-job-watch';
import { ActionButton } from '@/components/ui/action-button';
import {
  businessUnitChoices,
  businessUnitListFacts,
  businessUnitWaitingForMe,
  type BusinessUnitErrorCode,
  type BusinessUnitListFact,
} from '@/core/company-business-unit';
import {
  Badge,
  Card,
  ErrorBanner,
  PageHeader,
  SectionHeader,
  btnGhost,
  btnPrimary,
  inputCls,
  pageWideCls,
  tableWrapCls,
  tbodyCls,
  theadCls,
  thCls,
} from '@/components/ui';
import { cn } from '@/lib/utils';
import { Pager } from '@/components/pager';
import { pageState, parsePageQuery, paginateRows } from '@/lib/pagination';
import { CompanyRows, COMPANY_STATUS_FILTERS, selectCompanyRows, type CompanyRow } from './company-rows';
import {
  BusinessUnitCheckbox,
  BusinessUnitSelectAll,
  BusinessUnitSelectionBar,
  BusinessUnitWorkspace,
  ChangeBusinessUnitButton,
  ImportBusinessUnitsButton,
  type BusinessUnitCompany,
} from './business-unit-client';
import { startBusinessUnitRetagAction } from './business-unit-actions';
// 3c2f55d7 rev 2 — the listing's Archive action. Reuses the EXISTING company archive action (the same one
// the company's own maintenance page posts to); no new service, no new permission surface.
import { archiveCompanyAction } from '../actions';

/**
 * Admin → Organization, THE LISTING (item defd4644).
 *
 * ── WHAT CHANGED, AND WHY ─────────────────────────────────────────────────────────────────────────
 * This screen used to open straight into a company form with the create form on the same page and no
 * way to browse — the only admin module that worked that way. It is now browse → pick → maintain like
 * the rest: a table of companies here, `/admin/organization/new` for the create form, and
 * `/admin/organization/[companyId]` for one company's maintenance screen.
 *
 * SERVER COMPONENT, NO CLIENT ISLAND. Search, status filter, sort and paging are a plain GET form and
 * `?q=&status=&sort=&page=&size=`, so selection lives in the ADDRESS and every server-side scope guard
 * still applies to it. The previous design shipped every company's full editable panel to the client
 * inside one client wrapper; that payload is what overflowed the Flight row budget and turned rows
 * 2..N into lazies (see the header of components/organization-list.tsx for that story). Nothing on
 * this page crosses the RSC boundary any more.
 *
 * ── SCOPE IS THE QUERY, NOT THE UI ────────────────────────────────────────────────────────────────
 * `listCompanies(s, { includeArchived: true, adminOnly: true })` applies the database's own
 * `app.is_admin_for` — the same predicate the company table's WITH CHECK uses — so every company
 * listed here is one this person can actually write to. For a GROUP-WIDE hr_admin that resolves to
 * every company in the tenant (the reporter's case, unchanged); for a company-scoped admin it is their
 * company and its subtree. DO NOT widen this query to make the listing look fuller: the filter IS the
 * permission boundary, and /admin/organization/[companyId] refuses anything outside it.
 *
 * The company switcher (getScopeIds) is still deliberately ignored: this is a master-data screen, not
 * an operational one (0f1802bf).
 *
 * ── THE BUSINESS UNIT (board bdaae643) ────────────────────────────────────────────────────────────
 * This page is the one owner screen for each company's Business Unit (the "Group structure and
 * organisation tags" page is removed; its address redirects here with ?unmapped=1). The Parent company
 * column, sort and tree are gone: the parent is stored and read by access, never shown or edited here.
 * The Business Unit facts of every listed company are ONE set-based statement (app.company_business_unit_list
 * via businessUnitListFacts), the choices one more, the waiting-for-my-check banner one more: no
 * per-company loop, and no read takes the exclusive Access lock. Filters ?bu=<id> and ?unmapped=1 narrow
 * the already-scoped rows. The client islands (business-unit-client.tsx) only collect a proposal; the
 * owner admits the doer and the independent checker in SQL.
 *
 * ⚠️ ONE i18n NAMESPACE (`admin.organization`) — test/i18n-coverage.test.ts check C skips any file that
 * opens more than one, which is how a screen of MISSING_MESSAGEs once shipped behind a green suite.
 */

export default async function OrganizationPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    q?: string;
    status?: string;
    sort?: string;
    statutory?: string;
    page?: string;
    size?: string;
    bu?: string;
    unmapped?: string;
    buError?: string;
    done?: string;
  }>;
}) {
  const { s } = await scopedAdmin();
  const sp = await searchParams;
  const { error, q, status, sort } = sp;
  const t = await getTranslations('admin.organization');
  const detailsText = await getTranslations('leave');
  const common = await getTranslations('common');

  // All reads are scoped to the companies this administrator can manage. The per-company panel data (bank profiles, statutory authorities,
  // signatories, profile options, payroll cycles) moved to the maintenance page with the panel it
  // feeds — a browse screen has no business running an N+1 over payroll cycles.
  const [statutory, groups, waiting] = await Promise.all([
    companyRegistrationOverview(s),
    companyDisplayGroups(s),
    businessUnitWaitingForMe(s),
  ]);
  const companies=statutory.map(row=>row.company);
  const companyIds=companies.map(company=>company.id);
  const [facts, choices] = await Promise.all([businessUnitListFacts(s, companyIds), businessUnitChoices(s, companyIds)]);
  const today = todayInKualaLumpur();
  const statBy = new Map(statutory.map((r) => [r.id, r]));

  // Country-pack completeness and explicit entity metadata share the same scoped readiness owner.
  const missingStatutory = statutory.filter(row=>row.counted && row.status==='missing');
  const countedCompanies = statutory.filter(row=>row.counted).length;

  // Business Unit filters. `unmapped` = an active company with no Business Unit today; `bu` = one current unit.
  const unmappedOnly = sp.unmapped === '1';
  const unitFilter = sp.bu && /^[0-9a-f-]{36}$/i.test(sp.bu) ? sp.bu : undefined;
  const unitOptions = [...new Map([...facts.values()].filter(f => f.businessUnitId).map(f => [f.businessUnitId!, f.businessUnitName ?? ''])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const isUnmapped = (id: string, archived: boolean) => !archived && !facts.get(id)?.businessUnitId;
  const unmappedCount = companies.filter(c => isUnmapped(c.id, c.archivedAt != null)).length;

  const groupByCompany = new Map(groups.map(group => {
    const field = t(`displayGrouping.fields.${group.field}`);
    const value = group.label && group.code && group.label !== group.code
      ? `${group.code} – ${group.label}`
      : group.label ?? t('displayGrouping.unavailable');
    return [group.companyId, `${field} · ${value}`] as const;
  }));
  const rows = selectCompanyRows(companies, { q, status, sort })
    .filter(row => (!unmappedOnly || isUnmapped(row.id, row.archived)) && (!unitFilter || facts.get(row.id)?.businessUnitId === unitFilter))
    .map(row=>({...row,displayGroup:groupByCompany.get(row.id),statutoryStatus:(statBy.get(row.id)?.status??'missing') as CompanyRegistrationStatus,activeEmployees:statBy.get(row.id)?.activeEmployees??0,registrationCounted:statBy.get(row.id)?.counted??false}))
    .filter(row=>!['complete','missing','not_required'].includes(sp.statutory??'')||(row.statutoryStatus===sp.statutory&&(sp.statutory!=='missing'||row.registrationCounted)));
  rows.sort((a, b) => {
    if (groups.length) {
      const byGroup = Number(!a.displayGroup) - Number(!b.displayGroup) ||
        (a.displayGroup ?? '').localeCompare(b.displayGroup ?? '');
      if (byGroup) return byGroup;
    }
    return Number(b.activeEmployees > 0) - Number(a.activeEmployees > 0);
  });
  const pq = parsePageQuery(sp);
  const { rows: pageRows } = paginateRows(rows, pq);
  const pgState = pageState(pq, rows.length, pageRows.length);

  const sortHref = (key: string) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    if (sp.size) p.set('size', sp.size);
    if (sp.statutory) p.set('statutory', sp.statutory);
    if (unitFilter) p.set('bu', unitFilter);
    if (unmappedOnly) p.set('unmapped', '1');
    p.set('sort', key);
    return `/admin/organization?${p.toString()}`;
  };

  const pageIds = new Set(pageRows.map(row => row.id));
  const buCompany = (row: CompanyRow): BusinessUnitCompany => {
    const f = facts.get(row.id);
    return { id: row.id, name: row.name, code: row.code, businessUnitId: f?.businessUnitId ?? null, businessUnitName: f?.businessUnitName ?? null };
  };
  const selectable = pageRows.filter(row => !row.archived && !facts.get(row.id)?.waiting);
  const retagRunning = [...facts.values()].some(f => f.retag?.state === 'running');
  const buErrorCode = (['retag', 'retagRunning', 'unavailable'] as BusinessUnitErrorCode[]).find(code => code === sp.buError);
  const startForm = (f: BusinessUnitListFact, label: string) => (
    <form action={startBusinessUnitRetagAction} className="inline">
      <input type="hidden" name="batchId" value={f.retag!.batchId} />
      <ActionButton type="submit" className="text-xs text-primary underline underline-offset-2">{label}</ActionButton>
    </form>
  );
  const businessUnitCell = (row: CompanyRow) => {
    const f = facts.get(row.id);
    if (!f) return <span className="text-muted-foreground">—</span>;
    const progress = f.retag && f.retag.state === 'running' && f.retag.total ? Math.min(100, Math.round(((f.retag.done ?? 0) / f.retag.total) * 100)) : null;
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {f.businessUnitName ? <span>{f.businessUnitName}</span> : <Badge variant="warning">{t('businessUnit.notSet')}</Badge>}
          {!f.businessUnitName && f.suggestion && !f.waiting && (
            <span className="text-xs text-muted-foreground">· {t('businessUnit.suggested', { name: f.suggestion.businessUnitName })}</span>
          )}
          {f.waiting && <Badge variant="accent">{t('businessUnit.waiting')}</Badge>}
        </div>
        {f.waiting && (
          <p className="text-xs text-muted-foreground">
            {t('businessUnit.waitingLine', { unit: f.waiting.businessUnitName ?? '—', date: formatDmy(f.waiting.effectiveOn), name: f.waiting.requestedBy })}{' '}
            <Link href={`/admin/organization/business-unit-changes/${f.waiting.batchId}`} className="text-primary underline underline-offset-2">
              {f.waiting.canCheck ? t('businessUnit.checkLink') : t('businessUnit.openLink')}
            </Link>
          </p>
        )}
        {f.nextBusinessUnitName && f.nextEffectiveOn && (
          <p className="text-xs text-muted-foreground">{t('businessUnit.movesTo', { unit: f.nextBusinessUnitName, date: formatDmy(f.nextEffectiveOn) })}</p>
        )}
        {f.retag?.state === 'running' && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              {f.retag.total ? t('businessUnit.tagging', { done: (f.retag.done ?? 0).toLocaleString('en'), total: f.retag.total.toLocaleString('en') }) : t('businessUnit.taggingQueued')}
            </p>
            {progress !== null && (
              <div className="h-1 w-40 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        )}
        {f.retag?.state === 'owed' && (
          <p className="text-xs text-muted-foreground">{t('businessUnit.taggingOwed')} · {startForm(f, t('businessUnit.startTagging'))}</p>
        )}
        {f.retag?.state === 'failed' && (
          <p className="text-xs text-destructive">{t('businessUnit.taggingFailed')} · {startForm(f, t('businessUnit.startAgain'))}</p>
        )}
      </div>
    );
  };
  const firstWaiting = waiting[0];

  return (
    <BusinessUnitWorkspace
      today={today}
      choices={choices.filter(choice => pageIds.has(choice.companyId))}
    >
    <div className={pageWideCls}>
      <BulkJobWatch running={retagRunning} />
      <PageHeader
        title={t('pageTitle')}
        description={t('pageDescription')}
        actions={
          <>
            <ImportBusinessUnitsButton className={btnGhost} />
            <Link href="/admin/organization/new" data-tour="people-org-add" className={btnPrimary}>
              <span aria-hidden className="text-base leading-none">
                +
              </span>
              {t('addNewCompany')}
            </Link>
          </>
        }
      />
      <ErrorBanner message={error ?? (buErrorCode ? t(`businessUnit.errors.${buErrorCode}`) : undefined)} />
      {sp.done === 'started' && <p role="status" className="rounded-md border border-border bg-card px-4 py-3 text-sm">{t('businessUnit.check.done.started')}</p>}
      {firstWaiting && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
          <div className="space-y-0.5">
            <p className="font-semibold">{t('businessUnit.banner.title', { count: waiting.length })}</p>
            <p className="text-xs text-muted-foreground">
              {waiting.slice(0, 3).map(batch => batch.companies > 1
                ? t('businessUnit.banner.many', { name: batch.requestedBy, count: batch.companies, date: formatDmy(batch.effectiveOn) })
                : t('businessUnit.banner.one', { name: batch.requestedBy, company: batch.companyName, before: batch.beforeName ?? t('businessUnit.notSet'), after: batch.afterName ?? '—', date: formatDmy(batch.effectiveOn) }),
              ).join('  ·  ')}
            </p>
          </div>
          <Link href={`/admin/organization/business-unit-changes/${firstWaiting.batchId}`} className={btnPrimary}>
            {t('businessUnit.banner.review')}
          </Link>
        </div>
      )}
      <Card data-tour="people-org-companies">
        <SectionHeader title={t('companies')} count={rows.length} />
        {missingStatutory.length > 0 && (
          <details className="group mx-4 mt-4 rounded-md border border-border text-sm">
            <summary className="cursor-pointer px-4 py-3">
              {t('registration.topAlert', { missing: missingStatutory.length, total: countedCompanies })}{' '}
              <span className="text-primary underline group-open:hidden">{detailsText('viewDetails')}</span>
              <span className="hidden text-primary underline group-open:inline">{common('close')}</span>
            </summary>
            <div className="space-y-2 border-t border-border px-4 py-3">
              <p className="text-xs text-muted-foreground">{t('registration.levyHint')}</p>
              <ul className="list-inside list-disc">
                {missingStatutory.map(({ company }) => (
                  <li key={company.id}>
                    <Link href={`/admin/organization/${company.id}/statutory`} className="text-primary underline underline-offset-2">
                      {company.name}
                    </Link>
                  </li>
                ))}
              </ul>
              <Link href="/admin/organization?statutory=missing" className="inline-flex min-h-11 items-center text-primary underline underline-offset-2">
                {t('registration.showInTable')}
              </Link>
            </div>
          </details>
        )}
        <form method="get" className="flex flex-wrap items-end gap-3 px-4 py-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('searchLabel')}
            <input
              name="q"
              type="search"
              defaultValue={q ?? ''}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className={cn(inputCls, 'w-72')}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('colStatus')}
            <select name="status" defaultValue={status ?? ''} className={cn(inputCls, 'w-44')}>
              <option value="">{t('allStatuses')}</option>
              {COMPANY_STATUS_FILTERS.map((v) => (
                <option key={v} value={v}>
                  {v === 'archived' ? t('statusArchived') : t('statusActive')}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('businessUnit.column')}
            <select name="bu" defaultValue={unitFilter ?? ''} className={cn(inputCls, 'w-52')}>
              <option value="">{t('businessUnit.allUnits')}</option>
              {unitOptions.map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">{t('registration.column')}<select name="statutory" defaultValue={sp.statutory??''} className={cn(inputCls,'w-44')}><option value="">{t('registration.all')}</option>{(['complete','missing','not_required'] as const).map(value=><option key={value} value={value}>{t(`registration.${value}`)}</option>)}</select></label>
          {/* Sort and page size ride along so applying a filter does not silently reset them. `page`
              deliberately does NOT: a new filter belongs on page one. */}
          <label className="inline-flex h-9 items-center gap-2 rounded-md border border-input px-3 text-sm">
            <input type="checkbox" name="unmapped" value="1" defaultChecked={unmappedOnly} className="size-4 accent-primary" />
            {t('businessUnit.unmappedOnly')}
            <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{unmappedCount}</span>
          </label>
          {sort && <input type="hidden" name="sort" value={sort} />}
          {sp.size && <input type="hidden" name="size" value={sp.size} />}
          <button type="submit" className={btnPrimary}>
            {t('applyFilter')}
          </button>
        </form>

        <BusinessUnitSelectionBar />
        <Pager basePath="/admin/organization" params={{ q, status, sort, statutory:sp.statutory, bu:unitFilter, unmapped:unmappedOnly ? '1' : undefined }} state={pgState} />
        {/* 3783fd87 — lines rather than filled grey. `tableWrapCls`'s own rounded border is dropped
            because this table sits INSIDE a Card that already draws one; two borders 4px apart is the
            "unnecessary grey" the request names, and the Card's own edge is the boundary. The shared
            constants are reused rather than re-written by hand — overriding them HERE keeps every other
            admin table on the house look, which is the drift components/ui.tsx exists to prevent. */}
        <div className={cn(tableWrapCls, 'rounded-none border-0')}>
          <table className="w-full text-sm">
            <thead className={cn(theadCls, 'border-y border-border bg-transparent')}>
              <tr>
                <th className={cn(thCls, 'w-10')}>
                  <BusinessUnitSelectAll companies={selectable.map(buCompany)} />
                </th>
                <th className={cn(thCls,'hidden sm:table-cell')}>
                  <Link href={sortHref('code')}>{t('colCode')}</Link>
                </th>
                <th className={thCls}>
                  <Link href={sortHref('name')}>{t('legalName')}</Link>
                </th>
                <th className={thCls}>{t('businessUnit.column')}</th>
                <th className={thCls}>
                  <Link href={sortHref('regNo')}>{t('regNo')}</Link>
                </th>
                <th className={thCls}>{t('registration.column')}</th>
                {groups.length > 0 && <th className={thCls}>{t('displayGrouping.column')}</th>}
                <th className={cn(thCls, 'text-right')}>{t('colEmployees')}</th>
                <th className={thCls}>
                  <Link href={sortHref('status')}>{t('colStatus')}</Link>
                </th>
                <th className={thCls}>{t('colActions')}</th>
              </tr>
            </thead>
            <tbody className={tbodyCls}>
              {/* 3c2f55d7 rev 2 — View · Edit · Archive replaces the single Open link. Archive is a
                  write, so the row posts to the SAME server action the company's own page uses; nothing
                  new was added to core for it. */}
              <CompanyRows
                rows={pageRows}
                showDisplayGroup={groups.length > 0}
                labels={{
                  active: t('statusActive'),
                  archived: t('statusArchived'),
                  empty: companies.length === 0 ? t('noCompaniesYet') : t('noMatches'),
                  view: t('actionView'),
                  edit: t('actionEdit'),
                  archive: t('actionArchive'),
                  unarchive: t('actionUnarchive'),
                  registration:{complete:t('registration.complete'),missing:t('registration.missing'),not_required:t('registration.not_required'),completeAction:t('registration.completeAction')},
                }}
                archiveAction={archiveCompanyAction}
                showEmployees
                select={(row) => (row.archived || facts.get(row.id)?.waiting ? null : <BusinessUnitCheckbox company={buCompany(row)} />)}
                businessUnit={businessUnitCell}
                rowActions={(row) => (row.archived || facts.get(row.id)?.waiting ? null : (
                  <>
                    <ChangeBusinessUnitButton company={buCompany(row)} />
                    <span aria-hidden className="text-border">|</span>
                  </>
                ))}
              />
            </tbody>
          </table>
        </div>
      </Card>
    </div>
    </BusinessUnitWorkspace>
  );
}
