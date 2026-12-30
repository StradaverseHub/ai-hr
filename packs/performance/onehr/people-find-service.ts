/** One people search for the admin pages, inside the reader's own admin scope: one query, never one per person. */
import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { company, department, jobGrade, person, position } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadSeatAuthority } from './access-store';
import { onehrLabel } from './person-labels';
import { onehrAssignment, onehrEmployment } from './employment-projection';
import { assessmentParticipantsTx } from './participation-service';
import { coreSearchFields, matchesPerson, readSearchField, type PeopleSearchField } from '../../../lib/people-search';

export const peopleRoles = ['all', 'leads', 'lm', 'hod', 'buceo', 'cg', 'bgceo', 'gc', 'none'] as const;
export type PeopleRole = (typeof peopleRoles)[number];
export const peopleShows = ['active', 'unconfirmed', 'left', 'noemail', 'inreview', 'notinreview', 'all'] as const;
export type PeopleShow = (typeof peopleShows)[number];
export const peopleWho = ['all', 'normal', 'gradeh'] as const;
export type PeopleWho = (typeof peopleWho)[number];
export const peopleSearchExtras: readonly PeopleSearchField[] = [...coreSearchFields, 'unit', 'dept'];
export const PEOPLE_PAGE_SIZE = 50;

export type PeopleQuery = Readonly<{
  q?: string; field?: string; role?: string; show?: string; who?: string; cycleId?: string; page?: number;
}>;

export type FoundPerson = Readonly<{
  id: string; name: string; code: string | null; title: string | null; grade: string | null;
  email: string | null; unit: string; dept: string | null;
}>;

export type PeopleResult =
  | Readonly<{ status: 'ok'; rows: FoundPerson[]; total: number; page: number; pages: number }>
  /** The filter rests on something that cannot be read here. Never to be shown as an empty result. */
  | Readonly<{ status: 'unavailable' }>;

/** Port: who sits on a calibrator panel. No store for it here, so the filters that need it say so. */
export type CalibratorStore = (tx: Tx) => Promise<ReadonlySet<string>>;

const pick = <T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T =>
  allowed.find((a) => a === value) ?? fallback;

const currentOn = (today: string, from: string, to: string) =>
  sql.raw(`${from} <= '${today}'::date and (${to} is null or ${to} > '${today}'::date)`);

/** The columns every admin list of people shows and searches, in one query, ordered by name. */
export function adminPeopleTx<T extends Record<string, SQL>>(tx: Tx, today: string, extra: T, where: SQL) {
  const e = onehrEmployment;
  return tx.select({
    id: e.id,
    name: onehrLabel.fullName(e.id),
    code: onehrLabel.employeeCode(e.id),
    title: position.title,
    grade: jobGrade.code,
    personRead: person.id,
    email: person.primaryEmail,
    unit: company.legalName,
    dept: department.name,
    confirmedOn: e.confirmationDate,
    left: sql<boolean>`${e.terminatedOn} is not null and ${e.terminatedOn} <= ${today}::date`,
    ...extra,
  }).from(e)
    .innerJoin(company, eq(company.id, e.companyId))
    .leftJoin(person, eq(person.id, e.personId))
    .leftJoin(jobGrade, eq(jobGrade.id, e.gradeId))
    .leftJoin(onehrAssignment, and(eq(onehrAssignment.employmentId, e.id), isNull(onehrAssignment.supersededAt),
      currentOn(today, '"onehr_assignment"."valid_from"', '"onehr_assignment"."valid_to"')))
    .leftJoin(department, eq(department.id, onehrAssignment.departmentId))
    .leftJoin(position, eq(position.id, onehrAssignment.positionId))
    .where(where)
    .orderBy(asc(onehrLabel.fullName(e.id)), asc(e.id));
}

