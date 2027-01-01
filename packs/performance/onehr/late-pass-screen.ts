/** What the admin's late pass and reopen page reads: the people the caller's ticks reach and the passes still open. */
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { AdminItem } from './access-admin-items';
import { loadAccess } from './access-store';
import { PART_NAME, REOPEN_TICK, sentForms, type LatePart, type ReopenPart } from './late-pass-service';

export interface LateScreen {
  people: { id: string; name: string; employeeNo: string }[];
  lateParts: { key: LatePart; name: string }[];
  reopenParts: { key: ReopenPart; name: string }[];
  /** The picked person's submitted 360 forms, by who each is about. */
  forms: { requestId: string; name: string }[];
  open: { id: string; name: string; part: string; until: Date; reason: string }[];
}

/** Whether the caller's role has a tick that opens this page; the tab is hidden without one. */
export function canOpenLatePasses(ctx: SessionContext): Promise<boolean> {
  return withPerformanceTenant(ctx, async (tx) => {
    return latePassTicks(await loadAccess(tx, ctx));
  });
}

/** The same test for a reader already inside a transaction. */
export const latePassTicks = (access: { admin: (item: AdminItem) => boolean }): boolean =>
  access.admin('cycle.late_pass') || access.admin('cycle.team_reopen') || Object.values(REOPEN_TICK).some((tick) => access.admin(tick));

/** null when the caller's role has none of these ticks. */
export function lateScreen(ctx: SessionContext, cycleId: string, personId?: string, now = new Date()): Promise<LateScreen | null> {
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadAccess(tx, ctx);
    const reopenKeys = (Object.keys(REOPEN_TICK) as ReopenPart[]).filter((k) => access.admin(REOPEN_TICK[k]));
    const late = access.admin('cycle.late_pass');
    const team = access.admin('cycle.team_reopen');
    if (!late && !team && !reopenKeys.length) return null;
    const ticks = [...(late ? ['cycle.late_pass' as const] : []), ...(team ? ['cycle.team_reopen' as const] : []), ...reopenKeys.map((k) => REOPEN_TICK[k])];
    const ids = await tx.execute<{ id: string }>(sql`select id from employment where tenant_id = ${ctx.tenantId}::uuid`);
    const people = [...ids].filter((r) => access.isSuper || access.adminFor(r.id, ticks)).flatMap((r) => {
      const p = access.link.person(r.id);
      return p ? [{ id: r.id, name: p.name, employeeNo: p.employeeNo }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name));
    const passes = late ? await tx.execute<{ id: string; part: LatePart; person: string; until_at: string; reason: string }>(sql`
      select id, part, coalesce(subject_employment_id, holder_employment_id) as person, until_at, reason from performance_onehr_late_pass
      where tenant_id = ${ctx.tenantId}::uuid and cycle_id = ${cycleId}::uuid and closed_at is null and until_at > ${now.toISOString()}::timestamptz
      order by until_at`) : [];
    // For 360 the person picked is the one who gave the feedback, so the box says so.
    const label = (key: LatePart) => key === 'f360' ? '360 feedback they gave' : PART_NAME[key];
    const forms = reopenKeys.includes('f360') && people.some((p) => p.id === personId) ? await sentForms(tx, access, cycleId, personId!) : [];
    return {
      people,
      forms: forms.map((f) => ({ requestId: f.requestId, name: access.link.person(f.subjectId)?.name ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
      lateParts: late ? (Object.keys(PART_NAME) as LatePart[]).map((key) => ({ key, name: label(key) })) : [],
      reopenParts: reopenKeys.map((key) => ({ key, name: label(key) })),
      open: [...passes].filter((x) => access.isSuper || access.adminFor(x.person, 'cycle.late_pass')).map((x) => ({
        id: x.id, name: access.link.person(x.person)?.name ?? '', part: PART_NAME[x.part], until: new Date(x.until_at), reason: x.reason,
      })),
    };
  });
}
