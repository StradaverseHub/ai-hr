/**
 * The BU KPI lines of a person whose unit, department or grade changed (OneHR's _profile_unit_follow, _profile_grade_follow
 * and the BU KPI part of _bg_move_apply). The old unit's KPIs come off, then the present unit's are worked out for them, by the
 * same rule a BU KPI save uses. The database (migration 18300) builds and checks every line it writes.
 */
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { carrySave, carryTakeOff, type Change, type HolderRow } from './bu-kpi-carry-model';
import { auditBuKpiLineTx, buKpiRedoTx } from './bu-kpi-write-service';
import { draftScoringSchema, kpiSchema, type KPI } from './model';

export interface MovedReview { reviewId: string; oldCompanyId: string; newCompanyId: string }
/** Lines by what happened to them; `closed` = linked lines left alone because the setup is closed. */
export interface BuKpiFollow { off: number; added: number; updated: number; gone: number; held: number; closed: number }

const readSchema = z.array(z.object({
  reviewId: z.uuid(), companyId: z.uuid(), open: z.boolean(), submitted: z.boolean(), released: z.boolean(), lines: z.array(kpiSchema), acted: z.array(z.string()),
  setups: z.array(z.object({
    id: z.uuid(), companyId: z.uuid(), libraryId: z.uuid().nullable(), name: z.string(), category: z.string(), unit: z.string(),
    scoring: z.unknown(), ready: z.boolean(), weightBp: z.number().int().nullable(),
  })),
}));
type ReadReview = z.infer<typeof readSchema>[number];
type Written = { before: KPI | null; after: KPI | null; totalBp: number };

async function readLines(tx: Tx, employmentId: string): Promise<ReadReview[]> {
  const [row] = (await tx.execute(sql`SELECT app.onehr_profile_bu_lines(${employmentId}::uuid) AS v`)) as unknown as { v: unknown }[];
  return readSchema.parse(row?.v ?? []);
}
const holder = (r: ReadReview): HolderRow => ({
  reviewId: r.reviewId, name: '', code: null, grade: null, kpis: r.lines, submitted: r.submitted, released: r.released, acted: new Set(r.acted),
});

/** Call it after the review took its new unit and grade; `moved` is what that step returned. */
export async function followBuKpisTx(tx: Tx, ctx: SessionContext, employmentId: string, moved: readonly MovedReview[]): Promise<BuKpiFollow> {
  const count: BuKpiFollow = { off: 0, added: 0, updated: 0, gone: 0, held: 0, closed: 0 };
  const redo = new Map<string, { setupId: string; lost: boolean; totalBp: number }>();
  const write = async (setupId: string, c: Change): Promise<boolean> => {
    const line = (c.before ?? c.after)!;
    const [row] = (await tx.execute(sql`SELECT app.onehr_profile_bu_write(${employmentId}::uuid, ${c.reviewId}::uuid, ${c.what}, ${setupId}::uuid, ${line.id}::uuid) AS v`)) as unknown as { v: Written | null }[];
    if (!row?.v) return false; // the scorecard would hold one title twice: left as it was
    await auditBuKpiLineTx(tx, ctx, setupId, { reviewId: c.reviewId, what: c.what, before: row.v.before, after: row.v.after });
    const lost = c.what === 'removed' || c.what === 'returned' || (redo.get(c.reviewId)?.lost ?? false);
    redo.set(c.reviewId, { setupId, lost, totalBp: row.v.totalBp });
    return true;
  };

  const leftUnit = new Map(moved.filter((m) => m.oldCompanyId !== m.newCompanyId).map((m) => [m.reviewId, m.oldCompanyId]));
  for (const r of await readLines(tx, employmentId)) {
    if (!r.open) { count.closed += r.lines.filter((k) => k.buKpiId).length; continue; }
    for (const s of r.setups.filter((x) => x.companyId === leftUnit.get(r.reviewId))) {
      const off = carryTakeOff(s.id, [holder(r)]);
      count.held += off.held;
      for (const c of off.changes) if (await write(s.id, c)) count.off++;
    }
  }
  // Read again: a line given back may be the one the new unit's KPI now takes up.
  for (const r of await readLines(tx, employmentId)) {
    if (!r.open) continue;
    let row = holder(r);
    for (const s of r.setups.filter((x) => x.companyId === r.companyId)) {
      const theirs = s.weightBp !== null;
      if (theirs ? !s.ready : !r.lines.some((k) => k.buKpiId === s.id)) continue;
      // The database worked out who it covers and the weight, by grade band or the holder's own.
      const scoring = draftScoringSchema.safeParse(s.scoring);
      if (theirs && !scoring.success) continue;
      const carried = scoring.success
        ? carrySave({ ...s, scoring: scoring.data, weightMode: 'one', weightBands: [], covers: () => theirs }, [row])
        : carryTakeOff(s.id, [row]);
      count.held += carried.held;
      for (const c of carried.changes) {
        if (!(await write(s.id, c))) continue;
        row = { ...row, kpis: c.kpis };
        if (c.what === 'added') count.added++; else if (c.what === 'updated') count.updated++; else count.gone++;
      }
    }
  }
  for (const [reviewId, r] of redo) if (r.lost || r.totalBp !== 10000) await buKpiRedoTx(tx, ctx, reviewId, r.setupId, r.totalBp);
  return count;
}

const lines = (n: number) => `${n} BU KPI line${n === 1 ? '' : 's'}`;
const when = (n: number, words: string) => (n ? [words] : []);
const heldWords = (n: number) => when(n, `${lines(n)} stay as they are: someone has acted on ${n === 1 ? 'it' : 'them'}`);

export function buKpiGroupWords(c: BuKpiFollow, oldUnit: string | null, newUnit: string | null) {
  return { off: when(c.off, `${lines(c.off)} of ${oldUnit} taken off`), on: when(c.added, `${lines(c.added)} of ${newUnit} added`) };
}
export function buKpiUnitWords(c: BuKpiFollow, oldUnit: string | null, unit: string | null, unitMoved: boolean): string[] {
  return [
    ...when(c.closed, `${lines(c.closed)} stay as they are: the BU KPI setup is closed`),
    ...when(c.off, `${lines(c.off)} of ${oldUnit} taken off`),
    ...when(c.added, `${lines(c.added)} of ${unit} added`),
    ...when(c.updated, `${lines(c.updated)} of ${unit} worked out again for them`),
    ...when(c.gone, `${lines(c.gone)} of ${unit} taken off: their ${unitMoved ? 'unit' : 'department'} is no longer covered`),
    ...heldWords(c.held),
  ];
}
export function buKpiGradeWords(c: BuKpiFollow): string[] {
  return [
    ...when(c.updated, `${lines(c.updated)} follow${c.updated === 1 ? 's' : ''} their new grade`),
    ...when(c.added, `${lines(c.added)} added: their new grade is covered`),
    ...when(c.gone, `${lines(c.gone)} taken off: their new grade is no longer covered`),
    ...heldWords(c.held),
  ];
}
