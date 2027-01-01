/**
 * a32e894e Stage 2 — CARRY FORWARD PER ENTITLEMENT TABLE. Pure and DB-free (client-safe), beside core/leave-compute.ts.
 *
 * THE OWNER'S DECISION (21 December 2026). Each entitlement table carries its own Carry Forward: a method (No Carry
 * Forward, Fixed Days, or Percentage of Leave Balance) and an expiry ("X months after year end" or "on a fixed date",
 * today's two options). Two tables of one leave type may differ, and changing one never touches another. This reverses
 * the July 2026 decision (9816a5ad / 7cd914b1) that carry forward lives once on the leave type, for carry only:
 * maximum balance, rounding and the earning method stay on the leave type.
 *
 * NOTHING CHANGES ON DAY ONE, AND NOTHING CHANGES SILENTLY AFTER IT:
 *  · migration 10370 seeds every table version with the carry its leave type resolves to today (`tableCarryFromRules`
 *    is the same rule, in TypeScript, for tables created afterwards);
 *  · the engines keep reading the LEAVE TYPE's carry until HR confirms that leave type, after a read-only comparison
 *    (core/table-carry.ts). The confirmation names the first leave year that uses the tables
 *    (`leave_type.carry_by_table_from_year`), which is always a leave year that has not opened yet;
 *  · `carryPolicyForOpening` is the ONE switch every carry reader asks, with the date the carried days were (or will
 *    be) posted. An un-switched type, or a year before the switch, gets the policy it was given back UNCHANGED (the
 *    same object), which is what makes every posted figure byte-identical to before this item.
 *
 * WHERE A TABLE'S CARRY IS FOUND. The entitlement resolver hands out a table's BAND, not the table. Each band object
 * belongs to exactly one table version (it is an element of that version's parsed `service_bands`), so the version's
 * carry is registered against its band objects when the row is read (core/entitlement-template.ts `toTemplateRow`)
 * and looked up here by identity. Nothing is copied or added to the band: what a band serialises to, and every
 * comparison of bands, is unchanged.
 */
import {
  applyLeaveTypeRules,
  bandCarryExpiry,
  bandCarryMax,
  hasAnyLeaveTypeRule,
  isValidMonthDay,
  parseCarryExpiry,
  policyFromTemplateBand,
  type CarryExpiry,
  type LeaveTypeRules,
  type ResolvedPolicy,
  type ServiceBand,
} from './leave-compute';

/** The three methods the owner named, in the order the screen offers them. */
export const TABLE_CARRY_METHODS = ['none', 'fixed', 'percent'] as const;
export type TableCarryMethod = (typeof TABLE_CARRY_METHODS)[number];
export function isTableCarryMethod(v: unknown): v is TableCarryMethod {
  return typeof v === 'string' && (TABLE_CARRY_METHODS as readonly string[]).includes(v);
}

/**
 * One table version's carry forward, as stored (entitlement_template.carry_*).
 *  · `days` — Fixed Days: the days carried by a service range that has no Carry Forward Days of its own (the table's
 *    existing per-range column decides wherever it is filled). Percentage: the most that may be carried by such a
 *    range; null or 0 = no limit. Ignored for No Carry Forward.
 *  · `percent` — Percentage only, 1..100.
 *  · expiry — the leave type's two options, stored exactly as the leave type stores them, and read through the same
 *    `parseCarryExpiry`: 'months' reads `expiryMonths`; 'date' reads the month/day pair; neither ⇒ never expires.
 */
export type TableCarry = {
  method: TableCarryMethod;
  days: number | null;
  percent: number | null;
  expiryMode: 'date' | 'months';
  expiryMonths: number | null;
  expiryMonth: number | null;
  expiryDay: number | null;
};

/** The stored columns, as drizzle selects them (numeric arrives as a string). */
export type TableCarryColumns = {
  carryMethod?: string | null;
  carryDays?: string | number | null;
  carryPercent?: string | number | null;
  carryExpiryMode?: string | null;
  carryExpiryMonths?: number | null;
  carryExpiryMonth?: number | null;
  carryExpiryDay?: number | null;
};

