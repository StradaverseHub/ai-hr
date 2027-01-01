import { companyHolidayDatesByCompany, holidayDatesFor } from '../../../core/holidays';
import type { Tx } from '../../../db/client';
import type { WorkingDayBasis } from './working-days';

/** The holidays for one reader of working-days.ts, over [from, to]. Nothing resolved means weekends only. */
export async function workingDayCalendarTx(
  tx: Tx,
  who: { employmentId: string } | { companyId: string },
  from: string,
  to: string,
): Promise<{ holidays: Set<string>; basis: WorkingDayBasis }> {
  const holidays = 'employmentId' in who
    ? await holidayDatesFor(tx, { employmentId: who.employmentId, startDate: from, endDate: to })
    : (await companyHolidayDatesByCompany(tx, { companyIds: [who.companyId], startDate: from, endDate: to })).get(who.companyId) ?? new Set<string>();
  return { holidays, basis: holidays.size ? 'calendar' : 'weekends' };
}
