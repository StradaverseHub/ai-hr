/**
 * Board 2f9fa1de — one holiday for several states is one holiday row per state, tied by holiday.holiday_set_id
 * (migration 10230; NULL = a set of its own row). The Holidays list shows ONE line per set with its states, and its
 * Edit and Remove act on the whole set (core/admin.ts updateHoliday / deleteHoliday take any row's id).
 *
 * Pure and dependency-free: the page and the save action's "which page is the row on" lookup group the same rows the
 * same way. Each set keeps the fields of its first row in the order given (listHolidays orders by date, name, then
 * state with National first), its row ids and its named states in that order. Rows of one set share their date, so a
 * set never spans two dates and the date order of the list is kept.
 */
export type HolidaySetMember = { id: string; holidaySetId: string | null; state: string | null };
export type HolidaySet<T extends HolidaySetMember> = T & { ids: string[]; states: string[] };

export function groupHolidaySets<T extends HolidaySetMember>(rows: readonly T[]): HolidaySet<T>[] {
  const sets: HolidaySet<T>[] = [];
  const byKey = new Map<string, HolidaySet<T>>();
  for (const row of rows) {
    const key = row.holidaySetId ?? `row:${row.id}`;
    const set = byKey.get(key);
    if (set) {
      set.ids.push(row.id);
      if (row.state) set.states.push(row.state);
      continue;
    }
    const fresh: HolidaySet<T> = { ...row, ids: [row.id], states: row.state ? [row.state] : [] };
    byKey.set(key, fresh);
    sets.push(fresh);
  }
  return sets;
}
