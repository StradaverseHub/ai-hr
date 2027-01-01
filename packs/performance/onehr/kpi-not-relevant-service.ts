/**
 * The writer of OneHR's "Not relevant this cycle" KPI (`_pm_nr_apply`, the undo route, `_pm_nr_after_moderation`'s lock).
 * Every refusal is worked out here, inside one transaction, from facts read after the person is locked. The store is an
 * interface, as in the Talent Box move. No Postgres side exists yet, so nothing can call this from a screen.
 * No email and no note is sent from here.
 */
import {
  NR_NO_LINE, nrGate, nrG, nrPlan, nrReason, nrUndo,
  type NrEvent, type NrGate, type NrGateFacts, type NrLine, type NrMode, type NrPlan,
} from './kpi-not-relevant-model';
import { storedTextRefusal } from './source-screen';
import { STORE_TEXT_REFUSAL } from './yearend-talent-move-model';

export const NR_STALE = 'This changed since you opened it. Reload and try again.';
export const NR_OTHER_CYCLE = 'That isn\'t in the review that is open.';
export const NR_NO_PAGE = 'Not found.';
export const NR_NOT_ALLOWED = 'You can\'t set a KPI as not relevant.';

export type NrFacts = NrGateFacts & {
  /** The actor manages a team and the KPI module is on. */
  enabled: boolean;
  /** The leader ability `lm.not_relevant`. The adapter asks the one access rule; anything unsure is false. */
  allowed: boolean;
};

export interface NrTx {
  line(lineId: number): Promise<{ subjectId: number; cycleId: number } | null>;
  /** Holds the person's lines and events until the transaction ends. */
  lockSubject(cycleId: number, subjectId: number): Promise<void>;
  /** `lines` in the card's order, read after the lock. */
  facts(actorId: number, subjectId: number): Promise<NrFacts>;
  /** Events not put back. */
  activeEvents(cycleId: number, subjectId: number): Promise<readonly NrEvent[]>;
  setWeight(lineId: number, weight: number, by: number): Promise<void>;
  insertEvent(e: { cycleId: number; subjectId: number; lineId: number; setBy: number; reason: string; mode: NrMode; beforeJson: string; afterJson: string }): Promise<void>;
  markUndone(eventId: number, by: number, why: 'line_manager'): Promise<void>;
  markLocked(eventIds: readonly number[], by: number): Promise<void>;
  /** OneHR's rating record for this person and cycle is worked out again. */
  refreshRecord(cycleId: number, subjectId: number): Promise<void>;
  log(row: { user_id: number; action: 'pm_kpi_nr' | 'pm_kpi_nr_undo'; detail: string; target_user_id: number }): Promise<void>;
}
export interface NrStore {
  /** All or nothing: a thrown error leaves no write behind. */
  transaction<T>(run: (tx: NrTx) => Promise<T>): Promise<T>;
}

export type NrRefusal = { ok: false; status: 400 | 403 | 404 | 409; error: string };
const no = (status: NrRefusal['status'], error: string): NrRefusal => ({ ok: false, status, error });

/** What the person saw: a save is refused when the lines or events have moved since. */
export function nrSeen(lines: readonly NrLine[], events: readonly NrEvent[]): string {
  const l = lines.map((x) => `${x.id}:${x.weight}:${x.out ? 1 : 0}`).sort();
  const e = events.map((x) => `${x.id}:${x.lockedAt ? 1 : 0}`).sort();
  return `${l.join(',')}|${e.join(',')}`;
}

async function open(tx: NrTx, actorId: number, lineId: number) {
  const line = await tx.line(lineId);
  if (!line) return no(404, NR_NO_LINE);
  await tx.lockSubject(line.cycleId, line.subjectId);
  const facts = await tx.facts(actorId, line.subjectId);
  if (!facts.enabled || !facts.isLineManager) return no(404, NR_NO_PAGE);
  if (!facts.cycle || facts.cycle.id !== line.cycleId) return no(409, NR_OTHER_CYCLE);
  if (facts.windowWhy) return no(409, facts.windowWhy);
  if (!facts.allowed) return no(403, facts.offWhy || NR_NOT_ALLOWED);
  const events = await tx.activeEvents(line.cycleId, line.subjectId);
  const gate: NrGate = nrGate(facts);
  return { ok: true as const, subjectId: line.subjectId, cycle: facts.cycle, facts, events, gate };
}

export type NrAsk = { lineId: number; mode: string; weights: Readonly<Record<string, unknown>> | null };

