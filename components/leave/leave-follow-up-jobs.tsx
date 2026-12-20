import type {SessionContext} from '@/db/client';
import {activeLeaveCohortJob} from '@/core/leave-cohort-job';
import {LEAVE_A2C_JOB_KIND, LEAVE_RECALC_JOB_KIND} from '@/lib/leave-cohort-job';
import {getTranslations} from 'next-intl/server';
import {LeaveCohortJobPanel} from '../leave-cohort-job-panel';
import {CompactBanner} from './compact-banner';

/** The signed-in administrator's running follow-up recalculations (after a leave-type, table or rule save, and after
 * a Leave Year Type save), in the leave processing progress-panel pattern, on the pages those saves return to. */
export async function LeaveFollowUpJobs({session, compact = false}: {session: SessionContext; compact?: boolean}) {
  const [recalc, a2c] = await Promise.all([activeLeaveCohortJob(session, LEAVE_RECALC_JOB_KIND), activeLeaveCohortJob(session, LEAVE_A2C_JOB_KIND)]);
  if (!recalc && !a2c) return null;
  const panels = (
    <>
      {a2c && <LeaveCohortJobPanel job={a2c} />}
      {recalc && <LeaveCohortJobPanel job={recalc} />}
    </>
  );
  if (!compact) return panels;
  // 5bd47b9c — on the leave type screen the notice folds to one line on large screens.
  const t = await getTranslations('admin.leave');
  return <CompactBanner summary={t('followUpJobsBanner', {count: (a2c ? 1 : 0) + (recalc ? 1 : 0)})}><div className="space-y-3">{panels}</div></CompactBanner>;
}