export async function findPeople(
  ctx: SessionContext, query: PeopleQuery, calibrators?: CalibratorStore,
): Promise<PeopleResult | null> {
  const role = pick(query.role, peopleRoles, 'all');
  const show = pick(query.show, peopleShows, 'active');
  const who = pick(query.who, peopleWho, 'all');
  const field = readSearchField(query.field, peopleSearchExtras);
  return withPerformanceTenant(ctx, async (tx): Promise<PeopleResult | null> => {
    const authority = await loadSeatAuthority(tx, ctx);
    if (!authority.isSuper && !authority.items.has('people.read')) return null;
    // "Anyone who leads" and "No role yet" are wrong without the calibrators, so they wait for them too.
    const needsCalibrators = role === 'cg' || role === 'leads' || role === 'none';
    if (needsCalibrators && !calibrators) return { status: 'unavailable' };
    const panel = needsCalibrators && calibrators ? await calibrators(tx) : new Set<string>();
    if ((show === 'inreview' || show === 'notinreview') && !query.cycleId) return { status: 'unavailable' };

    const today = todayInKualaLumpur();
    const e = onehrEmployment;
    const seat = (type: 'bu_ceo' | 'bg_ceo' | 'group_chief') => sql<boolean>`exists(
      select 1 from performance_leader_seat s where s.holder_employment_id = ${e.id}
        and s.seat_type = ${type} and ${currentOn(today, 's.valid_from', 's.valid_to')})`;

    const found = await adminPeopleTx(tx, today, {
      lm: sql<boolean>`exists(
        select 1 from reporting_line l join app.onehr_employment s on s.id = l.subordinate_employment_id
        where l.manager_employment_id = ${e.id} and l.line_type = 'administrative' and l.superseded_at is null
          and ${currentOn(today, 'l.valid_from', 'l.valid_to')}
          and (s.terminated_on is null or s.terminated_on > ${today}::date))`,
      hod: sql<boolean>`exists(
        select 1 from performance_hod_assignment h where h.hod_employment_id = ${e.id}
          and ${currentOn(today, 'h.valid_from', 'h.valid_to')})`,
      buceo: seat('bu_ceo'),
      bgceo: seat('bg_ceo'),
      gc: seat('group_chief'),
    }, sql`app.onehr_admin(${e.companyId})`);

    // Where a person record cannot be read, "no email" cannot be told from "not allowed to see it".
    if (show === 'noemail' && found.some((r) => r.personRead === null)) return { status: 'unavailable' };
    const takingPart = show === 'inreview' || show === 'notinreview'
      ? new Set((await assessmentParticipantsTx(tx, query.cycleId!)).filter((p) => p.takingPart).map((p) => p.employmentId))
      : new Set<string>();

    const gradeH = (grade: string | null) => (grade ?? '').trim().toUpperCase() === 'H';
    const leads = (r: (typeof found)[number]) => r.lm || r.hod || r.buceo || r.bgceo || r.gc || panel.has(r.id);
    const seen = new Set<string>();
    const rows = found.filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      if (show === 'left' ? !r.left : show !== 'all' && r.left) return false;
      if (show === 'unconfirmed' && r.confirmedOn) return false;
      if (show === 'noemail' && (r.email ?? '').includes('@')) return false;
      if (show === 'inreview' && !takingPart.has(r.id)) return false;
      if (show === 'notinreview' && (takingPart.has(r.id) || gradeH(r.grade))) return false;
      if (who !== 'all' && gradeH(r.grade) !== (who === 'gradeh')) return false;
      if (role === 'leads' && !leads(r)) return false;
      if (role === 'none' && leads(r)) return false;
      if (role === 'cg' && !panel.has(r.id)) return false;
      if (role !== 'all' && role !== 'leads' && role !== 'none' && role !== 'cg' && !r[role]) return false;
      return matchesPerson(r, query.q ?? '', field, peopleSearchExtras);
    });
    const pages = Math.max(1, Math.ceil(rows.length / PEOPLE_PAGE_SIZE));
    const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1) || 1));
    return {
      status: 'ok', total: rows.length, page, pages,
      rows: rows.slice((page - 1) * PEOPLE_PAGE_SIZE, page * PEOPLE_PAGE_SIZE).map((r) => ({
        id: r.id, name: r.name, code: r.code, title: r.title, grade: r.grade, email: r.email, unit: r.unit, dept: r.dept,
      })),
    };
  });
}
