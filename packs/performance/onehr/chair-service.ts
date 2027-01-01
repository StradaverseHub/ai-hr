/** The Executive Chairman's box (OneHR `_chair_state`, `_chair_save`, `_chair_member_write`). Every reader of the
 * seat asks `chairState` (chair-state.ts). Only the super admin writes. Off unless the deployment sets ONEHR_CHAIR=1. */
import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { adminHomeTx } from './admin-agent-service';
import { CHAIR_FILTERS, CHAIR_TICKS, CHAIR_WORDS as W, isChairKind, isChairTick, type ChairBox, type ChairFilter, type ChairKind, type ChairPerson, type ChairTick } from './chair-model';
import { chairState, type Env } from './chair-state';
import { chairOn } from './core-live-result';
import { onehrEmployment as e } from './employment-projection';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx } from './people-find-service';
import { isSuperSession } from './role-admin-service';

type Stored = { chair: string | null; ticks: Record<ChairTick, boolean>; filters: ChairFilter[]; members: { employmentId: string; kind: ChairKind }[] };
const live = (today: string) => sql`valid_from <= ${today}::date and (valid_to is null or valid_to > ${today}::date)`;

/** What is saved, a holder who has left included. Row security answers the super admin only. */
async function storedTx(tx: Tx, today: string): Promise<Stored> {
  const [seat] = await tx.execute<{ id: string }>(sql`select holder_employment_id as id from public.performance_chair_seat where ${live(today)}`);
  const [team] = await tx.execute<Record<ChairTick, boolean> & { box_filters: string[] }>(sql`select moderate, behalf, competency, plan, box_filters from public.performance_chair_team`);
  const members = await tx.execute<{ id: string; kind: ChairKind }>(sql`select employment_id as id, kind from public.performance_chair_member where ${live(today)} order by employment_id`);
  return {
    chair: seat?.id ?? null,
    ticks: { moderate: !!team?.moderate, behalf: !!team?.behalf, competency: !!team?.competency, plan: !!team?.plan },
    filters: CHAIR_FILTERS.filter((k) => team?.box_filters.includes(k)),
    members: [...members].map((m) => ({ employmentId: m.id, kind: m.kind })),
  };
}
const fingerprint = (s: Stored): string =>
  createHash('sha256').update(JSON.stringify([s.chair, CHAIR_TICKS.map((k) => s.ticks[k]), s.members.map((m) => [m.employmentId, m.kind]), s.filters])).digest('hex').slice(0, 24);

async function lockedTx(tx: Tx): Promise<{ cycle: string | null; locked: boolean }> {
  const [row] = await tx.execute<{ name: string; locked: boolean }>(sql`select c.name,
      exists(select 1 from public.onehr_ye_chair_lock l where l.tenant_id = c.tenant_id and l.cycle_id = c.id) as locked
    from public.onehr_ye_cycle c where c.is_active = 1 order by c.id desc limit 1`);
  return { cycle: row?.name ?? null, locked: !!row?.locked };
}

const seated = (seat: SQL, today: string) => sql`exists(select 1 from public.performance_leader_seat s
  where s.holder_employment_id = ${e.id} and s.seat_type = ${seat} and s.valid_from <= ${today}::date and (s.valid_to is null or s.valid_to > ${today}::date))`;
const account = (test: SQL) => sql`exists(select 1 from public.onehr_ye_person p where p.employment_id = ${e.id} and ${test})`;
const facts = (chair: string | null, today: string) => ({
  bgCeo: sql<boolean>`${seated(sql`'bg_ceo'`, today)}`,
  groupChief: sql<boolean>`${seated(sql`'group_chief'`, today)}`,
  buCeo: sql<boolean>`${seated(sql`'bu_ceo'`, today)}`,
  unpickable: sql<boolean>`${account(sql`(p.role = 'admin' or p.is_demo = 1)`)}`,
  accountLeft: sql<boolean>`${account(sql`p.left_at is not null`)}`,
  report: sql<boolean>`exists(select 1 from public.reporting_line l where l.subordinate_employment_id = ${e.id}
    and l.manager_employment_id = ${chair}::uuid and l.line_type = 'administrative' and l.superseded_at is null
    and l.valid_from <= ${today}::date and (l.valid_to is null or l.valid_to > ${today}::date))`,
});
const peopleTx = (tx: Tx, today: string, chair: string | null, where: SQL) => adminPeopleTx(tx, today, facts(chair, today), where);
type Row = Awaited<ReturnType<typeof peopleTx>>[number];
const gone = (r: Row) => r.left || r.accountLeft;
/** His reports who come in by themselves (`_chair_box_direct`). */
const comesIn = (r: Row) => r.report && !gone(r) && !r.unpickable && (r.bgCeo || r.groupChief);
const personOf = (r: Row): ChairPerson => ({ employmentId: r.id, name: r.name, code: r.code, title: r.title });
const oneTx = async (tx: Tx, today: string, chair: string | null, id: string): Promise<Row | null> =>
  (await peopleTx(tx, today, chair, sql`${e.id} = ${id}::uuid`))[0] ?? null;

