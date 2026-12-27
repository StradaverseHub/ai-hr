import { byteCompare, hodScopeKey, type Obj } from './yearend-calibration-hod-model';
import { inPopulation, type PopulationFacts } from './yearend-tbox-round2-read-service';
import { keptSelf } from './yearend-calibration-group-service';
import { groupScopeKey } from './yearend-calibration-group-model';
import { properName } from './source-guards';

/**
 * Year-End slice 4d (part 1): the rules `_pm_calib_resolve` reads for the plain BU CEO tier (the unit, joined units, the people a calibration
 * group already holds) and the BG CEO tier (OneHR app.py @ cc994df2): `calib_join` (L11415), `_join_label`, `calib_pool_sql`, `calib_bg_sql` /
 * `calib_unit_sql`, `_bu_kept_sql`, `_bu_left_tier_sql` and `bu_grouped_sql` (L12619-12642), `bu_group_member_sql` (L12657), `bu_unit_others`
 * (L12645), `buceo_box_sql`, `bgcfo_to_bgceo_sql`, `bgceo_box_sql`, `is_buceo_of` (L13339), `buceo_seats` (L11351), `is_bgceo_of`,
 * `org_display_map` (L15426), `display_bg`, `display_company`, `bu_group_label`. Pure functions over world rows: there is no SQL here.
 * Every SQL predicate becomes a row test; SQL equality against NULL is false (`eq`). Ordering is byte order on full_name, ties by id.
 * Held to OneHR's own Python by scripts/onehr-parity/yearend_4d.py and (part 2) test/onehr-yearend-4d.test.ts.
 */

/** The tables these rules read, as rows (synthetic in tests). A missing table is empty. */
export interface UnitWorld {
  users: readonly Obj[];
  calib_bu_groups?: readonly Obj[]; calib_bu_panels?: readonly Obj[]; calib_bu_group_units?: readonly Obj[]; calib_bu_group_people?: readonly Obj[];
  calib_bu_group_left?: readonly Obj[]; calib_bu_group_out?: readonly Obj[]; calib_unit_joins?: readonly Obj[]; buceo_seats?: readonly Obj[];
  org_bg_display?: readonly Obj[]; org_units?: readonly Obj[]; cycles?: readonly Obj[]; pm_calibration_sessions?: readonly Obj[]; calibration_sessions?: readonly Obj[];
}
/** OneHR's per-request dict (`_req_cache`): null = no request, so nothing is remembered (a throwaway dict). */
export type ReqCache = Map<string, unknown> | null;
/** `calibu` = `calib_unit_live()` (the Calibration BU feature, ONEHR_CALIBU). */
export interface UnitEnv { w: UnitWorld; calibu: boolean; cache: ReqCache }

const eq = (a: unknown, b: unknown): boolean => a !== null && a !== undefined && a === b; // SQL `=`: NULL equals nothing
const py = (v: unknown): boolean => v !== null && v !== undefined && v !== 0 && v !== ''; // Python truthiness of an id or text
/** SQLite TRIM(x) removes SPACES only (not tabs or newlines). */
const sqlTrim = (s: unknown): string => String(s ?? '').replace(/^ +| +$/g, '');

/** Reads through the per-request cache: a key already there answers (also a cached null); no request, no cache. */
function cached<T>(c: ReqCache, key: string, read: () => T): T {
  if (c === null) return read();
  if (!c.has(key)) c.set(key, read());
  return c.get(key) as T;
}

