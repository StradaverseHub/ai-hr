/**
 * The named lists a count opens: one registry, checked on the server. Super admin only, except `bu-people`
 * and `lm-reports`, which show the reader's own people only. An unknown or refused list is null ("not
 * found"); a list resting on a store that is not here is "unavailable", never an empty list.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { company } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadSeatAuthority } from './access-store';
import type { AdminItem } from './access-admin-items';
import { onehrLabel } from './person-labels';
import { onehrEmployment } from './employment-projection';
import { adminPeopleTx } from './people-find-service';
import { lineProblemsTx } from './person-line-service';
import { adminHomeTx } from './admin-agent-service';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { assessmentParticipantsTx } from './participation-service';
import { overviewReviews } from './overview-service';

export const overviewListModules = ['pm', 'f360', 'competency', 'idp'] as const;
export type OverviewListModule = (typeof overviewListModules)[number];
export type AdminListArgs = Readonly<{ id?: string; cycleId?: string; module?: string }>;
export const ADMIN_LIST_ROWS = 500;

export type AdminListNote =
  | Readonly<{ kind: 'noManager' | 'ownManager' | 'managerLeft' | 'managerMissing' | 'done' | 'notDone' }>
  | Readonly<{ kind: 'words'; text: string }>
  | Readonly<{ kind: 'seats'; done: number; total: number }>;
export type AdminListRow = Readonly<{
  id: string; name: string; code: string | null; unit: string; dept: string | null; title: string | null;
  grade: string | null; email: string | null; note: AdminListNote | null;
}>;
export type AdminList =
  | Readonly<{
    status: 'ok'; key: 'bu-people' | 'lm-reports' | 'hod-people' | 'ready-no-lm' | 'profile-refused' | 'home-cell';
    /** The unit or the leader the list is about. */
    subject: string; narrowed: boolean; ceos: string[]; rows: AdminListRow[]; total: number;
  }>
  | Readonly<{ status: 'unavailable' }>;

type Loader = (tx: Tx, args: AdminListArgs, isSuper: boolean) => Promise<AdminList | null>;
/** `item` opens a list to an admin who is not the super admin; without it the super admin alone reads it. */
type Entry = Readonly<{ item?: AdminItem; load: Loader }>;

const uuid = (value: string | undefined): string | null =>
  value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;
const e = onehrEmployment;
const stillHere = (today: string) => sql`(${e.terminatedOn} is null or ${e.terminatedOn} > ${today}::date)`;

type PeopleRow = Awaited<ReturnType<typeof adminPeopleTx>>[number];
function listRows(found: readonly PeopleRow[], note: (row: PeopleRow) => AdminListNote | null): AdminListRow[] {
  const byId = new Map(found.map((r) => [r.id, r]));
  return [...byId.values()].map((r) => ({
    id: r.id, name: r.name, code: r.code, unit: r.unit, dept: r.dept, title: r.title, grade: r.grade,
    email: r.email, note: note(r),
  }));
}
function ok(
  key: Extract<AdminList, { status: 'ok' }>['key'], rows: AdminListRow[],
  extra: { subject?: string; narrowed?: boolean; ceos?: string[] } = {},
): AdminList {
  return {
    status: 'ok', key, subject: extra.subject ?? '', narrowed: extra.narrowed ?? false, ceos: extra.ceos ?? [],
    total: rows.length, rows: rows.slice(0, ADMIN_LIST_ROWS),
  };
}

const buPeople: Loader = async (tx, args) => {
  const id = uuid(args.id);
  if (!id) return null;
  const [unit] = await tx.select({ name: company.legalName }).from(company)
    .where(and(eq(company.id, id), sql`app.onehr_admin(${company.id})`));
  if (!unit) return null;
  const today = todayInKualaLumpur();
  const found = await adminPeopleTx(tx, today, {}, sql`${e.companyId} = ${id}::uuid and ${stillHere(today)}`);
  const ceos = await tx.execute<{ name: string; code: string | null }>(sql`
    select l.full_name as name, l.employee_code as code from app.onehr_person_labels(array(
      select s.holder_employment_id from performance_leader_seat s where s.company_id = ${id}::uuid
        and s.seat_type = 'bu_ceo' and s.valid_from <= ${today}::date and (s.valid_to is null or s.valid_to > ${today}::date)
    )) l order by l.full_name`);
  const rows = listRows(found, () => null)
    .sort((a, b) => (a.dept ?? '').localeCompare(b.dept ?? '') || a.name.localeCompare(b.name));
  return ok('bu-people', rows, { subject: unit.name, ceos: [...ceos].map((c) => (c.code ? `${c.name} (${c.code})` : c.name)) });
};