/** The box on the Leaders page; null for anyone but the super admin, and while the view is off. */
export async function readChairBox(ctx: SessionContext, env: Env = process.env): Promise<ChairBox | null> {
  if (!isSuperSession(ctx) || !chairOn(env)) return null;
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    const stored = await storedTx(tx, today);
    const { chair } = await chairState(tx, env);
    const kindOf = new Map(stored.members.map((m) => [m.employmentId, m.kind]));
    const wanted = [...kindOf.keys(), ...(stored.chair ? [stored.chair] : [])];
    const rows = wanted.length ? await peopleTx(tx, today, chair, sql`(${e.id} in (${sql.join(wanted.map((id) => sql`${id}::uuid`), sql`, `)}) or ${facts(chair, today).report})`) : [];
    const cycleId = kindOf.size ? (await adminHomeTx(tx)).active?.id : undefined;
    const taking = new Set(cycleId ? (await assessmentParticipantsTx(tx, cycleId)).filter((p) => p.takingPart).map((p) => p.employmentId) : []);
    const saved = rows.find((r) => r.id === stored.chair);
    return {
      saved: saved ? personOf(saved) : null, holds: !!chair, ticks: stored.ticks, filters: stored.filters,
      direct: rows.filter(comesIn).map((r) => ({ ...personOf(r), bgCeo: r.bgCeo, groupChief: r.groupChief })),
      added: rows.flatMap((r) => {
        const kind = kindOf.get(r.id);
        return kind ? [{ ...personOf(r), kind, state: gone(r) ? 'left' as const : taking.has(r.id) ? 'in' as const : 'out' as const }] : [];
      }),
      ...await lockedTx(tx), was: fingerprint(stored),
    };
  });
}

/** One writer at a time, the stale check first, then the change. */
function write(ctx: SessionContext, env: Env, was: string, body: (tx: Tx, stored: Stored, today: string) => Promise<string>): Promise<string> {
  if (!isSuperSession(ctx)) throw Error(W.superOnly);
  if (!chairOn(env)) throw Error('Not found');
  const today = todayInKualaLumpur();
  return withPerformanceTenant(ctx, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`onehr-chair:${ctx.tenantId}`},0))`);
    const stored = await storedTx(tx, today);
    if (was !== fingerprint(stored)) throw Error(W.stale);
    return body(tx, stored, today);
  });
}
const log = (tx: Tx, ctx: SessionContext, aggregateId: string, what: string, payload: Record<string, unknown>) =>
  appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'performance-leader', aggregateId, eventType: `performance.chair.${what}`, actor: actorOf(ctx), payload });
const endRow = (today: string) => sql`set valid_to = ${today}::date, ended_by = app.current_user_id(), ended_at = now()`;

/** `_chair_pick`: only someone the picker offers. */
async function pickTx(tx: Tx, today: string, chair: string | null, id: string, what: string): Promise<Row> {
  const row = await oneTx(tx, today, chair, id);
  if (!row || row.unpickable) throw Error(W.pick(what));
  if (gone(row)) throw Error(W.left(row.name, what));
  return row;
}

const save = z.object({ was: z.string().max(64), chair: z.uuid().nullish(), team: z.array(z.string().max(20)).max(10).optional(),
  filters: z.array(z.string().max(20)).max(10).optional() });

/** The seat and his switches. A part left out stays as it is; a null `chair` empties the seat. */
export async function saveChair(ctx: SessionContext, raw: unknown, env: Env = process.env): Promise<string> {
  const p = save.parse(raw);
  return write(ctx, env, p.was, async (tx, stored, today) => {
    if (p.chair) await pickTx(tx, today, null, p.chair, 'Executive Chairman');
    const next = p.chair === undefined ? stored.chair : p.chair;
    if (p.team?.some((k) => !isChairTick(k))) throw Error(W.ticks);
    if (p.filters?.some((k) => !(CHAIR_FILTERS as readonly string[]).includes(k))) throw Error(W.filters);
    const filters = p.filters ? CHAIR_FILTERS.filter((k) => p.filters!.includes(k)) : stored.filters;
    const ticks = p.team ? { moderate: p.team.includes('moderate'), behalf: p.team.includes('behalf'), competency: p.team.includes('competency'), plan: p.team.includes('plan') } : stored.ticks;
    const changed: string[] = [];
    if (next !== stored.chair) {
      await tx.execute(sql`update public.performance_chair_seat ${endRow(today)} where ended_at is null`);
      if (next) await tx.execute(sql`insert into public.performance_chair_seat(tenant_id, holder_employment_id, valid_from, created_by)
        values (${ctx.tenantId}::uuid, ${next}::uuid, ${today}::date, app.current_user_id())`);
      await log(tx, ctx, next ?? stored.chair ?? ctx.tenantId, 'seat_changed', { from: stored.chair, to: next });
      changed.push('the seat');
    }
    if (CHAIR_TICKS.some((k) => ticks[k] !== stored.ticks[k])) {
      await tx.execute(sql`insert into public.performance_chair_team(tenant_id, moderate, behalf, competency, plan, updated_by, updated_at)
        values (${ctx.tenantId}::uuid, ${ticks.moderate}, ${ticks.behalf}, ${ticks.competency}, ${ticks.plan}, app.current_user_id(), now())
        on conflict (tenant_id) do update set moderate = excluded.moderate, behalf = excluded.behalf, competency = excluded.competency,
          plan = excluded.plan, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
      await log(tx, ctx, next ?? stored.chair ?? ctx.tenantId, 'switches_changed', { from: stored.ticks, to: ticks });
      changed.push('his team abilities');
    }
    if (filters.join() !== stored.filters.join()) {
      await tx.execute(sql`insert into public.performance_chair_team(tenant_id, box_filters, updated_by, updated_at)
        values (${ctx.tenantId}::uuid, ${`{${filters.join()}}`}::text[], app.current_user_id(), now())
        on conflict (tenant_id) do update set box_filters = excluded.box_filters, updated_by = excluded.updated_by, updated_at = excluded.updated_at`);
      await log(tx, ctx, next ?? stored.chair ?? ctx.tenantId, 'box_filters_changed', { from: stored.filters, to: filters });
      changed.push('his Talent Box filters');
    }
    return changed.length ? W.saved(changed) : W.nothing;
  });
}

