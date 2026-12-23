import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { scopedSession } from '@/lib/scope';
import { isAdmin } from '@/lib/authz';
import {
  approvalHistoryPage,
  delegationsScoped,
  employmentPickerList,
  myEmploymentIdsAll,
} from '@/core/read';
import {
  APPROVAL_HISTORY_ACTIONS,
  APPROVAL_HISTORY_MODULES,
  formatLeaveDates,
  isApprovalHistoryAction,
  isApprovalHistoryModule,
  shapeApprovalHistoryItems,
} from '@/lib/approval-history';
import { Card, Field, PageHeader, SectionHeader, btnPrimary, inputCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
const MYT = 'Asia/Kuala_Lumpur';

/** Today's date in the tenant-local (MYT) calendar, yyyy-mm-dd. */
const mytToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: MYT }).format(new Date());
const isDate = (v?: string) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
const isUuid = (v?: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v ?? '');
/** yyyy-mm-dd (an MYT calendar day) → the ISO instant of that day's 00:00 MYT. */
const mytStartIso = (d: string) => new Date(`${d}T00:00:00+08:00`).toISOString();
const nextDay = (d: string) =>
  new Date(new Date(`${d}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);

/**
 * Full approval-activity history (feedback 44a89810) — the view-only decision log behind the bell's
 * History tab. For an admin or manager, and (10420) for an employee without either role who decided a leave request as
 * an approver outside the reporting line: they get their own decisions and nothing else. Visibility, name resolution and the
 * "on behalf of" derivation all live in app.approval_history (migration 0288) via listApprovalHistory —
 * this page only assembles filters, searchParams-driven like /approvals and /admin/audit.
 *
 * Hand-over-period pinning: choosing one of the viewer's own past delegation windows auto-fills the date
 * bounds (valid_from 00:00 MYT inclusive → valid_to next-day 00:00 MYT exclusive) and pins the decider
 * filter to the stand-in — so "what did my stand-in decide while I was away" is one click.
 */
export default async function ApprovalHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    period?: string;
    from?: string;
    to?: string;
    module?: string;
    action?: string;
    decider?: string;
    page?: string;
    size?: string;
    after?: string;
    before?: string;
    last?: string;
    count?: string;
  }>;
}) {
  const { s, scopeIds } = await scopedSession();
  const admin = isAdmin(s);
  const manager = (s.roles ?? []).includes('manager');
  const ownOnly = !admin && !manager;
  const sp = await searchParams;
  const t = await getTranslations('approvalHistory');
  const locale = await getLocale();
  // ADR 0181 Phase 4 (7290): keyset paging (no OFFSET), total exact below 1,000 and "1,000+" above.
  const pq = parseKeysetPageQuery(sp);

  // The viewer's own hand-over periods (viewer = DELEGATOR). app.self_delegations self-scopes and
  // resolves both names under the definer boundary; history:true keeps past windows selectable.
  const [myEmps, delegations] = await Promise.all([
    myEmploymentIdsAll(s),
    ownOnly ? Promise.resolve([]) : delegationsScoped(s, { isAdmin: false, history: true, asOf: mytToday() }),
  ]);
  if (ownOnly && !myEmps.length) redirect('/');
  const myEmpIds = new Set(myEmps.map((e) => e.employmentId));
  const periods = delegations.filter((d) => myEmpIds.has(d.delegatorEmploymentId));
  const period = sp.period ? periods.find((p) => p.id === sp.period) : undefined;

  const fromDate = period ? period.validFrom : isDate(sp.from) ? sp.from : undefined;
  const toDate = period ? (period.validTo ?? undefined) : isDate(sp.to) ? sp.to : undefined;
  const decider = ownOnly ? myEmps[0]!.employmentId : period ? period.delegateEmploymentId : isUuid(sp.decider) ? sp.decider : undefined;
  // An employee without either role is here for the leave decisions they took as an approver, and for nothing else.
  const moduleKey = ownOnly ? 'leave' as const : sp.module && isApprovalHistoryModule(sp.module) ? sp.module : undefined;
  const action = sp.action && isApprovalHistoryAction(sp.action) ? sp.action : undefined;

  // fc776376 — the same filters drive the page and its COUNT; since 7290 both come from one keyset read
  // (app.approval_history_page and app.approval_history_count_capped): "26-50 of 312", or "of 1,000+".
  const historyFilters = {
    from: fromDate ? mytStartIso(fromDate) : undefined,
    to: toDate ? mytStartIso(nextDay(toDate)) : undefined,
    module: moduleKey,
    action,
    deciderEmploymentId: decider,
  };
  const [{ rows, ...read }, people] = await Promise.all([
    approvalHistoryPage(s, historyFilters, pq),
    ownOnly ? Promise.resolve([]) : employmentPickerList(s, scopeIds),
  ]);
  if (ownOnly && !rows.length && !Object.values(sp).some(Boolean)) redirect('/');
  const items = shapeApprovalHistoryItems(rows);
  const pgState = keysetPageState(pq, read, rows.map((r) => r.id));
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: MYT });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('title')} description={t(ownOnly ? 'ownDescription' : 'description')} />

      <Card>
        <form className="grid grid-cols-1 items-end gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6">
          {!ownOnly && <Field label={t('period')}>
            <select name="period" defaultValue={sp.period ?? ''} className={inputCls}>
              <option value="">{t('periodPlaceholder')}</option>
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.delegateName} · {p.validFrom} → {p.validTo ?? t('ongoing')}
                </option>
              ))}
            </select>
          </Field>}
          <Field label={t('from')}>
            <input name="from" type="date" defaultValue={fromDate ?? ''} className={inputCls} />
          </Field>
          <Field label={t('to')}>
            <input name="to" type="date" defaultValue={toDate ?? ''} className={inputCls} />
          </Field>
          {!ownOnly && <Field label={t('area')}>
            <select name="module" defaultValue={sp.module ?? ''} className={inputCls}>
              <option value="">{t('allAreas')}</option>
              {APPROVAL_HISTORY_MODULES.map((m) => (
                <option key={m} value={m}>
                  {t(`module.${m}` as 'module.leave')}
                </option>
              ))}
            </select>
          </Field>}
          <Field label={t('action')}>
            <select name="action" defaultValue={sp.action ?? ''} className={inputCls}>
              <option value="">{t('allActions')}</option>
              {APPROVAL_HISTORY_ACTIONS.map((a) => (
                <option key={a} value={a}>
                  {t(`actionLabel.${a}` as 'actionLabel.approved')}
                </option>
              ))}
            </select>
          </Field>
          {!ownOnly && <Field label={t('decider')}>
            <select name="decider" defaultValue={decider ?? ''} className={inputCls}>
              <option value="">{t('allDeciders')}</option>
              {people.map((p) => (
                <option key={p.employmentId} value={p.employmentId}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>}
          <div className="flex items-center gap-2">
            <button className={btnPrimary}>{t('filter')}</button>
            <Link href="/approvals/history" className="text-sm text-muted-foreground hover:text-foreground">
              {t('reset')}
            </Link>
          </div>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <SectionHeader title={t('rows')} count={items.length} />
        <Pager
          basePath="/approvals/history"
          params={{
            period: sp.period,
            from: sp.from,
            to: sp.to,
            module: sp.module,
            action: sp.action,
            decider: sp.decider,
          }}
          state={pgState}
        />
        {items.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t('colDate')}</th>
                <th className="px-4 py-2 font-medium">{t('colRequest')}</th>
                <th className="px-4 py-2 font-medium">{t('colAction')}</th>
                <th className="px-4 py-2 font-medium">{t('colDecider')}</th>
                <th className="px-4 py-2 font-medium">{t('colOnBehalf')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-muted-foreground">
                    {fmt.format(new Date(h.occurredAt))}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{t(`module.${h.moduleKey}` as 'module.leave')}</span>
                    {h.subjectName && <span className="text-muted-foreground"> · {h.subjectName}</span>}
                    {h.leaveDates && <span className="text-muted-foreground">, {formatLeaveDates(h.leaveDates, locale)}</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        h.actionKey === 'rejected' || h.actionKey === 'terminated'
                          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {t(`actionLabel.${h.actionKey}` as 'actionLabel.approved')}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {h.isAuto ? (
                      <span className="text-muted-foreground">{t('systemAutomatic')}</span>
                    ) : (
                      (h.deciderName ?? '—')
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">
                    {/* 60c7dca0 — a decision that recorded how it was taken says so: "(Approve on Behalf)", "HR, for …",
                        "Stand-in for …". Older rows keep the delegate-derived name, unlabelled. */}
                    {!h.isAuto && h.onBehalfOfName
                      ? h.actingMode && h.actingMode !== 'assigned'
                        ? t(`acting.${h.actingMode}`, { name: h.onBehalfOfName })
                        : h.onBehalfOfName
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