const finite = (v: string | number | null | undefined): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A stored row's carry, or null when the row has none (a version written before 10370 ran, or a bad method). */
export function tableCarryFromColumns(row: TableCarryColumns | null | undefined): TableCarry | null {
  if (!row || !isTableCarryMethod(row.carryMethod)) return null;
  const int = (v: number | null | undefined) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  return {
    method: row.carryMethod,
    days: finite(row.carryDays),
    percent: finite(row.carryPercent),
    expiryMode: row.carryExpiryMode === 'months' ? 'months' : 'date',
    expiryMonths: int(row.carryExpiryMonths),
    expiryMonth: int(row.carryExpiryMonth),
    expiryDay: int(row.carryExpiryDay),
  };
}

/** The columns a writer stores for one carry (the inverse of `tableCarryFromColumns`). */
export function tableCarryColumns(c: TableCarry | null): {
  carryMethod: TableCarryMethod | null;
  carryDays: string | null;
  carryPercent: string | null;
  carryExpiryMode: 'date' | 'months' | null;
  carryExpiryMonths: number | null;
  carryExpiryMonth: number | null;
  carryExpiryDay: number | null;
} {
  if (!c) {
    return { carryMethod: null, carryDays: null, carryPercent: null, carryExpiryMode: null, carryExpiryMonths: null, carryExpiryMonth: null, carryExpiryDay: null };
  }
  return {
    carryMethod: c.method,
    carryDays: c.days == null ? null : c.days.toFixed(2),
    carryPercent: c.percent == null ? null : c.percent.toFixed(2),
    carryExpiryMode: c.expiryMode,
    carryExpiryMonths: c.expiryMonths,
    carryExpiryMonth: c.expiryMonth,
    carryExpiryDay: c.expiryDay,
  };
}

/**
 * THE SEED: the carry a leave type resolves to TODAY, expressed as a table carry. Migration 10370 runs this rule in
 * SQL for every table version that exists; `createEntitlementTemplate` runs it for a table created afterwards without
 * a carry of its own. Same branches as the engine (`applyLeaveTypeRules` + `carryEnabled`):
 *  · a leave type with rules of its own: off ⇒ No Carry Forward; a percentage ⇒ Percentage (its maximum, when set,
 *    becomes the table's limit); otherwise Fixed Days of its maximum. The expiry is copied as stored.
 *  · a leave type with NO rules of its own reads each band's own Carry Forward Days today, so the seed is Fixed Days
 *    with no table figure: every range keeps its own figure, and a range without one carries 0, as now. The expiry
 *    such a type read per range has no table equivalent; the comparison shows any difference before a switch.
 */
export function tableCarryFromRules(rules: LeaveTypeRules | null | undefined): TableCarry {
  const none = { expiryMode: 'date' as const, expiryMonths: null, expiryMonth: null, expiryDay: null };
  if (!hasAnyLeaveTypeRule(rules)) return { method: 'fixed', days: null, percent: null, ...none };
  const r = rules as LeaveTypeRules;
  const max = Math.max(0, finite(r.carryForwardMax ?? null) ?? 0);
  const pctRaw = finite(r.carryForwardPercent ?? null);
  const pct = pctRaw == null ? null : Math.min(100, Math.max(0, pctRaw));
  const enabled = (pct ?? 0) > 0 || (typeof r.carryForwardEnabled === 'boolean' ? r.carryForwardEnabled : max > 0);
  const expiry = {
    expiryMode: r.carryForwardExpiryMode === 'months' ? ('months' as const) : ('date' as const),
    expiryMonths: validMonths(r.carryForwardExpiryMonths ?? null),
    ...validMonthDay(r.carryForwardExpiryMonth ?? null, r.carryForwardExpiryDay ?? null),
  };
  if (!enabled) return { method: 'none', days: null, percent: null, ...expiry };
  if ((pct ?? 0) > 0) return { method: 'percent', days: max > 0 ? max : null, percent: pct, ...expiry };
  return { method: 'fixed', days: max, percent: null, ...expiry };
}

