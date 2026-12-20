import { kualaLumpurLocalInput } from '@/lib/hr-date';
import Link from 'next/link';
import { payrollRunLabel } from '@/core/payslip-cycle-label';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { batchSummary, payrollEmployeeSelectionPage, payrollReprocessResultIdentities, decodeReprocessEmployeeOutcomes, getReprocessJob, listBatches, reprocessEligibility, reprocessHeldSelection, reprocessSelectAll, reprocessStaleSelection, REPROCESS_SELECT_ALL_CEILING } from '@/core/payroll';
import { reprocessRequiredWithSkipPage, listRecomputeDisclosure, listTaxHeldEmployees } from '@/core/payroll-view';
import { STATUTORY_BASE_KEYS, type StatutoryBaseKey, type StatutoryLineKey } from '@/core/payslip-recompute';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { Card, EmployeeCode, EmployeeName, ErrorBanner, PageHeader, SectionHeader, pageWideCls } from '@/components/ui';
// 65e2d5de — the Recalculation History card folds. The open/closed choice is a cookie the SERVER reads,
// so the first paint is already correct (no closed-then-restored flash); see the component's own note.
import { CollapsibleCardSection } from '@/components/collapsible-card-section';
import { formatMoney } from '@/lib/money';
// 9066bd6c — Back returns the Payroll Process list EXACTLY as it was left. The list hands each row link
// its own filter query as `?from=…`; without this the Back here went to a bare `/payroll` and the year,
// months, company, cycle and status selection was thrown away. Whitelisted by shape, never echoed raw.
import {parsePageQuery} from '@/lib/pagination';
import { payrollListReturnTo } from '@/lib/return-to';
import { randomUUID } from 'node:crypto';
import { ReprocessForm, type ReprocessCandidate, type ReprocessRequiredRow, type ReprocessSelectAll, type ReprocessStaleRow, type ReprocessTab } from './reprocess-form';
// b372e923 — one Payroll Result href per result row, joined to this run's payslips by employment. The
// join lives in its own module so the "opens somebody else's result" failure can be checked row by row
// against a real reprocessed run; see the module header for why that is not a four-line inline map.
// The href is spent on the EMPLOYEE NAME (rev.2, below) — the destination did not change, only what
// the operator clicks to reach it.
import { ReprocessOutcomePanel, reprocessStoppedMessageKey } from './outcomes';
import { isNoPayrollResignedPending } from '@/lib/payroll-reprocess-outcome-label';
import { ReprocessJobPanel } from './reprocess-progress';

/**
 * e440991b — REPROCESS SELECTED EMPLOYEES, a screen of its own.
 *
 * WHAT THIS ROUTE IS FOR. Selective reprocessing is not new and is not broken: on production
 * `payroll_reprocess_job` holds 35 completed jobs across 10 runs, the most recent this week, and 25 of
 * them corrected exactly one person. What the reporter rejected was the ROUTE to it — the selection
 * panel sat at the very bottom of the 1,286-line payroll run screen, BELOW the Recalculation History
 * card, and the Payroll Process list offered no way in at all. This page is that route: the run's own
 * identity at the top, the selection, a review of what is about to happen, and — afterwards, on this
 * same screen — an account of what it did.
 *
 * THE ENGINE REMAINS THE AUTHORITY. `reprocessSelectedEmployees` remains the only authority: permission,
 * processed-only, closed-period refusal, cross-company intersection, idempotent enqueue and the
 * queued→running claim all live there and all still run on submit. The gates below are a SECOND
 * surface (`reprocessEligibility` re-reads the same three facts), so the operator is told why the door
 * is shut instead of finding out by pressing the button.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 65e2d5de — the Recalculation History fold, remembered per browser.
 *
 * Note the polarity, which is the opposite of every OTHER panel cookie in this module: the payroll
 * transaction screens read `!== '0'` because their employee panel opens by default. This one is CLOSED by
 * default — that is the whole request — so it opens only on an explicit `'1'`. Getting this backwards
 * would ship a "fold" that is always open, pass every test, and read as nothing having changed.
 */
const HISTORY_OPEN_COOKIE = 'payroll-reprocess-history';

