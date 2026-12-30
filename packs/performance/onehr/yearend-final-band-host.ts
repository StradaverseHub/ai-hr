// The super admin's one-person final band page on this app's session and logins. Super admin only, asked on the server for
// every read and write; anyone else gets null.
import { and, asc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { withTenant, type Tx } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import * as y from '../../../db/onehr-yearend-schema';
import { yearendCalcDb } from '../../../db/yearend-calc';
import { loadAccess } from './access-store';
import { pmEffectiveBand, type BandSource, type EffectiveBand } from './core-bands';
import { chairOn, liveSnapshots, potEffectiveBand } from './core-live-result';
import { isGradeH } from './core-participation';
import { properName } from './source-guards';
import {
  clearFinalBand, FINAL_BANDS, finalBandGate, setFinalBand, type FinalBandOutcome, type FinalBandPorts,
} from './yearend-final-band-service';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import { createPot360 } from './yearend-pot360-loader';
import type { CalibAxis } from './yearend-released-band';

const WHO: Record<BandSource, string> = {
  super: 'Group People', chair: 'Chairman', group: 'Group Chief', bgceo: 'BG CEO', buceo: 'BU CEO', hod: 'HOD', top: 'BU CEO', raw: 'Line manager',
};
const AXIS_WORD: Record<CalibAxis, string> = { pm: 'Performance', pot: 'Potential' };

export type FinalBandAxis = {
  axis: CalibAxis; title: string; bands: string[];
  /** The band now and who it came from; "Not yet" when there is none. */
  now: string; from: string;
  /** What Group People's own band replaced, or null when they have set none. */
  comingIn: string | null;
  refused: string | null;
};
export type FinalBandPerson = { id: number; name: string; meta: string };
export type FinalBandPage = {
  cycle: string | null;
  matches: FinalBandPerson[];
  person: FinalBandPerson | null;
  axes: FinalBandAxis[];
};

async function signedIn() {
  const { s } = await scopedSession();
  return withTenant(s, async (tx) => {
    const access = await loadAccess(tx, s);
    if (!access.isSuper) return null;
    const p = y.onehrYePerson;
    const mine = access.link.me
      ? await tx.select({ id: p.id }).from(p).where(and(eq(p.tenantId, s.tenantId), eq(p.employeeId, access.link.me.employeeNo)))
      : [];
    const c = y.onehrYeCycle;
    const [cycle] = await tx.select({ id: c.id, name: c.name }).from(c)
      .where(and(eq(c.tenantId, s.tenantId), eq(c.isActive, 1))).orderBy(asc(c.id)).limit(1);
    return { s, meId: mine.length === 1 ? mine[0].id : 0, cycle: cycle ?? null };
  });
}

/** For the links on the admin's page; the two pages ask again themselves. */
export async function isYearendSuper(): Promise<boolean> {
  return (await signedIn()) !== null;
}

function liveDeps(calcTx: Tx, tenantId: string, cycleId: number): LiveLoaderDeps {
  const env = process.env;
  const names = {
    properName: (t: unknown) => String(properName(t as never)),
    displayCompany: (_bg: unknown, company: unknown) => String(properName(company as never)),
  };
  return { names, env, reasons: false, pot360: createPot360(calcTx, tenantId, { env, configCycleId: cycleId }) } as unknown as LiveLoaderDeps;
}

const calcRun = <T>(tenantId: string, fn: (calcTx: Tx) => Promise<T>) =>
  yearendCalcDb().withTenant({ tenantId }, (calcTx) => fn(calcTx as unknown as Tx));

const personWords = (r: { id: number; name: string; employeeId: string | null; company: string | null; department: string | null }): FinalBandPerson => ({
  id: r.id,
  name: String(properName(r.name as never)),
  meta: [r.employeeId, r.company, r.department].filter(Boolean).join(' · '),
});

async function axesOf(tx: Tx, tenantId: string, cycleId: number, subjectId: number, meId: number): Promise<FinalBandAxis[]> {
  const person = await calcRun(tenantId, async (calcTx) => {
    const live = liveDeps(calcTx, tenantId, cycleId);
    const rows = await loadLiveRows(calcTx, tenantId, cycleId, [subjectId], live);
    return liveSnapshots(rows, chairOn(live.env)).get(String(subjectId)) ?? null;
  });
  const out: FinalBandAxis[] = [];
  for (const axis of ['pm', 'pot'] as const) {
    const read = (skip: ['super'] | []): EffectiveBand | null => !person ? null : axis === 'pm'
      ? pmEffectiveBand(person.pm, person.pm.lmOverall, skip)
      : potEffectiveBand(person.pot, person.potInput, skip);
    const now = read([]);
    const notFinal = axis === 'pm' && !person?.pm.lmOverall ? 'Not final yet: every KPI line has to be approved first.' : null;
    const before = now?.source === 'super' ? read(['super']) : null;
    out.push({
      axis, title: AXIS_WORD[axis], bands: [...FINAL_BANDS[axis]],
      now: now?.band ?? 'Not yet',
      from: now?.band ? WHO[now.source] : '',
      comingIn: now?.source === 'super' ? before?.band ?? 'Not yet' : null,
      refused: (await finalBandGate(tx, tenantId, cycleId, axis, subjectId, meId)) ?? (person ? notFinal : 'Their rating is not final yet.'),
    });
  }
  return out;
}

export async function finalBandPage(find: string, personId: number): Promise<FinalBandPage | null> {
  const who = await signedIn();
  if (!who) return null;
  const tenantId = who.s.tenantId;
  return withTenant(who.s, async (tx) => {
    const p = y.onehrYePerson;
    const columns = { id: p.id, name: p.fullName, employeeId: p.employeeId, company: p.company, department: p.department, grade: p.jobGrade };
    const text = find.trim().replace(/[\\%_]/g, '\\$&');
    const matches = text.length < 2 ? [] : await tx.select(columns).from(p)
      .where(and(eq(p.tenantId, tenantId), isNull(p.leftAt), or(ilike(p.fullName, `%${text}%`), ilike(p.employeeId, `${text}%`))))
      .orderBy(asc(p.fullName), asc(p.id)).limit(20);
    const [row] = personId > 0
      ? await tx.select(columns).from(p).where(and(eq(p.tenantId, tenantId), eq(p.id, personId), isNull(p.leftAt)))
      : [];
    return {
      cycle: who.cycle?.name ?? null,
      matches: matches.filter((m) => !isGradeH(m.grade)).map(personWords),
      person: row ? personWords(row) : null,
      axes: row && who.cycle ? await axesOf(tx, tenantId, who.cycle.id, row.id, who.meId) : [],
    };
  });
}

export interface FinalBandCommand { axis: CalibAxis; personId: number; band: string | null; remark: string }

/** `band` null clears Group People's band. */
export async function finalBandCommand(c: FinalBandCommand): Promise<FinalBandOutcome> {
  const who = await signedIn();
  if (!who) return { ok: false, message: 'Nothing changed: this needs the super admin.' };
  if (!who.cycle || !['pm', 'pot'].includes(c.axis) || !Number.isSafeInteger(c.personId) || c.personId <= 0) {
    return { ok: false, message: 'Nothing changed. Reload the page and try again.' };
  }
  const tenantId = who.s.tenantId;
  const cycleId = who.cycle.id;
  const req = { cycleId, axis: c.axis, subjectId: c.personId, remark: String(c.remark ?? ''), configCycleId: cycleId, meId: who.meId };
  return withTenant(who.s, (tx) => {
    if (c.band === null) return clearFinalBand(tx, tenantId, {}, req);
    // The loader's 360 reader is bound to the calculation transaction, so it is built inside it.
    let live: LiveLoaderDeps | null = null;
    const ports: FinalBandPorts = {
      calc: (fn) => calcRun(tenantId, (calcTx) => {
        live = liveDeps(calcTx, tenantId, cycleId);
        return fn(calcTx);
      }),
      get live() { return live ?? ({ env: process.env } as unknown as LiveLoaderDeps); },
    };
    return setFinalBand(tx, tenantId, ports, { ...req, band: String(c.band) });
  });
}