function validMonths(v: number | null): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 12 ? v : null;
}
function validMonthDay(m: number | null, d: number | null): { expiryMonth: number | null; expiryDay: number | null } {
  return m != null && d != null && isValidMonthDay(Number(m), Number(d)) ? { expiryMonth: Number(m), expiryDay: Number(d) } : { expiryMonth: null, expiryDay: null };
}

/** The write-time rule. Returns the carry to store, or throws a sentence HR can act on. */
export function validateTableCarry(c: TableCarry): TableCarry {
  if (!isTableCarryMethod(c.method)) throw new Error('Choose how this table carries leave forward.');
  const days = c.method === 'none' ? null : c.days;
  if (days != null && (!Number.isFinite(days) || days < 0 || days > 999)) {
    throw new Error('Carry forward days must be between 0 and 999.');
  }
  if (days != null && Math.abs(days * 2 - Math.round(days * 2)) > 1e-9) {
    throw new Error('Carry forward days must be in steps of 0.5.');
  }
  if (c.method === 'percent') {
    if (c.percent == null || !Number.isFinite(c.percent) || c.percent <= 0 || c.percent > 100) {
      throw new Error('The carry forward percentage must be more than 0 and at most 100.');
    }
  }
  if (c.expiryMode === 'months' && (c.expiryMonths == null || validMonths(c.expiryMonths) == null)) {
    throw new Error('Carried leave can expire 1 to 12 months after the year ends.');
  }
  if (c.expiryMode === 'date' && (c.expiryMonth != null || c.expiryDay != null)) {
    if (c.expiryMonth == null || c.expiryDay == null || !isValidMonthDay(c.expiryMonth, c.expiryDay)) {
      throw new Error('The carry forward expiry date must be a real day of the year.');
    }
  }
  return {
    method: c.method,
    days: c.method === 'none' ? null : days,
    percent: c.method === 'percent' ? c.percent : null,
    expiryMode: c.expiryMode,
    expiryMonths: c.expiryMode === 'months' ? c.expiryMonths : null,
    expiryMonth: c.expiryMode === 'date' ? c.expiryMonth : null,
    expiryDay: c.expiryMode === 'date' ? c.expiryDay : null,
  };
}

/** Whether two carries are the same setting: what a choice does not use (the months of a fixed date, everything but the method of No
 *  Carry Forward) is stored for some leave types and never for a table, so it does not count. */
export function sameTableCarry(a: TableCarry | null, b: TableCarry | null): boolean {
  if (!a || !b) return a === b;
  if (a.method !== b.method) return false;
  if (a.method === 'none') return true;
  const [x, y] = [a, b].map((c) => JSON.stringify([c.days, c.method === 'percent' ? c.percent : null, tableCarryExpirySummary(c)]));
  return x === y;
}

// ── Which table a band belongs to ────────────────────────────────────────────────────────────────────

const carryByBand = new WeakMap<object, TableCarry>();

/** Called where a table version row is read: its bands answer `tableCarryOfBand` with this version's carry. */
export function registerTableCarry(bands: unknown, carry: TableCarry | null): void {
  if (!carry || !Array.isArray(bands)) return;
  for (const b of bands) if (b && typeof b === 'object') carryByBand.set(b, carry);
}

/** The carry of the table version a resolved band came from, or null (no table, or a version with no carry). */
export function tableCarryOfBand(band: ServiceBand | null | undefined): TableCarry | null {
  return band && typeof band === 'object' ? (carryByBand.get(band) ?? null) : null;
}

// ── The switch ───────────────────────────────────────────────────────────────────────────────────────

/** The leave type's switch, as `leaveTypeRuleColumns` selects it (`leave_type.carry_by_table_from_year`). */
export type CarrySwitch = { carryByTableFromYear?: number | null };

/**
 * Does carry forward posted (or expiring) for a leave year that opens on `openingDate` come from the tables? Only
 * for a confirmed leave type, and only from the confirmed leave year onwards: the leave year is named by the calendar
 * year its opening falls in, so an opening already behind the switch keeps the leave type's rule for good.
 */
