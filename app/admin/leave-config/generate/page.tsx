import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { entitlementYearOptions } from '@/core/leave';
import { listLeaveTypes, listCompanies, listDepartments, listJobGrades } from '@/core/read';
import { listBusinessUnits, listCostCenters, listPositions } from '@/core/admin';
import { listAllProfileOptions } from '@/core/profile-options';
import { buildOrgCriteriaSections } from '@/core/org-criteria-form';
import { listLocationChoices } from '@/core/location';
import { leaveGenerationRunAgain, readLeaveGenerationRuns, usesMonthlyAccrual } from '@/packs/leave/service';
import { ErrorBanner, PageHeader, btnGhost } from '@/components/ui';
import { GenerateForm } from '@/components/leave/generate-form';
import { GenerateRunCard } from '@/components/leave/generate-run-card';
import { GenerateRunPanel } from '@/components/leave/generate-run-panel';
import { LeaveCohortJobPanel } from '@/components/leave-cohort-job-panel';
import { activeLeaveCohortJob, readLeaveCohortJob } from '@/core/leave-cohort-job';
import { LEAVE_GENERATION_JOB_KIND, leaveCohortJobActive, leaveCohortJobForScreen } from '@/lib/leave-cohort-job';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { leaveTypeHasNoBalance } from '@/lib/leave-entitlement-type';
import { GENERATE_AGAIN_PARAM, GENERATE_HREF, GENERATION_RUNS_HREF, generationRunsMovedTo } from '@/lib/leave-generation-results';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { openLeaveYearAction } from '../../actions';
import {
  readGenerationRunAction,
  readGenerationRunAddedAction,
  readGenerationRunEmployeesAction,
  readGenerationRunFailedAction,
  readGenerationSelectionAction,
} from '../../leave/generate/actions';
import { readPastedEmployeesAction, searchEmployeePicksAction } from '../employee-picker-actions';

/**
 * a6fe37fc — GENERATE ENTITLEMENT (`/admin/leave-config/generate`): the three steps (470dbc9d). `/admin/leave/generate` is a redirect
 * here, kept for bookmarks.
 *
 * THE PAST RUNS HAVE A PAGE OF THEIR OWN (fed8129b revision 2): the History Log, behind the button at the top right. An address
 * from when their list stood below the steps leads there with its page, its filters and the run it opens.
 *
 * WHAT IT READS (ae9af453). The catalogues the filters offer, and the run that has just ended. No employee: who is selected, and the
 * people HR picks one by one, are read on the server a page at a time, and a run's results when they are opened. "Generate Again"
 * (470dbc9d) is the one address that brings people: `again` names a run, and the server reads from it whom it failed for.
 *
 * THE RUN GOES THROUGH ONE DOOR. `openLeaveYearAction` is the one route from a browser to the grant sweep. Nothing is tried out before
 * it: `readGenerationSelectionAction` says who is selected, and the result who failed. The filters come from
 * `buildOrgCriteriaSections`, which Leave Adjustments uses over the same vocabulary, so the same words select the same people.
 *
 * THE YEAR LIST IS COMPUTED, NOT READ. `leave_year_config` was emptied by migration 0385, so a list read from it would be empty
 * for ever.
 *
 * A RUN OR A REFUSAL LANDS HERE: `openLeaveYearAction` redirects to this address with `job` or `error`. While the run is going its
 * progress stands above the steps; when it has ended, what its record says does, and its results open over the steps
 * (fed8129b).
 *
 * SERVER COMPONENT. The two islands receive plain data and server actions, never a translator (r123, r124).
 */
