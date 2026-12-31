import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { entitlementYearOptions } from '@/core/leave';
import { listLeaveTypes, listCompanies, listDepartments, listJobGrades } from '@/core/read';
import { listBusinessUnits, listCostCenters, listPositions } from '@/core/admin';
import { listAllProfileOptions } from '@/core/profile-options';
import { buildOrgCriteriaSections } from '@/core/org-criteria-form';
import { listLocationChoices } from '@/core/location';
import { GENERATION_RUNS_PAGE, listLeaveGenerationRunsPage, usesMonthlyAccrual } from '@/packs/leave/service';
import { ErrorBanner, PageHeader } from '@/components/ui';
import { GenerateForm } from '@/components/leave/generate-form';
import { GenerateRecords } from '@/components/leave/generate-records';
import { GenerateRunCard } from '@/components/leave/generate-run-card';
import { LeaveCohortJobPanel } from '@/components/leave-cohort-job-panel';
import { activeLeaveCohortJob, readLeaveCohortJob } from '@/core/leave-cohort-job';
import { LEAVE_GENERATION_JOB_KIND, leaveCohortJobActive, leaveCohortJobForScreen } from '@/lib/leave-cohort-job';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import { GENERATE_HREF, GENERATION_RUNS_PARAMS, generationRunsHref, readGenerationRunsNarrowing } from '@/lib/leave-generation-results';
import { parseKeysetPageQuery } from '@/lib/pagination';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { openLeaveYearAction } from '../../actions';
import {
  previewLeaveGenerationAction,
  previewLeaveGenerationPageAction,
  readGenerationRunAction,
  readGenerationRunAddedAction,
  readGenerationRunEmployeesAction,
  readGenerationRunsAction,
} from '../../leave/generate/actions';
import { readPastedEmployeesAction, searchEmployeePicksAction } from '../employee-picker-actions';

/**
 * a6fe37fc — GENERATE ENTITLEMENT (`/admin/leave-config/generate`): the four steps, and Recent Generation Records below them.
 * `/admin/leave/generate` is a redirect here, kept for bookmarks.
 *
 * WHAT IT READS (ae9af453). The catalogues the filters offer, and ten past runs. No employee: the people HR picks one by one are
 * searched on the server a page at a time, and a past run's results are read when they are opened.
 *
 * THE RUN GOES THROUGH ONE DOOR. `openLeaveYearAction` is the one route from a browser to the grant sweep, and
 * `previewLeaveGenerationAction` rehearses the same calculation with nothing written. The filters come from
 * `buildOrgCriteriaSections`, which Leave Adjustments uses over the same vocabulary, so the same words select the same people.
 *
 * THE RECORDS ARE THE AUDIT TRAIL of every run (F50, 93249794): the counts are the ones stored when it was made. Counting them
 * again would answer a question about last March with this morning's setup.
 *
 * THE YEAR LIST IS COMPUTED, NOT READ. `leave_year_config` was emptied by migration 0385, so a list read from it would be empty
 * for ever.
 *
 * A RUN OR A REFUSAL LANDS HERE: `openLeaveYearAction` redirects to this address with `job` or `error`. While the run is going its
 * progress stands above the four steps; when it has ended, what its record says does (fed8129b).
 *
 * SERVER COMPONENT. The two islands receive plain data and server actions, never a translator (r123, r124).
 */
