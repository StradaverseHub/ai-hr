/**
 * Grade H settings: read and save, one card at a time. The super admin alone (the table's row security is the second
 * door). Org-wide keys are the default; "<name>@<cycle id>" is one cycle's own value and beats it.
 * A change of cut-offs or points works submitted bands out again until results are released (gradeh-rework.ts): the page checks
 * how many first, and a save whose count has moved since is refused.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehPerson, onehrGradehSetting as S } from '../../../db/onehr-gradeh-schema';
import { company, employment, onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import { loadAccess } from './access-store';
import { GRADEH_DEFAULTS, gradehLpMax, gradehPerfCutsError, gradehPoints, gradehPotCutsError, gradehSetting,
  type GradehSettingName } from './gradeh-model';
import { syncGradehCutoff } from './gradeh-confirm-service';
import { gradehSwitchedOn } from './gradeh-people-service';
import { reworkGradeh, type GradehRework } from './gradeh-rework';
import { gradehScales } from './form-text-service';
import { policySchema } from './model';
import { storedTextRefusal } from './source-screen';
import { limitsChanges, limitsParse, ratioScopesFrom, ratioSettingsFor, scopeWords, TB_RATIO_KINDS, TB_RULES_MAX_ROWS } from './yearend-tbox-limits-model';
import { clearTbRatioScope, setTbLimits, setTbMaster, setTbRatioScope, type TbSettingsStore } from './yearend-tbox-limits-service';

export const GRADEH_SETTING_ACTIONS = ['module', 'cutoff', 'deemed_on', 'deemed', 'early', 'perf_cuts', 'perf_curve', 'pot', 'points', 'ratio'] as const;
export type GradehSettingAction = (typeof GRADEH_SETTING_ACTIONS)[number];
type Fields = Readonly<Record<string, string>>;
const NOT_OFFERED = 'Grade H Appraisal is not offered on the active cycle (it needs a Year-End cycle, on a server where it is switched on), so there is nothing to save yet.';
const STALE = 'This record changed. Reload before saving.';
/** The stored keys each card writes: what its stale-page check covers. */
const CARD_NAMES: Record<Exclude<GradehSettingAction, 'module' | 'cutoff' | 'ratio'>, readonly GradehSettingName[]> = {
  deemed_on: ['gradeh_deemed_on'],
  deemed: ['gradeh_deemed_mode', 'gradeh_deemed_at', 'gradeh_deemed_days'],
  early: ['hod_fallback_at', 'bu_fallback_at'],
  perf_cuts: ['gradeh_perf_cuts'],
  perf_curve: ['gradeh_perf_curve_mode', 'gradeh_perf_curve_custom'],
  pot: ['gradeh_pot_cuts', 'gradeh_pot_curve'],
  points: ['gradeh_points', 'gradeh_pot_cuts'],
};

/** The MYT date of each cycle's first released Grade H unit: its point values are fixed from then on. */
async function pointsReleased(tx: Tx): Promise<ReadonlyMap<string, string>> {
  const rows = await tx.execute<{ cycle_id: string; released_on: string }>(sql`SELECT * FROM app.onehr_gradeh_first_released()`);
  return new Map([...rows].map((r) => [r.cycle_id, r.released_on]));
}

async function superOnly(tx: Tx, ctx: SessionContext, refusal = 'Only the super admin changes Grade H settings.') {
  if (!gradehSwitchedOn()) throw new Error('Not found.');
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  if (!a.isSuper) throw new Error(refusal);
}

async function yearEnd(tx: Tx, lock: boolean) {
  const q = tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, status: reviewCycle.status, periodEnd: reviewCycle.periodEnd, policy: onehrCycle.policy, revision: onehrCycle.revision })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(sql`${reviewCycle.status} in ('open','calibration')`, sql`${onehrCycle.policy} ->> 'kind' = 'year_end'`)).limit(1);
  const [r] = await (lock ? q.for('no key update') : q);
  return r ? { ...r, policy: policySchema.parse(r.policy) } : null;
}

