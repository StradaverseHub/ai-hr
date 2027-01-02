/**
 * MY pack reference-data seeding (ADR-0080 rung 5c, D5 / ADR-0079). The jurisdiction-shaped rows a
 * new tenant needs — the statutory leave-type catalog and the national + state public-holiday
 * calendar — moved BEHIND the pack interface (`CountryPack.seedReferenceData`). db/provision.ts and
 * db/seed.ts invoke this through the registry (`requirePackFor(country).seedReferenceData(...)`)
 * instead of importing `localization/my` directly.
 *
 * Behaviour is byte-identical to the loops that previously lived inline in db/provision.ts
 * `seedTenantCatalogs`: same insert order (leave types first, then national holidays, then the
 * state-specific subset), same column mapping, same returned `leaveTypeIds` map. Generic seeding
 * (profile-option catalogs) stays in db/provision.ts — only the country-shaped rows live here.
 */
import type { Tx } from '../../db/client';
import { holiday, leaveType } from '../../db/schema';
import { seededLeaveTypeAiSensitive } from '../../core/ai-sensitive-names';
import { leaveTypeStartsReplacingAnnualLeave } from '../../lib/leave-annual-replacement';
import { leaveCategoryFor } from '../../lib/leave-category';
import { NEW_LEAVE_TYPE_MINIMUM } from '../../lib/leave-durations';
import { unpaidLeaveColumns } from '../../lib/leave-entitlement-type';
import { MY_LEAVE_TYPES } from './leave';
import { MY_HOLIDAY_CALENDARS } from './holidays';
import { packHolidayValues } from '../../core/holiday-pack-rows';
import { todayInKualaLumpur } from '../../lib/hr-date';

/**
 * Seed the MY leave-type catalog + public-holiday calendar for one tenant. Tenant-scoped tables
 * (leave_type / holiday carry a tenant_id and NO company_id), so this runs ONCE per customer no
 * matter how many companies it has. Returns the created leave-type ids by code.
 */
export async function seedReferenceDataMY(tx: Tx, tenantId: string): Promise<Record<string, string>> {
  const leaveTypeIds: Record<string, string> = {};
  for (const lt of MY_LEAVE_TYPES) {
    const [row] = await tx
      .insert(leaveType)
      .values({
        tenantId,
        // ADR-0077 slice 5 — stated, never defaulted. A pack seeding through the column default would
        // attribute its rows to whatever the default happens to be, which is the whole failure the
        // country dimension exists to stop.
        country: 'MY',
        code: lt.code,
        name: lt.name,
        paid: lt.paid,
        // d5444f97 (D4): every other type keeps the column defaults, as before.
        ...(lt.noBalance ? { entitlementType: 'none' as const, ...unpaidLeaveColumns({ ticked: !lt.paid, noBalance: true, wasNoBalance: true }) } : {}),
        counting: lt.counting,
        eligibility: lt.eligibility ?? null,
        requiresDocument: lt.requiresDocument ?? false,
        i18n: lt.i18n ?? null,
        // AI-native S6b: the frozen word-list rule migration 9500 applied to existing tenants, so a new tenant's
        // catalogue is marked exactly as an existing tenant's was (core/ai-sensitive-names.ts).
        aiSensitive: seededLeaveTypeAiSensitive(lt.name, lt.i18n ?? null),
        // 030d6d8d: the category the one rule (lib/leave-category.ts) gives the type's name, as migration 10030 placed
        // an existing tenant's catalogue. The catalogue carries no role, so the name decides.
        category: leaveCategoryFor({ role: null, name: lt.name }),
        // 54667f1a (D8): full days only, until HR says otherwise.
        minDaysPerApplication: NEW_LEAVE_TYPE_MINIMUM,
        // a57a182b (D1): the rule migration 11220 applied to existing tenants. The catalogue carries no role, so the code decides.
        replacesAnnualLeave: leaveTypeStartsReplacingAnnualLeave({ role: null, code: lt.code, entitlementType: lt.noBalance ? 'none' : 'balance' }),
      })
      .returning({ id: leaveType.id });
    leaveTypeIds[lt.code] = row.id;
  }

  // National (state null = applies everywhere) then the state-specific subset (ADR-0038 2C), for the current year and
  // the next (0c726f32): a customer provisioned in December starts with next year's published calendar too. A year with
  // no published table (MY_HOLIDAY_CALENDARS) adds nothing. One insert: a new tenant has no employees yet, so the
  // replacement-holiday re-queue each row fires (migration 0547) has nothing to queue.
  const rows = seedHolidayYears(todayInKualaLumpur()).flatMap((year) => {
    const calendar = MY_HOLIDAY_CALENDARS[year];
    return calendar ? [...calendar.national, ...calendar.state].map((h) => ({ tenantId, ...packHolidayValues(h) })) : [];
  });
  // 2f9fa1de (migration 10230): the state rows of a holiday the table publishes for several states share one set id,
  // so the Holidays list shows it once; national rows and a one-state holiday stay a set of their own row (NULL).
  const perHoliday = new Map<string, number>();
  for (const r of rows) if (r.state !== null) perHoliday.set(`${r.holidayDate}|${r.name}`, (perHoliday.get(`${r.holidayDate}|${r.name}`) ?? 0) + 1);
  const setIds = new Map([...perHoliday].filter(([, n]) => n > 1).map(([key]) => [key, globalThis.crypto.randomUUID()] as const));
  const withSets = rows.map((r) => ({ ...r, holidaySetId: r.state !== null ? (setIds.get(`${r.holidayDate}|${r.name}`) ?? null) : null }));
  if (withSets.length) await tx.insert(holiday).values(withSets);

  return leaveTypeIds;
}

/** 0c726f32 — the years provisioning seeds: the current HR year (lib/hr-date, Kuala Lumpur) and the next. */
export function seedHolidayYears(today: string): number[] {
  const year = Number(today.slice(0, 4));
  return [year, year + 1];
}
