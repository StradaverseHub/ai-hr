/**
 * Held lines and "taking part with nothing set up": the check to run after any import (OneHR `after_import_check`).
 * Everything is read live against the active cycle. A held line is never loaded or dropped by itself: a person loads
 * it through its import and marks it here. The super admin alone, like the imports.
 */
import { sql } from 'drizzle-orm';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { ADMIN_REFUSAL } from './access';
import { loadAccess } from './access-store';
import { adminHomeTx } from './admin-agent-service';
import { assessmentAdminReadCycleTx } from './admin-report-service';
import { isEarlyYearCycle } from './model';
import { onehrEmployment } from './employment-projection';
import {
  HELD_KINDS, HELD_MAX_LINES, HELD_REASON_MAX, heldPlace, WAITS_FOR,
  type HeldKind, type HeldPlace, type HeldStatus, type WaitsFor,
} from './held-lines-model';
import { ImportRefusal } from './imports-model';
import type { ParticipationReason } from './participation-model';
import { assessmentParticipantsTx } from './participation-service';
import { adminPeopleTx } from './people-find-service';
import { withHodTx } from './roster-check-service';
import { storedTextRefusal } from './source-screen';

export type HeldLine = {
  id: string; employmentId: string; name: string; code: string | null; unit: string; kind: HeldKind; lines: number; now: number;
  waitsFor: WaitsFor; reason: string; sourceFile: string; sourceRows: string; heldOn: string; heldBy: string | null;
  place: Exclude<HeldPlace, 'settled'>; takesPart: boolean;
};
export type NotSetUp = {
  employmentId: string; name: string; code: string | null; unit: string; group: string; grade: string | null; confirmedOn: string | null;
  addedByHand: boolean; noLineManager: boolean; noHod: boolean; held: boolean;
};
export type HeldCheck = {
  /** `cycle` false = none is active: nothing can be ready. A null list = that part is off in the active cycle. */
  held: HeldLine[]; cycle: boolean; noKpis: NotSetUp[] | null; noPanel: NotSetUp[] | null;
  people: { value: string; name: string; employeeCode: string | null; secondary: string }[];
};

const requireSuper = async (tx: Tx, ctx: SessionContext) => {
  if (!(await loadAccess(tx, ctx)).isSuper) throw new ImportRefusal(ADMIN_REFUSAL);
};
const byGroup = (a: NotSetUp, b: NotSetUp) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name);