/** The people whose line manager, or HOD, is one person. */
const peopleUnder = (kind: 'lm' | 'hod'): Loader => async (tx, args, isSuper) => {
  const id = uuid(args.id);
  if (!id) return null;
  const today = todayInKualaLumpur();
  // Someone who is not the super admin opens a leader inside their own scope only.
  const [leader] = await tx.select({ name: onehrLabel.fullName(e.id) }).from(e)
    .where(and(eq(e.id, id), sql`app.onehr_admin(${e.companyId})`));
  if (!leader) return null;
  const theirs: SQL = kind === 'lm'
    ? sql`exists(select 1 from reporting_line l where l.subordinate_employment_id = ${e.id}
        and l.manager_employment_id = ${id}::uuid and l.line_type = 'administrative' and l.superseded_at is null
        and l.valid_from <= ${today}::date and (l.valid_to is null or l.valid_to > ${today}::date))`
    : sql`exists(select 1 from performance_hod_assignment h where h.subject_employment_id = ${e.id}
        and h.hod_employment_id = ${id}::uuid and h.valid_from <= ${today}::date
        and (h.valid_to is null or h.valid_to > ${today}::date))`;
  const found = await adminPeopleTx(tx, today, {},
    sql`app.onehr_admin(${e.companyId}) and ${stillHere(today)} and ${theirs}`);
  return ok(kind === 'lm' ? 'lm-reports' : 'hod-people', listRows(found, () => null),
    { subject: leader.name, narrowed: !isSuper });
};

async function cycleOf(tx: Tx, cycleId: string | undefined) {
  return uuid(cycleId) ?? (await adminHomeTx(tx)).active?.id ?? null;
}

const noLineManager: Loader = async (tx, args) => {
  const cycleId = await cycleOf(tx, args.cycleId);
  if (!cycleId) return { status: 'unavailable' };
  const takingPart = new Set((await assessmentParticipantsTx(tx, cycleId))
    .filter((p) => p.takingPart).map((p) => p.employmentId));
  const today = todayInKualaLumpur();
  const found = (await adminPeopleTx(tx, today, {}, sql`app.onehr_admin(${e.companyId})`)).filter((r) => takingPart.has(r.id));
  const why = await lineProblemsTx(tx, today, found.map((r) => r.id));
  const rows = listRows(found.filter((r) => why.has(r.id)), (r) => ({ kind: why.get(r.id)! }));
  return ok('ready-no-lm', rows);
};

/** Changes in Personnel that OneHR could not follow, each with the plain words of why (`profile-change-catch-up.ts`). */
const profileRefused: Loader = async (tx) => {
  const open = await tx.execute<{ id: string; words: string }>(sql`
    select p.employment_id as id, r.words from onehr_ye_profile_refusal r
    join onehr_ye_person p on p.tenant_id = r.tenant_id and p.id = r.person_id
    where r.tenant_id = app.current_tenant_id() and r.cleared_at is null and p.employment_id is not null`);
  const words = new Map([...open].map((r) => [r.id, r.words]));
  if (!words.size) return ok('profile-refused', []);
  const ids = JSON.stringify([...words.keys()]);
  const found = await adminPeopleTx(tx, todayInKualaLumpur(), {},
    sql`${e.id} in (select v::uuid from jsonb_array_elements_text(${ids}::jsonb) v) and app.onehr_admin(${e.companyId})`);
  return ok('profile-refused', listRows(found, (r) => ({ kind: 'words', text: words.get(r.id) ?? '' })));
};

