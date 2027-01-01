import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { GenerateRecords } from '@/components/leave/generate-records';
import { PageHeader } from '@/components/ui';
import { GENERATE_HREF, GENERATION_RUNS_PARAMS, generationRunsHref, readGenerationRunsNarrowing } from '@/lib/leave-generation-results';
import { parseKeysetPageQuery } from '@/lib/pagination';
import { GENERATION_RUNS_PAGE, listLeaveGenerationRunsPage } from '@/packs/leave/service';
import {
  readGenerationRunAction,
  readGenerationRunAddedAction,
  readGenerationRunEmployeesAction,
  readGenerationRunFailedAction,
  readGenerationRunsAction,
} from '../../../leave/generate/actions';

/**
 * fed8129b (revision 2) — HISTORY LOG (`/admin/leave-config/generate/history`): every run of Generate Entitlement, the ones a
 * person started and the ones of the automatic scheduler, ten at a time. It stood below the steps until the steps got the page to
 * themselves; the button at the top right of Generate Entitlement leads here, and the back link leads there.
 *
 * THE RECORDS ARE THE AUDIT TRAIL of every run (F50, 93249794): the counts are the ones stored when it was made. Counting them
 * again would answer a question about last March with this morning's setup.
 *
 * It reads ten runs and nothing else. A run's results are read when they are opened, and a run that is still going is asked for
 * again on its own. Same guard, same permission key and same readers as Generate Entitlement.
 */
export default async function LeaveGenerationHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requireAdmin();
  const [t, tNav, sp] = await Promise.all([getTranslations('admin.leave'), getTranslations('nav'), searchParams]);
  const one = (key: string) => (typeof sp[key] === 'string' ? sp[key] : undefined);
  const at = parseKeysetPageQuery({
    page: one(GENERATION_RUNS_PARAMS.page),
    after: one(GENERATION_RUNS_PARAMS.after),
    before: one(GENERATION_RUNS_PARAMS.before),
  });
  // a90db304: how a run was started and how it ended, and a leave type when its own page led here.
  const narrowed = readGenerationRunsNarrowing(one);
  const runs = await listLeaveGenerationRunsPage(s, at, narrowed);

  // The page number is only what the counter says; the runs themselves are found from the first or last one shown.
  const page = runs.anchorFound && runs.hasPrev ? at.page : 0;
  const recordsHref = (to: number, cursor: Record<string, string | undefined>) =>
    generationRunsHref(narrowed, to > 0 ? { [GENERATION_RUNS_PARAMS.page]: to, ...cursor } : {});

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('generateRunsTitle')}
        description={t('generateRunsDescription')}
        back={{ href: GENERATE_HREF, label: t('generateRunsBack', { screen: tNav('leaveGenerate') }) }}
      />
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
        readFailed={readGenerationRunFailedAction}
        readRuns={readGenerationRunsAction}
      />
    </div>
  );
}