const readStore = async (tx: Tx) => new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
const snapshot = (stored: ReadonlyMap<string, string>, names: readonly GradehSettingName[], cycleId: string) =>
  JSON.stringify(names.flatMap((n) => [stored.get(n) ?? null, stored.get(`${n}@${cycleId}`) ?? null]));

// ---- the Talent Box ratio of the BU CEO's Grade H sign-off: All BG, a business group, or one unit of it
const [RATIO_ON, RATIO_GROUP, RATIO_PREFIX] = TB_RATIO_KINDS.gradeh;
const ratioRows = (stored: ReadonlyMap<string, string>) => [...stored].filter(([k]) => k === RATIO_ON || k === RATIO_GROUP || k.startsWith(RATIO_PREFIX))
  .map(([key, value]) => ({ key, value })).sort((a, b) => (a.key < b.key ? -1 : 1));
const ratioSeen = (stored: ReadonlyMap<string, string>) => JSON.stringify(ratioRows(stored).map((r) => [r.key, r.value]));

/** Business groups and units with people on the cycle's Grade H list: the only scopes the ratio takes. */
async function ratioFollow(tx: Tx, cycleId: string) {
  const units = await tx.select({ id: company.id, parentId: company.parentCompanyId, name: company.legalName, people: sql<number>`count(*)::int` })
    .from(onehrGradehPerson).innerJoin(employment, eq(employment.id, onehrGradehPerson.employmentId)).innerJoin(company, eq(company.id, employment.companyId))
    .where(eq(onehrGradehPerson.cycleId, cycleId)).groupBy(company.id, company.parentCompanyId, company.legalName);
  const names = new Map((await tx.select({ id: company.id, name: company.legalName }).from(company)).map((c) => [c.id, c.name]));
  const groups = new Map<string, { bg: string; label: string; people: number; units: { key: string; label: string; people: number }[] }>();
  for (const u of units) {
    const bg = u.parentId ?? u.id;
    const g = groups.get(bg) ?? { bg, label: names.get(bg) ?? u.name, people: 0, units: [] };
    g.people += u.people;
    g.units.push({ key: u.id, label: u.name, people: u.people });
    groups.set(bg, g);
  }
  const list = [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  for (const g of list) g.units.sort((a, b) => a.label.localeCompare(b.label));
  return list;
}

/** One save of the ratio, through the Talent Box limits' own parser and writers. An answer with no `writes` changed nothing. */
async function saveRatio(stored: ReadonlyMap<string, string>, follow: Awaited<ReturnType<typeof ratioFollow>>, f: Fields) {
  const rules: (string | null)[][] = [];
  for (let i = 0; i < TB_RULES_MAX_ROWS; i++) {
    const [from, to, allow] = ['from', 'to', 'allow'].map((k) => (f[`rule_${k}_${i}`] ?? '').trim());
    if (from || to || allow) rules.push([from, to || null, allow]);
  }
  const [vals, error] = limitsParse({ ...f, tb_rules: JSON.stringify(rules) }, follow, 'gradeh');
  if (error !== null) throw new Error(error);
  const { bg, unit } = vals, what = 'Grade H Talent Box limits';
  const group = follow.find((g) => g.bg === bg);
  const where = scopeWords(bg, unit, { bg: () => group?.label ?? null, company: (_bg, co) => group?.units.find((u) => u.key === co)?.label ?? null });
  const writes = new Map<string, string | null>();
  const store: TbSettingsStore = {
    read: async (keys, prefix) => ratioRows(stored).filter((r) => keys.includes(r.key) || r.key.startsWith(prefix)),
    write: async (entries) => { for (const e of entries) writes.set(e.key, e.value); },
    remove: async (key) => { writes.set(key, null); },
  };
  const sc = ratioScopesFrom(ratioRows(stored), 'gradeh');
  const own = unit ? sc.units[`${bg}|${unit}`] : sc.bgs[bg];
  if (vals.op === 'master') {
    const on = !!vals.on, word = on ? 'on' : 'off';
    if (on === sc.master) return { message: `${what} are already ${word}.`, words: '', writes };
    await setTbMaster(store, on, 'gradeh');
    return { message: `${what} switched ${word}.`, words: `${what}: ${word} for the whole group (was ${sc.master ? 'on' : 'off'})`, writes };
  }
  if (vals.op === 'use_parent') {
    if (!own) return { message: `${where} already follows ${unit ? 'its group' : 'All BG'}.`, words: '', writes };
    await clearTbRatioScope(store, bg, unit, 'gradeh');
    return {
      message: `${where} now follows ${unit ? "its group's setting" : 'the All BG setting'}.`,
      words: `${what}, ${where}: own setting removed, follows ${unit && bg in sc.bgs ? `the ${group?.label ?? bg} setting` : 'All BG'}`, writes,
    };
  }
  const next = { on: !!vals.on, ticks: vals.ticks!, rules: vals.rules! };
  const cur = ratioSettingsFor(sc, bg, unit, () => group?.label ?? bg);
  const changes = limitsChanges({ on: bg ? cur.scope_on : sc.master, ticks: cur.ticks, rules: cur.rules }, next);
  if (bg) {
    if (own?.rules_set && !changes.length) return { message: `${where} is already set that way.`, words: '', writes };
    await setTbRatioScope(store, bg, unit, next.on, next.ticks, next.rules, 'gradeh');
  } else {
    if (!changes.length && sc.stored && sc.group.rules_set) return { message: `${what} are already set that way.`, words: '', writes };
    await setTbLimits(store, next.on, next.ticks, null, next.rules, 'gradeh');
  }
  const said = changes.length ? changes.join('; ') : bg ? `own setting saved, the same as ${cur.source_label}` : 'saved, the same as the standard setting';
  return { message: `Saved: ${what}, ${where}.`, words: `${what}, ${where}: ${said}`, writes };
}

/** `scope` is the ratio card's: '' for All BG, a group's id, or `group|unit`. One not on the list falls back to All BG. */
export async function getGradehSettings(ctx: SessionContext, scope = '') {
  return withPerformanceTenant(ctx, async (tx) => {
    await superOnly(tx, ctx);
    const cycle = await yearEnd(tx, false);
    if (!cycle) return { cycle: null, notOffered: NOT_OFFERED };
    const stored = await readStore(tx), id = cycle.cycleId;
    const get = <K extends GradehSettingName>(n: K, c: string | null = id) => gradehSetting(n, stored, c);
    const [people] = await tx.select({ n: sql<number>`count(*)::int` }).from(onehrGradehPerson).where(eq(onehrGradehPerson.cycleId, id));
    const points = gradehPoints(get('gradeh_points'));
    const follow = await ratioFollow(tx, id), [askBg = '', askUnit = ''] = scope.split('|');
    const group = follow.find((g) => g.bg === askBg), unit = group?.units.find((u) => u.key === askUnit);
    const bg = group && (unit || !askUnit) ? group.bg : '';
    const sc = ratioScopesFrom(ratioRows(stored), 'gradeh'), ratio = ratioSettingsFor(sc, bg, bg && unit?.key);
    return {
      ratio: {
        bg, unit: bg && unit ? unit.key : '', label: !bg ? 'All BG' : unit ? `${group!.label}, ${unit.label}` : group!.label, follow,
        people: !bg ? people.n : (unit ?? group!).people, on: bg ? ratio.scope_on : sc.master, master: sc.master, ticks: ratio.ticks, rules: ratio.rules,
        own: !!bg && (unit ? `${bg}|${unit.key}` in sc.units : bg in sc.bgs), seen: ratioSeen(stored),
      },
      cycle: { id, name: cycle.name, revision: cycle.revision, moduleOn: !!cycle.policy.modules.gradeh, confirmCutoff: cycle.policy.confirmCutoff ?? '' },
      people: people.n,
      values: Object.fromEntries((Object.keys(GRADEH_DEFAULTS) as GradehSettingName[]).map((n) => [n, get(n)])) as { [K in GradehSettingName]: (typeof GRADEH_DEFAULTS)[K] },
      /** Which names have a stored value: a field with none shows the default as a placeholder only. */
      set: (Object.keys(GRADEH_DEFAULTS) as GradehSettingName[]).filter((n) => stored.get(n) || stored.get(`${n}@${id}`)),
      seen: Object.fromEntries(Object.entries(CARD_NAMES).map(([a, names]) => [a, snapshot(stored, names, id)])) as Record<string, string>,
      points: { today: [points.dc, points.dn, points.vc, points.vn], default: [...get('gradeh_points', null)], max: gradehLpMax(points), releasedOn: (await pointsReleased(tx)).get(id) ?? null },
    };
  });
}

// ---- field readers, in OneHR's words
const num = (raw: string | undefined, label: string): number => {
  const v = (raw ?? '').trim().replace(/,/g, '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(v)) throw new Error(`${label} must be a number, with at most two decimals.`);
  return Number(v);
};
const curve = (parts: number[]): number[] => {
  const total = parts.reduce((a, b) => a + b, 0);
  if (Math.abs(total - 100) > 0.01) throw new Error(`The curve must total 100% (it totals ${Math.round(total * 100) / 100}%).`);
  return parts;
};
const remarkOf = (raw: string | undefined): string => {
  const v = (raw ?? '').split(/\s+/).filter(Boolean).join(' ');
  if (!v) throw new Error("Write your remark first: a change to someone's final band needs one, and it goes in the audit trail.");
  if (v.length > 1000) throw new Error('Keep the remark under 1000 characters.');
  if (storedTextRefusal(v)) throw new Error('Reword the remark: it reads like an instruction rather than a reason.');
  return v;
};
const realDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
/** An MYT date and time as the stored UTC 'YYYY-MM-DD HH:MM:SS'; null when not both valid. */
const mytToUtc = (date: string, time: string): string | null =>
  realDate(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? new Date(`${date}T${time}:00+08:00`).toISOString().slice(0, 19).replace('T', ' ') : null;

const mytDay = (at: string) => new Date(Date.parse(at) + 8 * 3_600_000).toISOString().slice(0, 10);

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const LEFT = 'any band moved by a calibrator or by you was left as it is.';
export type GradehSettingCheck = { words: string; expect: Record<string, string> };

/** One card's save: `seen` is what the page was drawn from. Returns the message to show. */
export async function saveGradehSetting(ctx: SessionContext, action: GradehSettingAction, f: Fields): Promise<string> {
  return (await runSetting(ctx, action, f, false)).words;
}

/** What a save of the bands or the points would change, by the same steps as the save. Writes nothing. */
export async function checkGradehSetting(ctx: SessionContext, action: GradehSettingAction, f: Fields): Promise<GradehSettingCheck> {
  if (action !== 'perf_cuts' && action !== 'pot' && action !== 'points') throw new Error('Not found.');
  return runSetting(ctx, action, f, true);
}

async function runSetting(ctx: SessionContext, action: GradehSettingAction, f: Fields, checking: boolean): Promise<GradehSettingCheck> {
  const said = (words: string): GradehSettingCheck => ({ words, expect: {} });
  if (!GRADEH_SETTING_ACTIONS.includes(action)) throw new Error('Not found.');
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to change Grade H settings.');
  return withPerformanceTenant(ctx, async (tx) => {
    await superOnly(tx, ctx, action === 'deemed_on' ? 'Only the super admin switches this.'
      : action === 'deemed' ? 'Only the super admin sets the deadline.' : action === 'early' ? 'Only the super admin sets the fallback dates.'
      : action === 'perf_cuts' ? 'Only the super admin sets the performance bands.' : action === 'perf_curve' ? 'Only the super admin sets the curve.'
      : action === 'pot' ? 'Only the super admin sets the potential bands.' : action === 'points' ? 'Only the super admin sets the points.' : undefined);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'onehr_gradeh_setting:' + ctx.tenantId}))`);
    const cycle = await yearEnd(tx, true);
    if (!cycle) throw new Error(NOT_OFFERED);
    const id = cycle.cycleId;
    const audit = (old: unknown, next: unknown, remark?: string) => appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id, eventType: 'onehr.gradeh_setting_changed', actor: actorOf(ctx),
      payload: { action, old, next, ...(remark ? { remark } : {}) },
    });

    if (action === 'module' || action === 'cutoff') {
      if (f.seen !== String(cycle.revision)) throw new Error(STALE);
      let policy = cycle.policy, message: string;
      if (action === 'module') {
        if (f.on !== '1' && f.on !== '0') throw new Error('Pick On or Off.');
        const on = f.on === '1';
        if (on === !!policy.modules.gradeh) throw new Error(`It is already ${on ? 'on' : 'off'}.`);
        const [started] = [...await tx.execute<{ n: number }>(sql`select app.onehr_gradeh_started(${id}::uuid) as n`)];
        if (!on && started.n) throw new Error(`Grade H Appraisal can't be switched off: ${n(started.n, 'person has', 'people have')} started it. To stop it, close its dates. Their work is kept.`);
        await audit({ gradeh: !!policy.modules.gradeh }, { gradeh: on });
        policy = { ...policy, modules: { ...policy.modules, gradeh: on } };
        message = `Saved: Grade H Appraisal is ${on ? 'on' : 'off'} for ${cycle.name}.`;
      } else {
        const cut = (f.cutoff ?? '').trim();
        if (cut && !realDate(cut)) throw new Error('Pick the cut-off date from the calendar, or leave it blank for none.');
        await audit({ confirmCutoff: policy.confirmCutoff ?? null }, { confirmCutoff: cut || null });
        policy = { ...policy, confirmCutoff: cut || undefined };
        message = cut ? `${cycle.name}: confirmed after ${cut}, whoever enters the confirmation date chooses Add them or Not this cycle.`
          : `${cycle.name} has no confirmation cut-off: nobody is asked.`;
      }
      await tx.update(onehrCycle).set({ policy: policySchema.parse(policy), revision: cycle.revision + 1 }).where(eq(onehrCycle.cycleId, id));
      if (action === 'cutoff') {
        // The list follows a changed cut-off at once.
        const moved = await syncGradehCutoff(tx, ctx, userId, null);
        const parts = [...(moved.held.length ? [`${moved.held.length} held out`] : []), ...(moved.broughtIn.length ? [`${moved.broughtIn.length} back on the list`] : [])];
        if (parts.length) message += ` Grade H Appraisal follows the cut-off: ${parts.join('; ')}.`;
      }
      return said(message);
    }

    const stored = await readStore(tx);
    if (f.seen !== (action === 'ratio' ? ratioSeen(stored) : snapshot(stored, CARD_NAMES[action], id))) throw new Error(STALE);
    const get = <K extends GradehSettingName>(n: K, c: string | null = id) => gradehSetting(n, stored, c);
    let writes = new Map<string, string | null>();
    const put = (key: string, value: unknown) => writes.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    let message = '', remark: string | undefined, words: string | undefined;
    const reason = () => (checking ? undefined : remarkOf(f.remark));
    /** What the re-work reports back, for the two band cards and for points that start now. */
    let rework: { mode: 'bands' | 'points'; counts: (r: GradehRework) => [string, number][]; now: (r: GradehRework) => string; saved: (r: GradehRework) => string } | null = null;

    if (action === 'ratio') {
      const saved = await saveRatio(stored, await ratioFollow(tx, id), f);
      if (!saved.writes.size) return said(saved.message);
      remark = remarkOf(f.remark);
      ({ message, words, writes } = saved);
    } else if (action === 'deemed_on') {
      if (f.on !== '1' && f.on !== '0') throw new Error('Pick On or Off.');
      if (Number(f.on) === get('gradeh_deemed_on')) return said(`It is already ${f.on === '1' ? 'on' : 'off'}.`);
      put('gradeh_deemed_on', Number(f.on));
      message = f.on === '1' ? 'Saved: a result not acknowledged by the deadline is treated as acknowledged.'
        : "Saved: there is no deadline. A result waits until the person acknowledges, or their line manager records it in person. Nobody has been deemed yet.";
    } else if (action === 'deemed') {
      if (f.mode === 'fixed') {
        const at = mytToUtc((f.fixed_date ?? '').trim(), (f.fixed_time ?? '').trim());
        if (!at) throw new Error('Pick the date and the time of the deadline.');
        if (Date.parse(at.replace(' ', 'T') + 'Z') <= Date.now()) throw new Error('That time has already passed: everyone who has not acknowledged would be deemed at once. Pick a later one.');
        put('gradeh_deemed_mode', 'fixed'); put('gradeh_deemed_at', at);
        message = `Saved: people who have not acknowledged are treated as acknowledged a fixed deadline, ${f.fixed_date} ${f.fixed_time} MYT.`;
      } else if (f.mode === 'days') {
        const raw = (f.days ?? '').trim(), days = Number(raw);
        if (!/^\d{1,2}$/.test(raw) || days < 1 || days > 60) throw new Error('Days after the line manager submits: a whole number from 1 to 60.');
        put('gradeh_deemed_mode', 'days'); put('gradeh_deemed_days', days);
        message = `Saved: people who have not acknowledged are treated as acknowledged ${days} day${days === 1 ? '' : 's'} after the line manager submits.`;
      } else throw new Error('Pick a fixed date and time, or a number of days.');
    } else if (action === 'early') {
      const parts: string[] = [];
      for (const [part, key, label, cells] of [['hod', 'hod_fallback_at', 'HOD', ['gradeh_hod_pot', 'gradeh_hod_perf']], ['bu', 'bu_fallback_at', 'BU CEO', ['gradeh_buceo']]] as const) {
        const date = (f[`${part}_date`] ?? '').trim(), time = (f[`${part}_time`] ?? '').trim();
        if (!date && !time) { put(key, ''); parts.push(`${label}: none (the calendar alone)`); continue; }
        const at = mytToUtc(date, time || '00:00');
        if (!at) throw new Error(`Pick the date and the time of the ${label} fallback, or clear both for none.`);
        put(key, at);
        const dates = cells.map((c) => cycle.policy.windows[c]);
        const opens = dates.flatMap((w) => (w?.opensAt ? [mytDay(w.opensAt)] : [])).sort(), closes = dates.flatMap((w) => (w?.closesAt ? [mytDay(w.closesAt)] : [])).sort();
        const first = opens[0], last = closes.at(-1);
        if (first && last) {
          if (date < first || date > last) throw new Error(`The ${label} fallback must be inside the part's dates, ${first} to ${last}.`);
          parts.push(`${label}: ${date} ${time || '00:00'} MYT.`);
        } else parts.push(`${label}: ${date} ${time || '00:00'} MYT. The ${label} part has no dates on the calendar yet, so its fallback was not checked against them.`);
      }
      message = `Saved. ${parts.join(' ')}`;
    } else if (action === 'perf_cuts') {
      const cuts = [num(f.c_be, 'The BE cut-off'), num(f.c_me, 'The ME cut-off'), num(f.c_ae, 'The AE cut-off'), num(f.c_ou, 'The OU cut-off')];
      const error = gradehPerfCutsError(cuts);
      if (error) throw new Error(error);
      remark = reason();
      put('gradeh_perf_cuts', cuts);
      rework = {
        mode: 'bands', counts: (r) => [['expect_perf', r.perf], ['expect_pot', r.pot]],
        now: (r) => `${r.perf} performance and ${r.pot} potential`,
        saved: (r) => `Saved. ${n(r.perf, 'performance band')} re-worked for ${n(r.people, 'person', 'people')}; ${LEFT}`,
      };
    } else if (action === 'perf_curve') {
      const mode = f.crv;
      if (mode !== 'normal' && mode !== 'pat' && mode !== 'custom') throw new Error("Pick Normal, each unit's PAT Ref, or Custom.");
      put('gradeh_perf_curve_mode', mode);
      let line = mode === 'normal' ? 'normal' : "following each unit's PAT Ref";
      if (mode === 'custom') {
        const parts = curve([num(f.cv_ua, 'The UA share'), num(f.cv_be, 'The BE share'), num(f.cv_me, 'The ME share'), num(f.cv_ae, 'The AE share'), num(f.cv_ou, 'The OU share')]);
        put('gradeh_perf_curve_custom', parts);
        line = `custom ${parts.join('/')}`;
      }
      message = `Saved: the performance curve reference is ${line}.`;
    } else if (action === 'pot') {
      const top = gradehLpMax(gradehPoints(get('gradeh_points')));
      const cuts = [num(f.p_mid, 'The Mid cut-off'), num(f.p_high, 'The High cut-off')];
      const error = gradehPotCutsError(cuts, top);
      if (error) throw new Error(error);
      const shares = curve([num(f.pc_low, 'The Low share'), num(f.pc_mid, 'The Mid share'), num(f.pc_high, 'The High share')]);
      remark = reason();
      put('gradeh_pot_cuts', cuts); put('gradeh_pot_curve', shares);
      rework = {
        mode: 'bands', counts: (r) => [['expect_pot', r.pot], ['expect_perf', r.perf]],
        now: (r) => `${r.pot} potential and ${r.perf} performance`,
        saved: (r) => `Saved. ${n(r.pot, 'potential band')} re-worked for ${n(r.people, 'person', 'people')}; ${LEFT}`,
      };
    } else {
      const next = ['dc', 'dn', 'vc', 'vn'].map((k) => {
        const v = (f[k] ?? '').trim().replace(/,/g, '.');
        if (!/^\d{1,2}(\.\d)?$/.test(v) || Number(v) > 10) throw new Error('Each value is 0 to 10, with at most one decimal.');
        return Number(v);
      });
      const [dc, dn, vc, vn] = next;
      if (vc >= dc) throw new Error('Not yet must earn less than Yes at their level.');
      if (vn >= dn) throw new Error('Not yet must earn less than Yes at the next level.');
      if (dn < dc) throw new Error('Yes at the next level must earn at least as much as at their level.');
      if (vn < vc) throw new Error('Not yet at the next level must earn at least as much as at their level.');
      const when = f.when;
      if (when !== 'current' && when !== 'next') throw new Error('Pick when the points start: the current cycle, or from the next cycle on.');
      const releases = await pointsReleased(tx), released = releases.get(id);
      if (when === 'current' && released) throw new Error(`${cycle.name}'s first unit was released on ${released}, so its points are fixed. They can start from the next cycle on.`);
      const list = (p: ReturnType<typeof gradehPoints>) => [p.dc, p.dn, p.vc, p.vn];
      const old = list(gradehPoints(get('gradeh_points', null))), curOld = list(gradehPoints(get('gradeh_points')));
      const same = next.every((v, i) => v === old[i]);
      if (when === 'current' && same && !stored.get(`gradeh_points@${id}`)) throw new Error('These are the points already in use: there is nothing to save.');
      if (when === 'next' && same) throw new Error('These are already the default points: nothing starts from the next cycle.');
      const max = (p: number[]) => gradehLpMax(gradehPoints(p));
      const scale = (cuts: readonly number[], from: number) => cuts.map((c) => Math.round((c * max(next)) / (from || max(next)) * 100) / 100);
      const orgCuts = [...get('gradeh_pot_cuts', null)], curCuts = [...get('gradeh_pot_cuts')];
      const orgAfter = scale(orgCuts, max(old));
      const check = (cuts: number[], who: string, top = max(next)) => {
        const error = gradehPotCutsError(cuts, top);
        if (error) throw new Error(`The potential cut-offs would not stay valid on these points (${who}: ${error}). Change them first.`);
      };
      check(orgAfter, 'the default');
      // Past cycles with a Grade H list keep what they were worked on. A later one follows the default.
      const listed = await tx.selectDistinct({ cycleId: reviewCycle.id, status: reviewCycle.status, periodEnd: reviewCycle.periodEnd })
        .from(onehrGradehPerson).innerJoin(reviewCycle, eq(reviewCycle.id, onehrGradehPerson.cycleId));
      for (const { cycleId: other, status, periodEnd } of listed) {
        if (other === id || !(status === 'closed' || periodEnd < cycle.periodEnd || releases.has(other))) continue;
        if (!stored.get(`gradeh_points@${other}`)) put(`gradeh_points@${other}`, old);
        if (!stored.get(`gradeh_pot_cuts@${other}`)) put(`gradeh_pot_cuts@${other}`, orgCuts);
      }
      remark = reason();
      put('gradeh_points', next); put('gradeh_pot_cuts', orgAfter);
      const range = (c: number[]) => `Mid from ${c[0]}, High from ${c[1]}`;
      if (when === 'next') {
        check(curCuts, 'the current cycle', max(curOld));
        put(`gradeh_points@${id}`, curOld); put(`gradeh_pot_cuts@${id}`, curCuts);
        message = `Saved. The new points start from the next cycle on ${next.join(' · ')}: ${cycle.name} keeps ${curOld.join(' · ')}. The default cut-offs move with them, to ${range(orgAfter)}.`;
      } else {
        writes.set(`gradeh_points@${id}`, null);
        let after = orgAfter;
        if (stored.get(`gradeh_pot_cuts@${id}`) || max(curOld) !== max(old)) {
          after = scale(curCuts, max(curOld));
          check(after, 'the current cycle');
          put(`gradeh_pot_cuts@${id}`, after);
        }
        const both = (r: GradehRework) => `${n(r.scores, 'potential score')} and ${n(r.pot, 'band')}`;
        rework = {
          mode: 'points', counts: (r) => [['expect_scores', r.scores], ['expect_pot', r.pot]],
          now: (r) => `${n(r.scores, 'score')} and ${n(r.pot, 'band')}`,
          saved: (r) => `Saved. ${cycle.name} is re-worked on ${next.join(' · ')} now: ${both(r)}; ${LEFT} The cut-offs move to ${range(after)}.`,
        };
      }
    }

    let done: GradehRework | undefined;
    if (rework) {
      const after = new Map(stored);
      for (const [key, value] of writes) if (value === null) after.delete(key); else after.set(key, value);
      const settings = {
        perfCuts: gradehSetting('gradeh_perf_cuts', after, id), potCuts: gradehSetting('gradeh_pot_cuts', after, id),
        points: gradehSetting('gradeh_points', after, id), scales: await gradehScales(tx),
      };
      const found = await reworkGradeh(tx, id, settings, rework.mode, false), counts = rework.counts(found);
      if (checking) {
        const bands = rework.mode === 'points' ? `${n(found.scores, 'potential score')} and ${n(found.pot, 'band')}`
          : `${n(found.perf, 'performance band')} and ${n(found.pot, 'potential band')}`;
        const inside = found.values ? ` ${n(found.values, 'performance figure moves', 'performance figures move')} with the band the same.` : '';
        return {
          words: `Submitted results that change: ${bands}, for ${n(found.people, 'person', 'people')}.${inside} A band moved by a calibrator or by you stays as it is.`,
          expect: Object.fromEntries(counts.map(([k, v]) => [k, String(v)])),
        };
      }
      if (counts.some(([k, v]) => f[k] !== String(v))) throw new Error(`The count changed since you checked it (now ${rework.now(found)}): check it again before saving.`);
      done = await reworkGradeh(tx, id, settings, rework.mode, true);
      message = rework.saved(done);
    } else if (checking) return said('No submitted result changes: the new points start from the next cycle.');

    await audit(Object.fromEntries([...writes.keys()].map((k) => [k, stored.get(k) ?? null])), { ...Object.fromEntries(writes), ...(words ? { words } : {}), ...(done ? { reworked: done } : {}) }, remark);
    for (const [key, value] of writes) {
      if (value === null) await tx.delete(S).where(eq(S.key, key));
      else await tx.insert(S).values({ tenantId: ctx.tenantId, key, value, updatedBy: userId })
        .onConflictDoUpdate({ target: [S.tenantId, S.key], set: { value, updatedBy: userId, updatedAt: new Date() } });
    }
    return said(message);
  });
}
