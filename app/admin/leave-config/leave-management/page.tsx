import Link from 'next/link';
import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { CollapsibleEmployeePanel, EmployeeScopePanel } from '@/components/collapsible-employee-panel';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { LeaveManagementHeader } from '@/components/leave/leave-management-header';
import { workforcePickerInput } from '@/lib/leave-inquiry-picker';
import { parseInquiryQuery, InquiryQueryError } from '@/lib/leave-inquiry-query';
import {
  LEAVE_MANAGEMENT_HREF,
  LEAVE_MANAGEMENT_PICKER_KEYS,
  LEAVE_MANAGEMENT_TABS,
  leaveManagementHref,
  parseLeaveManagementTab,
  type LeaveManagementTab,
} from '@/lib/leave-management';
import { leaveInquirySnapshot, readLeaveInquiryPickerTx, type LeaveInquiryPickerPage } from '@/packs/leave/service';

const PANEL_COOKIE = 'leave-management-panel';

/**
 * 73772a36 — LEAVE MANAGEMENT (Leave › Settings › Leave Management), the employee workspace.
 *
 * WHAT IT IS: the shared employee panel on the left (the same one Employee Balances uses, so search
 * behaves exactly as everywhere else), with this screen alone switching on Position, Job Grade and Sort;
 * a fixed employee header; four tabs. ONLY those. The eight existing Settings entries keep their own
 * pages and none of them appears here (rev 2 of the plan, at the reporter's request).
 *
 * WHO: `scopedAdmin`, the guard of Employee Leave Inquiry, and the selection goes through the same
 * inquiry snapshot, which refuses an `emp` outside the administrator's companies. No new scope and no
 * All / My Staff / Team choice. Its Function Access row is `leaveManagement`.
 *
 * WHAT THE TABS HOLD TODAY: nothing of their own. The four leave functions are later items; until then
 * each tab says what it will hold and links to the existing screen for the same person. This item
 * computes no leave figure.
 *
 * SWITCHING EMPLOYEE: the header and the tab body sit inside boundaries keyed by the employee, so a new
 * person is a new boundary: the old header is replaced by the loading line rather than shown beside the
 * new person's tab. The tab rides along in the panel's preserved params, so the open tab stays open.
 */
