/**
 * The Users file (OneHR `admin_export_users`): the roster as it stands today, leavers included, one row a person in the
 * reader's own scope. It never holds an identity or passport number, a password or a private display name. Employment type,
 * cost centre and work location are Personnel's and are not repeated here.
 */
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { calibrationGroup, company, hodAssignment, leaderSeat, reviewCycle } from '@/db/schema';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { automaticUserRole } from './access-user-role';
import { IDENT } from './career-plans-export';
import { peopleTx } from './gap-export-service';
import { RF_REL_WORD } from './midyear-panel-model';
import { panelMembers } from './panel-membership';
import type { Sheet } from './lock-status-export';
import { assessmentParticipantsTx } from './participation-service';
import { onehrLabel } from './person-labels';
import { CONFIRMATION_DATE } from './person-user-role-sql';
import { reportReaderTx } from './report-access-service';
import { readRoles } from './user-role-admin-service';

/** Length of service from the joined date, in the words the person's page uses. */
function serviceWords(joined: string, today: string, years: number | null): string {
  if (!joined) return years === null ? '' : years ? `About ${years} year${years === 1 ? '' : 's'}` : 'Under a year';
  if (joined > today) return '';
  const [jy, jm, jd] = joined.split('-').map(Number), [ty, tm, td] = today.split('-').map(Number);
  const months = (ty! - jy!) * 12 + tm! - jm! - (td! < jd! ? 1 : 0);
  const y = Math.floor(months / 12), m = months % 12;
  return [y ? `${y} year${y === 1 ? '' : 's'}` : '', m ? `${m} month${m === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ') || 'Under a month';
}

const add = (map: Map<string, string[]>, key: string, value: string) => map.set(key, [...(map.get(key) ?? []), value]);
const listed = (map: Map<string, string[]>, key: string) => [...new Set(map.get(key) ?? [])].sort().join(', ');

export async function userSheets(tx: Tx, ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const today = todayInKualaLumpur();
  const people = [...new Map((await peopleTx(tx, today, undefined, true)).map((p) => [p.id, p])).values()];
  const here = people.filter((p) => !p.left), ids = people.map((p) => p.id), hereIds = new Set(here.map((p) => p.id));

  const hods = ids.length ? await tx.select({
    subject: hodAssignment.subjectEmploymentId, hod: hodAssignment.hodEmploymentId,
    name: sql<string>`coalesce(${onehrLabel.fullName(hodAssignment.hodEmploymentId)},'')`,
    code: sql<string>`coalesce(${onehrLabel.employeeCode(hodAssignment.hodEmploymentId)},'')`,
  }).from(hodAssignment).where(and(inArray(hodAssignment.subjectEmploymentId, ids), isNull(hodAssignment.endedAt),
    sql`${hodAssignment.validFrom}<=${today}::date and (${hodAssignment.validTo} is null or ${hodAssignment.validTo}>${today}::date)`)) : [];
  const hodOf = new Map(hods.filter((h) => h.hod !== h.subject).map((h) => [h.subject, h]));
  const hodCount = new Map<string, number>(), lineCount = new Map<string, number>();
  const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const h of hodOf.values()) if (hereIds.has(h.subject)) count(hodCount, h.hod);
  for (const p of here) if (p.managerId) count(lineCount, p.managerId);

  const seats = await tx.select({ type: leaderSeat.seatType, holder: leaderSeat.holderEmploymentId, company: company.legalName, group: calibrationGroup.name })
    .from(leaderSeat)
    .leftJoin(company, eq(company.id, leaderSeat.companyId))
    .leftJoin(calibrationGroup, eq(calibrationGroup.id, leaderSeat.calibrationGroupId))
    .where(sql`${leaderSeat.validFrom}<=${today}::date and (${leaderSeat.validTo} is null or ${leaderSeat.validTo}>${today}::date)`);
  const buCeo = new Map<string, string[]>(), bgCeo = new Map<string, string[]>(), chief = new Map<string, string[]>();
  for (const s of seats) {
    if (s.type === 'bu_ceo' && s.company) add(buCeo, s.holder, s.company);
    if (s.type === 'bg_ceo' && s.company) add(bgCeo, s.holder, s.company);
    if (s.type === 'group_chief' && s.group) add(chief, s.holder, s.group);
  }

  // The user role rows are readable only with a whole-tenant scope; a reader who sees none gets the columns blank.
  const records = ids.length ? await tx.execute<{ employment_id: string; user_role_id: number | null; years: number | null; confirmation_date: string | null }>(sql`
    SELECT p.employment_id, p.user_role_id, p.years_of_service AS years, ${CONFIRMATION_DATE} AS confirmation_date
    FROM public.onehr_ye_person p WHERE p.employment_id = any(${sql.param(`{${ids.join(',')}}`)}::uuid[])`) : [];
  const record = new Map([...records].map((r) => [r.employment_id, r]));
  const roles = record.size ? await readRoles(tx) : [];
  const serviceCounts = [...await tx.execute(sql`SELECT 1 FROM public.onehr_ye_app_setting
    WHERE tenant_id = app.current_tenant_id() AND key = 'urole_service_counts' AND value = '1'`)].length > 0;

  const reader = await reportReaderTx(tx, ctx, cycleId);
  let taking: Set<string> | null = null, cycleName = '';
  if (reader.ticks.has('cycle_admin')) {
    taking = new Set((await assessmentParticipantsTx(tx, cycleId)).filter((r) => r.takingPart).map((r) => r.employmentId));
    cycleName = (await tx.select({ name: reviewCycle.name }).from(reviewCycle).where(eq(reviewCycle.id, cycleId)))[0]?.name ?? '';
  }

  const head = [...IDENT, 'HOD', 'HOD employee ID', 'Work email', 'Joined date', 'Years of service', 'Confirmation date', 'Confirmation status',
    'User role', ...(taking ? [`Taking part in ${cycleName}`] : []), 'BU CEO of', 'BG CEO of', 'Group Chief of', 'HOD of', 'Line manager of', 'Status'];
  const rows = people.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')).map((p) => {
    const hod = hodOf.get(p.id), own = record.get(p.id);
    const years = own?.years === null || own?.years === undefined ? null : Number(own.years);
    const confirmedOn = p.confirmed ?? own?.confirmation_date ?? '';
    const role = !own ? '' : (own.user_role_id === null ? roles.find((r) => r.builtin === automaticUserRole({ confirmationDate: confirmedOn || null, yearsOfService: years }, today, serviceCounts))
      : roles.find((r) => r.id === Number(own.user_role_id)))?.name ?? '';
    const status = confirmedOn || (years ?? 0) > 1 ? 'Confirmed' : own ? 'Not confirmed' : '';
    return [p.group, p.unit ?? '', p.name ?? '', p.code ?? '', p.grade ?? '', p.title ?? '', p.dept ?? '', p.managerName, p.managerCode,
      hod?.name ?? '', hod?.code ?? '', p.email ?? '', p.joined, serviceWords(p.joined, today, years), confirmedOn, status,
      role, ...(taking ? [taking.has(p.id) ? 'Yes' : 'No'] : []), listed(buCeo, p.id), listed(bgCeo, p.id), listed(chief, p.id),
      String(hodCount.get(p.id) ?? 0), String(lineCount.get(p.id) ?? 0), p.left ? `Left ${p.leftOn}` : 'Active'];
  });
  return [{ name: 'Users', head, rows }];
}

/**
 * The Panels file (OneHR `admin_export_panels`): one row for each assessor on each panel of the cycle's 360, for the
 * subjects in the reader's own scope. It says who rates whom and never when anything was done. An assessor outside the
 * reader's scope is named, with job grade and department left blank.
 */
export async function panelSheets(tx: Tx, _ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const people = new Map((await peopleTx(tx, todayInKualaLumpur(), undefined, true)).map((p) => [p.id, p]));
  const members = panelMembers(tx, { cycleId });
  const found = await tx.select({
    subject: members.subjectEmploymentId, peer: members.peerEmploymentId, relationship: members.relationship,
    name: sql<string>`coalesce(${onehrLabel.fullName(sql`${members.peerEmploymentId}`)},'')`,
    code: sql<string>`coalesce(${onehrLabel.employeeCode(sql`${members.peerEmploymentId}`)},'')`,
  }).from(members).where(isNull(members.archivedAt));
  const rows = found.flatMap((m) => {
    const p = people.get(m.subject);
    if (!p) return [];
    const rater = people.get(m.peer);
    return [[p.group, p.unit ?? '', p.name ?? '', p.code ?? '', p.grade ?? '', p.title ?? '', p.dept ?? '', p.managerName, p.managerCode,
      m.name, m.code, rater?.grade ?? '', rater?.dept ?? '', RF_REL_WORD[m.relationship] ?? m.relationship]];
  }).sort((a, b) => [a[2], a[13], a[9]].join('\u0000').localeCompare([b[2], b[13], b[9]].join('\u0000')));
  return [{ name: '360 panels', head: [...IDENT, 'Assessor Name', 'Assessor ID', 'Assessor JG', 'Assessor Department', 'Relationship'], rows }];
}
