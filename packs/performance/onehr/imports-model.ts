/**
 * The import engine's rules, with no database. Every import goes in four steps: File, Quality, Changes (with the super
 * admin's answers), then the final preview and Apply. A spec registers its columns, its checks, how rows are classified
 * against the data as it stands, and how the planned writes are applied; this file decides which step a run is on and
 * whether it may go further. Ported from OneHR's `_imp_register` engine.
 */
import { createHash } from 'node:crypto';
import type { SessionContext, Tx } from '../../../db/client';

export const IMPORT_KEEP_SECONDS = 86_400; // a kept upload lasts a day, and only the person who uploaded it goes on with it
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;
export const IMPORT_MAX_CELL = 2_000;

/** A column the file must (`required`) or may carry. `label` is the heading in the file, matched without case or spaces. */
export interface ImportColumn { key: string; label: string; required?: boolean }
/** One file row: `row` is its line in the file, `cells` is keyed by column key, every value plain trimmed text. */
export interface ImportRow { row: number; cells: Record<string, string> }
/** A row that cannot be imported. Any error stops the whole file. */
export interface RowError { row: number | null; eid: string; why: string }
/** Something worth a look before going on. */
export interface Finding { row: number | null; eid: string; detail: string }
export interface LookKind { key: string; one: string; many: string; why: string; /* true: not counted against "clean rows" */ skips?: boolean }

export interface DecideItem { key: string; cells: string[]; default?: string; short?: string }
export interface DecideReason {
  key: string; label: string; max: number; missing: string;
  /** Asked when any item is set to this value (`for`), or one of `only` is set to it (`needs`). */
  for?: string; needs?: string; only?: string[];
}
export interface DecideGroup {
  title: string; note?: string; options: [value: string, label: string][]; items: DecideItem[];
  /** Shown for information: its items are never asked. */
  info?: boolean;
  reason?: DecideReason; recapBy?: number;
}
export interface Tile { n: number | string; label: string }
export interface Section { title: string; head: string[]; rows: string[][]; more?: number }
/** One row the apply will write. `before` is what it holds now (null: a new row), kept with the run. */
export interface PlannedWrite {
  target: string; id: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}
export interface Classified { tiles: Tile[]; sections: Section[]; decide: DecideGroup[]; writes: PlannedWrite[] }
export interface Loaded<D = unknown> {
  errors: RowError[];
  rows: number; valid: number;
  /** Findings by look kind key. */
  look: Record<string, Finding[]>;
  /** Whatever classify needs from the load. */
  data: D;
}
export interface FinalView { lede: string; tiles: Tile[]; head: string[]; rows: string[][]; more?: number; confirm: string }
export interface ImportResult { summary: string; lines: string[] }
export interface Sheet { name: string; header: string[]; rows: (string | number)[][] }
export type Decisions = Record<string, string>;
export interface SpecRun { tx: Tx; session: SessionContext; opts: Record<string, string> }

export interface ImportSpec<D = unknown> {
  kind: string; title: string;
  columns: ImportColumn[];
  look: LookKind[];
  /** What the Quality step says is checked. */
  checks: string[];
  /** Groups error messages on the Quality step: first match wins, else "Other". */
  fixKinds?: [label: string, match: RegExp][];
  /** Checks the rows against the data as it stands. Never writes. */
  load(run: SpecRun, rows: ImportRow[]): Promise<Loaded<D>>;
  /** What applying would do with these answers. Never writes; lock what it reads for update where a write follows. */
  classify(run: SpecRun, loaded: Loaded<D>, decisions: Decisions): Promise<Classified>;
  /** The final preview, from the same answers. */
  final(classified: Classified, decisions: Decisions, reasons: Decisions): FinalView;
  /** Writes `classified.writes`, inside the engine's transaction. Throw ImportRefusal to roll everything back. */
  apply(run: SpecRun, classified: Classified, decisions: Decisions, reasons: Decisions): Promise<ImportResult>;
  downloads?(classified: Classified, decisions: Decisions, what: 'changes' | 'final'): Sheet;
}

/** A plain refusal, shown to the person as it is. */
export class ImportRefusal extends Error {}

const registry = new Map<string, ImportSpec>();
export function registerImport<D>(spec: ImportSpec<D>): ImportSpec<D> {
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(spec.kind)) throw new Error(`Bad import kind: ${spec.kind}`);
  if (registry.has(spec.kind) && registry.get(spec.kind) !== spec) throw new Error(`Import kind registered twice: ${spec.kind}`);
  if (new Set(spec.columns.map((c) => c.key)).size !== spec.columns.length) throw new Error('Duplicate column key.');
  registry.set(spec.kind, spec as ImportSpec);
  return spec;
}
export const importSpec = (kind: string): ImportSpec | null => registry.get(kind) ?? null;
export const importSpecs = (): ImportSpec[] => [...registry.values()];

/** Stable text of any value, so the same facts always give the same fingerprint. */
export function stableText(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableText(o[k])}`).join(',')}}`;
}
export const fingerprint = (value: unknown): string => createHash('sha256').update(stableText(value)).digest('hex').slice(0, 32);