/** The people behind one overview count, not done first. Calibration is counted by unit, so has no list here. */
const overviewCell: Loader = async (tx, args) => {
  const groupId = uuid(args.id);
  if (!groupId) return null;
  if (args.module === 'calibration') return { status: 'unavailable' };
  const wanted = overviewListModules.find((m) => m === args.module);
  if (!wanted) return null;
  const cycleId = await cycleOf(tx, args.cycleId);
  if (!cycleId) return { status: 'unavailable' };
  const { cycle, policy } = await assessmentAdminReadCycleTx(tx, cycleId);
  const year = Number(cycle.periodEnd.slice(0, 4)) + (policy.kind === 'year_end' ? 1 : 0);
  const state = {
    pm: sql`select v.employment_id, v.group_name, case when v.pm_done then 1 else 0 end as done, 1 as total
      from visible v where v.has_kpis`,
    f360: sql`select v.employment_id, v.group_name, count(*) filter(where p.submitted_at is not null)::int as done,
      count(*)::int as total from visible v join performance_onehr_panel p on p.review_id = v.review_id
      and p.tenant_id = v.tenant_id and p.archived_at is null group by v.employment_id, v.group_name`,
    competency: sql`select v.employment_id, v.group_name,
      case when v.competency_status in ('submitted','reviewed') then 1 else 0 end as done, 1 as total
      from visible v where jsonb_array_length(v.competencies) > 0`,
    idp: sql`select v.employment_id, v.group_name,
      case when plan.status in ('shared','closed') then 1 else 0 end as done, 1 as total
      from visible v left join performance_onehr_plan plan on plan.employment_id = v.employment_id
      and plan.tenant_id = v.tenant_id and plan.plan_year = ${year}`,
  }[wanted];
  const states = [...await tx.execute<{ employment_id: string; group_name: string; done: number; total: number }>(sql`
    with visible as materialized (select * from (${overviewReviews(cycleId, policy.kind)}) g where g.group_id = ${groupId}::uuid)
    ${state}`)];
  if (!states.length) return ok('home-cell', []);
  const by = new Map(states.map((s) => [s.employment_id, s]));
  const today = todayInKualaLumpur();
  const found = await adminPeopleTx(tx, today, {},
    sql`${e.id} in ${[...by.keys()]} and app.onehr_admin(${e.companyId})`);
  const rows = listRows(found, (r) => {
    const s = by.get(r.id)!;
    if (wanted === 'f360') return { kind: 'seats', done: s.done, total: s.total };
    return { kind: s.done ? 'done' : 'notDone' };
  });
  const finished = (row: AdminListRow) => Number(by.get(row.id)!.done >= by.get(row.id)!.total);
  rows.sort((a, b) => finished(a) - finished(b) || a.name.localeCompare(b.name));
  return ok('home-cell', rows, { subject: states[0]!.group_name });
};

/** Production lists whose store or rule is not here. Each is a port: give it a loader to switch it on. */
const unported = [
  'f360-rated', 'f360-short', 'f360-owing', 'f360-released', 'f360-stage', 'idp-plans', 'idp-checkins',
  'mfa-missing', 'ready-no-panel', 'ready-unreleased', 'ready-no-kpi', 'ready-kpi-nomod', 'ready-not-scored',
  'joiners', 'check', 'lock-tier', 'lock-scope', 'bu-kpi-holders', 'kpi-lib-people', 'chart-lines',
  'band-rule-people', 'bu-panel-people', 'feedback', 'online-now', 'ai-failed', 'quick-start', 'transferred',
  'email-optout', 'email-day', 'email-own', 'email-run', 'email-lp-run', 'email-ghp-run', 'email-own-run',
  'email-bga-run', 'email-notices', 'email-row', 'lms-need', 'lms-plan', 'lms-stars', 'lms-ac-people',
  'lms-ac-req', 'lms-interest', 'lms-progress', 'gh', 'gh-lead',
] as const;

const registry = new Map<string, Entry>([
  ...unported.map((key): [string, Entry] => [key, { load: async () => ({ status: 'unavailable' }) }]),
  ['bu-people', { item: 'leaders.read', load: buPeople }],
  ['lm-reports', { item: 'cycle.team_reopen', load: peopleUnder('lm') }],
  ['hod-people', { load: peopleUnder('hod') }],
  ['ready-no-lm', { load: noLineManager }],
  ['profile-refused', { load: profileRefused }],
  ['home-cell', { load: overviewCell }],
]);

export async function getAdminList(
  ctx: SessionContext, key: string, args: AdminListArgs = {},
): Promise<AdminList | null> {
  const entry = registry.get(key);
  if (!entry) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const authority = await loadSeatAuthority(tx, ctx);
    if (!authority.isSuper && !(entry.item && authority.items.has(entry.item))) return null;
    return entry.load(tx, args, authority.isSuper);
  });
}