export function carryByTableApplies(sw: CarrySwitch | null | undefined, openingDate: string): boolean {
  const from = sw?.carryByTableFromYear;
  if (from == null || !Number.isInteger(from)) return false;
  const year = Number(openingDate.slice(0, 4));
  return Number.isInteger(year) && year >= from;
}

/** The carry part of a policy, as one table version and one of its bands resolve it. */
export type TableCarryPolicy = Pick<ResolvedPolicy, 'carryMax' | 'carryPercent' | 'carryForwardEnabled' | 'carryExpiry'>;

export function tableCarryPolicy(c: TableCarry, band: ServiceBand | null | undefined): TableCarryPolicy {
  // A range's own expiry date (9d8cf621) outranks the table's, exactly as a range's Carry Forward Days does, which is
  // also how a leave type with no rule of its own reads it today (policyFromTemplateBand): the seed stays at parity.
  const carryExpiry: CarryExpiry | null =
    bandCarryExpiry(band) ??
    parseCarryExpiry({
      carryForwardExpiryMode: c.expiryMode,
      carryForwardExpiryMonths: c.expiryMonths ?? undefined,
      carryForwardExpiryMonth: c.expiryMonth ?? undefined,
      carryForwardExpiryDay: c.expiryDay ?? undefined,
    });
  // The range's own Carry Forward Days first (the owner's "Fixed Days: the table's existing Carry Forward Days
  // column, per service range"), then the table's figure for ranges without one.
  const rangeDays = bandCarryMax(band) ?? Math.max(0, c.days ?? 0);
  if (c.method === 'none') return { carryMax: 0, carryPercent: null, carryForwardEnabled: false, carryExpiry };
  if (c.method === 'percent') {
    const pct = c.percent == null ? null : Math.min(100, Math.max(0, c.percent));
    if (pct == null || pct <= 0) return { carryMax: 0, carryPercent: null, carryForwardEnabled: false, carryExpiry };
    return { carryMax: rangeDays, carryPercent: pct, carryForwardEnabled: true, carryExpiry };
  }
  // Fixed with no table figure ("days set per range") leaves the switch to the range's figure, as a leave type with no
  // rule of its own does today (carry is on exactly when the range carries more than 0): undefined, not true, so
  // `carryEnabled` answers the same and a range without a figure posts no carry and no expiry, as now.
  return { carryMax: rangeDays, carryPercent: null, carryForwardEnabled: c.days == null ? undefined : true, carryExpiry };
}

/**
 * THE ONE SWITCH every carry reader asks: the policy whose carry applies to the leave year opening on `openingDate`.
 *
 * `pol` is the policy the reader already resolved (band + leave type rules); `band` is the band it resolved it from.
 * Returns `pol` itself — the same object, nothing recomputed — unless the leave type is switched for that year AND the
 * band's table has a carry; then a copy whose carry cap, percentage, on/off and expiry are the table's. Days, the
 * earning method, rounding and maximum balance are never touched.
 */
export function carryPolicyForOpening<P extends ResolvedPolicy | null>(
  pol: P,
  band: ServiceBand | null | undefined,
  sw: CarrySwitch | null | undefined,
  openingDate: string,
): P {
  if (pol == null || !carryByTableApplies(sw, openingDate)) return pol;
  const carry = tableCarryOfBand(band);
  if (!carry) return pol;
  return { ...pol, ...tableCarryPolicy(carry, band) };
}

/**
 * 7ee0135e revision 3 — the carry into a leave year is decided by the table IN FORCE ON THE DAY IT OPENED, while the days of
 * that year are split over two tables when a leave benefit date falls in it. So an engine that works with today's Job Grade's
 * band (`gradeBand`, the one `pol` came from) names the band in force on the opening day beside it.
 *
 * The same band — everybody without a leave benefit date after that day — is `carryPolicyForOpening`, the same object back.
 * Otherwise only the carry fields change: days, earning method, rounding and maximum balance stay the grade's.
 */