export async function heldCheck(ctx: SessionContext): Promise<HeldCheck> {
  return withPerformanceTenant(ctx, async (tx) => {
    await requireSuper(tx, ctx);
    const today = todayInKualaLumpur(), e = onehrEmployment;
    const active = (await adminHomeTx(tx)).active, cycleId = active?.id ?? null;
    const policy = cycleId ? (await assessmentAdminReadCycleTx(tx, cycleId)).policy : null;
    const taking = new Map<string, ParticipationReason>(cycleId
      ? (await assessmentParticipantsTx(tx, cycleId)).filter((p) => p.takingPart).map((p) => [p.employmentId, p.reason]) : []);
    const count = async (q: ReturnType<typeof sql>) => new Map(cycleId ? [...await tx.execute<{ id: string; n: number }>(q)].map((r) => [r.id, r.n]) : []);
    const kpis = await count(sql`select employment_id as id, jsonb_array_length(kpis) as n from performance_onehr_review
      where tenant_id = app.current_tenant_id() and cycle_id = ${cycleId}::uuid`);
    const raters = await count(sql`select r.employment_id as id, count(*)::int as n from performance_onehr_review r
      join performance_onehr_panel p on p.tenant_id = r.tenant_id and p.review_id = r.review_id and p.archived_at is null
      where r.tenant_id = app.current_tenant_id() and r.cycle_id = ${cycleId}::uuid group by r.employment_id`);
    const withHod = await withHodTx(tx, today);
    const people = await adminPeopleTx(tx, today, {
      group: sql<string>`coalesce((select g.legal_name from company c join company g on g.id = c.parent_company_id and g.tenant_id = c.tenant_id
        where c.id = ${e.companyId}), (select c.legal_name from company c where c.id = ${e.companyId}))`,
      lm: sql<boolean>`exists(select 1 from reporting_line l join app.onehr_employment m on m.id = l.manager_employment_id
        where l.subordinate_employment_id = ${e.id} and l.line_type = 'administrative' and l.superseded_at is null
          and l.valid_from <= ${today}::date and (l.valid_to is null or l.valid_to > ${today}::date)
          and (m.terminated_on is null or m.terminated_on > ${today}::date))`,
    }, sql`app.onehr_admin(${e.companyId})`);
    const who = new Map(people.map((p) => [p.id, p]));

    const rows = [...await tx.execute<{
      id: string; employment_id: string; kind: HeldKind; lines: number; waits_for: WaitsFor; reason: string; source_file: string;
      source_rows: string; held_on: string; held_by: string | null; status: HeldStatus; settled_cycle_id: string | null;
    }>(sql`select h.id, h.employment_id, h.kind, h.lines, h.waits_for, h.reason, h.source_file, h.source_rows,
      (h.held_at at time zone 'Asia/Kuala_Lumpur')::date::text as held_on, actor.full_name as held_by,
      h.status, h.settled_cycle_id
      from onehr_held_line h left join app.actor_display_names((select array_agg(held_by) from onehr_held_line)) actor on actor.id = h.held_by
      where h.tenant_id = app.current_tenant_id() and h.status <> 'dropped' order by h.held_at, h.id`)];
    const held = rows.flatMap((r): HeldLine[] => {
      const p = who.get(r.employment_id), takesPart = taking.has(r.employment_id);
      const now = r.kind === 'hod' ? Number(withHod.has(r.employment_id)) : (r.kind === 'kpi' ? kpis : raters).get(r.employment_id) ?? 0;
      const place = heldPlace({
        status: r.status, lines: r.lines, now, left: !p || p.left, takesPart, loadedThisCycle: !!cycleId && r.settled_cycle_id === cycleId,
      });
      return place === 'settled' ? [] : [{
        id: r.id, employmentId: r.employment_id, name: p?.name ?? '', code: p?.code ?? null, unit: p?.unit ?? '', kind: r.kind, lines: r.lines, now,
        waitsFor: r.waits_for, reason: r.reason, sourceFile: r.source_file, sourceRows: r.source_rows, heldOn: r.held_on, heldBy: r.held_by, place, takesPart,
      }];
    });

    const has = new Set(rows.filter((r) => r.status === 'held').map((r) => `${r.kind} ${r.employment_id}`));
    const without = (kind: 'kpi' | 'panel', have: ReadonlyMap<string, number>) => people.filter((p) => !p.left && taking.has(p.id) && !have.get(p.id))
      .map((p): NotSetUp => ({
        employmentId: p.id, name: p.name ?? '', code: p.code, unit: p.unit, group: p.group, grade: p.grade, confirmedOn: p.confirmedOn,
        addedByHand: taking.get(p.id) === 'added', noLineManager: !p.lm, noHod: !withHod.has(p.id), held: has.has(`${kind} ${p.id}`),
      })).sort(byGroup);
    return {
      held, cycle: !!cycleId,
      noKpis: policy?.modules.pm ? without('kpi', kpis) : null, noPanel: policy?.modules.tm && !isEarlyYearCycle(policy) ? without('panel', raters) : null,
      people: people.filter((p) => !p.left).map((p) => ({ value: p.id, name: p.name ?? '', employeeCode: p.code, secondary: p.unit })),
    };
  });
}

const audit = (tx: Tx, ctx: SessionContext, id: string, name: string, payload: Record<string, unknown>) =>
  appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id, eventType: `onehr.${name}`, actor: actorOf(ctx), payload });
