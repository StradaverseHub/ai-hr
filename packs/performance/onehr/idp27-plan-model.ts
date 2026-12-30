/**
 * The 2027 plan (70-20-10): what it holds, what it needs, its limits, its two states and who may move it. Pure.
 * OneHR's `onehr_idp27.py`, in its words and order. Save keeps STRUCTURE (the choices, one of each kind, the caps);
 * submit asks for COMPLETENESS (`planMissing`), so a half-written card saves as a draft.
 */
import { storedTextRefusal } from './source-screen';

export type Part = 70 | 20 | 10;
export type Kind = 'shadowing' | 'project' | 'mentor' | 'coach' | 'programme' | 'proposal';
export type PointKind = 'learn' | 'kpi' | 'topic';
export type Choice70 = 'shadowing' | 'project' | 'both';
export type Choice20 = 'mentor' | 'coach' | 'both';

export const PART_KINDS: Readonly<Record<Part, readonly Kind[]>> = {
  70: ['shadowing', 'project'], 20: ['mentor', 'coach'], 10: ['programme', 'proposal'],
};
export const KIND_PART: Readonly<Record<Kind, Part>> = {
  shadowing: 70, project: 70, mentor: 20, coach: 20, programme: 10, proposal: 10,
};
export const KIND_LABEL: Readonly<Record<Kind, string>> = {
  shadowing: 'Job shadowing', project: 'Special project', mentor: 'Mentor', coach: 'Coach',
  programme: 'Programme', proposal: 'Proposed training',
};
const CHOICES: Readonly<Record<70 | 20, Readonly<Record<string, readonly Kind[]>>>> = {
  70: { shadowing: ['shadowing'], project: ['project'], both: ['shadowing', 'project'] },
  20: { mentor: ['mentor'], coach: ['coach'], both: ['mentor', 'coach'] },
};
export const POINT_KIND: Readonly<Partial<Record<Kind, PointKind>>> = {
  shadowing: 'learn', project: 'kpi', mentor: 'topic', coach: 'topic',
};
export const POINT_LABEL: Readonly<Record<PointKind, string>> = {
  learn: "what they'll learn", kpi: "the project's KPIs", topic: 'the topics',
};
export const CAPS = {
  points: 5, ten: 3, name: 80, role: 120, point: 120, short: 120, metric: 300, details: 600,
} as const;

export interface ProposalExtra {
  provider: string;
  mode: string;
  hours: number | null;
  cost: number | null;
  hrdc: boolean;
  builds: string;
  why: string;
  doc?: string;
  docName?: string;
}

export interface PlanItem {
  part: Part;
  kind: Kind;
  personName?: string;
  personRole?: string;
  frequency?: string;
  metric?: string;
  title?: string;
  details?: string;
  fromOn?: string | null;
  toOn?: string | null;
  points?: string[];
  sessionId?: string;
  extra?: ProposalExtra;
}

export interface PlanBody {
  c70: Choice70 | null;
  c20: Choice20 | null;
  items: PlanItem[];
}

/** What a save may look up. With nothing wired a run or a quote is refused. */
export interface CleanContext {
  year: number;
  /** Rows the stored plan has in the 10, and the runs among them. */
  oldTen: number;
  oldRuns: ReadonlySet<string>;
  /** The run exists on the learning calendar. */
  runExists?: (sessionId: string) => boolean;
  /** A run picked now is open to register (learning picker on). */
  runOpen?: (sessionId: string) => boolean;
  /** This quote was uploaded for this person. */
  quoteExists?: (doc: string) => boolean;
}

export class PlanRefused extends Error {}
const refuse = (words: string): never => { throw new PlanRefused(words); };

const READ_FAIL = "That plan didn't read. Refresh and try again.";

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

function text(v: unknown, cap: number, label: string): string {
  const raw = str(v);
  const t = cap <= CAPS.short ? raw.split(/\s+/).filter(Boolean).join(' ') : raw.trim();
  const size = [...t].length;
  if (size > cap) refuse(`${label} is ${size} characters; it holds ${cap} at most.`);
  if (storedTextRefusal(t, 'manager')) refuse(`${label} has words OneHR can't store. Reword it.`);
  return t;
}

function date(v: unknown, label: string, year: number): string | null {
  const s = str(v).trim();
  if (!s) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== s) refuse(`${label} isn't a date.`);
  if (s < `${year}-01-01` || s > `${year + 1}-01-31`) refuse(`${label} is outside ${year}.`);
  return s;
}