export function carryPolicyInForceOnOpening(
  pol: ResolvedPolicy | null,
  gradeBand: ServiceBand | null,
  inForce: ServiceBand | null,
  type: (LeaveTypeRules & CarrySwitch) | null | undefined,
  openingDate: string,
): ResolvedPolicy | null {
  if (pol == null || inForce == null || inForce === gradeBand) return carryPolicyForOpening(pol, gradeBand, type, openingDate);
  const opening = carryPolicyForOpening(applyLeaveTypeRules(policyFromTemplateBand(inForce), type), inForce, type, openingDate);
  if (opening == null) return pol;
  return { ...pol, carryMax: opening.carryMax, carryPercent: opening.carryPercent, carryForwardEnabled: opening.carryForwardEnabled, carryExpiry: opening.carryExpiry };
}

/** The same switch with the year check skipped: what a table WOULD carry. Read only by the comparison. */
export function tableCarryPolicyFor<P extends ResolvedPolicy | null>(pol: P, band: ServiceBand | null | undefined): P {
  if (pol == null) return pol;
  const carry = tableCarryOfBand(band);
  if (!carry) return pol;
  return { ...pol, ...tableCarryPolicy(carry, band) };
}

/** The table's carry in the words the screen uses: an i18n key and its values. */
export function tableCarrySummary(c: TableCarry | null): { key: 'carryNone' | 'carryFixed' | 'carryFixedRanges' | 'carryPercent' | 'carryPercentCapped' | 'carryUnset'; days?: number; percent?: number } {
  if (!c) return { key: 'carryUnset' };
  if (c.method === 'none') return { key: 'carryNone' };
  if (c.method === 'fixed') return c.days == null ? { key: 'carryFixedRanges' } : { key: 'carryFixed', days: c.days };
  return c.days != null && c.days > 0
    ? { key: 'carryPercentCapped', percent: c.percent ?? 0, days: c.days }
    : { key: 'carryPercent', percent: c.percent ?? 0 };
}

/** The expiry in the words the screen uses. */
export function tableCarryExpirySummary(c: TableCarry | null): { key: 'expiryNever' | 'expiryMonths' | 'expiryDate'; months?: number; month?: number; day?: number } {
  if (!c || c.method === 'none') return { key: 'expiryNever' };
  if (c.expiryMode === 'months') return c.expiryMonths != null ? { key: 'expiryMonths', months: c.expiryMonths } : { key: 'expiryNever' };
  return c.expiryMonth != null && c.expiryDay != null ? { key: 'expiryDate', month: c.expiryMonth, day: c.expiryDay } : { key: 'expiryNever' };
}

/**
 * The table form's Carry Forward fields (components/leave/table-carry-fields.tsx), read back. Undefined when the form
 * carried no Carry Forward section (marker `tableCarry=1` absent): the writer then keeps the table's carry, or seeds a
 * new table from its leave type. Blank numbers read as null; `validateTableCarry` decides what is acceptable.
 * The expiry choice 'never' is stored as a date expiry with no date, which `parseCarryExpiry` reads as never.
 */
export function tableCarryFromForm(get: (name: string) => string | null): TableCarry | undefined {
  if (get('tableCarry') !== '1') return undefined;
  const num = (name: string): number | null => {
    const raw = (get(name) ?? '').trim();
    if (raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : NaN;
  };
  const method = (get('carryMethod') ?? '').trim();
  const expiry = (get('carryExpiryMode') ?? '').trim();
  return {
    method: (isTableCarryMethod(method) ? method : '') as TableCarryMethod,
    days: num('carryDays'),
    percent: num('carryPercent'),
    expiryMode: expiry === 'months' ? 'months' : 'date',
    expiryMonths: expiry === 'months' ? num('carryExpiryMonths') : null,
    expiryMonth: expiry === 'date' ? num('carryExpiryMonth') : null,
    expiryDay: expiry === 'date' ? num('carryExpiryDay') : null,
  };
}