/** The weights a choice would give. Writes nothing. */
export function nrPreview(store: NrStore, actorId: number, ask: NrAsk): Promise<{ ok: true; plan: NrPlan; seen: string } | NrRefusal> {
  return store.transaction(async (tx) => {
    const s = await open(tx, actorId, ask.lineId);
    if (!s.ok) return s;
    const p = nrPlan(s.gate, s.facts.lines, ask.lineId, ask.mode, ask.weights);
    if (!p.ok) return no(p.kind === 'state' ? 409 : 400, p.error);
    return { ok: true as const, plan: p.plan, seen: nrSeen(s.facts.lines, s.events) };
  });
}

const json = (m: ReadonlyMap<number, number>) => JSON.stringify(Object.fromEntries(m));

export function nrApply(store: NrStore, actorId: number, ask: NrAsk & { reason: unknown; seen: string }): Promise<{ ok: true } | NrRefusal> {
  return store.transaction(async (tx) => {
    const s = await open(tx, actorId, ask.lineId);
    if (!s.ok) return s;
    if (ask.seen !== nrSeen(s.facts.lines, s.events)) return no(409, NR_STALE);
    const { reason, error } = nrReason(ask.reason);
    if (error) return no(400, error);
    if (storedTextRefusal(reason, 'manager')) return no(400, STORE_TEXT_REFUSAL);
    const p = nrPlan(s.gate, s.facts.lines, ask.lineId, ask.mode, ask.weights);
    if (!p.ok) return no(p.kind === 'state' ? 409 : 400, p.error);
    const { now, next } = p.plan;
    const changed: string[] = [];
    for (const l of s.facts.lines) {
      const w = next.get(l.id)!;
      if (Math.abs(w - now.get(l.id)!) <= 1e-9) continue;
      await tx.setWeight(l.id, w, actorId);
      changed.push(`${l.name} ${nrG(now.get(l.id)!)}% -> ${nrG(w)}%`);
    }
    const mode = ask.mode as NrMode;
    await tx.insertEvent({ cycleId: s.cycle.id, subjectId: s.subjectId, lineId: ask.lineId, setBy: actorId, reason, mode, beforeJson: json(now), afterJson: json(next) });
    const name = s.facts.lines.find((l) => l.id === ask.lineId)!.name;
    await tx.log({ user_id: actorId, action: 'pm_kpi_nr', target_user_id: s.subjectId,
      detail: `${s.cycle.name}: '${name}' set as not relevant (${mode === 'equal' ? 'spread equally' : 'weights set by the line manager'}); `
        + `weights: ${changed.join('; ').slice(0, 600)}; reason: ${reason.slice(0, 300)}` });
    await tx.refreshRecord(s.cycle.id, s.subjectId);
    return { ok: true as const };
  });
}

/** Put it back: the weights as they were before that event. */
export function nrPutBack(store: NrStore, actorId: number, ask: { lineId: number; eventId: number; seen: string }): Promise<{ ok: true } | NrRefusal> {
  return store.transaction(async (tx) => {
    const s = await open(tx, actorId, ask.lineId);
    if (!s.ok) return s;
    if (ask.seen !== nrSeen(s.facts.lines, s.events)) return no(409, NR_STALE);
    const u = nrUndo(s.gate, s.events, ask.eventId, s.facts.lines);
    if (!u.ok) return no(u.status, u.error);
    const ev = s.events.find((e) => e.id === ask.eventId)!;
    for (const l of s.facts.lines) {
      const w = u.restore.get(l.id);
      if (w !== undefined && Math.abs(w - l.weight) > 1e-9) await tx.setWeight(l.id, w, actorId);
    }
    await tx.markUndone(ev.id, actorId, 'line_manager');
    const line = s.facts.lines.find((l) => l.id === ev.lineId);
    await tx.log({ user_id: actorId, action: 'pm_kpi_nr_undo', target_user_id: s.subjectId,
      detail: `${s.cycle.name}: '${line?.name ?? 'That KPI'}' put back (${nrG(u.restore.get(ev.lineId) ?? 0)}% again)` });
    await tx.refreshRecord(s.cycle.id, s.subjectId);
    return { ok: true as const };
  });
}

/**
 * For the moderation writer, inside its own transaction once the line manager has nothing left to act on: what was taken
 * out can no longer be put back. OneHR's in-app note to the person is not sent here. No caller exists yet.
 */
export async function nrLockAfterModeration(tx: NrTx, cycleId: number, subjectId: number, by: number): Promise<void> {
  const open_ = (await tx.activeEvents(cycleId, subjectId)).filter((e) => !e.lockedAt).map((e) => e.id);
  if (open_.length) await tx.markLocked(open_, by);
}