// ---- display names ----
export interface DisplayMaps { bg: Map<string, string>; co: Map<string, string> }
/** org_display_map: only a non-blank preferred name (TRIM != '') is kept. */
export function orgDisplayMap(w: UnitWorld): DisplayMaps {
  const keep = (r: Obj) => r.preferred_name !== null && r.preferred_name !== undefined && sqlTrim(r.preferred_name) !== '';
  return {
    bg: new Map((w.org_bg_display ?? []).filter(keep).map((r) => [r.business_group as string, r.preferred_name as string])),
    co: new Map((w.org_units ?? []).filter(keep).map((r) => [`${r.business_group}\u0000${r.company}`, r.preferred_name as string])),
  };
}
/** org_display_map(db) as one request reads it: built once per request (`env.cache`, key `__disp`), so a rename inside the same request still shows the old name; no request, built fresh. */
export function displayMapOf(env: UnitEnv): DisplayMaps { return cached(env.cache, '__disp', () => orgDisplayMap(env.w)); }
/** display_bg: the preferred name, else proper_name; a falsy bg comes back as it is. */
export function displayBg(m: DisplayMaps, bg: string | null | undefined): string | null | undefined {
  return !py(bg) ? bg : m.bg.get(bg as string) || properName(bg);
}
/** display_company. */
export function displayCompany(m: DisplayMaps, bg: string | null | undefined, company: string | null | undefined): string | null | undefined {
  return !py(company) ? company : m.co.get(`${bg}\u0000${company}`) || properName(company);
}
/** _join_label: "A" / "A and B" / "A, B and C" in display names. */
export function joinLabel(m: DisplayMaps, bg: string, members: readonly string[]): string {
  if (!members.length) throw Object.assign(new Error('_join_label: no members'), { name: 'IndexError' }); // Python raises IndexError on members[-1]
  const names = members.map((x) => displayCompany(m, bg, x) || x);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
/** bu_group_label: its own copy that applies display_company (the lock service's `buGroupLabel` stays as the 4c callers read it). */
export function buGroupLabelShown(m: DisplayMaps, bg: string, g: { name: string; units?: readonly string[]; company: string }): string {
  const us = g.units && g.units.length ? g.units : [g.company];
  return `${g.name} · ${us.length <= 2 ? us.map((c) => displayCompany(m, bg, c) || c).join(' and ') : `${us.length} units`}`;
}

// ---- the unit joined with others ----
export interface CalibJoin { lead: string; members: string[]; label: string; curve_of: string }
// x-x20 weakness: byteCompare orders by UTF-8 bytes where a plain `<` orders by UTF-16 units; they differ only above U+E000 against astral characters, which no oracle case holds.
/** calib_join: needs a cycle, bg and company; cached per request under `_cj_<cid>_<bg>_<company>`. */
export function calibJoin(env: UnitEnv, cid: number | null, bg: string | null | undefined, company: string | null | undefined): CalibJoin | null {
  if (!(py(cid) && py(bg) && py(company))) return null;
  return cached(env.cache, `_cj_${cid}_${bg}_${company}`, () => {
    const all = env.w.calib_unit_joins ?? [];
    const r = all.find((x) => x.cycle_id === cid && x.business_group === bg && x.company === company);
    if (!r) return null;
    const rows = all.filter((x) => x.cycle_id === cid && x.business_group === bg && x.lead === r.lead).sort((a, b) => byteCompare(a.company, b.company));
    const mem = [r.lead as string, ...rows.map((x) => x.company as string).filter((m) => m !== r.lead)];
    if (mem.length <= 1) return null;
    const cof = rows.find((x) => py(x.curve_of))?.curve_of as string | undefined;
    return { lead: r.lead as string, members: mem, label: joinLabel(displayMapOf(env), bg as string, mem), curve_of: cof !== undefined && mem.includes(cof) ? cof : (r.lead as string) };
  });
}

// ---- who calibrates a person: the unit on file, or the Calibration BU ----
/** calib_bg_sql / calib_unit_sql on a row. */
export function calibBgOf(env: UnitEnv, u: Obj): string | null {
  return env.calibu ? (py(u.calib_company) ? ((u.calib_business_group as string | null) ?? null) : (u.business_group ?? '')) : (u.business_group ?? null);
}
export function calibUnitOf(env: UnitEnv, u: Obj): string | null {
  return env.calibu ? (py(u.calib_company) ? u.calib_company : (u.company ?? '')) : (u.company ?? null);
}
/** calib_pool_sql(bg, units) as a row test. */
export function calibPool(env: UnitEnv, bg: string, units: readonly string[]): (u: Obj) => boolean {
  const inUnits = (c: unknown) => typeof c === 'string' && units.includes(c);
  return env.calibu
    ? (u) => (eq(u.business_group, bg) && inUnits(u.company) && !py(u.calib_company)) || (eq(u.calib_business_group, bg) && inUnits(u.calib_company))
    : (u) => eq(u.business_group, bg) && inUnits(u.company);
}

// ---- seats ----
/** buceo_seats(db, uid): [bg, company] pairs in (bg, company) byte order; cached per request under `_bus_<uid>`. */
export function buceoSeats(env: UnitEnv, uid: number): [string, string][] {
  return cached(env.cache, `_bus_${uid}`, () => (env.w.buceo_seats ?? []).filter((r) => r.user_id === uid)
    .map((r) => [r.business_group, r.company] as [string, string])
    .sort((a, b) => byteCompare(a[0], b[0]) || byteCompare(a[1], b[1])));
}
/** is_buceo_of: a seat row, else (only when the person has NO seat row) the person's own columns. No app context (`hasContext` false): the columns alone. */
export function isBuceoOf(env: UnitEnv, u: Obj | null | undefined, bg: string, company: string, hasContext = true): boolean {
  if (!u) return false;
  if (!hasContext) return u.buceo_bg === bg && u.buceo_company === company;
  let seats = buceoSeats(env, u.id);
  if (!seats.length) seats = py(u.buceo_bg) && py(u.buceo_company) ? [[u.buceo_bg, u.buceo_company]] : [];
  return seats.some(([b, c]) => b === bg && c === company);
}
/** is_bgceo_of. */
export const isBgceoOf = (u: Obj | null | undefined, bg: string): boolean => !!u && u.bgceo_bg === bg;
/** bgceo_box_sql: no one holding the BG CEO seat of their own group (no TRIM: a space-only bgceo_bg equal to the group counts). SQL is three-valued: `NOT (seat AND bgceo_bg = business_group)` with a seat and a NULL business_group is NOT (true AND NULL) = NULL, which a WHERE rejects, so that person is out too. */
/** Python's bgceo_box_sql() is NULL (not false) for a NULL business_group with a seat; a WHERE rejects both. Only AND it: a reader of `NOT bgceo_box_sql()` must not write `!bgceoBox(u)`. */
export const bgceoBox = (u: Obj): boolean => !(py(u.bgceo_bg) && eq(u.bgceo_bg, u.business_group)) && !(py(u.bgceo_bg) && (u.business_group === null || u.business_group === undefined));

// ---- calibration groups held in a unit ----
export interface UnitIdx { env: UnitEnv; active: Obj[]; kept: Map<number, boolean>; tags: Map<number, string | null> }
/** The active groups and whether each is kept (`_bu_kept_sql`), read once per call. */
export function unitIndex(env: UnitEnv): UnitIdx {
  const active = (env.w.calib_bu_groups ?? []).filter((g) => g.active === 1) as Obj[];
  const kept = new Map(active.map((g) => [g.id as number, keptSelf(env.w as never, groupScopeKey(g.id as number))] as const));
  return { env, active, kept, tags: new Map((env.w.calib_bu_panels ?? []).filter((p) => p.active === 1).map((p) => [p.id as number, p.tag as string | null] as const)) };
}
/** `(g.calibrator_id <> u.id OR kept(g))`: SQL, so a NULL calibrator is held back unless kept. */
const mayHold = (i: UnitIdx, g: Obj, uid: number): boolean => (g.calibrator_id !== null && g.calibrator_id !== undefined && g.calibrator_id !== uid) || i.kept.get(g.id) === true;
const rows = (r: readonly Obj[] | undefined) => r ?? [];

/** _bu_left_tier_sql: no group names them and none holds their department in their own unit, so "Everyone left" decides. */
export function buLeftTier(i: UnitIdx, u: Obj): boolean {
  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u); const dept = sqlTrim(u.department);
  const w = i.env.w;
  const named = i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_people).some((p) => p.group_id === g.id && p.user_id === u.id && eq(p.business_group, bg)));
  const held = i.active.some((g) => rows(w.calib_bu_group_units).some((x) => x.group_id === g.id && eq(x.business_group, bg) && eq(x.company, co) && x.department === dept));
  return !named && !held;
}
/** bu_grouped_sql: a group holds their department (and has not left them out), or names them, or took everyone left and nobody else holds them. */
export function buGrouped(i: UnitIdx, u: Obj): boolean {
  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u); const dept = sqlTrim(u.department);
  const w = i.env.w;
  const byDept = i.active.some((g) => mayHold(i, g, u.id)
    && rows(w.calib_bu_group_units).some((x) => x.group_id === g.id && eq(x.business_group, bg) && eq(x.company, co) && x.department === dept)
    && !rows(w.calib_bu_group_out).some((o) => o.group_id === g.id && o.user_id === u.id));
  if (byDept) return true;
  if (i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_people).some((p) => p.group_id === g.id && p.user_id === u.id && eq(p.business_group, bg)))) return true;
  return i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_left).some((l) => l.group_id === g.id && eq(l.business_group, bg) && eq(l.company, co))) && buLeftTier(i, u);
}
/** _bu_group_member_on / bu_group_member_sql for ONE group id: whether `u` is in that group (any group row, active or not, as `kg_`). */
export function buGroupMember(i: UnitIdx, gid: number, u: Obj): boolean {
  const w = i.env.w; const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u); const dept = sqlTrim(u.department);
  const kg = rows(w.calib_bu_groups).find((g) => g.id === gid);
  if (!kg) return false;
  const kept = keptSelf(w as never, groupScopeKey(gid));
  if (!((kg.calibrator_id !== null && kg.calibrator_id !== undefined && kg.calibrator_id !== u.id) || kept)) return false;
  if (rows(w.calib_bu_group_people).some((p) => p.group_id === gid && p.user_id === u.id)) return true;
  const deptHeld = rows(w.calib_bu_group_units).some((x) => x.group_id === gid && eq(x.company, co) && eq(x.business_group, bg) && x.department === dept)
    && !rows(w.calib_bu_group_out).some((o) => o.group_id === gid && o.user_id === u.id)
    && !i.active.some((g) => mayHold(i, g, u.id) && rows(w.calib_bu_group_people).some((p) => p.group_id === g.id && p.user_id === u.id && eq(p.business_group, bg)));
  if (deptHeld) return true;
  return rows(w.calib_bu_group_left).some((l) => l.group_id === gid && eq(l.company, co) && eq(l.business_group, bg)) && buLeftTier(i, u);
}
/** bgcfo_to_bgceo_sql: the calibrator of an active BGCFO group of their own group, who sits in no group of a unit. */
export function bgcfoToBgceo(i: UnitIdx, u: Obj): boolean {
  const bg = calibBgOf(i.env, u);
  return i.active.some((g) => g.calibrator_id === u.id && eq(g.business_group, bg) && i.tags.get(g.panel_id) === 'BGCFO') && !buGrouped(i, u);
}
/** buceo_box_sql: no one holding a BU CEO seat of their own unit, and no BGCFO calibrator of their group. */
export function buceoBox(i: UnitIdx, u: Obj): boolean {
  const bg = calibBgOf(i.env, u); const co = calibUnitOf(i.env, u);
  return !rows(i.env.w.buceo_seats).some((s) => s.user_id === u.id && eq(s.business_group, bg) && eq(s.company, co)) && !bgcfoToBgceo(i, u);
}
/** bu_group(db, gid): an ACTIVE group only; an id that is not a whole number reads as none. */
export function buGroupOf(env: UnitEnv, gid: unknown): Obj | null {
  const n = typeof gid === 'number' ? gid : typeof gid === 'string' && /^\s*[+-]?[0-9]+\s*$/.test(gid) ? Number(gid.trim()) : NaN;
  return Number.isNaN(n) ? null : (env.w.calib_bu_groups ?? []).find((g) => g.id === n && g.active === 1) ?? null;
}

