// The Late passes file: every late pass of a cycle, one row each, newest first (live: _late_list_rows). A line
// manager's follow-on is a note on its employee's row. Besides the super admin, a row is listed only when the reader's
// cycle.late_pass tick reaches both who holds it and who it is about; a leader's part, which covers a whole group, is
// the super admin's alone.
import { eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { appUser, person } from '@/db/schema';
import { kualaLumpurLocalInput, todayInKualaLumpur } from '@/lib/hr-date';
import { loadAccess } from './access-store';
import { PART_NAME, type LatePart } from './late-pass-service';
import type { Sheet } from './lock-status-export';

const HEAD = ['Employee ID', 'Name', 'Part', 'Covers', 'Open until (MYT)', 'Given by', 'Given on', 'Reason', 'Status'];
const LEADER_PARTS: readonly LatePart[] = ['pm_hod', 'pm_buceo', 'tb_bgceo', 'gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo'];

type Pass = {
  id: string; part: LatePart; holder: string; subject: string | null; until_at: string; reason: string; given_by: string;
  given_at: string; parent_id: string | null; closed_at: string | null; close_kind: string | null; released: boolean;
};

const day = (at: string) => todayInKualaLumpur(new Date(at));
const time = (at: string) => kualaLumpurLocalInput(new Date(at)).replace('T', ' ');

export async function latePassSheets(tx: Tx, ctx: SessionContext, cycleId: string, now = new Date()): Promise<Sheet[]> {
  const access = await loadAccess(tx, ctx);
  const passes = [...await tx.execute<Pass>(sql`
    select id, part, holder_employment_id as holder, subject_employment_id as subject, until_at, reason, given_by, given_at, parent_id,
      closed_at, close_kind,
      case when subject_employment_id is null then false else app.onehr_subject_released(cycle_id, subject_employment_id) end as released
    from performance_onehr_late_pass
    where tenant_id = ${ctx.tenantId}::uuid and cycle_id = ${cycleId}::uuid
    order by given_at desc, id`)];
  const followOn = new Map(passes.flatMap((p) => p.parent_id && !p.closed_at ? [[p.parent_id, p] as const] : []));
  const givers = new Map((await tx.select({ id: appUser.id, name: person.fullName }).from(appUser).innerJoin(person, eq(person.id, appUser.personId)))
    .map((u) => [u.id, u.name]));
  const mine = (p: Pass) => access.isSuper || (!LEADER_PARTS.includes(p.part)
    && access.adminFor(p.holder, 'cycle.late_pass') && (!p.subject || access.adminFor(p.subject, 'cycle.late_pass')));
  const rows = passes.filter((p) => !p.parent_id && mine(p)).map((p) => {
    const holder = access.link.person(p.holder), child = followOn.get(p.id);
    const covers = [p.subject && p.subject !== p.holder ? `for ${access.link.person(p.subject)?.name ?? ''}` : '',
      child ? `+ line manager until ${day(child.until_at)}` : ''].filter(Boolean).join(' · ');
    const status = p.closed_at ? (p.close_kind === 'used' ? `Used · ${day(p.closed_at)}` : 'Ended · by hand')
      : new Date(p.until_at) <= now ? 'Ended · time ran out' : p.released ? 'Ended · results out' : 'Open';
    const name = PART_NAME[p.part];
    return [holder?.employeeNo ?? '', holder?.name ?? '', name.charAt(0).toUpperCase() + name.slice(1), covers, time(p.until_at),
      givers.get(p.given_by) ?? '', day(p.given_at), p.reason, status];
  });
  return [{ name: 'Late passes', head: HEAD, rows }];
}
