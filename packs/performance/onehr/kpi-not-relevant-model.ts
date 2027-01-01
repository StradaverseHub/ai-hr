/**
 * OneHR's "Not relevant this cycle" KPI rule (`_pm_nr_*`) as pure functions: who may mark or put back, on which lines,
 * what is asked, and what happens to the other weights. Refusals, their order and the rounding are OneHR's. The caller
 * loads the facts; nothing here reads or writes.
 */

export const NR_GATE_WHY = 'Setting a KPI as not relevant starts with the next review, not this one.';
export const NR_EARLY_WHY = 'A KPI is set as not relevant in a review, not in KPI setting.';
export const NR_LOCKED_WHY = 'It\'s locked. Group People can reopen it.';
export const NR_NO_LINE = 'That KPI isn\'t on their scorecard.';
export const NR_NOTHING_BACK = 'There is nothing to put back there.';
export const NR_DAMAGED = 'That can\'t be put back here. Ask Group People.';
export const NR_CHANGED = 'Their weights were changed after this, so it can\'t be put back here. Ask Group People.';
export const NR_REASON_WORDS = 300;

export type NrMode = 'equal' | 'own';

export type NrLine = {
  id: number;
  name: string;
  weight: number;
  /** An active (not put back) event takes this line out. */
  out: boolean;
  /** A BU KPI line: linked to the unit's KPI, named as one of the unit's, or filled by Group People. */
  isBu: boolean;
  adminFilled: boolean;
  /** For a line linked to a unit KPI: whether the unit's set-up lets its weight move. True for an own KPI line. */
  buWeightFree: boolean;
  /** The line manager moderates this line. */
  mine: boolean;
  hasResult: boolean;
  onBehalf: boolean;
};

/** A line linked to a unit KPI takes weight only where the set-up is per person, or the holder is a guest on it. */
export function buWeightFree(setup: { businessGroup: string | null; company: string | null; weightMode: string | null } | null,
  holder: { businessGroup: string | null; company: string | null; guest: boolean }): boolean {
  if (!setup) return false;
  const guest = (setup.businessGroup ?? '') !== (holder.businessGroup ?? '') || (setup.company ?? '') !== (holder.company ?? '')
    || holder.guest;
  return setup.weightMode === 'own' || guest;
}

export function nrCycleOk(cycle: { id: number; half: number | null } | null, fromCycle: number | null): boolean {
  return cycle !== null && cycle.half !== null && fromCycle !== null && cycle.id >= fromCycle;
}

export type NrGateFacts = {
  cycle: { id: number; name: string; half: number | null } | null;
  /** app_settings kpi_nr_from_cycle; null means off. */
  fromCycle: number | null;
  /** The actor is the subject's line manager, is not an admin account and is not the subject. */
  isLineManager: boolean;
  /** The sentence when the subject takes no part in KPIs, else ''. */
  partWhy: string;
  /** The sentence when moderation or the leader action is off for this actor, else ''. */
  offWhy: string;
  /** The sentence when the approval window is closed, else ''. */
  windowWhy: string;
  released: boolean;
  /** The line manager has nothing left to act on. */
  approverDone: boolean;
  lines: readonly NrLine[];
};

/** `applies` false: nothing about it is shown. */
export type NrGate = { applies: boolean; why: string };

export function nrGate(f: NrGateFacts): NrGate {
  const no = (why: string): NrGate => ({ applies: false, why });
  const shut = (why: string): NrGate => ({ applies: true, why });
  if (!f.cycle) return no('There\'s no review open.');
  if (f.cycle.half === null) return no(NR_EARLY_WHY);
  if (!nrCycleOk(f.cycle, f.fromCycle)) return no(NR_GATE_WHY);
  if (!f.isLineManager) return no('Only their line manager can set a KPI as not relevant.');
  if (f.partWhy) return no(f.partWhy);
  if (f.offWhy) return no(f.offWhy);
  if (f.windowWhy) return shut(f.windowWhy);
  if (f.released) return shut(`Their ${f.cycle.name} result is released, so their KPIs are final.`);
  if (!f.lines.length) return shut('They have no KPIs this review.');
  if (!f.lines.some((l) => l.mine)) return shut('You don\'t moderate any of their KPIs.');
  if (f.approverDone) return shut(NR_LOCKED_WHY);
  if (f.lines.every((l) => l.onBehalf)) return shut('You assessed their KPIs on their behalf, so there is nothing to set as not relevant.');
  if (f.lines.some((l) => !l.isBu && !l.hasResult)) return shut('They haven\'t submitted every KPI result yet.');
  return { applies: true, why: '' };
}

