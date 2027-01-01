/**
 * The one holiday list OneHR counts by: ai-hr's national Malaysian holidays (/admin/holidays).
 * State, company and holiday-group days are left out, as OneHR keeps one list for everyone.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import type { WorkingCalendar } from './working-days';

export async function loadWorkingCalendar(tx: Tx): Promise<WorkingCalendar> {
  const rows = (await tx.execute(sql`
    SELECT to_char(holiday_date, 'YYYY-MM-DD') AS day
    FROM holiday
    WHERE country = 'MY' AND state IS NULL AND company_id IS NULL AND holiday_group_id IS NULL AND active
  `)) as unknown as { day: string }[];
  const holidays = new Set(rows.map((row) => row.day));
  return { holidays, years: new Set([...holidays].map((day) => Number(day.slice(0, 4)))) };
}
