/**
 * Board 0c726f32 — how one published public holiday row (a country pack's `holidayCalendars`) becomes a holiday row.
 * The one mapping, shared by provisioning (localization/my/provision.ts seedReferenceDataMY) and the Holidays screen's
 * load (core/holiday-pack-load.ts), so a seeded holiday and a loaded one are the same row:
 *  - `name` is the English name;
 *  - the Malay name as the official table prints it (`nameMs`) goes into the Description;
 *  - a line the table marks "subject to change" (`verify`) is saved as Tentative (ADR-0063; it still counts).
 * Database-free and import-free: the row shape is stated here structurally, so the kernel names no pack module.
 */
/** A published row, as a pack's `holidayCalendars` lists it (localization/my/holidays.ts MyHoliday). */
export type PublishedHoliday = { date: string; name: string; nameMs?: string; state?: string; verify?: boolean };

export type PackHolidayValues = {
  country: string;
  state: string | null;
  holidayDate: string;
  name: string;
  description: string | null;
  tentative: boolean;
};

export function packHolidayValues(h: PublishedHoliday, country = 'MY'): PackHolidayValues {
  return {
    country,
    state: h.state ?? null,
    holidayDate: h.date,
    name: h.name,
    description: h.nameMs ?? null,
    tentative: h.verify === true,
  };
}
