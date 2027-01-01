/**
 * The roster check: what OneHR still needs after ai-hr's employee or movement import. Read only. ai-hr's import
 * owns the file and every write; this reads the data as it stands, so it covers a change made any way.
 * The super admin alone, like the imports.
 */
import { inArray, sql } from 'drizzle-orm';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext, Tx } from '../../../db/client';
import { company } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { ADMIN_REFUSAL } from './access';
import { loadAccess } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { getAdminList, type AdminList } from './admin-lists';
import { calibrationPlace, currentSeatsTx } from './cycle-readiness-service';
import { onehrEmployment } from './employment-projection';
import { ImportRefusal } from './imports-model';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx } from './people-find-service';

export type UnitGap = { companyId: string; name: string; people: number; noHod: number; noCalibration: boolean };
export type LeaverSeat = {
  employmentId: string; name: string; code: string | null; leftOn: string;
  seat: 'bu_ceo' | 'bg_ceo' | 'group_chief' | 'hod'; unit: string | null; people: number | null;
};
export type RosterCheck = {
  noLineManager: AdminList; notFollowed: AdminList;
  /** Null when no cycle is active: who takes part is not known. */
  units: UnitGap[] | null;
  leavers: LeaverSeat[];
};

/** Everyone with a head of department in service today. */
export const withHodTx = async (tx: Tx, today: string) => new Set([...await tx.execute<{ id: string }>(sql`
  select h.subject_employment_id as id from performance_hod_assignment h
  join app.onehr_employment m on m.id = h.hod_employment_id
  where h.tenant_id = app.current_tenant_id() and h.valid_from <= ${today}::date
    and (h.valid_to is null or h.valid_to > ${today}::date)
    and (m.terminated_on is null or m.terminated_on > ${today}::date)`)].map((r) => r.id));

export async function rosterCheck(ctx: SessionContext): Promise<RosterCheck> {
  const own = await withPerformanceTenant(ctx, async (tx) => {
    if (!(await loadAccess(tx, ctx)).isSuper) throw new ImportRefusal(ADMIN_REFUSAL);
    const today = todayInKualaLumpur();
    const cycleId = (await adminHomeTx(tx)).active?.id ?? null;

    let units: UnitGap[] | null = null;
    if (cycleId) {
      const taking = (await assessmentParticipantsTx(tx, cycleId)).filter((p) => p.takingPart);
      const withHod = await withHodTx(tx, today);
      const seats = await currentSeatsTx(tx, today);
      const ids = [...new Set(taking.map((p) => p.companyId))];
      const found = ids.length
        ? await tx.select({ id: company.id, name: company.legalName, parent: company.parentCompanyId }).from(company).where(inArray(company.id, ids))
        : [];
      units = found.map((c) => {
        const people = taking.filter((p) => p.companyId === c.id);
        return {
          companyId: c.id, name: c.name, people: people.length,
          noHod: people.filter((p) => !withHod.has(p.employmentId)).length,
          noCalibration: !calibrationPlace(seats, c.id, c.parent),
        };
      }).filter((u) => u.noHod || u.noCalibration).sort((a, b) => a.name.localeCompare(b.name));
    }

    const held = [...await tx.execute<{
      employmentId: string; leftOn: string; seat: LeaverSeat['seat']; companyId: string | null; unit: string | null; people: number | null;
    }>(sql`select employment_id as "employmentId", left_on::text as "leftOn", seat, company_id as "companyId",
      unit_name as unit, people from app.onehr_leaver_seats()`)];
    let leavers: LeaverSeat[] = [];
    if (held.length) {
      const e = onehrEmployment;
      const ids = JSON.stringify([...new Set(held.map((h) => h.employmentId))]);
      const people = new Map((await adminPeopleTx(tx, today, {},
        sql`${e.id} in (select v::uuid from jsonb_array_elements_text(${ids}::jsonb) v)`)).map((r) => [r.id, r]));
      const companyIds = [...new Set(held.flatMap((h) => h.companyId ?? []))];
      const names = new Map(companyIds.length
        ? (await tx.select({ id: company.id, name: company.legalName }).from(company).where(inArray(company.id, companyIds))).map((c) => [c.id, c.name])
        : []);
      leavers = held.map((h) => ({
        employmentId: h.employmentId, name: people.get(h.employmentId)?.name ?? '', code: people.get(h.employmentId)?.code ?? null,
        leftOn: h.leftOn, seat: h.seat, unit: h.companyId ? names.get(h.companyId) ?? null : h.unit, people: h.people,
      })).sort((a, b) => a.name.localeCompare(b.name));
    }
    return { units, leavers };
  });
  // The two lists OneHR's admin pages already open: the same readers, so a count never differs.
  const [noLineManager, notFollowed] = await Promise.all([getAdminList(ctx, 'ready-no-lm'), getAdminList(ctx, 'profile-refused')]);
  if (!noLineManager || !notFollowed) throw new ImportRefusal(ADMIN_REFUSAL);
  return { ...own, noLineManager, notFollowed };
}
