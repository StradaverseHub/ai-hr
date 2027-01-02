// Who gets the Performance emails, as live OneHR has it (lp_leaders / lp_hods, ready_build, _redo_flush). Read only and
// batched: four reads make the world, the rest is worked out here. What this branch does not hold comes from AudienceFacts.
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { hodHasRole, type SeatWorld } from './core-seats';
import { seatWorldFrom } from './yearend-calibration-hod-model';

export type AudiencePerson = {
  id: number; appUserId: string | null; hodId: number | null; bgCeoOf: string | null; buCeoCompany: string | null;
  email: string; name: string; left: boolean;
};
export type AudienceWorld = {
  people: ReadonlyMap<number, AudiencePerson>;
  buCeoHolders: ReadonlySet<number>;
  calibrators: ReadonlySet<number>;
  seats: SeatWorld;
};
/** The data no table on this branch holds (listed in EMAILS.md). Person ids are onehr_ye_person ids. */
export type AudienceFacts = {
  /** onehr_ye_person carries no role or demo flag. */
  adminIds: ReadonlySet<number>;
  demoIds: ReadonlySet<number>;
  /** OneHR `chair_user_id`: gets no leader email in any role. */
  chairId: number | null;
};
export type LeaderRole = 'bgceo' | 'buceo' | 'cg' | 'hod';
const LEADER_ORDER: readonly LeaderRole[] = ['bgceo', 'buceo', 'cg', 'hod'];
export type Leader = { role: LeaderRole; person: AudiencePerson };

const rowsOf = <T>(r: unknown): T[] => ((r as { rows?: T[] }).rows ?? (r as T[]));

export async function loadAudienceWorld(tx: Tx, tenantId: string): Promise<AudienceWorld> {
  const users = rowsOf<{ id: number; app_user_id: string | null; hod_id: number | null; bgceo_bg: string | null;
    buceo_company: string | null; email: string | null; full_name: string | null; left_at: string | null }>(await tx.execute(sql`
    SELECT DISTINCT ON (p.id) p.id, a.id AS app_user_id, p.hod_id, p.bgceo_bg, p.buceo_company, p.email, p.full_name, p.left_at
    FROM public.onehr_ye_person p
    LEFT JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id
    LEFT JOIN public.app_user a ON a.tenant_id = p.tenant_id AND a.person_id = e.person_id AND a.archived_at IS NULL
    WHERE p.tenant_id = ${tenantId} ORDER BY p.id, a.id`));
  const seats = rowsOf<{ user_id: number | null; business_group: string; company: string }>(await tx.execute(sql`
    SELECT user_id, business_group, company FROM public.onehr_ye_buceo_seat WHERE tenant_id = ${tenantId}`));
  const groups = rowsOf<{ id: number; business_group: string; company: string; name: string; calibrator_id: number | null; active: number }>(
    await tx.execute(sql`
    SELECT id, business_group, company, name, calibrator_id, active FROM public.onehr_ye_calib_bu_group WHERE tenant_id = ${tenantId}`));
  const chiefs = rowsOf<{ id: number; calibrator_id: number | null }>(await tx.execute(sql`
    SELECT id, calibrator_id FROM public.onehr_ye_pm_group WHERE tenant_id = ${tenantId}`));
  const people = new Map<number, AudiencePerson>(users.map((u) => [u.id, {
    id: u.id, appUserId: u.app_user_id, hodId: u.hod_id, bgCeoOf: u.bgceo_bg, buCeoCompany: u.buceo_company,
    email: (u.email ?? '').trim(), name: u.full_name ?? '', left: !!u.left_at,
  }]));
  return {
    people,
    buCeoHolders: new Set(seats.flatMap((s) => (s.user_id === null ? [] : [s.user_id]))),
    calibrators: new Set(groups.flatMap((g) => (g.calibrator_id === null ? [] : [g.calibrator_id]))),
    seats: seatWorldFrom({
      users: users.map((u) => ({ id: u.id, role: '', hod_id: u.hod_id, bgceo_bg: u.bgceo_bg, buceo_company: u.buceo_company })),
      buceo_seats: seats, calib_bu_groups: groups, pm_calibration_groups: chiefs,
    }),
  };
}