/** 97a9b0ab — statutory line key → its payroll.batch label key. Exhaustive by TYPE (Record over
 *  StatutoryLineKey), so adding a key to STATUTORY_LINE_KEYS without a label fails the build rather
 *  than rendering `lineundefined` at runtime. Moved here with the disclosure it labels. */
/** 017d9c25 — statutory BASE key → its payroll.batch label key. Exhaustive by TYPE over
 *  STATUTORY_BASE_KEYS, for the same reason the line map below is: a new base without a label fails
 *  the build rather than rendering `baseundefined`. */
const STATUTORY_BASE_LABEL: Record<StatutoryBaseKey, string> = {
  epf: 'baseEpf',
  epfAdditional: 'baseEpfAdditional',
  socsoEis: 'baseSocsoEis',
  pcb: 'basePcb',
  hrdf: 'baseHrdf',
};

const STATUTORY_LINE_LABEL: Record<StatutoryLineKey, string> = {
  epfEmployee: 'lineEpfEmployee',
  epfEmployer: 'lineEpfEmployer',
  socsoEmployee: 'lineSocsoEmployee',
  socsoEmployer: 'lineSocsoEmployer',
  socsoSkbbk: 'lineSocsoSkbbk',
  eisEmployee: 'lineEisEmployee',
  eisEmployer: 'lineEisEmployer',
  pcb: 'linePcb',
  cp38: 'lineCp38',
  zakat: 'lineZakat',
  lp: 'lineLp',
  hrdf: 'lineHrdf',
};