function num(v: unknown, label: string, lo: number, hi: number): number | null {
  const s = str(v).replaceAll(',', '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) refuse(`${label} isn't a number.`);
  if (n < lo || n > hi) refuse(`${label} must be between ${lo} and ${hi}.`);
  return Number.isInteger(n) ? n : Math.round(n * 100) / 100;
}

function cleanItem(kind: Kind, raw: Record<string, unknown>, ctx: CleanContext): PlanItem {
  const item: PlanItem = { kind, part: KIND_PART[kind] };
  const label = KIND_LABEL[kind];
  const low = label.toLowerCase();
  if (kind === 'shadowing' || kind === 'mentor' || kind === 'coach') {
    const who = { shadowing: "Who they'll shadow", mentor: "The mentor's name", coach: "The coach's name" }[kind];
    item.personName = text(raw.personName, CAPS.name, who);
    item.personRole = text(raw.personRole, CAPS.role, `Their role (${low})`);
    item.frequency = text(raw.frequency, CAPS.short, `How often (${low})`);
  }
  if (kind === 'shadowing') item.metric = text(raw.metric, CAPS.metric, 'The success metric');
  if (kind === 'project' || kind === 'proposal') {
    item.title = text(raw.title, CAPS.short, `The ${kind === 'project' ? 'project' : "training's"} title`);
  }
  if (kind === 'project') item.details = text(raw.details, CAPS.details, 'The project details');
  if (kind !== 'programme') {
    item.fromOn = date(raw.fromOn, `${label}'s From date`, ctx.year);
    item.toOn = date(raw.toOn, `${label}'s To date`, ctx.year);
    if (item.fromOn && item.toOn && item.toOn < item.fromOn) refuse(`${label} ends before it starts.`);
  }
  const pointKind = POINT_KIND[kind];
  if (pointKind) {
    const points: unknown = raw.points;
    if (!Array.isArray(points)) return refuse("That list didn't read. Refresh and try again.");
    if (points.length < 1) refuse(`${label} keeps at least one point in ${POINT_LABEL[pointKind]}.`);
    if (points.length > CAPS.points) refuse(`${label} holds ${CAPS.points} points at most in ${POINT_LABEL[pointKind]}.`);
    item.points = points.map((p) => text(p, CAPS.point, `A point in ${POINT_LABEL[pointKind]} (${low})`));
  }
  if (kind === 'programme') {
    const run = str(raw.sessionId).trim();
    if (!run || !ctx.runExists?.(run)) refuse('Pick a programme run from the learning calendar.');
    item.sessionId = run;
  }
  if (kind === 'proposal') {
    const x = record(raw.extra) ? raw.extra : {};
    item.extra = {
      provider: text(x.provider, CAPS.short, 'The training provider'),
      mode: text(x.mode, CAPS.short, 'How the training runs'),
      hours: num(x.hours, 'The training hours', 0, 500),
      cost: num(x.cost, 'The cost a person (RM)', 0, 1000000),
      hrdc: x.hrdc === true,
      builds: text(x.builds, CAPS.metric, 'What the training builds'),
      why: text(x.why, CAPS.metric, 'Why this training'),
    };
    const doc = str(x.doc);
    if (doc) {
      if (!ctx.quoteExists?.(doc)) refuse("That quote didn't upload. Add it again.");
      item.extra.doc = doc;
      item.extra.docName = text(x.docName, CAPS.short, "The quote's name") || 'Quote.pdf';
    }
  }
  return item;
}

