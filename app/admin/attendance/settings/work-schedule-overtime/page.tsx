import { redirect } from 'next/navigation';
import { scopedAdmin } from '@/lib/scope';
import { removedWorkScheduleOvertimeRedirect, type LegacyScheduleFeedback } from '@/lib/legacy-schedule-redirect';

/** Removed page (board a7d320fa). Its overtime rates are Payroll › Statutory Configuration › Overtime, its shift pay is
 * on each shift's own page and its backup-shift notice on Company Policy Settings. The guard still runs first and the
 * route stays registered (lib/permissions.ts attendanceConfigurationDestinations), so grants naming the screen hold. */
export default async function WorkScheduleOvertimePage({ searchParams }: { searchParams?: Promise<LegacyScheduleFeedback> } = {}) {
  await scopedAdmin();
  redirect(removedWorkScheduleOvertimeRedirect(await searchParams));
}
