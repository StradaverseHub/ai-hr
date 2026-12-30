/** The leader switches (OneHR `LEADER_ABILITIES`, `leader_can`, `_role_save`). No stored row = on, except the switches of
 * `app.onehr_leader_default_off()`, which are off until ticked. Only the super admin changes one; every server path that
 * acts for a leader asks `requireLeaderSwitchTx` in its own transaction, so a
 * switch applies from the next request. Administrators of the cycle pass, as in OneHR. */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { chairSwitchedOff } from './chair-state';
import { leaderTierAbility } from './yearend-permissions';
import { isLeaderSwitch, LEADER_SWITCHES, SWITCH_LABEL, switchRefusal } from './leader-switch-model';
import { isSuperSession } from './role-admin-service';

const SUPER_ONLY = 'Only the super admin changes what a leader role can do.';
/** This product's calibration tiers in OneHR's names. The `final` tier belongs to administrators. */
const TIER: Readonly<Record<string, string>> = { hod: 'hod', bu: 'buceo', bg: 'bgceo', group: 'group' };

async function switchedOff(tx: Tx, ability: string): Promise<boolean> {
  const [row] = await tx.execute<{ off: boolean | null }>(sql`select app.onehr_leader_switch_off(${ability}) as off`);
  return !!row?.off;
}

/** Refuses when `ability` is switched off and the session does not administer this cycle. */
export async function requireLeaderSwitchTx(tx: Tx, ctx: SessionContext, cycleId: string, ability: string | null): Promise<void> {
  if (!ability || !isLeaderSwitch(ability) || isSuperSession(ctx)) return;
  if (!(await switchedOff(tx, ability)) && !(await chairSwitchedOff(tx, ability))) return;
  const [admin] = await tx.execute<{ ok: boolean | null }>(sql`select app.onehr_cycle_admin(${cycleId}::uuid) as ok`);
  if (!admin?.ok) throw Error(switchRefusal(SWITCH_LABEL[ability]));
}

/** The calibration gate: the tier picks the role (`leader_tier_ability`). Every unit scope here is a plain unit. */
export async function requireTierSwitchTx(tx: Tx, ctx: SessionContext, cycleId: string, tier: string, kind: 'view' | 'move' | 'lock' | 'fit'): Promise<void> {
  const seat = TIER[tier];
  if (seat) await requireLeaderSwitchTx(tx, ctx, cycleId, leaderTierAbility(seat, kind, null));
}

/** The abilities switched off, for the super admin's page. */
export async function listLeaderSwitchesOff(ctx: SessionContext): Promise<string[] | null> {
  if (!isSuperSession(ctx)) return null;
  return withPerformanceTenant(ctx, async (tx) =>
    [...await tx.execute<{ ability: string }>(sql`select a.ability from unnest(${`{${LEADER_SWITCHES.map((s) => s.ability).join(',')}}`}::text[]) a(ability)
      where app.onehr_leader_switch_off(a.ability) order by a.ability`)].map((r) => r.ability));
}

const change = z.object({ ability: z.string().max(60), on: z.boolean() });

/** `on` is what the switch should become; a switch already there was changed after the page was drawn: refused. */
export async function setLeaderSwitch(ctx: SessionContext, raw: unknown): Promise<void> {
  if (!isSuperSession(ctx)) throw Error(SUPER_ONLY);
  const p = change.parse(raw);
  if (!isLeaderSwitch(p.ability)) throw Error('That switch is not here. Nothing was saved.');
  await withPerformanceTenant(ctx, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`onehr-leader-switch:${ctx.tenantId}`},0))`);
    if ((await switchedOff(tx, p.ability)) !== p.on) throw Error('Someone changed this switch after you opened the page, so nothing was saved. Reload to see how it is now.');
    const [start] = await tx.execute<{ off: boolean }>(sql`select ${p.ability} = any(app.onehr_leader_default_off()) as off`);
    if (p.on !== start.off) {
      // Back to how the switch starts: no stored row.
      await tx.execute(sql`delete from public.onehr_leader_ability where tenant_id=${ctx.tenantId}::uuid and ability=${p.ability}`);
    } else {
      await tx.execute(sql`insert into public.onehr_leader_ability(tenant_id,ability,allowed,updated_by)
        values(${ctx.tenantId}::uuid,${p.ability},${p.on},app.current_user_id())
        on conflict (tenant_id,ability) do update set allowed=excluded.allowed,updated_at=now(),updated_by=excluded.updated_by`);
    }
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'performance-leader', aggregateId: ctx.tenantId, eventType: 'performance.leader_switch.changed', actor: actorOf(ctx), payload: { ability: p.ability, on: p.on } });
  });
}