const member = z.object({ was: z.string().max(64), action: z.enum(['add', 'kind', 'remove']), leader: z.uuid().nullable(), kind: z.string().max(20).optional() });

/** Add a leader to his Talent Box by hand, change where they sit, or take them out. One action a call. */
export async function changeChairMember(ctx: SessionContext, raw: unknown, env: Env = process.env): Promise<string> {
  const p = member.parse(raw);
  return write(ctx, env, p.was, async (tx, stored, today) => {
    const { chair } = await chairState(tx, env);
    if (!chair) throw Error(W.noChair);
    const box = await lockedTx(tx);
    if (box.locked) throw Error(W.locked(box.cycle ?? ''));
    const kind = p.kind && isChairKind(p.kind) ? p.kind : null;
    if (p.action !== 'remove' && !kind) throw Error(W.kind);
    if (!p.leader) throw Error(W.pick('leader'));
    // Someone added who has since left can still be moved or taken out.
    const row = p.action === 'add' ? await pickTx(tx, today, chair, p.leader, 'leader') : await oneTx(tx, today, chair, p.leader);
    if (!row) throw Error(W.pick('leader'));
    const have = stored.members.find((m) => m.employmentId === row.id)?.kind ?? null;
    if (p.action === 'add') {
      if (row.id === chair) throw Error(W.isChair(row.name));
      if (comesIn(row)) throw Error(W.direct(row.name, [row.bgCeo && 'a BG CEO', row.groupChief && 'a Group Chief'].filter(Boolean).join(', ')));
      if (row.buCeo) throw Error(W.buCeo(row.name));
      if (have) throw Error(W.already(row.name, have));
    } else if (!have) throw Error(W.notIn(row.name));
    else if (have === kind && p.action === 'kind') return W.nothing;
    if (have) await tx.execute(sql`update public.performance_chair_member ${endRow(today)} where ended_at is null and employment_id = ${row.id}::uuid`);
    if (p.action === 'remove' || !kind) {
      // His working moves for them go too, unless his box is locked.
      await tx.execute(sql`select app.onehr_ye_chair_call_clear(${row.id}::uuid)`);
      await log(tx, ctx, row.id, 'member_removed', { employmentId: row.id, kind: have });
      return W.removed(row.name);
    }
    await tx.execute(sql`insert into public.performance_chair_member(tenant_id, employment_id, kind, valid_from, created_by)
      values (${ctx.tenantId}::uuid, ${row.id}::uuid, ${kind}, ${today}::date, app.current_user_id())`);
    await log(tx, ctx, row.id, have ? 'member_moved' : 'member_added', { employmentId: row.id, from: have, to: kind });
    return have ? W.moved(row.name, kind) : W.added(row.name, kind);
  });
}