const own = <T extends string>(words: Readonly<Record<T, string>>, v: string): T | null => (Object.hasOwn(words, v) ? v as T : null);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function holdLine(ctx: SessionContext, f: {
  employmentId: string; kind: string; lines: string; waitsFor: string; reason: string; sourceFile: string; sourceRows: string;
}): Promise<void> {
  const kind = own(HELD_KINDS, f.kind), waitsFor = own(WAITS_FOR, f.waitsFor);
  if (!UUID.test(f.employmentId)) throw new ImportRefusal('Choose the person from the list.');
  if (!kind) throw new ImportRefusal('Choose what is held.');
  if (!waitsFor) throw new ImportRefusal('Choose what frees it.');
  const lines = kind === 'hod' ? 1 : /^\d{1,3}$/.test(f.lines) ? Number(f.lines) : 0;
  if (lines < 1 || lines > HELD_MAX_LINES) throw new ImportRefusal(`Lines is a whole number from 1 to ${HELD_MAX_LINES}.`);
  if (!f.sourceFile || f.sourceFile.length > 200) throw new ImportRefusal('Enter the file the lines are in, up to 200 characters.');
  if (f.sourceRows.length > 200) throw new ImportRefusal('Keep the rows to 200 characters.');
  if (!f.reason || f.reason.length > HELD_REASON_MAX) throw new ImportRefusal(`Write why it is held, up to ${HELD_REASON_MAX} characters.`);
  const bad = [f.reason, f.sourceFile, f.sourceRows].map((t) => storedTextRefusal(t, 'manager')).find(Boolean);
  if (bad) throw new ImportRefusal('Reword the reason, file or rows: it reads like an instruction.');
  await withPerformanceTenant(ctx, async (tx) => {
    await requireSuper(tx, ctx);
    const [person] = await adminPeopleTx(tx, todayInKualaLumpur(), {}, sql`${onehrEmployment.id} = ${f.employmentId}::uuid`);
    if (!person || person.left) throw new ImportRefusal('Choose the person from the list.');
    const [row] = [...await tx.execute<{ id: string }>(sql`
      insert into onehr_held_line (tenant_id, employment_id, kind, lines, waits_for, reason, source_file, source_rows, held_by)
      values (app.current_tenant_id(), ${f.employmentId}::uuid, ${kind}, ${lines}, ${waitsFor}, ${f.reason}, ${f.sourceFile}, ${f.sourceRows}, app.current_user_id())
      on conflict (tenant_id, employment_id, kind, lower(btrim(source_file))) where status = 'held' do nothing returning id`)];
    if (!row) throw new ImportRefusal('These lines are already held for this person from that file.');
    await audit(tx, ctx, row.id, 'line_held', { employmentId: f.employmentId, kind, lines, waitsFor });
  });
}

/** A person says the line is loaded, or that it never will be. Refused when someone settled it first. */
export async function settleHeldLine(ctx: SessionContext, id: string, to: string): Promise<void> {
  if (!UUID.test(id) || (to !== 'loaded' && to !== 'dropped')) throw new ImportRefusal('That held line is not there any more.');
  await withPerformanceTenant(ctx, async (tx) => {
    await requireSuper(tx, ctx);
    const cycleId = (await adminHomeTx(tx)).active?.id ?? null;
    const [row] = [...await tx.execute<{ employment_id: string; kind: string; lines: number }>(sql`
      update onehr_held_line set status = ${to}, settled_at = now(), settled_by = app.current_user_id(), settled_cycle_id = ${cycleId}::uuid
      where tenant_id = app.current_tenant_id() and id = ${id}::uuid and status = 'held' returning employment_id, kind, lines`)];
    if (!row) throw new ImportRefusal('Someone already settled that held line. Look at the list again.');
    await audit(tx, ctx, id, `held_line_${to}`, { employmentId: row.employment_id, kind: row.kind, lines: row.lines });
  });
}