export default async function ReprocessPage({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<{ error?: string; job?: string; from?: string;page?:string;size?:string;q?:string;tab?:string;held?:string;selectAll?:string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.batch');
  // The summary strip's column labels are the ones the Payroll Process list already uses for the same
  // six facts, read from the namespace that actually holds them — r134 shipped a screen reading a
  // namespace that never had its keys and every page rendered MISSING_MESSAGE.
  const tl = await getTranslations('payroll.list');
  const locale = await getLocale();
  const { batchId } = await params;
  // Same shape-check as the run screen: `/payroll/<segment>` hands any non-uuid straight to a uuid
  // parameter and Postgres answers with an error, i.e. a 500 where a 404 belongs.
  if (!UUID_RE.test(batchId)) notFound();
  const sp = await searchParams;
  // 9066bd6c — the Payroll Process list's own filter query, whitelisted BY SHAPE (never echoed raw).
  // r253 — resolved ONCE and handed to the form as well as to the header. It used to be resolved inline
  // for the Back link only, so `reprocessSelectedAction` — the ordinary way off this screen — posted
  // nothing, redirected to a bare `/payroll/<id>/reprocess?job=…`, and the selection was gone by the
  // time the operator read the job result. `undefined` when there is nothing to carry, so an unfiltered
  // visit posts no field at all and the address stays exactly as it was.

  const data = await batchSummary(s, batchId);
  if (!data) notFound();
  const { batch, slipCount } = data;

  // The same module gate the run screen puts on the panel: selective reprocessing produces an in-place
  // recompute of one run, which only makes sense where several runs a month are allowed at all. Off ⇒
  // the route does not exist, matching the absence of the button that leads here.
  // 016276b7 — …except to add the employees this run held for income tax review, which the service admits without the
  // module (only those). `?held=1` ("Process held employees" on the run screen) ticks exactly them on arrival.
  const multiCycle = isModuleEnabledOrFalse(s, 'multi_cycle_payroll');
  const taxHeldIds = multiCycle && sp.held !== '1' ? [] :
    (await listTaxHeldEmployees(s, [batchId])).filter((r) => r.outstanding).map((r) => r.employmentId);
  if (!multiCycle && taxHeldIds.length === 0) notFound();
  const focusIds = sp.held === '1' || !multiCycle ? taxHeldIds : undefined;

  const eligibility = await reprocessEligibility(s, { batchId });
  if (!eligibility) notFound();

  // The run's identity, read through the SAME projection the Payroll Process list renders, so the strip
  // you check the run against cannot start disagreeing with the row you clicked. Narrowed to this run's
  // company and period — a company runs at most a handful of times in one month.
  const listed = (await listBatches(s, [batch.companyId], batch.payPeriod)).find((b) => b.id === batchId);
  const currency = listed?.currency ?? null;
  const totals = (batch.totals ?? {}) as Record<string, number>;

  const dateFmt = new Intl.DateTimeFormat(locale, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
  // A date-only column ('YYYY-MM-DD') is parsed as UTC and formatted as UTC — matched ends, so the day
  // printed is the day stored. Parsing it in local time is the classic off-by-one.
  const paymentDate = batch.batchDate ? dateFmt.format(new Date(`${batch.batchDate}T00:00:00Z`)) : '—';

  const summary: { label: string; value: string }[] = [
    { label: t('summaryPeriod'), value: batch.payPeriod },
    {
      label: t('summaryCycle'),
      // Same derivation as the list and the run screen: the run-type label plus the free-text remarks,
      // so wizard cycles stored under the generic 'off_cycle' bucket still read distinctly.
      // b240c0ff — imported payroll history reads "Monthly - By Import", never "Adjustment — Imported payroll history".
      value: batch.historyImportAttemptId
        ? payrollRunLabel(batch, tl(`runType.${batch.runType}`))
        : `${tl(`runType.${batch.runType}`)}${batch.remarks ? ` — ${batch.remarks}` : ''}`,
    },
    { label: tl('colCompany'), value: listed?.company ?? '—' },
    { label: t('summaryPaymentDate'), value: paymentDate },
    { label: tl('colEmployees'), value: String(slipCount) },
    { label: t('totalNet'), value: formatMoney(totals.net, currency) },
  ];

  // 9066bd6c / b372e923 — the list's own filter query, whitelisted by shape ONCE and then used three
  // times: this screen's Back, the hidden field that carries it across the submit, and the Payroll
  // Result link on every result row. `payrollListReturnTo` answers '/payroll' for absent-or-hostile,
  // which is the same as having none — so `listFrom` is undefined there rather than pinning an
  // unfiltered list onto every outgoing URL.
  const listBack = payrollListReturnTo(sp.from);
  const listFrom = listBack === '/payroll' ? undefined : listBack;

  const header = (
    <PageHeader
      back={{ href: listBack, label: t('reprocessBack') }}
      title={t('reprocessTitle')}
      description={`${batch.payPeriod} · ${listed?.company ?? ''}`}
    />
  );

  // ── The three refusals, each with its reason on screen ──────────────────────────────────────────
  // Rendered rather than 404'd: the run exists and the operator can see it on the list, so "not found"
  // would be a lie and a dead end. Each one is re-asserted inside reprocessSelectedEmployees' own
  // transaction on submit, which is where a race with a concurrent close is actually decided.
  const refusal = !eligibility.permitted
    ? t('reprocessAdminOnly')
    : !eligibility.processed
      ? t('reprocessNotProcessed')
      : eligibility.periodClosed
        ? t('reprocessPeriodClosed')
        : null;
  if (refusal) {
    return (
      /* 65e2d5de — both branches carry the module's one width standard, not just the happy path. */
      <div className={pageWideCls}>
        {header}
        <ErrorBanner message={refusal} />
      </div>
    );
  }

  // 49e7e0a2 / 6aee208b — EVERY employment the run itself marked stale, ticked on arrival on every page, not
  // just the ones the first page happens to show. One bounded identity read (no money), from the same stored
  // mark the Payroll Process count prints; the stale people with no payslip here are counted separately so
  // the screen's total reconciles with that count.
  const stale = await reprocessStaleSelection(s, batchId);

  // a1a80747 — Reprocess Required is ONE list (`reprocessRequiredWithSkipPage`): the payslips the run marked out of date
  // ("Changed") and everyone eligible for the month with no payslip on it yet ("New"), each employee once, searched,
  // counted and paged in SQL. Processed / No Change is every other payslip, with its money (`payrollEmployeeSelectionPage`'s
  // unchanged tab). A URL parameter on this same page, so changing tab is a router replace that keeps the form (and its
  // selection) mounted.
  // a1a80747 r3 — THREE TABS. That one list is split in the same statement: Reprocess Required keeps who the run still owes
  // processing and is not skipped for income tax (the number the Payroll Process list prints as "employees affected");
  // Skipped holds the rest — skipped for income tax (held by processing or by a Reprocess's own tax check), nothing
  // payable, not owed on this run — each with its reason, never ticked for the operator. No `tab` ⇒ Skipped for
  // "Process held employees", else Reprocess Required when anybody is on it, else Processed / No Change.
  const tab = sp.tab === 'required' || sp.tab === 'skipped' || sp.tab === 'unchanged' ? sp.tab : 'default';
  const listTab = tab === 'skipped' || (tab === 'default' && sp.held === '1') ? 'skipped' : 'required';
  const required=await reprocessRequiredWithSkipPage(s,{batchId,page:parsePageQuery(sp),search:sp.q,tab:listTab});
  const current: ReprocessTab = tab !== 'default' ? tab : listTab === 'skipped' ? 'skipped'
    : required.requiredRunTotal > 0 ? 'required' : 'unchanged';
  const selection=await payrollEmployeeSelectionPage(s,{batchId,kind:'reprocess',page:parsePageQuery(sp),search:sp.q,tab:'unchanged'});
  const candidates: ReprocessCandidate[] = current !== 'unchanged' ? [] : selection.rows.map((sl) => ({
    employmentId: sl.employmentId,
    employeeCode: sl.employeeCode,
    name: sl.name,
    gross: sl.gross,
    net: sl.net,
    // version 1 = as first generated, so the number of prior recalculations is version - 1. Already on
    // the native page projection: no extra read and therefore no Department column here.
    reprocessedTimes: Math.max(0, (sl.version ?? 1) - 1),
    stale: sl.stale,
  }));
  // fbcf706d — a New row is somebody eligible for this month with NO payslip on this run; pressing the button pays
  // them (the same period window and readiness checks the engine applies). Plain serialisable data.
  const requiredRows: ReprocessRequiredRow[] = current !== 'unchanged' ? required.rows.map((r): ReprocessRequiredRow => r.kind === 'added'
    ? { kind: 'added', employmentId: r.employmentId, employeeCode: r.employeeCode, name: r.name, hiredOn: r.hiredOn,
        outsideScope: r.outsideScope, blockers: r.blockers, warnings: r.warnings, skip: r.skip,
        owed: r.owed, notOwedReason: r.notOwedReason, taxSkipped: r.taxSkipped }
    : { kind: 'recalculated', employmentId: r.employmentId, employeeCode: r.employeeCode, name: r.name, taxSkipped: r.taxSkipped,
        // 6c833a14 — excluded from payroll for the whole month: the row routes to Remove from run, not a recalculation.
        ...(r.payrollExcluded ? { payrollExcluded: true } : {}) }) : [];
  /** This screen with these parameters changed (and the page back to 1); every other parameter (search, sizes, from) kept.
   * A one-time Select all token is never carried on. */
  const hrefWith = (set: Record<string, string>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries(sp)) if (typeof v === 'string' && v !== '' && !['page', 'tab', 'error', 'selectAll', 'held'].includes(k)) next.set(k, v);
    for (const [k, v] of Object.entries(set)) next.set(k, v);
    return `/payroll/${batchId}/reprocess?${next.toString()}`;
  };
  const tabHref = (to: ReprocessTab) => hrefWith({ tab: to });

  // a1a80747 r3 — "Process held employees" on the Skipped tab: tick exactly the employees skipped for income tax whom the
  // run still owes and who can be added, on every page. Without the multi-cycle module only the processing holds can be
  // added (016276b7), so they are narrowed to those.
  let focusRows: ReprocessStaleRow[] | undefined;
  if (sp.held === '1') {
    focusRows = await reprocessHeldSelection(s, { batchId, onlyIds: multiCycle ? undefined : taxHeldIds });
  }
  const focus = focusRows ? focusRows.map((r) => r.employmentId) : focusIds;

  // a1a80747 r3 — SELECT ALL on the open tab. The link carries a one-time token naming its tab; when the address carries
  // a token for the tab on screen, the whole tab is read once (`reprocessSelectAll`: identities only, search applied)
  // and the form adds them to the selection.
  // 7aaff171 — the Skipped tab has it too (r3 left it off; the reporter asked for it): the whole Skipped tab of THIS run,
  // the same reader and the same 20,000 ceiling as Process held employees, not-ready New rows left out.
  const totalOnTab = current === 'required' ? required.requiredTotal : current === 'skipped' ? required.skippedTotal : selection.tabCounts.unchanged;
  const token = /^(required|skipped|unchanged)\.([0-9a-f-]{36})$/.exec(sp.selectAll ?? '');
  const asked = token && token[1] === current
    ? await reprocessSelectAll(s, { batchId, tab: current, search: sp.q })
    : null;
  const selectAll: ReprocessSelectAll = {
    total: totalOnTab,
    searching: (sp.q ?? '').trim() !== '',
    href: hrefWith({ tab: current, ...(sp.page ? { page: sp.page } : {}), selectAll: `${current}.${randomUUID()}` }),
    applied: asked && token ? { token: token[2], rows: asked.rows, tooMany: asked.tooMany, max: REPROCESS_SELECT_ALL_CEILING } : null,
  };
  const heldHref = hrefWith({ tab: 'skipped', held: '1' });

  // 97a9b0ab — every recomputation this run has had, each diffed against the calculation it replaced
  // with the cause named. It reads `payroll_employee_result_history`, NOT domain events, so the Audit
  // Trail does not carry it: this page is now its ONLY reader, which is why point 4 MOVED it here
  // rather than deleting it (r168b). A never-reprocessed run pays one indexed lookup and shows nothing.
  const disclosure = await listRecomputeDisclosure(s, { batchId });
  // Resolved on the SERVER so the first paint is already right — see HISTORY_OPEN_COOKIE for the polarity.
  const historyOpen = (await cookies()).get(HISTORY_OPEN_COOKIE)?.value === '1';

  // The job just submitted, when the action redirected here carrying its id. Fenced to THIS run: a job
  // id belonging to another batch is ignored rather than rendered under this run's heading.
  const job = sp.job && UUID_RE.test(sp.job) ? await getReprocessJob(s, sp.job) : null;
  const thisJob = job && job.batchId === batchId ? job : null;
  const slips=thisJob?await payrollReprocessResultIdentities(s,batchId,thisJob.employmentIds):[];
  const jobResult = (thisJob?.result ?? null) as {
    reprocessed?: number;
    headcount?: number;
    /** fbcf706d — how many of the above JOINED the run rather than being recalculated on it. */
    added?: number;
    recalculated?: number;
  } | null;
  // Exact references in the recorded job result are the only job/history join. Earlier jobs
  // did not record them: keep their history available without guessing from timestamps.
  const outcomes = thisJob ? decodeReprocessEmployeeOutcomes(thisJob.result, thisJob.employmentIds) : null;
  const jobRowIds = new Set(outcomes?.flatMap(outcome => outcome.historyId ? [outcome.historyId] : []) ?? []);
  const earlier = disclosure.filter(row => !jobRowIds.has(row.id));
  // 8a3de8ae — THE SELECTION STARTS FRESH WHEN THE JOB ENDS. The form seeds its ticks once per mount, and the redirect
  // that carries the job id mounts it while the job is still queued or running, so the people being reprocessed were
  // still stale and were ticked again; the refresh when the job settled kept that mount and those ticks. The key now
  // changes exactly once more, when the job ends (completed, or stopped = failed): a fresh mount seeded from what the
  // run says NOW — successes are no longer stale, failures still are, tax-held people are on Skipped and never
  // pre-ticked. Queued → running does not remount; tab, page and search changes keep the mount as before. No client
  // effect: the existing refresh when the job settles is what delivers the new key.
  const jobFinished = thisJob !== null && (thisJob.status === 'completed' || thisJob.status === 'failed');
  const formKey = thisJob ? (jobFinished ? `${thisJob.id}:done` : thisJob.id) : 'selection';
  // 8a3de8ae — the employees THIS job reprocessed successfully (its own recorded outcomes, already fenced to this run),
  // so Processed / No Change can say Reprocessed for an employee the job just ADDED (their payslip is at version 1).
  const reprocessedNow = outcomes?.filter((o) => o.status === 'reprocessed').map((o) => o.employmentId) ?? [];
  // c44996cc — resigned before the month, old payslip still on the run: labelled on Reprocess Required.
  const resignedPendingNow = outcomes?.filter(isNoPayrollResignedPending).map((o) => o.employmentId) ?? [];

  const money = (n: unknown) => formatMoney(n, currency);
  /** What moved, in the words of the diff: gross first when it moved, then each statutory line. */
  const movedLabels = (r: (typeof disclosure)[number]) => [
    ...(r.diff.grossChanged ? [t('reprocessMovedGross')] : []),
    ...r.diff.moved.map((m) => t(STATUTORY_LINE_LABEL[m.key])),
  ];

  return (
    <div className={pageWideCls}>
      {header}

      <ErrorBanner message={sp.error} />

      <Card className="px-4 py-3">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {summary.map((f) => (
            <div key={f.label}>
              <div className="text-[0.65rem] font-semibold uppercase tracking-wide text-muted-foreground">
                {f.label}
              </div>
              <div className="mt-0.5 text-sm font-medium tabular-nums">{f.value}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* THE RESULT, when there is one. It is rendered ABOVE the selection because after a submit this
          is what the operator came back for; the selection stays below so a second correction does not
          need a second navigation. */}
      {/* The recompute runs in the background: while it does, its progress; the results replace it when it ends. */}
      {thisJob && (thisJob.status === 'queued' || thisJob.status === 'running') && (
        <ReprocessJobPanel jobId={thisJob.id} initial={{ status: thisJob.status, employmentIds: thisJob.employmentIds, result: thisJob.result as { outcomes?: unknown[] } | null }} />
      )}
      {thisJob?.status === 'failed' && <ErrorBanner message={t(reprocessStoppedMessageKey(thisJob.stopCode))} />}
      {/* While the job runs, the employees it has already committed show here under its progress panel. */}
      {thisJob && outcomes !== null && (
        <ReprocessOutcomePanel outcomes={outcomes} history={disclosure} slips={slips} run={batch}
          currency={currency} batchId={batchId} from={listFrom} jobId={thisJob.id}
          stoppedEmployee={readStoppedEmployee(thisJob.result,thisJob.employmentIds)}
          selected={thisJob.employmentIds.length} stopped={thisJob.status === 'failed'} stoppedCode={thisJob.stopCode}
          taxReviewHref={eligibility.taxReviewHref} />
      )}
      {thisJob?.status === 'completed' && outcomes === null && (
        <Card className="px-4 py-3 text-sm">
          <p>{t('reprocessResultTitle', { n: jobResult?.reprocessed ?? thisJob.employmentIds.length,
            total: jobResult?.headcount ?? slipCount })}</p>
          <p className="mt-2 text-muted-foreground">{t('reprocessLegacyOutcomeUnavailable')}</p>
        </Card>
      )}

      <Card>
        <SectionHeader title={t('reprocessTitle')} />
        <div className="px-4 pb-4">
          <p className="mb-3 text-xs text-muted-foreground">
            {/* d0d2c9d1 — a selective reprocess passes `reprocessSubset`, and the attach guard is
                `!subset && runType === 'regular'`, so it does NOT collect outstanding transactions.
                Reset-and-regenerate is the path that does, and saying so here is the only place the
                operator can act on it. */}
            {t('reprocessHint')} {t('reprocessDoesNotCollect')}
            {/* fbcf706d — the sentence above is still true of a CORRECTION and stops being true of an
                ADDITION, whose first payslip collects the one-offs already waiting for that person
                exactly as the original processing would have. Saying only the first half would now be
                a false reassurance, so the second half is stated whenever the group is on screen. */}
            {required.addedRunTotal > 0 && ` ${t('reprocessNewCollects')}`}
          </p>
          {/* b372e923 — `from` rides the SUBMIT, not just the address bar. The action redirects, and a
              redirect builds a brand-new URL: without this the reprocess result lands on a URL carrying
              no filter query, and every Payroll Result link the result table then draws drops the
              operator on an unfiltered list. The Remove form carries it the same way. */}
          <ReprocessForm
            key={formKey}
            batchId={batchId}
            reprocessedNow={reprocessedNow}
            resignedPendingNow={resignedPendingNow}
            employees={candidates}
            required={requiredRows}
            focusIds={focus}
            focusRows={focusRows}
            selectAll={selectAll}
            taxReviewHref={eligibility.taxReviewHref ?? null}
            heldHref={heldHref}
            stale={stale}
            jobRunning={thisJob?.status==='queued' || thisJob?.status==='running'}
            currency={currency}
            from={listFrom ?? null}
            paging={{existing:current!=='unchanged'?required.state:selection.state,runTotal:selection.runTotal+required.addedRunTotal,
              existingTotal:selection.runTotal,search:sp.q??'',
              tabs:{current,counts:{required:required.requiredTotal,skipped:required.skippedTotal,unchanged:selection.tabCounts.unchanged},
                hrefs:{required:tabHref('required'),skipped:tabHref('skipped'),unchanged:tabHref('unchanged')}}}}
          />
        </div>
      </Card>

      {/* RECALCULATION HISTORY, moved off the run screen (point 4) rather than deleted. Here it reads as
          the record of past reprocessing on this run instead of clutter under a payslip list — one
          January run on production is carrying 37 of these entries. Nothing is deleted.
          65e2d5de — AND IT ARRIVES CLOSED. Moving it off the run screen was only half the complaint: 37
          entries, each with a statutory-line breakdown and a bases table, still buried the work the
          operator came here to do. It folds behind its own summary bar, the count stays visible while
          closed, and the choice is remembered per browser. The freshly-submitted job's result panel above
          is deliberately NOT folded — that one IS what the operator came back for. */}
      {earlier.length > 0 && (
        <Card className="overflow-hidden">
          <CollapsibleCardSection
            title={t('disclosureTitle')}
            count={earlier.length}
            toggleLabel={t('reprocessHistoryToggle')}
            cookieKey={HISTORY_OPEN_COOKIE}
            defaultOpen={historyOpen}
          >
          <p className="px-4 pt-3 pb-2 text-xs text-muted-foreground">{t('reprocessHistoryNote')}</p>
          <ul className="divide-y divide-border">
            {earlier.map((r) => {
              const d = r.diff;
              // fbcf706d — same rule as the results panel above: an entry with no previous calculation
              // is an ADDITION, and "revision ? → 1, gross 0.00 → 4,000.00" describes something that
              // never happened. Older entries all carry action 'reprocess', so they read as before.
              const isAdd = r.action === 'add';
              return (
                <li key={r.id} className="space-y-2 px-4 py-3 text-sm">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-medium">{r.employeeName}</span>
                    {r.employeeCode && <EmployeeCode code={r.employeeCode} />}
                    <span className="text-xs text-muted-foreground">
                      {isAdd
                        ? t('reprocessResultAdded')
                        : t('disclosureRevision', { before: d.versionBefore ?? '?', after: d.versionAfter ?? '?' })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {kualaLumpurLocalInput(r.at).replace('T', ' ')}
                    </span>
                    {r.reason && (
                      <span className="text-xs text-muted-foreground">{t('disclosureReason', { reason: r.reason })}</span>
                    )}
                  </div>
                  {/* The NET pair the run screen never showed. netBefore/netAfter have been on
                      RecomputeDiff since 97a9b0ab and were rendered nowhere — the old card reported
                      gross only, so a correction that moved take-home pay by tax alone read as "no
                      change". */}
                  <p className="text-xs text-muted-foreground">
                    {isAdd ? (
                      <>
                        {t('colNet')} <span className="font-medium text-foreground">{money(d.netAfter)}</span>
                      </>
                    ) : (
                      <>
                        {t('reprocessColNetBefore')} {money(d.netBefore)} → {t('reprocessColNetAfter')}{' '}
                        <span className="font-medium text-foreground">{money(d.netAfter)}</span>
                      </>
                    )}
                  </p>

                  {isAdd ? null : d.moved.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t('disclosureNoMove')}</p>
                  ) : (
                    <>
                      <p className="text-xs text-muted-foreground">
                        {d.grossChanged
                          ? t('disclosureGrossChanged', { before: money(d.grossBefore), after: money(d.grossAfter) })
                          : t('disclosureGrossUnchanged', { gross: money(d.grossAfter) })}
                      </p>
                      <ul className="space-y-0.5">
                        {d.moved.map((m) => (
                          <li key={m.key} className="flex items-baseline justify-between gap-4 text-xs">
                            <span>{t(STATUTORY_LINE_LABEL[m.key])}</span>
                            <span className="tabular-nums">
                              <span className="text-muted-foreground">{money(m.before)}</span>
                              {' → '}
                              <span className="font-medium">{money(m.after)}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                      {/* 017d9c25 — THE WORKING BETWEEN the pay items and the answers: what each
                          agency was actually charged on. Rendered only when the AFTER computation
                          carries the stamp; a payslip written before r187 has none, and printing
                          zeroes there would state a figure nobody computed. The BEFORE column appears
                          only when it too is known AND differs, so an unchanged base stays quiet. */}
                      {d.basesAfter && (
                        <div className="rounded-md bg-muted/50 px-3 py-2 text-xs">
                          <p className="mb-1 font-medium">{t('disclosureBasesHeading')}</p>
                          <ul className="space-y-0.5">
                            {STATUTORY_BASE_KEYS.map((k) => {
                              const after = d.basesAfter![k];
                              const before = d.basesBefore?.[k] ?? null;
                              if (k === 'epfAdditional' && after === 0 && (before ?? 0) === 0) return null;
                              return (
                                <li key={k} className="flex items-baseline justify-between gap-4">
                                  <span className="text-muted-foreground">{t(STATUTORY_BASE_LABEL[k])}</span>
                                  <span className="tabular-nums">
                                    {before != null && before !== after && (
                                      <>
                                        <span className="text-muted-foreground">{money(before)}</span>
                                        {' → '}
                                      </>
                                    )}
                                    <span className="font-medium">{money(after)}</span>
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                      <div className="rounded-md bg-muted/50 px-3 py-2 text-xs">
                        <p className="mb-1 font-medium">{t('disclosureCauseHeading')}</p>
                        <ul className="space-y-1 text-muted-foreground">
                          {/* Cause (a). Reported as a FACT TO CHECK, never as proof the tax moved: a
                              ruleset bump is not automatically behavioural (2026.4 → 2026.5 changed no
                              PCB band, rate or relief — it only added optional pay-code classification
                              tables that are inert unless a pay item is explicitly classified). The
                              note below carries that caveat, and must not be dropped. */}
                          {d.rulesetChanged && (
                            <li>
                              {t('disclosureCauseRuleset', {
                                before: d.before.rulesetVersion ?? '?',
                                after: d.after.rulesetVersion ?? '?',
                              })}{' '}
                              {t('disclosureCauseRulesetNote')}
                            </li>
                          )}
                          {d.rulesetUnknown && <li>{t('disclosureCauseRulesetUnknown')}</li>}
                          {/* Cause (b) — the cumulative-PCB replay. This one IS a mechanism, not a hint. */}
                          {r.priorMonths.length > 0 && (
                            <li>{t('disclosureCausePriorMonths', { periods: r.priorMonths.join(', ') })}</li>
                          )}
                          {d.causes.length === 0 && !d.rulesetUnknown && <li>{t('disclosureCauseOwnInputs')}</li>}
                        </ul>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          </CollapsibleCardSection>
        </Card>
      )}
    </div>
  );
}

function readStoppedEmployee(result:unknown,selected:readonly string[]){
 let value=result&&typeof result==='object'?(result as {stoppedEmployee?:unknown}).stoppedEmployee:null;
 // Older background jobs encoded the stopped employee as a JSON string.
 if(typeof value==='string'){
  try{value=JSON.parse(value);}catch{return null;}
 }
 if(!value||typeof value!=='object')return null;
 const row=value as {employmentId?:unknown;name?:unknown;employeeCode?:unknown};
 return typeof row.employmentId==='string'&&selected.includes(row.employmentId)&&typeof row.name==='string'&&(row.employeeCode===null||typeof row.employeeCode==='string')?{employmentId:row.employmentId,name:row.name,employeeCode:row.employeeCode}:null;
}