/** The plan the page sent, checked; throws `PlanRefused`. The page, the AI draft and submit all come through here. */
export function cleanPlan(payload: unknown, ctx: CleanContext): PlanBody {
  if (!record(payload) || !Array.isArray(payload.items)) return refuse(READ_FAIL);
  const choice = (part: 70 | 20): string | null => {
    const value = payload[`c${part}`] || null;
    if (value === null) return null;
    if (typeof value !== 'string' || !Object.hasOwn(CHOICES[part], value)) return refuse("That choice isn't one of the options.");
    return value;
  };
  const chosen = { 70: choice(70), 20: choice(20) };
  const items = (payload.items as unknown[]).map((raw) => {
    if (!record(raw) || typeof raw.kind !== 'string' || !Object.hasOwn(KIND_PART, raw.kind)) {
      return refuse('That plan has an item OneHR doesn\'t know.');
    }
    return cleanItem(raw.kind as Kind, raw, ctx);
  });
  const count = (kind: Kind) => items.filter((i) => i.kind === kind).length;
  for (const part of [70, 20] as const) {
    const kinds = PART_KINDS[part];
    for (const kind of kinds) if (count(kind) > 1) refuse(`The ${part} holds one ${KIND_LABEL[kind].toLowerCase()} at most.`);
    if (kinds.reduce((n, kind) => n + count(kind), 0) > 2) refuse(`The ${part} holds two items at most.`);
    const picked = chosen[part];
    const want = picked ? CHOICES[part][picked]! : [];
    if (kinds.some((kind) => want.includes(kind) !== count(kind) > 0)) {
      refuse(`The ${part}'s cards don't match its choice. Refresh and try again.`);
    }
  }
  const runs = items.flatMap((i) => i.kind === 'programme' ? [i.sessionId!] : []);
  if (runs.length !== new Set(runs).size) refuse('That run is in the 10 already.');
  for (const run of runs) {
    if (!ctx.oldRuns.has(run) && !ctx.runOpen?.(run)) {
      refuse("That run isn't open to register. Pick another from the learning calendar.");
    }
  }
  const ten = count('programme') + count('proposal');
  if (ten > CAPS.ten) refuse(`The 10 holds ${CAPS.ten} programmes at most.`);
  if (ctx.oldTen && !ten) refuse('The 10 keeps at least one programme. Add another before removing this one.');
  return { c70: chosen[70] as Choice70 | null, c20: chosen[20] as Choice20 | null, items };
}

/** What submit still needs, in the line manager's words; empty = complete. `part` keeps one part's lines. */
export function planMissing(plan: PlanBody, part?: Part): string[] {
  const out: string[] = [];
  if ((part === undefined || part === 70) && !plan.c70) out.push('Pick the 70: job shadowing, a special project or both.');
  if ((part === undefined || part === 20) && !plan.c20) out.push('Pick the 20: a mentor, a coach or both.');
  for (const it of plan.items) {
    if (part !== undefined && KIND_PART[it.kind] !== part) continue;
    const need: string[] = [];
    if (it.kind === 'shadowing' || it.kind === 'mentor' || it.kind === 'coach') {
      if (!it.personName) need.push('the name');
      if (!it.personRole) need.push('their role');
      if (!it.frequency) need.push('how often');
    }
    if (it.kind === 'shadowing' && !it.metric) need.push('the success metric');
    if ((it.kind === 'project' || it.kind === 'proposal') && !it.title) need.push('the title');
    if (it.kind === 'project' && !it.details) need.push('the details');
    if (it.kind !== 'programme' && !(it.fromOn && it.toOn)) need.push('the dates');
    const pointKind = POINT_KIND[it.kind];
    if (pointKind && (!it.points?.length || it.points.some((p) => !p))) {
      need.push(`${POINT_LABEL[pointKind]} (fill or remove the empty point)`);
    }
    if (it.kind === 'proposal') {
      const x = it.extra;
      if (!x?.provider) need.push('the provider');
      if (!x?.mode) need.push('how it runs');
      if (x?.hours === null || x?.hours === undefined) need.push('the hours');
      if (x?.cost === null || x?.cost === undefined) need.push('the cost');
      if (!x?.why) need.push('why this training');
    }
    if (need.length) out.push(`The ${KIND_LABEL[it.kind].toLowerCase()} needs ${need.join(', ')}.`);
  }
  if ((part === undefined || part === 10) && !plan.items.some((i) => KIND_PART[i.kind] === 10)) {
    out.push('Add the 10: a programme from the learning calendar or a proposed new training.');
  }
  return out;
}

/** A draft is the line manager's alone; final is read only, and then the person reads it. There is no way back. */
export type PlanState = 'draft' | 'final';
export type PlanActor = 'self' | 'line_manager' | 'other';

export const PLAN_FINAL = 'That plan is final: it is read only now.';
export const ALREADY_FINAL = 'The 70-20-10 is already final.';
export const CHANGED_AT_SUBMIT = "The 70-20-10 changed and isn't complete.";
export const STALE_PLAN = 'That plan changed since you opened it. Refresh and try again.';
export const PLAN_NOT_YOURS = 'Only their line manager writes this plan.';

export function mayReadPlan(actor: PlanActor, state: PlanState): boolean {
  return actor === 'line_manager' || (actor === 'self' && state === 'final');
}

/** Save and submit are the only two moves, both the current line manager's, both from draft. */
export function planWriteRefusal(actor: PlanActor, state: PlanState): string | null {
  if (actor !== 'line_manager') return PLAN_NOT_YOURS;
  return state === 'final' ? PLAN_FINAL : null;
}