export default async function LeaveConfigGeneratePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requireAdmin();
  const sp = await searchParams;
  const one = (key: string) => (typeof sp[key] === 'string' ? sp[key] : undefined);
  const movedTo = generationRunsMovedTo(one);
  if (movedTo) redirect(movedTo);
  const [tOrg, tEmploymentType, tCrit, tLeave] = await Promise.all([
    // The labels of the filters where they already live, in every language, rather than a copy of them.
    getTranslations('admin.profileOptions.category'),
    getTranslations('people.wizard.employmentType'),
    getTranslations('admin.leave.adjustmentsCriteria'),
    getTranslations('admin.leave'),
  ]);
  const jobId = one('job');
  // A run in the background: the one just started, or the person's own running one, found again after a reload. One that has ended
  // is read from its record.
  const named = jobId ? await readLeaveCohortJob(s, jobId) : null;
  const running = named?.kind === LEAVE_GENERATION_JOB_KIND && leaveCohortJobActive(named.state) ? named
    : named ? null : await activeLeaveCohortJob(s, LEAVE_GENERATION_JOB_KIND);
  // One that stopped before its first employee has nothing to show here: the message says so, and it is in the History Log.
  const endedId = named?.kind === LEAVE_GENERATION_JOB_KIND && named.state === 'completed' ? named.id : null;

  const [companies, types, departments, profileOptions, grades, positions, costCenters, businessUnits, locations, endedRuns, again, header] = await Promise.all([
    listCompanies(s),
    listLeaveTypes(s, { includeArchived: false }),
    listDepartments(s),
    listAllProfileOptions(s),
    listJobGrades(s),
    listPositions(s),
    listCostCenters(s),
    listBusinessUnits(s),
    listLocationChoices(s),
    readLeaveGenerationRuns(s, endedId ? [endedId] : []),
    // Never beside a run that has just ended: its result is what the page is about then.
    leaveGenerationRunAgain(s, { runId: endedId ? '' : (one(GENERATE_AGAIN_PARAM) ?? '') }),
    leaveConfigPageHeader('generateEntitlement'),
  ]);
  const criteriaSections = buildOrgCriteriaSections(
    { companies, departments, grades, positions, costCenters, businessUnits, locations, profileOptions },
    { crit: tCrit, org: tOrg, employmentType: tEmploymentType },
  );
  const today = todayInKualaLumpur();
  const currentYear = Number(today.slice(0, 4));
  const years = entitlementYearOptions(currentYear);

  return (
    // The height of the window goes down to the form, whose bar stands at the bottom of it (598a34e2). The parts stand close together,
    // as in the form: what is saved here is height for the employee list.
    <div className="flex shrink-0 grow flex-col gap-3">
      <PageHeader
        title={header.title}
        description={header.description}
        actions={<Link href={GENERATION_RUNS_HREF} className={btnGhost}>{tLeave('generateRunsTitle')}</Link>}
      />
      {/* One page under this row, so the tab row renders nothing; the mount stays so the module's "every page renders the map"
          guard keeps one shape. The link is 44 px high around one line of text, which is distance enough below it, and in Classic
          on a computer also above it. */}
      <div className="-mb-3 flex flex-col lg:-mt-3 lg:monolith:mt-0 lg:atelier:mt-0">
        <LeaveConfigMap current="generateEntitlement" />
      </div>
      <ErrorBanner message={one('error')} />
      {running && <LeaveCohortJobPanel job={leaveCohortJobForScreen(running)} finishedAt={running.id === jobId ? undefined : `${GENERATE_HREF}?job=${running.id}`} />}
      {endedRuns.map((run) => <GenerateRunCard key={run.id} run={run} readFailed={readGenerationRunFailedAction} />)}
      <GenerateForm
        action={openLeaveYearAction}
        selectEmployees={readGenerationSelectionAction}
        searchEmployees={searchEmployeePicksAction}
        readPasted={readPastedEmployeesAction}
        // The year of a run that is generated again, where the list has moved on since.
        years={again && !years.includes(again.year) ? [again.year, ...years].sort((a, b) => a - b) : years}
        defaultYear={currentYear}
        today={today}
        /* ea12f4c1 — a No Balance type is given no days, so it is not offered; a run that names one says so (`no_balance`). */
        leaveTypes={types.filter((x) => !leaveTypeHasNoBalance(x)).map((x) => ({ value: x.id, label: x.name, usesMonthlyAccrual: usesMonthlyAccrual(x) }))}
        criteriaSections={criteriaSections}
        again={again}
      />
      {/* r281 — Run Earned Accrual is a page of its own, directly after this one, and is never mounted here. */}
      <GenerateRunPanel rows={endedRuns} readRun={readGenerationRunAction} readAdded={readGenerationRunAddedAction} readPeople={readGenerationRunEmployeesAction} readFailed={readGenerationRunFailedAction} />
    </div>
  );
}
