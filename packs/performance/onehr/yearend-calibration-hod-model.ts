import { hodHasRole, gradeHHodHasRole, type SeatWorld } from './core-seats';
import { inPopulation, type PopulationFacts } from './yearend-tbox-round2-read-service';

/**
 * Year-End slice 4c: the rules of `_pm_calib_resolve`'s tier "hod" (OneHR app.py @ cc994df2): `_hod_review_skip_sql` (L13258), `is_hod_of` (L13329),
 * `hod_has_role` / `gradeh_hod_has_role` over `_hod_seat_kinds` (L13262-13320, read once per request: the store's job), `_pm_calib_scope_key`'s hod key
 * (L100092) and the population `pm_calibration_population_sql` (L44915) over the real participant rule. Held to OneHR's own Python by
 * scripts/onehr-parity/yearend_4c.py and test/onehr-yearend-4c.test.ts. The seat rule lives in core-seats.ts ONLY; this file adds no third reader.
 */
export type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** A hod id as a caller can hold it: a users.id, NULL (a person with no HOD) or, never from a caller today, a str (kept as Python reads it). */
export type HodId = number | string | null;
/** Reads the seat rows ONCE per request (`_hod_seat_kinds`); a lazy getter, so a falsy id reads nothing, as OneHR's short-circuit. */
export type SeatReader = () => Promise<SeatWorld>;

/** Python truthiness of an id: 0, '' and NULL are falsy. */
export const hodPresent = (id: HodId | undefined): boolean => id !== null && id !== undefined && id !== 0 && id !== '';
/**
 * The id as core-seats.ts holds it (a digit string). A str id is a different object from the int in OneHR's `in` test, so it maps to a key no seat can
 * have; 0 and NULL map to null (never someone).
 */
const seatKey = (id: HodId): string | null => (!hodPresent(id) ? null : typeof id === 'number' ? String(id) : `str:${id}`);

/** `hod_has_role(db, id)`: someone, and not a CEO or calibrator. */
export async function hodRole(seats: SeatReader, id: HodId): Promise<boolean> {
  const k = seatKey(id);
  return k === null ? false : hodHasRole(await seats(), k);
}
/** `gradeh_hod_has_role(db, id)`: someone, and not a CEO (a calibrator stays a Grade H HOD). */
export async function gradeHHodRole(seats: SeatReader, id: HodId): Promise<boolean> {
  const k = seatKey(id);
  return k === null ? false : gradeHHodHasRole(await seats(), k);
}
/** `_hod_review_skip_sql`: " AND 0" when this HOD holds a seat (everyone left out), else "". No parameter either way. */
export const HOD_SKIP_SQL = ' AND 0';
export async function hodReviewSkip(seats: SeatReader, id: HodId): Promise<boolean> {
  return hodPresent(id) && !(await hodRole(seats, id)); // the holders are exactly the people hod_has_role refuses, for a present id
}
/**
 * `is_hod_of(u, hod_id)`: a non-admin login whose id IS the hod id (strict: "5" is not 5), then the seat test. `seats` null = no app context: OneHR's
 * `get_db()` raises RuntimeError and the rule answers true.
 */
export async function isHodOf(u: { id: number; role: string | null } | null, hodId: HodId, seats: SeatReader | null): Promise<boolean> {
  if (!(u && u.role !== 'admin' && u.id === hodId)) return false;
  if (seats === null) return true;
  return hodRole(seats, hodId);
}
/** `_pm_calib_scope_key("hod", hod_id=...)`: `str(hod_id)`. */
export const hodScopeKey = (hodId: HodId): string => (hodId === null ? 'None' : String(hodId));

/** The users.id columns of `core-seats`' world, from the raw rows (a falsy id is no seat: OneHR drops it). */
export interface SeatTables {
  users: readonly Obj[]; buceo_seats?: readonly Obj[]; calib_bu_groups?: readonly Obj[]; pm_calibration_groups?: readonly Obj[];
}
const idStr = (v: unknown): string | null => (v === null || v === undefined || v === 0 || v === '' ? null : String(v));
export function seatWorldFrom(t: SeatTables): SeatWorld {
  return {
    people: t.users.map((u) => ({ id: String(u.id), isAdmin: u.role === 'admin', hodId: idStr(u.hod_id), bgCeoOf: u.bgceo_bg ?? null, buCeoBg: null, buCeoCompany: u.buceo_company ?? null })),
    buCeoSeats: (t.buceo_seats ?? []).filter((s) => idStr(s.user_id) !== null).map((s) => ({ businessGroup: s.business_group, company: s.company, holderId: String(s.user_id) })),
    buCalibrationGroups: (t.calib_bu_groups ?? []).map((g) => ({ id: String(g.id), name: g.name, businessGroup: g.business_group, company: g.company, calibratorId: idStr(g.calibrator_id), active: !!g.active })),
    groupChiefGroups: (t.pm_calibration_groups ?? []).map((g) => ({ id: String(g.id), calibratorId: idStr(g.calibrator_id) })),
  };
}

/** SQLite BINARY order of two texts (UTF-8 bytes); NULL first. Postgres: `ORDER BY full_name COLLATE "C" NULLS FIRST, id`. */
export function byteCompare(a: string | null | undefined, b: string | null | undefined): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}
/** A hod_id compared as SQLite does an INTEGER column with a bound value: a text that reads as a whole number is that number. */
export const hodIdNum = (v: HodId): number | null => (typeof v === 'number' ? v : typeof v === 'string' && /^[+-]?[0-9]+$/.test(v.trim()) ? Number(v.trim()) : null);
export const hodIdEq = (col: unknown, hodId: HodId): boolean => { const n = hodIdNum(hodId); return col !== null && col !== undefined && n !== null && col === n; };

/**
 * The tier hod's people: `hod_id=?` (+ the seat skip), `role != 'admin'`, the PM population (the participant rule on the `pm` module ONLY, no BG CEO
 * clause, `is_demo=0`, a `pm_kpi_targets` row for the period), `ORDER BY full_name` in byte order, ties by id. ONE pass over the rows.
 * `facts` must be built for the `pm` module (populationFacts(tables, now, ['pm'])).
 */
export function hodPopulation(users: readonly Obj[], facts: PopulationFacts, targetSubjects: ReadonlySet<number>, hodId: HodId, skip: boolean): Obj[] {
  if (skip) return [];
  return users
    .filter((u) => hodIdEq(u.hod_id, hodId) && u.role !== null && u.role !== undefined && u.role !== 'admin' && inPopulation(u, facts, { bgceoBox: false }) && targetSubjects.has(u.id))
    .sort((a, b) => byteCompare(a.full_name, b.full_name) || a.id - b.id);
}