export interface Quality {
  errorCount: number;
  fix: { kind: string; n: number; rows: number[] }[];
  look: { key: string; what: string; why: string; n: number; found: Finding[] }[];
  rows: number; clean: number;
  fingerprint: string;
}
export function qualityOf(spec: ImportSpec, loaded: Loaded): Quality {
  const kinds = new Map<string, RowError[]>();
  for (const e of loaded.errors) {
    const kind = spec.fixKinds?.find(([, match]) => match.test(e.why))?.[0] ?? 'Other';
    kinds.set(kind, [...(kinds.get(kind) ?? []), e]);
  }
  const fix = [...kinds].map(([kind, list]) => ({
    kind, n: list.length,
    rows: [...new Set(list.flatMap((e) => (e.row === null ? [] : [e.row])))].sort((a, b) => a - b),
  })).sort((a, b) => b.n - a.n || a.kind.localeCompare(b.kind));
  const look = spec.look.flatMap((k) => {
    const found = loaded.look[k.key] ?? [];
    return found.length ? [{ key: k.key, what: found.length === 1 ? k.one : k.many, why: k.why, n: found.length, found }] : [];
  });
  const flagged = new Set<number>();
  for (const e of loaded.errors) if (e.row !== null) flagged.add(e.row);
  for (const k of spec.look) if (!k.skips) for (const f of loaded.look[k.key] ?? []) if (f.row !== null) flagged.add(f.row);
  const rowless = loaded.errors.filter((e) => e.row === null).length;
  return {
    errorCount: loaded.errors.length, fix, look, rows: loaded.rows,
    clean: Math.max(0, loaded.rows - flagged.size - rowless),
    fingerprint: fingerprint([loaded.errors, look.map((l) => [l.key, l.found.map((f) => [f.eid, f.detail])])]),
  };
}

export const askedItems = (decide: DecideGroup[]): { group: DecideGroup; item: DecideItem }[] =>
  decide.flatMap((group) => (group.info ? [] : group.items.map((item) => ({ group, item }))));
/** Only an answer the group offers is kept. */
export function cleanDecisions(decide: DecideGroup[], given: Decisions): Decisions {
  const out: Decisions = {};
  for (const { group, item } of askedItems(decide)) {
    const value = Object.hasOwn(given, item.key) ? given[item.key] : item.default;
    if (value !== undefined && group.options.some(([v]) => v === value)) out[item.key] = value;
  }
  return out;
}
export const undecided = (decide: DecideGroup[], decisions: Decisions): number =>
  askedItems(decide).filter(({ group, item }) => !group.options.some(([v]) => v === (decisions[item.key] ?? item.default))).length;

function reasonHits(group: DecideGroup, rs: DecideReason, decisions: Decisions): string[] {
  const answer = (item: DecideItem) => decisions[item.key] ?? item.default;
  return group.items
    .filter((i) => (rs.for !== undefined ? answer(i) === rs.for : (rs.only?.includes(i.key) ?? true) && answer(i) === rs.needs))
    .map((i) => i.key);
}
/** The reasons to ask for now, with the items that call for each. */
export const reasonsAsked = (decide: DecideGroup[], decisions: Decisions) =>
  decide.flatMap((g) => (!g.info && g.reason && reasonHits(g, g.reason, decisions).length ? [g.reason] : []));
export function cleanReasons(decide: DecideGroup[], decisions: Decisions, given: Decisions): Decisions {
  const out: Decisions = {};
  for (const rs of reasonsAsked(decide, decisions)) {
    const words = (Object.hasOwn(given, rs.key) ? given[rs.key]! : '').replace(/\s+/g, ' ').trim();
    if (words) out[rs.key] = words;
  }
  return out;
}
/** Why the reasons are not good enough yet, or null. `refuse` is the caller's stored-text screen. */
export function reasonIssue(decide: DecideGroup[], decisions: Decisions, reasons: Decisions, refuse: (words: string) => boolean): string | null {
  for (const rs of reasonsAsked(decide, decisions)) {
    const words = reasons[rs.key];
    if (!words) return rs.missing;
    if (words.length > rs.max) return `Keep the reason under ${rs.max} characters.`;
    if (refuse(words)) return 'Reword the reason: it reads like an instruction rather than a reason.';
  }
  return null;
}

export type ImportStep = 'quality' | 'changes' | 'apply';
/**
 * Which step a run is really on. Past Quality only if the file has no error and Quality was passed on today's findings;
 * Apply only if the changes were seen exactly as they are now and everything asked is answered.
 */
export function stepFor(p: {
  wanted: ImportStep;
  quality: Quality; seenQuality: string | null;
  changesFp: string; seenChanges: string | null;
  open: number; reasonIssue: string | null;
}): ImportStep {
  if (p.quality.errorCount > 0 || p.seenQuality !== p.quality.fingerprint) return 'quality';
  if (p.wanted !== 'apply') return p.wanted;
  return p.seenChanges === p.changesFp && p.open === 0 && p.reasonIssue === null ? 'apply' : 'changes';
}