/** Who holds each leader role, whatever becomes of them afterwards. */
export function roleHolders(w: AudienceWorld, f: AudienceFacts): Record<LeaderRole, Iterable<number>> {
  const hods = new Set<number>();
  for (const p of w.people.values()) {
    if (p.hodId !== null && p.hodId !== p.id && !p.left && !f.adminIds.has(p.id) && !f.demoIds.has(p.id)
      && hodHasRole(w.seats, String(p.hodId))) hods.add(p.hodId);
  }
  return {
    bgceo: [...w.people.values()].filter((p) => (p.bgCeoOf ?? '').trim() !== '').map((p) => p.id),
    buceo: w.buCeoHolders,
    cg: w.calibrators,
    hod: hods,
  };
}

/** Everyone who holds one of the ticked roles, one entry a person from the highest of them (OneHR `lp_leaders`). */
export function leaderRoles(w: AudienceWorld, ticked: readonly LeaderRole[], f: AudienceFacts): Leader[] {
  const eligible = (p: AudiencePerson | undefined): p is AudiencePerson =>
    !!p && !p.left && !f.adminIds.has(p.id) && p.id !== f.chairId;
  const holders = roleHolders(w, f);
  const out = new Map<number, Leader>();
  for (const role of LEADER_ORDER) {
    if (!ticked.includes(role)) continue;
    for (const id of holders[role]) {
      const person = w.people.get(id);
      if (!out.has(id) && eligible(person)) out.set(id, { role, person });
    }
  }
  return [...out.values()].sort((a, b) =>
    LEADER_ORDER.indexOf(a.role) - LEADER_ORDER.indexOf(b.role) || (a.person.name < b.person.name ? -1 : a.person.name > b.person.name ? 1 : 0));
}

export type ReadyRole = 'buceo' | 'cg' | 'hod';
/** One place a leader's part can start: OneHR's ready_notices key is (role, key, user). */
export type ReadyPlace = { role: ReadyRole; key: string };
export type ReadyFacts = AudienceFacts & {
  /** People taken off the leader progress email. */
  optedOutIds: ReadonlySet<number>;
  /** The places ready now for these leaders in this role; none when the role has no window and no Quick start. */
  readyPlaces(role: ReadyRole, ids: readonly number[]): Promise<ReadonlyMap<number, readonly ReadyPlace[]>>;
  /** Of these, the places already told. */
  told(places: readonly (ReadyPlace & { userId: number })[]): Promise<ReadonlySet<string>>;
};
export const placeId = (p: ReadyPlace & { userId: number }) => `${p.role}|${p.key}|${p.userId}`;
export type ReadyLeader = { role: ReadyRole; person: AudiencePerson; places: ReadyPlace[] };

/** Who is told their own part can start (OneHR `ready_build`): one a person, under the highest role with a new place. */
export async function readyAudience(w: AudienceWorld, roles: readonly ReadyRole[], f: ReadyFacts): Promise<ReadyLeader[]> {
  const found: (ReadyPlace & { userId: number })[] = [];
  for (const role of (['buceo', 'cg', 'hod'] as const).filter((r) => roles.includes(r))) {
    // A seated BG CEO is told of no unit's part as its BU CEO.
    const ids = leaderRoles(w, [role], f).filter((l) => role !== 'buceo' || (l.person.bgCeoOf ?? '').trim() === '').map((l) => l.person.id);
    if (!ids.length) continue;
    for (const [userId, places] of await f.readyPlaces(role, ids)) found.push(...places.map((p) => ({ ...p, userId })));
  }
  const told = found.length ? await f.told(found) : new Set<string>();
  const out = new Map<number, ReadyLeader>();
  for (const { userId, ...place } of found) {
    if (told.has(placeId({ ...place, userId }))) continue;
    const person = w.people.get(userId);
    if (!person || f.optedOutIds.has(userId) || !person.email) continue;
    const seen = out.get(userId);
    if (seen) seen.places.push(place);
    else out.set(userId, { role: place.role, person, places: [place] });
  }
  return [...out.values()];
}
