import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Download } from 'lucide-react';

import { scopedSession } from '@/lib/scope';
import { viewerEmployment } from '@/lib/viewer';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { REPLACEMENT_ADD_ON_OFF, REPLACEMENT_NO_LEAVE_TYPE } from '@/lib/replacement-availability';
import { leaveCreditPrefill } from '@/lib/leave-credit-prefill';
import { replacementCreditSettingHref } from '@/lib/replacement-credit-config-access';
import { listLeaveTypes } from '@/core/read';
import { pickReplacementLeaveType } from '@/core/ess-view';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { ownCreditScreenFacts } from '@/core/own-leave-screens';
import { leaveCreditOfferForEmployment, listOwnLeaveCreditHistory, replacementRequestAvailability } from '@/packs/leave/service';
import { ExportDownloadLink } from '@/components/export-download-link';
import { Card, ErrorBanner, PageHeader, btnGhost, pagerPageNumCls, pagerStepCls, pagerStepMutedCls } from '@/components/ui';
import { ReplacementAvailabilityNotice } from '@/components/leave/replacement-availability-notice';
import { ReplacementLeaveRequestDialog } from '@/components/leave/replacement-leave-request-dialog';
import { CreditFilterPanel, CreditRequestTable } from '@/components/leave/leave-credit-history';
import { OwnListFilter } from '@/components/leave/own-list-filter';
import {
  APPROVAL_TABS,
  CREDIT_DAY_TYPES,
  CREDIT_REQUEST_PAGE_SIZES,
  DAY_TYPE_LABEL_KEY,
  applyCreditRequestFilters,
  creditDatesReversed,
  creditRequestParams,
  creditRequestRows,
  creditRequestYears,
  isCreditRequestFiltered,
  parseCreditRequestQuery,
} from '@/lib/leave-credit-history';
import { cancelLeaveCreditRequestAction, leaveCreditClaimReviewAction, leaveCreditDayFactsAction, submitLeaveCreditRequestAction } from './actions';

/**
 * c507f512 · 2af612d5 · LEAVE › MINE › REPLACEMENT CREDIT REQUEST (`/leave/credit`).
 *
 * One screen for everything about being credited for a day worked: the Apply Credit button, one row per date worked of
 * each request with what was asked and what was credited, and one row for every credit HR added or took back. The tabs
 * count and list requests by approval status; an adjustment has no approval status, so it is under All only.
 *
 * It replaces three places: the button on My Leave, Replacement Credit Status (this address, r389 bc3e203d) and
 * Replacement Credit Details (/leave/credit-details, which now redirects here).
 *
 * ── WHOSE ROWS ───────────────────────────────────────────────────────────────────────────────────────────
 * Both reads resolve the signed-in PERSON's employments themselves; nothing on the address can name another employee.
 * The name and code under the title are the page's own employment, the one the shell resolves.
 * Joining, filtering, counting, sorting and paging are lib/leave-credit-history.ts, shared with the export, so the
 * file always holds what the screen shows.
 *
 * ── WHAT IS NOT SHOWN ────────────────────────────────────────────────────────────────────────────────────
 * How many days of a credit are used or left (the owner's instruction). That is the Replacement Leave balance card on
 * Leave Request, and the rows handed to the browser do not hold it.
 *
 * ── THE BUTTON ───────────────────────────────────────────────────────────────────────────────────────────
 * Everybody with an employee record is asked the same two questions about their own work, an HR administrator included
 * (revision 5, decision D1): does the server say this employee may ask today, and has the company a Replacement Leave type
 * to credit. Where either answer is no, a notice always says why (revision 5: also for a company with no such type, which
 * r219 left unexplained). It is one plain sentence without a settings path, and somebody who can change the setting for this
 * company also gets a link that opens it (2af612d5). Hiding the button is a courtesy: `submitReplacementLeaveRequest` asks
 * every question again. The rows stay readable when the add-on is off; only the button goes.
 *
 * ── NOTHING MOVES WHEN A FILTER IS APPLIED (2af612d5) ───────────────────────────────────────────────────
 * The pages are under the list, Export keeps its place when there is nothing to export, and what is wrong with the two
 * dates is said where the list would be. Apply Credit is the only filled button.
 */