export default async function LeaveManagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { s: session, scopeIds } = await scopedAdmin();
  const t = await getTranslations('leaveManagement');
  const locale = await getLocale();
  const sp = await searchParams;
  const tab = parseLeaveManagementTab(sp.tab);
  const { title, description } = await leaveConfigPageHeader('leaveManagement');
  const back = <LeaveConfigMap current="leaveManagement" />;

  let query: ReturnType<typeof parseInquiryQuery>;
  let picker: LeaveInquiryPickerPage;
  let selectedId: string | null;
  try {
    // Only `emp` is read from the inquiry contract; every other inquiry param is not this screen's.
    query = parseInquiryQuery({ emp: sp.emp }, 'balances');
    const frame = await leaveInquirySnapshot(
      session,
      scopeIds,
      query,
      async (tx, scope) => ({
        picker: await readLeaveInquiryPickerTx(tx, session, scope.companyIds, workforcePickerInput(sp, scope.selected?.employmentId), locale),
        selectedId: scope.selected?.employmentId ?? null,
      }),
      { selectionOnly: true },
    );
    picker = frame.picker;
    selectedId = frame.selectedId;
  } catch (error) {
    if (!(error instanceof InquiryQueryError)) throw error;
    return (
      <div className={pageWideCls}>
        {back}
        <PageHeader title={title} description={description} />
        <Card className="space-y-3 p-6">
          <p role="alert">{t('invalidQuery')}</p>
          <Link href={LEAVE_MANAGEMENT_HREF} className="text-sm text-primary underline underline-offset-4">{t('resetWorkspace')}</Link>
        </Card>
      </div>
    );
  }

  const panelCookies = await cookies();
  const panelDefaultOpen = panelCookies.get(PANEL_COOKIE)?.value !== '0';
  // The tab and the picker context ride along when another employee is chosen; nothing else does.
  const preserve: Record<string, string> = {};
  for (const key of LEAVE_MANAGEMENT_PICKER_KEYS) { const value = sp[key]; if (typeof value === 'string' && value) preserve[key] = value; }
  if (tab !== 'entitlement') preserve.tab = tab;
  const tabLabel: Record<LeaveManagementTab, string> = {
    entitlement: t('tabEntitlement'),
    taken: t('tabTaken'),
    history: t('tabHistory'),
    adjustments: t('tabAdjustments'),
  };

  return (
    <div className={pageWideCls}>
      {back}
      <PageHeader title={title} description={description} />
      <CollapsibleEmployeePanel
        defaultOpen={panelDefaultOpen}
        cookieKey={PANEL_COOKIE}
        keepPanelMounted
        detailHeader={
          selectedId ? (
            <Suspense key={selectedId} fallback={<p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground">{t('loadingEmployee')}</p>}>
              <LeaveManagementHeader session={session} scopeIds={scopeIds} query={query} today={todayInKualaLumpur()} retryHref={leaveManagementHref(sp, { tab })} />
            </Suspense>
          ) : (
            <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">{t('selectPrompt')}</h2>
          )
        }
        panel={
          <Card className="p-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-8rem)] lg:overflow-y-auto">
            <h2 className="text-sm font-semibold">{t('panelHeading')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">{t('panelHint')}</p>
            <div className="mt-3">
              <EmployeeScopePanel
                remote={{ initial: picker, endpoint: '/api/leave/inquiry/employees' }}
                selectedId={selectedId}
                basePath={LEAVE_MANAGEMENT_HREF}
                selectParam="emp"
                preserve={preserve}
                preservePicker
                showPositionFilter
                showGradeFilter
                showSort
              />
            </div>
          </Card>
        }
      >
        {selectedId ? (
          <div key={selectedId} className="min-w-0 space-y-4">
            <nav aria-label={t('tabsLabel')} className="flex flex-wrap gap-2 border-b border-border pb-2">
              {LEAVE_MANAGEMENT_TABS.map((key) => (
                <Link
                  key={key}
                  href={leaveManagementHref(sp, { tab: key })}
                  aria-current={key === tab ? 'page' : undefined}
                  className={`inline-flex min-h-9 items-center rounded-md px-3 text-sm transition-colors ${
                    key === tab ? 'bg-primary/10 font-semibold text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  {tabLabel[key]}
                </Link>
              ))}
            </nav>
            <section aria-label={tabLabel[tab]} className="min-w-0 lg:max-h-[calc(100dvh-16rem)] lg:overflow-y-auto">
              <LeaveManagementTabBody tab={tab} employmentId={selectedId} t={{
                entitlement: t('entitlementPlaceholder'),
                taken: t('takenPlaceholder'),
                history: t('historyPlaceholder'),
                openBalances: t('openBalances'),
                openRecords: t('openRecords'),
                adjustmentsEmpty: t('adjustmentsEmpty'),
              }} />
            </section>
          </div>
        ) : (
          <Card className="p-8 text-center">
            <p className="text-sm font-medium text-foreground">{t('selectPrompt')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('selectPromptHint')}</p>
          </Card>
        )}
      </CollapsibleEmployeePanel>
    </div>
  );
}

/**
 * The active tab's body, and only that tab's. Each one is the mount point its later item replaces; today
 * none of them reads or computes anything. Adjustment History has no existing one-employee screen to link
 * to, so it shows its empty state only.
 */
function LeaveManagementTabBody({
  tab,
  employmentId,
  t,
}: {
  tab: LeaveManagementTab;
  employmentId: string;
  t: Record<'entitlement' | 'taken' | 'history' | 'openBalances' | 'openRecords' | 'adjustmentsEmpty', string>;
}) {
  const link = (href: string, label: string) => (
    <Link href={href} className="mt-3 inline-flex min-h-9 items-center rounded-md border border-border px-3 text-sm text-primary hover:bg-muted">
      {label}
    </Link>
  );
  if (tab === 'adjustments') {
    return <Card className="p-8 text-center text-sm text-muted-foreground" data-tab-body="adjustments">{t.adjustmentsEmpty}</Card>;
  }
  if (tab === 'entitlement') {
    return (
      <Card className="p-6" data-tab-body="entitlement">
        <p className="text-sm text-muted-foreground">{t.entitlement}</p>
        {link(`/leave/employee-balances?emp=${employmentId}`, t.openBalances)}
      </Card>
    );
  }
  return (
    <Card className="p-6" data-tab-body={tab}>
      <p className="text-sm text-muted-foreground">{tab === 'taken' ? t.taken : t.history}</p>
      {link(`/leave/employee-records?emp=${employmentId}`, t.openRecords)}
    </Card>
  );
}