export default async function LeaveConfigGeneratePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requireAdmin();
  const [tOrg, tEmploymentType, tCrit, sp] = await Promise.all([
    // The labels of the filters where they already live, in every language, rather than a copy of them.
    getTranslations('admin.profileOptions.category'),
    getTranslations('people.wizard.employmentType'),
    getTranslations('admin.leave.adjustmentsCriteria'),
    searchParams,
  ]);
  const one = (key: string) => (typeof sp[key] === 'string' ? sp[key] : undefined);
  const jobId = one('job');
  const at = parseKeysetPageQuery({
    page: one(GENERATION_RUNS_PARAMS.page),
    after: one(GENERATION_RUNS_PARAMS.after),
    before: one(GENERATION_RUNS_PARAMS.before),
  });
  // a90db304: how a run was started and how it ended, and a leave type when its own page led here.
  const narrowed = readGenerationRunsNarrowing(one);
  // A run in the background: the one just started, or the person's own running one, found again after a reload or a page of
  // records. One that has ended is read from its record.
  const named = jobId ? await readLeaveCohortJob(s, jobId) : null;
  const running = named?.kind === LEAVE_GENERATION_JOB_KIND && leaveCohortJobActive(named.state) ? named
    : named ? null : await activeLeaveCohortJob(s, LEAVE_GENERATION_JOB_KIND);

  const [companies, types, departments, profileOptions, grades, positions, costCenters, businessUnits, locations, runs, header] = await Promise.all([
    listCompanies(s),
    listLeaveTypes(s, { includeArchived: false }),
    listDepartments(s),
    listAllProfileOptions(s),
    listJobGrades(s),
    listPositions(s),
    listCostCenters(s),
    listBusinessUnits(s),
    listLocationChoices(s),
    listLeaveGenerationRunsPage(s, at, narrowed),
    leaveConfigPageHeader('generateEntitlement'),
  ]);
  const criteriaSections = buildOrgCriteriaSections(
    { companies, departments, grades, positions, costCenters, businessUnits, locations, profileOptions },
    { crit: tCrit, org: tOrg, employmentType: tEmploymentType },
  );
  // The run that has just ended is the newest of the records, so it is on this page of them and nothing more is read. One that
  // stopped before its first employee has nothing to show here: the message says so, and it is in the records.
  const endedId = named?.kind === LEAVE_GENERATION_JOB_KIND && named.state === 'completed' ? named.id : null;
  const ended = runs.rows.find((run) => run.id === endedId) ?? null;
  const today = todayInKualaLumpur();
  const currentYear = Number(today.slice(0, 4));

  // The page number is only what the counter says; the runs themselves are found from the first or last one shown.
  const page = runs.anchorFound && runs.hasPrev ? at.page : 0;
  const recordsHref = (to: number, cursor: Record<string, string | undefined>) =>
    generationRunsHref(narrowed, to > 0 ? { [GENERATION_RUNS_PARAMS.page]: to, ...cursor } : {});

  return (
    <div className="space-y-6">
      <PageHeader title={header.title} description={header.description} />
      {/* One page under this row, so the tab row renders nothing; the mount stays so the module's "every page renders the map"
          guard keeps one shape. */}
      <LeaveConfigMap current="generateEntitlement" />
      <ErrorBanner message={one('error')} />
      {running && <LeaveCohortJobPanel job={leaveCohortJobForScreen(running)} finishedAt={running.id === jobId ? undefined : `${GENERATE_HREF}?job=${running.id}`} />}
      {ended && <GenerateRunCard run={ended} />}
      <GenerateForm
        action={openLeaveYearAction}
        previewAction={previewLeaveGenerationAction}
        previewPageAction={previewLeaveGenerationPageAction}
        searchEmployees={searchEmployeePicksAction}
        readPasted={readPastedEmployeesAction}
        years={entitlementYearOptions(currentYear)}
        defaultYear={currentYear}
        today={today}
        /* ea12f4c1 — a No Balance type is given no days, so it is not offered; a run that names one says so (`no_balance`). */
        leaveTypes={types.filter((x) => !leaveTypeHasNoBalance(x)).map((x) => ({ value: x.id, label: x.name, usesMonthlyAccrual: usesMonthlyAccrual(x) }))}
        criteriaSections={criteriaSections}
        lastRun={endedId}
      />
      {/* r281 — Run Earned Accrual is a page of its own, directly after this one, and is never mounted here. */}
      <GenerateRecords
        rows={runs.rows}
        size={GENERATION_RUNS_PAGE}
        from={page * GENERATION_RUNS_PAGE + 1}
        total={runs.total}
        previousHref={runs.hasPrev ? recordsHref(page - 1, { [GENERATION_RUNS_PARAMS.before]: runs.rows[0]?.id }) : null}
        nextHref={runs.hasNext ? recordsHref(page + 1, { [GENERATION_RUNS_PARAMS.after]: runs.rows.at(-1)?.id }) : null}
        narrowed={narrowed}
        leaveType={runs.leaveType?.name ?? null}
        readRun={readGenerationRunAction}
        readAdded={readGenerationRunAddedAction}
        readPeople={readGenerationRunEmployeesAction}
        readRuns={readGenerationRunsAction}
      />
    </div>
  );
}