export default async function ReplacementCreditRequestPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { s: session } = await scopedSession();
  const [t, tLeave, tRequest, tPage, locale, sp] = await Promise.all([
    getTranslations('leaveCreditHistory'), getTranslations('leave'), getTranslations('replacementRequest'), getTranslations('pagination'), getLocale(), searchParams,
  ]);
  const today = todayInKualaLumpur();
  const error = typeof sp.error === 'string' ? sp.error : undefined;
  /** A request was refused because this employee may no longer ask (actions.ts). The notice below says why. */
  const refused = sp.refused === '1';

  const me = await viewerEmployment(session);
  if (!me) {
    const tMe = await getTranslations('me');
    return (
      <div className="mx-auto max-w-2xl">
        <Card className="p-8 text-center">
          <h1 className="text-lg font-semibold">{t('title')}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{tMe('notLinked')}</p>
        </Card>
      </div>
    );
  }

  const addOnOn = isModuleEnabledOrFalse(session, 'toil');
  const [lines, facts, leaveTypes, request] = await Promise.all([
    listOwnLeaveCreditHistory(session),
    ownCreditScreenFacts(session),
    listLeaveTypes(session, { locale, includeArchived: false }),
    addOnOn
      ? replacementRequestAvailability(session, me.employmentId, today).then(async (availability) => ({
          availability,
          offer: availability.allowed ? await leaveCreditOfferForEmployment(session, me.employmentId) : null,
        }))
      : null,
  ]);
  const replacementType = pickReplacementLeaveType(leaveTypes);
  // The service's own reason first, in its own order; the missing leave type is said to somebody who could otherwise ask.
  const notice = !request ? REPLACEMENT_ADD_ON_OFF
    : request.availability.allowed && !replacementType ? REPLACEMENT_NO_LEAVE_TYPE
    : request.availability;
  const settingHref = notice.allowed ? null : await replacementCreditSettingHref(session, { companyId: me.companyId, reason: notice.reason });
  const mayApply = request?.availability.allowed && replacementType != null;

  const q = parseCreditRequestQuery(sp);
  const all = creditRequestRows(lines, facts);
  const datesReversed = creditDatesReversed(q.filters);
  const { rows, counts } = applyCreditRequestFilters(all, q.filters);
  /** Room for the largest number a tab can show, so a filter that takes 14 to 0 does not pull the other tabs along. */
  const countWidth = `max(1.5rem, calc(${String(all.length).length}ch + 0.75rem))`;

  // A page past the end (a filter narrowed the list under a deep link) opens the last page, not an empty one.
  const lastPage = Math.max(0, Math.ceil(rows.length / q.size) - 1);
  const page = Math.min(q.page, lastPage);
  const pageRows = rows.slice(page * q.size, page * q.size + q.size);
  const view = { filters: q.filters, page, size: q.size };
  const href = (over: Parameters<typeof creditRequestParams>[1]) => {
    const qs = creditRequestParams(view, over).toString();
    return qs ? `/leave/credit?${qs}` : '/leave/credit';
  };
  // Every date in each request, so Cancel can name everything it withdraws — not just the rows on this page.
  const requestDates: Record<string, string[]> = {};
  for (const l of lines) (requestDates[l.requestId] ??= []).push(l.workedDate);
  for (const k of Object.keys(requestDates)) requestDates[k].sort();

  const exportQs = creditRequestParams({ filters: q.filters }).toString();
  const exportHref = `/leave/credit/export${exportQs ? `?${exportQs}` : ''}`;
  const chosenSize = q.size !== CREDIT_REQUEST_PAGE_SIZES[0] ? q.size : null;

  const from = rows.length === 0 ? 0 : page * q.size + 1;
  const to = Math.min(rows.length, (page + 1) * q.size);
  const firstNum = Math.max(0, Math.min(page - 2, lastPage - 4));
  const pageNums = Array.from({ length: Math.min(5, lastPage + 1) }, (_, i) => firstNum + i);

  return (
    <div className="w-full min-w-0 space-y-4">
      <PageHeader
        wideActions
        title={t('title')}
        description={
          <>
            {t('description')}
            <span className="mt-1 block" data-testid="lch-employee">
              <span className="font-semibold text-foreground">{me.name}</span>
              {me.employeeCode && <> · {me.employeeCode}</>}
            </span>
          </>
        }
        actions={
          // On a phone Apply Credit comes first and is as wide as the page; beside the title it is the last button.
          <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
            {rows.length > 0 ? (
              <ExportDownloadLink href={exportHref} className={btnGhost} data-testid="lch-export">
                <Download className="size-4" aria-hidden />
                {t('export')}
              </ExportDownloadLink>
            ) : all.length > 0 ? (
              // A filter that matches nothing has nothing to export. The button keeps its place, so nothing beside it moves.
              <button type="button" disabled className={`${btnGhost} opacity-50`} data-testid="lch-export-none">
                <Download className="size-4" aria-hidden />
                {t('export')}
              </button>
            ) : null}
            {mayApply && (
              <ReplacementLeaveRequestDialog
                replacementType={{ id: replacementType.id, name: replacementType.name }}
                submitAction={submitLeaveCreditRequestAction}
                today={today}
                requiresFirstScheduleConsent={request.availability.requiresFirstScheduleConsent}
                // A chat card's Edit opens the dialog on its date and window (lib/leave-credit-prefill.ts). Seeds only:
                // the agreement box is never ticked for the person.
                prefill={leaveCreditPrefill(sp, today)}
                dayFactsAction={leaveCreditDayFactsAction}
                claimReviewAction={leaveCreditClaimReviewAction}
                // The hour ladder applies to every day type; `ordinaryDayAllowed` decides only whether an Ordinary Day
                // can earn a credit in this company (r358 70294f7a).
                tiers={request.offer?.tiers ?? null}
                ordinaryDayAllowed={request.offer?.ordinaryDayAllowed ?? false}
              />
            )}
          </div>
        }
      />

      <ReplacementAvailabilityNotice
        availability={notice}
        audience="self"
        setting={settingHref ? { href: settingHref, company: me.company } : null}
        refused={refused}
      />
      {error && <ErrorBanner message={error} />}

      <Card className="space-y-3 p-4">
        {/* The tab is part of the address, like the filters: choosing one keeps them and starts at the first page. */}
        <nav aria-label={t('col.status')} className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1" data-testid="lch-tabs">
          {APPROVAL_TABS.map((tab) => {
            const on = tab === q.filters.status;
            return (
              <Link
                key={tab}
                href={href({ status: tab, page: 0 })}
                scroll={false}
                // Without this, colour alone would say which tab is open.
                aria-current={on ? 'true' : undefined}
                data-testid={`lch-tab-${tab}`}
                className={`inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors ${
                  on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-muted'
                }`}
              >
                {tab === 'all' ? t('filters.all') : tLeave(`status.${tab}`)}
                <span className="rounded-full bg-muted px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums text-foreground" style={{ minWidth: countWidth }}>{counts[tab]}</span>
              </Link>
            );
          })}
        </nav>
        <CreditFilterPanel active={[q.filters.dayType, q.filters.year, q.filters.from, q.filters.to].filter((v) => v != null).length}>
          <OwnListFilter
            action="/leave/credit"
            fields={[
              {
                kind: 'select',
                name: 'day',
                label: t('col.dayType'),
                value: q.filters.dayType ?? '',
                options: [{ value: '', label: t('filters.all') }, ...CREDIT_DAY_TYPES.map((d) => ({ value: d, label: tRequest(DAY_TYPE_LABEL_KEY[d]) }))],
                narrow: true,
              },
              {
                kind: 'select',
                name: 'year',
                label: t('filters.year'),
                value: q.filters.year ?? '',
                options: [{ value: '', label: t('filters.all') }, ...creditRequestYears(all, today, q.filters.year).map((y) => ({ value: y, label: y }))],
                narrow: true,
              },
              { kind: 'date', name: 'from', label: t('filters.from'), value: q.filters.from },
              { kind: 'date', name: 'to', label: t('filters.to'), value: q.filters.to },
            ]}
            hidden={[
              ...(q.filters.status !== 'all' ? [['status', q.filters.status] as [string, string]] : []),
              ...(chosenSize ? [['size', String(chosenSize)] as [string, string]] : []),
            ]}
            clearHref={chosenSize ? `/leave/credit?size=${chosenSize}` : '/leave/credit'}
            applyLabel={t('filters.apply')}
            clearLabel={t('filters.clear')}
            testId="lch-filter-form"
          />
        </CreditFilterPanel>
      </Card>

      <Card className="overflow-hidden p-0" data-testid="lch-list">
        {datesReversed ? (
          <p role="alert" className="p-6 text-sm text-red-700 dark:text-red-400" data-testid="lch-dates-reversed">
            {t('filters.datesReversed')}
          </p>
        ) : pageRows.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" data-testid="lch-empty">
            {isCreditRequestFiltered(q.filters) ? t('emptyFiltered') : mayApply ? `${t('empty')} ${t('emptyHint', { button: tRequest('trigger') })}` : t('empty')}
          </p>
        ) : (
          <CreditRequestTable
            rows={pageRows}
            employee={{ name: me.name, code: me.employeeCode }}
            requestDates={requestDates}
            cancelAction={cancelLeaveCreditRequestAction}
            back={creditRequestParams(view).toString()}
          />
        )}

        {/* Rows per page, position, and the page steps, under the list — the shared pager's words, with the three sizes the
            reporter asked for (the shared <Pager> offers 25 / 50 / 100 / 200 / All). What is chosen is tinted, not filled:
            Apply Credit is the one filled button of this screen (2af612d5). An employee with no records has no pages. */}
        {all.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3" data-testid="lch-pager">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{tPage('rowsPerPage')}</span>
              <span className="inline-flex overflow-hidden rounded-md border border-border">
                {CREDIT_REQUEST_PAGE_SIZES.map((n) => (
                  <Link
                    key={n}
                    href={href({ size: n, page: 0 })}
                    aria-current={n === q.size ? 'true' : undefined}
                    className={`min-w-9 px-2 py-1 text-center tabular-nums ${n === q.size ? 'bg-primary/10 font-semibold text-foreground' : 'text-foreground hover:bg-muted'}`}
                  >
                    {n}
                  </Link>
                ))}
              </span>
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">
              {from > 0 ? tPage('range', { from, to, total: rows.length }) : tPage('rangeEmpty', { total: rows.length })}
            </span>
            <div className="flex items-center gap-2 text-sm">
              {page > 0 ? <Link href={href({ page: 0 })} className={pagerStepCls}>{tPage('first')}</Link> : <span className={pagerStepMutedCls}>{tPage('first')}</span>}
              {page > 0 ? <Link href={href({ page: page - 1 })} className={pagerStepCls}>{tPage('previous')}</Link> : <span className={pagerStepMutedCls}>{tPage('previous')}</span>}
              {pageNums.map((n) =>
                n === page ? (
                  <span key={n} aria-current="page" className={`${pagerPageNumCls} bg-primary/10 font-semibold`}>{n + 1}</span>
                ) : (
                  <Link key={n} href={href({ page: n })} aria-label={tPage('pageNumber', { n: n + 1 })} className={pagerPageNumCls}>{n + 1}</Link>
                ),
              )}
              {page < lastPage ? <Link href={href({ page: page + 1 })} className={pagerStepCls}>{tPage('next')}</Link> : <span className={pagerStepMutedCls}>{tPage('next')}</span>}
              {page < lastPage ? <Link href={href({ page: lastPage })} className={pagerStepCls}>{tPage('last')}</Link> : <span className={pagerStepMutedCls}>{tPage('last')}</span>}
            </div>
          </div>
        )}
      </Card>
      <p className="text-xs text-muted-foreground" data-testid="lch-footnote">{t('footnote')}</p>
    </div>
  );
}
