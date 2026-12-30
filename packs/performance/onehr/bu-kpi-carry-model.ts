/**
 * How a saved BU KPI reaches the people who hold it, and how a take-off leaves their lines (OneHR's _bu_kpi_apply over
 * holders, _bu_line_release). Pure: the writer reads the people in one go and writes what this returns.
 */
import type { z } from 'zod';
import { kpiUnitNormalise } from './kpi-unit-model';
import type { KPI, draftScoringSchema } from './model';

type Scoring = z.infer<typeof draftScoringSchema>;

export type HolderRow = {
  reviewId: string; name: string; code: string | null; grade: number | null; kpis: KPI[];
  submitted: boolean; released: boolean; department?: string | null;
  /** Their performance rating is set: no line goes on, and the rating follows a line that changes. */
  rated?: boolean;
  /** Given when their own unit, department or grade changed: the lines someone has acted on. Each of those is held whatever
   *  would change on it, and a person who has submitted still gets a new line (_bu_kpi_apply without locked_ok). */
  acted?: ReadonlySet<string>;
};
export type CarrySetup = {
  id: string; libraryId: string | null; name: string; category: string; unit: string; scoring: Scoring;
  weightMode: 'one' | 'grade' | 'own'; weightBp: number | null; weightBands: { min?: number | null; max?: number | null; weightBp: number }[];
  /** Early Year only: who it goes on. Given, it adds the line to the covered and takes it off the rest. */
  covers?: (row: HolderRow) => boolean;
};

export type Carriers = 'everyone' | 'departments' | 'grade' | 'pick' | 'holders';

/** OneHR's _bu_kpi_covers. */
export function coversPerson(mode: Carriers, choice: { departments: string[]; min: number | null; max: number | null; reviewIds: string[]; name: string }, row: HolderRow): boolean {
  if (mode === 'everyone') return true;
  if (mode === 'departments') return choice.departments.includes((row.department ?? '').trim());
  if (mode === 'grade') return row.grade !== null && (choice.min === null || row.grade >= choice.min) && (choice.max === null || row.grade <= choice.max);
  if (mode === 'pick') return choice.reviewIds.includes(row.reviewId);
  return Boolean(heldLine(row.kpis, null, choice.name));
}

const same = (a: string) => a.trim().toLowerCase();
const stable = (value: unknown): string => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}:${stable(v)}`).join(',')}}`
  : JSON.stringify(value ?? null);

/** One person's line for a BU KPI: the linked one first, else the same name. */
export function heldLine(kpis: KPI[], setupId: string | null, name: string): KPI | undefined {
  return (setupId ? kpis.find((k) => k.buKpiId === setupId) : undefined) ?? kpis.find((k) => same(k.title) === same(name));
}

/** Group People's to fill in and still empty: a unit KPI may change it even once the person has submitted. */
export function lineUnfilled(line: KPI): boolean {
  return Boolean(line.hrOwned) && !line.locked && line.actual === null && !line.note && !line.checkIn
    && line.approvedActual === null && !line.moderationRemark && !line.approvalChain?.some((a) => a.at);
}

/** Someone has acted on the line: a result (a draft included), a check-in or a moderation (_bu_line_locked). */
export function lineActedOn(row: HolderRow, line: KPI): boolean {
  if (row.acted) return row.acted.has(line.id);
  if (lineUnfilled(line)) return false;
  return row.submitted || line.locked || line.actual !== null || Boolean(line.note) || Boolean(line.checkIn)
    || line.approvedActual !== null || Boolean(line.moderationRemark) || Boolean(line.approvalChain?.some((a) => a.at));
}

export function weightFor(setup: CarrySetup, row: HolderRow, line: KPI | undefined): number | null {
  if (setup.weightMode === 'own') return line?.weightBp ?? null;
  if (setup.weightMode === 'grade') {
    const g = row.grade;
    if (g === null) return null;
    return setup.weightBands.find((b) => (b.min ?? -Infinity) <= g && g <= (b.max ?? Infinity))?.weightBp ?? null;
  }
  return setup.weightBp;
}

export type Change = { reviewId: string; kpis: KPI[]; what: 'added' | 'updated' | 'removed' | 'returned'; before: KPI | null; after: KPI | null;
  /** The line holds an answer, so only the unit's own fields change on it (app.onehr_retarget_unit_kpi). */
  answered?: boolean };
export type Total = { reviewId: string; name: string; code: string | null; totalBp: number };

export const totalOf = (kpis: KPI[]) => kpis.reduce((sum, k) => sum + k.weightBp, 0);

/** Every holder whose scorecard would not add up to 100% afterwards; named, never rescaled. */
function wrongTotals(rows: { row: HolderRow; kpis: KPI[] }[]): Total[] {
  return rows.filter((r) => totalOf(r.kpis) !== 10000).map((r) => ({ reviewId: r.row.reviewId, name: r.row.name, code: r.row.code, totalBp: totalOf(r.kpis) }));
}

