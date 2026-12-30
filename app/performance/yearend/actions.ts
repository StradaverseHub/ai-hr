'use server';
/** Move, save, reset, lock and unlock. Every call works out the viewer's seat again on the server. */
import { requireModule } from '@/lib/authz';
import { withHodDeps, withTableDeps, type SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import { saveDeptBand } from '@/packs/performance/onehr/yearend-dept-review-service';
import { lockCalibTable, moveCalibBand, resetCalibTable, unlockCalibTable, type TableResult } from '@/packs/performance/onehr/yearend-calib-table-service';
import type { TableDeps } from '@/packs/performance/onehr/yearend-calib-table-service';
import type { CalibAxis } from '@/packs/performance/onehr/yearend-released-band';

const NOT_YOURS = "You can't do this.";
const FAILED = "That change wasn't saved. Refresh the page and try again.";
const SUPER_REMARK = 'Add a remark saying why you are changing this band.';
const asAxis = (axis: unknown): CalibAxis => (axis === 'pot' ? 'pot' : 'pm');

export async function saveHodBand(axis: CalibAxis, subjectId: number, band: string, remark: string): Promise<string | null> {
  await requireModule('performance');
  try {
    const res = await withHodDeps({}, async (tx, deps) => {
      if (deps.access.isSuper && !String(remark).trim()) return SUPER_REMARK;
      const saved = await saveDeptBand(tx, deps, asAxis(axis), Number(subjectId), String(band), String(remark));
      return saved.ok ? '' : saved.error;
    });
    return res === null ? NOT_YOURS : res || null;
  } catch {
    return FAILED;
  }
}

async function onTable(pick: SeatPick, run: (tx: Parameters<typeof moveCalibBand>[0], deps: TableDeps) => Promise<TableResult>): Promise<string> {
  await requireModule('performance');
  try {
    const res = await withTableDeps(pick, {}, (tx, deps) => run(tx, deps));
    if (!res) return NOT_YOURS;
    return res.ok ? res.message : res.error;
  } catch {
    return FAILED;
  }
}

export async function moveBand(pick: SeatPick, axis: CalibAxis, subjectId: number, band: string, remark: string): Promise<string> {
  return onTable(pick, async (tx, deps) => (deps.access.isSuper && !String(remark).trim()
    ? { ok: false, error: SUPER_REMARK }
    : moveCalibBand(tx, deps, asAxis(axis), Number(subjectId), String(band), String(remark))));
}

export async function resetTable(pick: SeatPick, axis: CalibAxis): Promise<string> {
  return onTable(pick, (tx, deps) => resetCalibTable(tx, deps, asAxis(axis)));
}

export async function lockTable(pick: SeatPick, axis: CalibAxis): Promise<string> {
  return onTable(pick, (tx, deps) => lockCalibTable(tx, deps, asAxis(axis)));
}

export async function unlockTable(pick: SeatPick, axis: CalibAxis, remark: string): Promise<string> {
  return onTable(pick, (tx, deps) => unlockCalibTable(tx, deps, asAxis(axis), String(remark)));
}