const counts = (l: NrLine) => l.weight > 0 && !l.out;
export const nrCanReceive = (l: NrLine) => counts(l) && !l.adminFilled && l.buWeightFree;

/** Why this line can't be taken out, or ''. */
export function nrLineRefusal(gate: NrGate, lines: readonly NrLine[], lineId: number | null): string {
  const line = lines.find((l) => l.id === lineId);
  if (lineId === null) return NR_NO_LINE;
  if (!gate.applies || gate.why) return gate.why;
  if (!line) return NR_NO_LINE;
  const name = line.name;
  if (line.out) return `'${name}' is already set as not relevant.`;
  if (line.isBu) return `'${name}' is the unit's KPI: Group People set it, so it can't be taken out here.`;
  if (line.weight <= 0) return `'${name}' carries no weight, so there is nothing to move.`;
  const others = lines.filter((l) => l.id !== line.id);
  if (!others.some(counts)) return 'At least one KPI must count.';
  if (!others.some(nrCanReceive)) return 'Its weight has nowhere to go: the other KPIs are the unit\'s, with fixed weights.';
  return '';
}

export function nrReason(raw: unknown): { reason: string; error: string } {
  const reason = String(raw ?? '').split(/\s+/).filter(Boolean).join(' ');
  if (!reason) return { reason: '', error: 'Give a reason: your reason shows to their HOD and to them.' };
  if (reason.split(' ').length > NR_REASON_WORDS) return { reason: '', error: `Keep the reason to ${NR_REASON_WORDS} words or fewer.` };
  return { reason, error: '' };
}

/** A weight in hundredths, rounded half up after OneHR's six-place rounding. */
export function nrCents(x: number): number {
  const micro = Number(x.toFixed(6).replace('.', ''));
  return Math.sign(micro) * Math.floor((Math.abs(micro) + 5000) / 10000);
}

/** Python's `%g`. */
export const nrG = (x: number) => String(Number(x.toPrecision(6)));
const round2 = (x: number) => Number(x.toFixed(2));

function nrNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim().replace(/%$/, '').trim();
  const n = s === '' ? NaN : Number(s);
  return Number.isFinite(n) ? n : null;
}

export type NrPlan = {
  /** Every line's weight before and after, the line taken out at 0. */
  now: ReadonlyMap<number, number>;
  next: ReadonlyMap<number, number>;
  receivers: readonly number[];
  moved: number;
  /** Each receiver's equal share; null when the line manager typed the weights. */
  each: number | null;
  totalNow: number;
  totalAfter: number;
};
export type NrPlanResult = { ok: true; plan: NrPlan } | { ok: false; kind: 'state' | 'input'; error: string };

/**
 * The weights after `lineId` is taken out. `lines` are in the card's order. Equal shares: what rounding leaves over goes
 * to the heaviest receiver (the first of them on a tie), so the total is kept to the hundredth.
 */