// ---- the tiers' people ----
/** The period population over a set of rows: what the store gives (`inPopulation` with bgceoBox false, a `pm_kpi_targets` row). */
export type PopFilter = (users: readonly Obj[]) => Obj[];
/** The period population over rows, as the store reads it: `inPopulation` (bgceoBox off) and a `pm_kpi_targets` row in this cycle (`targets` = that cycle's subject ids). */
export const pmPopulation = (facts: PopulationFacts, targets: ReadonlySet<unknown>): PopFilter => (users) => users.filter((u) => inPopulation(u, facts, { bgceoBox: false }) && targets.has(u.id));
/** The people of a calibration group where the where-set reads them: `bu_group_member_sql` AND `business_group = ?` (the group's own business group). */
export function groupPeople(env: UnitEnv, bg: string, gid: number): Obj[] {
  const i = unitIndex(env);
  return env.w.users.filter((x) => x.business_group === bg && buGroupMember(i, gid, x));
}
/** Python's `kw["name"]`: a missing key is a KeyError, never undefined. */
const need = (kw: Record<string, unknown>, k: string): unknown => { if (!(k in kw)) throw Object.assign(new Error(`KeyError: ${k}`), { name: 'KeyError' }); return kw[k]; };
/** `_pm_calib_scope_key(tier, ...)`: hod = str(hod_id); the unit = the group's key (a truthy grp), else the unit's name; a group = str(group_id); else the bg. A key the tier reads and the call lacks is a KeyError. */
export function calibScopeKey(tier: string, kw: { hod_id?: unknown; grp?: unknown; company?: unknown; group_id?: unknown; bg?: unknown }): unknown {
  if (tier === 'hod') return hodScopeKey(need(kw, 'hod_id') as never);
  if (tier === 'buceo') return kw.grp ? groupScopeKey(kw.grp as number) : need(kw, 'company');
  if (tier === 'group') return String(need(kw, 'group_id'));
  return need(kw, 'bg');
}
// `|| a.id - b.id` is a stated TS choice: Postgres gives no stable order among tied names, SQLite's ORDER BY full_name leaves ties in rowid order, which is id order here.
const byName = (a: Obj, b: Obj): number => byteCompare(a.full_name, b.full_name) || a.id - b.id;
/** The plain-unit where-set (`calib_pool` AND NOT `bu_grouped` AND `buceo_box`), wider than the population. */
export function unitWhere(env: UnitEnv, bg: string, units: readonly string[]): Obj[] {
  const i = unitIndex(env); const pool = calibPool(env, bg, units);
  return env.w.users.filter((u) => pool(u) && !buGrouped(i, u) && buceoBox(i, u));
}
/** The BG CEO where-set: the group's people but its own seat holder. */
export const bgWhere = (env: UnitEnv, bg: string): Obj[] => env.w.users.filter((u) => eq(u.business_group, bg) && bgceoBox(u));
/** Population of a where-set: not an admin, in the period population, in byte order on full_name. */
export function populationOf(where: readonly Obj[], pop: PopFilter): Obj[] {
  return pop(where.filter((u) => u.role !== null && u.role !== undefined && u.role !== 'admin')).sort(byName);
}
/** bu_unit_others: the people of these units whom a calibration group holds, under the period population. Returns [] with no units or no active group. */
export function buUnitOthers(env: UnitEnv, bg: string, units: readonly string[], pop: PopFilter): Obj[] {
  const i = unitIndex(env);
  if (!units.length || !i.active.length) return [];
  const pool = calibPool(env, bg, units);
  return populationOf(env.w.users.filter((u) => pool(u) && buGrouped(i, u)), pop);
}