export function carrySave(setup: CarrySetup, rows: HolderRow[]) {
  const changes: Change[] = [];
  const after: { row: HolderRow; kpis: KPI[] }[] = [];
  let held = 0, differs = 0, released = 0;
  for (const row of rows) {
    const line = heldLine(row.kpis, setup.id, setup.name);
    if (!line && !setup.covers) continue;
    if (row.released) { released++; if (line && row.acted) held++; continue; }
    const weightBp = setup.covers && !setup.covers(row) ? null : weightFor(setup, row, line);
    if (!line) {
      if (weightBp === null) continue;
      if (row.rated) { released++; continue; }
      // A new line is the person's to propose with the rest of their KPIs; the approver is set then.
      const added: KPI = {
        id: crypto.randomUUID(), title: setup.name, category: setup.category, description: '', weightBp, unit: setup.unit,
        scoring: setup.scoring, libraryId: setup.libraryId, buKpiId: setup.id, buPrev: { added: true },
        moderatorEmploymentId: null, approvalChain: [], setting: 'draft', settingApprovals: [], settingRemark: '',
        actual: null, note: '', approvedActual: null, moderationRemark: '', locked: false,
      };
      // Given to someone who has submitted, the database marks this line as Group People's to fill in: their part stays done.
      const kpis = [...row.kpis, added];
      changes.push({ reviewId: row.reviewId, kpis, what: 'added', before: null, after: added });
      after.push({ row, kpis });
      continue;
    }
    // No weight for them: the setup no longer covers them, so a linked line comes off unless someone acted on it.
    if (weightBp === null) {
      if (line.buKpiId !== setup.id) continue;
      if (lineActedOn(row, line)) { held++; after.push({ row, kpis: row.kpis }); continue; }
      const change = release(row, line);
      changes.push(change);
      after.push({ row, kpis: change.kpis });
      continue;
    }
    const meaningMoved = line.scoring.method !== setup.scoring.method
      || (kpiUnitNormalise(line.unit) ?? '') !== (kpiUnitNormalise(setup.unit) ?? '');
    // An answered line takes the unit's figures and keeps its result. A result typed under another method or unit would no
    // longer mean the same, so that line is held, unless Group People filled it or nobody has answered it yet.
    const filled = Boolean(line.hrOwned) && line.locked;
    const waiting = Boolean(line.addedOpen) && line.actual === null && !line.note;
    if (row.acted ? line.locked || lineActedOn(row, line) : lineActedOn(row, line) && meaningMoved && !filled && !waiting) {
      held++;
      if (meaningMoved) differs++;
      after.push({ row, kpis: row.kpis });
      continue;
    }
    const linked = line.buKpiId === setup.id;
    const next: KPI = {
      ...line, title: setup.name, weightBp, unit: setup.unit, category: setup.category, description: '',
      scoring: setup.scoring, libraryId: setup.libraryId, buKpiId: setup.id,
      buPrev: linked && line.buPrev ? line.buPrev : {
        title: line.title, weightBp: line.weightBp, unit: line.unit, category: line.category ?? '',
        description: line.description, libraryId: line.libraryId ?? null, scoring: line.scoring,
      },
    };
    const moved = stable({ ...line, buPrev: undefined, category: line.category ?? '', libraryId: line.libraryId ?? null })
      !== stable({ ...next, buPrev: undefined });
    if (!moved) { after.push({ row, kpis: row.kpis }); continue; }
    const kpis = row.kpis.map((k) => (k.id === line.id ? next : k));
    changes.push({ reviewId: row.reviewId, kpis, what: 'updated', before: line, after: next,
      answered: !row.acted && (filled || (row.submitted && !lineUnfilled(line))) });
    after.push({ row, kpis });
  }
  return { changes, held, differs, released, wrongTotals: wrongTotals(after) };
}

/** A line the setup added comes off; one it adopted goes back as it was; with nothing kept it is only unlinked. */
function release(row: HolderRow, line: KPI): Change {
  if (line.buPrev?.added) {
    return { reviewId: row.reviewId, kpis: row.kpis.filter((k) => k.id !== line.id), what: 'removed', before: line, after: null };
  }
  const { added: _added, ...back } = line.buPrev ?? {};
  const next: KPI = { ...line, ...back, buKpiId: undefined, buPrev: undefined };
  return { reviewId: row.reviewId, kpis: row.kpis.map((k) => (k.id === line.id ? next : k)), what: 'returned', before: line, after: next };
}

/** Take off: only linked lines are touched. A line someone acted on (a released result included) is held. */
export function carryTakeOff(setupId: string, rows: HolderRow[]) {
  const changes: Change[] = [];
  const after: { row: HolderRow; kpis: KPI[] }[] = [];
  let held = 0;
  for (const row of rows) {
    const linked = row.kpis.filter((k) => k.buKpiId === setupId);
    if (!linked.length) continue;
    let kpis = row.kpis;
    for (const line of linked) {
      if (row.released || lineActedOn(row, line)) { held++; continue; }
      const change = release({ ...row, kpis }, line);
      kpis = change.kpis;
      changes.push(change);
    }
    after.push({ row, kpis });
  }
  return { changes, held, wrongTotals: wrongTotals(after) };
}
