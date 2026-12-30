/**
 * Split year: mark, preview and remove. OneHR app.py `_split_year_save` / `_remove` / `_ctx` and the preview route.
 * `tx` is one `withTenant` transaction per request: the check, the write and the audit row commit together. No
 * `loadAccess` tick covers these writes, so they are the super admin's alone (the database's row policies say the same).
 */
import { and, asc, eq, inArray, isNull, ne, desc, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { participation } from './core-participation';
import { isYearEnd } from './midyear-journey-model';
import * as m from './split-year-model';
import { overallData, splitFigures, type OverallData, type SplitRow } from './yearend-overalls';
import { loadOverallRows } from './yearend-overalls-loader';
import { lockYearendReleaseWrites } from './yearend-release-store';
import { isReleaseSuper, type ReleaseActor } from './yearend-result-release-service';
import { requireYearendSuper } from './yearend-super-gate';
import { superBandRemark, withSuperRemark } from './yearend-talent-move-model';
import { UROLE_SERVICE_KEY } from './yearend-tbox-round2-read-service';

export type SplitDeps = {
  names: OverallData['names'];
  storedTextRefusal: (t: string, who: string) => unknown;
  /** MYT today, YYYY-MM-DD; for tests of dates. */
  today?: string;
};
export type SplitResult = { ok: true; message: string } | { ok: false; error: string };

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
const utcNow = sql`to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS')`;
const text = (s: string | null | undefined) => (s ?? '').trim();

/** What every action reads about the person and the active cycle. */
async function context(tx: Tx, tenantId: string, subjectId: number, deps: SplitDeps) {
  await requireYearendSuper(tx, tenantId, 'the split-year mark');
  const P = y.onehrYePerson, C = y.onehrYeCycle, S = y.onehrYeSplitYear;
  const [person] = await tx.select().from(P).where(and(eq(P.tenantId, tenantId), eq(P.id, subjectId), ne(P.role, 'admin')));
  if (!person) throw new Error('yearend: no such person');
  const [cycle] = await tx.select().from(C).where(and(eq(C.tenantId, tenantId), eq(C.isActive, 1))).orderBy(asc(C.id)).limit(1);
  const yearEnd = !!cycle && isYearEnd({ half: cycle.half });
  const [mid] = cycle && cycle.year !== null
    ? await tx.select().from(C).where(and(eq(C.tenantId, tenantId), eq(C.year, cycle.year), eq(C.half, 1), ne(C.id, cycle.id)))
      .orderBy(desc(C.id)).limit(1)
    : [];
  const [mark] = cycle
    ? await tx.select().from(S).where(and(eq(S.tenantId, tenantId), eq(S.cycleId, cycle.id), eq(S.subjectId, subjectId), isNull(S.removedAt)))
    : [];
  return {
    person, cycle: cycle ?? null, yearEnd, mid: mid ?? null, mark: mark ?? null,
    name: deps.names.properName(person.fullName ?? '') || '',
    /** The stale-page token: the cycle and mark the page was drawn from. */
    seen: `${cycle?.id ?? 0}:${mark?.id ?? 0}`,
  };
}
type Ctx = Awaited<ReturnType<typeof context>>;

async function released(tx: Tx, tenantId: string, cycleId: number, subjectId: number): Promise<boolean> {
  const R = y.onehrYeResultRelease, L = y.onehrYeLeaderRelease;
  const own = await tx.select({ id: R.subjectId }).from(R)
    .where(and(eq(R.tenantId, tenantId), eq(R.cycleId, cycleId), eq(R.subjectId, subjectId), eq(R.kind, 'pm')));
  if (own.length) return true;
  const led = await tx.select({ id: L.subjectId }).from(L)
    .where(and(eq(L.tenantId, tenantId), eq(L.cycleId, cycleId), eq(L.subjectId, subjectId), inArray(L.kind, ['pm', 'talent'])));
  return led.length > 0;
}

async function takingPart(tx: Tx, tenantId: string, ctx: Ctx, deps: SplitDeps) {
  const E = y.onehrYeCycleExclusion, O = y.onehrYeOfflineResult, CP = y.onehrYeCycleParticipant,
    R = y.onehrYeUserRole, M = y.onehrYeUserRoleModule, S = y.onehrYeAppSetting;
  const p = ctx.person, cycle = ctx.cycle!;
  const exclusions = await tx.select().from(E).where(and(eq(E.tenantId, tenantId), eq(E.cycleId, cycle.id)));
  const offline = await tx.select({ id: O.subjectId }).from(O).where(and(eq(O.tenantId, tenantId), eq(O.cycleId, cycle.id),
    eq(O.subjectId, p.id), eq(O.scope, 'pmtm'), eq(O.status, 'current')));
  const override = await tx.select({ mode: CP.mode }).from(CP)
    .where(and(eq(CP.tenantId, tenantId), eq(CP.cycleId, cycle.id), eq(CP.subjectId, p.id)));
  const roles = await tx.select({ id: R.id, builtin: R.builtin }).from(R).where(eq(R.tenantId, tenantId)).orderBy(asc(R.id));
  const modules = await tx.select({ roleId: M.roleId, module: M.module }).from(M).where(eq(M.tenantId, tenantId));
  const [setting] = await tx.select({ value: S.value }).from(S).where(and(eq(S.tenantId, tenantId), eq(S.key, UROLE_SERVICE_KEY)));
  const of = (roleId: number | undefined) => modules.filter((x) => x.roleId === roleId).map((x) => x.module);
  const modes = override.map((x) => x.mode);
  return participation({
    person: { ...p, handRoleModules: p.userRoleId === null ? null : of(p.userRoleId) },
    cycle: {
      minJobGrade: cycle.minJobGrade,
      exclusions: exclusions.map((x) => ({ businessGroup: x.businessGroup ?? '', company: x.company ?? '', department: x.department ?? '' })),
    },
    facts: { offline: offline.length > 0, override: modes.includes('remove') ? 'remove' : modes.includes('add') ? 'add' : null,
      careerPlanExcluded: false },
    policy: {
      fullModules: of(roles.find((r) => r.builtin === 'full')?.id), basicModules: of(roles.find((r) => r.builtin === 'basic')?.id),
      serviceCounts: setting?.value === '1',
    },
    asOf: deps.today ?? new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
  });
}

/** Both halves' figures under a weighting, from the one blend the overalls use. */
async function figures(tx: Tx, tenantId: string, ctx: Ctx, midId: number, weightMid: number, roleFrom: string | null, deps: SplitDeps) {
  const cycleId = ctx.cycle!.id;
  const row: SplitRow = { midCycleId: midId, weightMid, weightYe: 100 - weightMid, roleFrom };
  const data = overallData(await loadOverallRows(tx, tenantId, cycleId, [ctx.person.id], midId), deps.names);
  return splitFigures(data, cycleId, ctx.person.id, row);
}

/** `_split_year_refusal` on the loaded facts. */
async function refusal(tx: Tx, tenantId: string, ctx: Ctx, deps: SplitDeps): Promise<string | null> {
  const { cycle, mid, name, person } = ctx;
  const facts: m.SplitFacts = {
    name, cycle: cycle && { name: cycle.name, yearEnd: ctx.yearEnd }, mid: mid && { name: mid.name },
    takingPart: true, why: null, released: false, midScored: true,
  };
  if (cycle && ctx.yearEnd && mid) {
    const part = await takingPart(tx, tenantId, ctx, deps);
    facts.takingPart = part.takingPart;
    facts.why = part.why;
    facts.released = await released(tx, tenantId, cycle.id, person.id);
    facts.midScored = (await figures(tx, tenantId, ctx, mid.id, m.SPLIT_DEFAULT_MID, null, deps)).mid !== null;
  }
  return m.splitRefusal(facts);
}

/** `_split_role_from`: the Mid-Year job title and unit, to freeze on the mark. Never today's, which is the new role. */
async function midRole(tx: Tx, tenantId: string, subjectId: number, midId: number): Promise<string> {
  const RR = y.onehrYeRatingRecord, T = y.onehrYeKpiTarget;
  const [rec] = await tx.select({ title: RR.jobTitle, bg: RR.businessGroup, company: RR.company }).from(RR)
    .where(and(eq(RR.tenantId, tenantId), eq(RR.cycleId, midId), eq(RR.subjectId, subjectId)));
  if (rec && (text(rec.title) || text(rec.company))) {
    return JSON.stringify({ title: text(rec.title), bg: text(rec.bg), company: text(rec.company) });
  }
  const [line] = await tx.select({ bg: T.businessGroup, company: T.company }).from(T)
    .where(and(eq(T.tenantId, tenantId), eq(T.cycleId, midId), eq(T.subjectId, subjectId),
      sql`btrim(${T.company}) <> ''`)).orderBy(asc(T.id)).limit(1);
  return line ? JSON.stringify({ title: '', bg: line.bg, company: text(line.company) }) : m.SPLIT_ROLE_UNKNOWN;
}

/** Role texts as every reader prints them: the blend's own, whatever the figures say. */
function roles(ctx: Ctx, raw: string | null, deps: SplitDeps): { from: string; to: string } {
  const p = ctx.person;
  const unit = (bg: string | null, company: string | null | undefined) => (text(company) ? deps.names.displayCompany(bg, text(company)) : '');
  const join = (parts: unknown[]) => parts.filter(Boolean).join(', ') || m.SPLIT_ROLE_UNKNOWN;
  let from = raw || m.SPLIT_ROLE_UNKNOWN;
  try {
    const d = JSON.parse(from) as { title?: string; bg?: string; company?: string };
    from = join([deps.names.properName(text(d.title)), unit(d.bg || p.businessGroup, d.company)]);
  } catch { /* plain words stay as stored */ }
  return { from, to: join([deps.names.properName(text(p.jobTitle)), unit(p.businessGroup, p.company)]) };
}

async function audit(tx: Tx, tenantId: string, me: ReleaseActor, subjectId: number, action: string, detail: string | null) {
  await tx.insert(y.onehrYeActivityLog).values({ tenantId, userId: me.id, action, detail, targetUserId: subjectId });
}

export async function markSplitYear(
  tx: Tx, tenantId: string, me: ReleaseActor, subjectId: number,
  form: { weightMid?: string; remark?: string; seen?: string }, deps: SplitDeps,
): Promise<SplitResult> {
  if (!isReleaseSuper(me)) return no(m.SPLIT_NOT_SUPER_SAVE);
  const [gate, gateErr] = superBandRemark(form.remark, deps.storedTextRefusal);
  if (gateErr !== null) return no(gateErr);
  await lockYearendReleaseWrites(tx, tenantId);
  const ctx = await context(tx, tenantId, subjectId, deps);
  if (form.seen !== ctx.seen) return no(m.SPLIT_STALE);
  const why = await refusal(tx, tenantId, ctx, deps);
  if (why) return no(why);
  const [weight, weightErr] = m.splitWeight(form.weightMid);
  if (weight === null) return no(weightErr);
  const [remark, remarkErr] = m.splitRemark(form.remark, deps.storedTextRefusal);
  if (remark === null) return no(remarkErr);
  const { mark, name } = ctx, cycle = ctx.cycle!, mid = ctx.mid!;
  if (mark && mark.weightMid === weight) return no(m.sameWeights(name, weight));
  const roleFrom = mark ? mark.roleFrom : await midRole(tx, tenantId, subjectId, mid.id);
  const S = y.onehrYeSplitYear;
  if (mark) {
    await tx.update(S).set({ removedBy: me.id, removedAt: utcNow }).where(and(eq(S.tenantId, tenantId), eq(S.id, mark.id)));
  }
  await tx.insert(S).values({ tenantId, cycleId: cycle.id, subjectId, midCycleId: mid.id, weightMid: weight,
    weightYe: 100 - weight, roleFrom, remark, setBy: me.id });
  const role = roles(ctx, roleFrom, deps);
  const detail = m.markDetail({ weightMid: weight, was: mark, cycleName: cycle.name, roleFrom: role.from, roleTo: role.to });
  await audit(tx, tenantId, me, subjectId, mark ? 'split_year_change' : 'split_year_set', withSuperRemark(detail, gate));
  return { ok: true, message: m.markedMessage(name, weight, !!mark) };
}

export async function removeSplitYear(
  tx: Tx, tenantId: string, me: ReleaseActor, subjectId: number, form: { remark?: string; seen?: string }, deps: SplitDeps,
): Promise<SplitResult> {
  if (!isReleaseSuper(me)) return no(m.SPLIT_NOT_SUPER_REMOVE);
  const [gate, gateErr] = superBandRemark(form.remark, deps.storedTextRefusal);
  if (gateErr !== null) return no(gateErr);
  await lockYearendReleaseWrites(tx, tenantId);
  const ctx = await context(tx, tenantId, subjectId, deps);
  if (form.seen !== ctx.seen) return no(m.SPLIT_STALE);
  const { cycle, mark, name } = ctx;
  if (!cycle || !ctx.yearEnd) return no(m.SPLIT_REMOVE_NOT_YEAR_END);
  if (!mark) return no(m.notMarked(name));
  if (await released(tx, tenantId, cycle.id, subjectId)) return no(m.releasedRefusal(name, cycle.name));
  const [remark, remarkErr] = m.splitRemark(form.remark, deps.storedTextRefusal);
  if (remark === null) return no(remarkErr);
  const S = y.onehrYeSplitYear;
  await tx.update(S).set({ removedBy: me.id, removedAt: utcNow }).where(and(eq(S.tenantId, tenantId), eq(S.id, mark.id)));
  await audit(tx, tenantId, me, subjectId, 'split_year_remove', withSuperRemark(m.removeDetail(mark, cycle.name), gate));
  return { ok: true, message: m.removedMessage(name) };
}

/** What a weighting would give. Writes nothing. */
export async function previewSplitYear(
  tx: Tx, tenantId: string, me: ReleaseActor, subjectId: number, weightRaw: string | undefined, deps: SplitDeps,
) {
  if (!isReleaseSuper(me)) return no(m.SPLIT_NOT_SUPER_SAVE);
  const ctx = await context(tx, tenantId, subjectId, deps);
  const [weight, weightErr] = m.splitWeight(weightRaw);
  if (weight === null) return no(weightErr);
  if (!ctx.cycle) return no(m.SPLIT_NO_ACTIVE);
  if (!ctx.mark) {
    const why = await refusal(tx, tenantId, ctx, deps);
    if (why) return no(why);
  }
  const midId = ctx.mark?.midCycleId ?? ctx.mid!.id;
  const f = await figures(tx, tenantId, ctx, midId, weight, ctx.mark?.roleFrom ?? null, deps);
  return { ok: true as const, weightMid: weight, weightYe: 100 - weight, ...shown(f, weight) };
}

/** `_split_figures`: the card's words for both halves and the blend. */
function shown(f: Awaited<ReturnType<typeof figures>>, weightMid: number) {
  const { mid, ye, blended } = f;
  const out = blended && { ...blended, mixed: blended.split?.mixed ?? false };
  return {
    mid: mid ? m.kpiTotalText(mid.mechanism, mid.value) : '', midBand: mid?.label ?? null,
    ye: ye ? m.kpiTotalText(ye.mechanism, ye.value) : '', yeBand: ye?.label ?? null, final: f.yeFinal,
    text: mid && ye && out ? m.splitText(mid, ye, weightMid, 100 - weightMid, out) : '',
    band: out?.label ?? null, mixed: out?.mixed ?? false,
    figure: out ? m.kpiTotalText(out.mechanism, out.value) : '',
  };
}

/** `_split_ctx`: the card on the person's page. Null unless the super admin looks at an active Year-End cycle. */
export async function splitYearCard(tx: Tx, tenantId: string, me: ReleaseActor, subjectId: number, deps: SplitDeps) {
  if (!isReleaseSuper(me)) return null;
  const ctx = await context(tx, tenantId, subjectId, deps);
  const { cycle, mark, person } = ctx;
  if (!cycle || !ctx.yearEnd) return null;
  const why = mark ? null : await refusal(tx, tenantId, ctx, deps);
  const midId = mark?.midCycleId ?? ctx.mid?.id;
  const weight = mark?.weightMid ?? m.SPLIT_DEFAULT_MID;
  const f = midId === undefined ? null : await figures(tx, tenantId, ctx, midId, weight, mark?.roleFrom ?? null, deps);
  const [setter] = mark?.setBy
    ? await tx.select({ name: y.onehrYePerson.fullName }).from(y.onehrYePerson)
      .where(and(eq(y.onehrYePerson.tenantId, tenantId), eq(y.onehrYePerson.id, mark.setBy)))
    : [];
  const role = roles(ctx, mark ? mark.roleFrom : midId === undefined ? null : await midRole(tx, tenantId, person.id, midId), deps);
  return {
    subjectId: person.id, name: ctx.name, on: !!mark, can: !mark && !why, why, seen: ctx.seen,
    released: await released(tx, tenantId, cycle.id, person.id),
    roleFrom: role.from, roleTo: role.to, weightMid: weight, weightYe: 100 - weight,
    setBy: setter?.name ? deps.names.properName(setter.name) : null, setAt: mark?.setAt ?? null, remark: mark?.remark ?? '',
    figures: f && shown(f, weight),
  };
}
export type SplitCard = NonNullable<Awaited<ReturnType<typeof splitYearCard>>>;