export function nrPlan(gate: NrGate, lines: readonly NrLine[], lineId: number | null, mode: string,
  weights: Readonly<Record<string, unknown>> | null): NrPlanResult {
  const bad = (error: string, kind: 'state' | 'input' = 'input'): NrPlanResult => ({ ok: false, kind, error });
  const refused = nrLineRefusal(gate, lines, lineId);
  if (refused) return bad(refused, 'state');
  if (mode !== 'equal' && mode !== 'own') return bad('Choose where its weight goes: spread equally, or set the weights yourself.');
  const now = new Map(lines.map((l) => [l.id, l.weight]));
  const out = lines.find((l) => l.id === lineId)!;
  const recv = lines.filter((l) => l.id !== out.id && nrCanReceive(l));
  const next = new Map(now);
  next.set(out.id, 0);
  let each: number | null = null;
  if (mode === 'equal') {
    const moveC = nrCents(out.weight);
    const n = recv.length;
    const shareC = Math.floor((2 * moveC + n) / (2 * n));
    const leftC = moveC - shareC * n;
    const heaviest = recv.reduce((a, b) => (nrCents(b.weight) > nrCents(a.weight) ? b : a));
    for (const l of recv) next.set(l.id, (nrCents(l.weight) + shareC + (l === heaviest ? leftC : 0)) / 100);
    each = shareC / 100;
    if (recv.some((l) => next.get(l.id)! <= 0)) return bad('Its weight is too small to share equally. Set the weights yourself.');
  } else {
    const given = new Map<number, unknown>();
    for (const [k, v] of Object.entries(weights ?? {})) {
      if (!/^\s*[+-]?\d+\s*$/.test(k)) return bad('The weights couldn\'t be read.');
      given.set(Number(k), v);
    }
    for (const k of given.keys()) {
      if (k === out.id) return bad(`'${out.name}' is the one you're taking out: its weight goes to 0.`);
      if (!recv.some((l) => l.id === k)) return bad(`'${lines.find((l) => l.id === k)?.name ?? 'That KPI'}' keeps its weight: it isn't one you can change here.`);
    }
    for (const l of recv) {
      const x = l.name;
      if (!given.has(l.id)) return bad(`Give '${x}' a weight.`);
      const w = nrNumber(given.get(l.id));
      if (w === null) return bad(`'${x}': the weight must be a number.`);
      if (w <= 0) return bad(`'${x}': a KPI that counts needs a weight above 0. To take it out too, use its own Not relevant.`);
      if (w > 100) return bad(`'${x}': a weight can't be more than 100%.`);
      if (Math.abs(round2(w) - w) > 1e-9) return bad(`'${x}': weights take up to 2 decimals.`);
      next.set(l.id, round2(w));
    }
    const tot = round2([...next.values()].reduce((a, b) => a + b, 0));
    if (Math.abs(tot - 100) > 0.0100001) return bad(`The weights add up to ${nrG(tot)}%. Make them 100% to save.`);
  }
  const sum = (m: ReadonlyMap<number, number>) => round2([...m.values()].reduce((a, b) => a + b, 0));
  return { ok: true, plan: { now, next, receivers: recv.map((l) => l.id), moved: now.get(out.id)!, each, totalNow: sum(now), totalAfter: sum(next) } };
}

export type NrEvent = {
  id: number;
  lineId: number;
  lockedAt: string | null;
  /** {line id: weight} of every line, before and after this event. */
  beforeJson: string;
  afterJson: string;
};

function weightsOf(json: string): Map<number, number> | null {
  try {
    const v: unknown = JSON.parse(json);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = new Map(Object.entries(v).map(([k, w]) => [Number(k), Number(w)]));
    return out.size && [...out].every(([k, w]) => Number.isInteger(k) && Number.isFinite(w)) ? out : null;
  } catch { return null; }
}

export type NrUndoResult = { ok: true; restore: ReadonlyMap<number, number> } | { ok: false; status: 404 | 409; code: 'not_found' | 'refused' | 'damaged'; error: string };

/** May this event be put back? Only the latest, unlocked, and only while the weights are as it left them. */
export function nrUndo(gate: NrGate, active: readonly NrEvent[], eventId: number,
  lines: readonly { id: number; name: string; weight: number }[]): NrUndoResult {
  const no = (error: string, code: 'not_found' | 'refused' | 'damaged' = 'refused'): NrUndoResult =>
    ({ ok: false, status: code === 'not_found' ? 404 : 409, code, error });
  const ev = active.find((e) => e.id === eventId);
  if (!ev) return no(NR_NOTHING_BACK, 'not_found');
  if (!gate.applies || gate.why) return no(gate.why || NR_LOCKED_WHY);
  if (ev.lockedAt) return no(NR_LOCKED_WHY);
  const later = active.filter((e) => e.id > ev.id).sort((a, b) => b.id - a.id)[0];
  if (later) return no(`Put back '${lines.find((l) => l.id === later.lineId)?.name ?? 'the later one'}' first.`);
  const before = weightsOf(ev.beforeJson);
  const after = weightsOf(ev.afterJson);
  if (!before || !after) return no(NR_DAMAGED, 'damaged');
  for (const l of lines) {
    const a = after.get(l.id);
    if (a !== undefined && Math.abs(l.weight - a) > 1e-9) return no(NR_CHANGED, 'damaged');
  }
  return { ok: true, restore: before };
}

/** Each person's weights before anything was taken out (the earliest active event's). */
export function nrOriginalWeights(active: readonly NrEvent[]): ReadonlyMap<number, number> {
  const first = [...active].sort((a, b) => a.id - b.id)[0];
  return (first && weightsOf(first.beforeJson)) || new Map();
}
