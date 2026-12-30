'use server';
/** The Talent Box move and lock. Every call works out the viewer's seat again on the server. */
import { requireModule } from '@/lib/authz';
import { withTableDeps, type SeatPick } from '@/packs/performance/onehr/yearend-calib-host';
import { loadStepState, saveStepPart, stepOf } from '@/packs/performance/onehr/yearend-talent-box-step';
import { lockTalentBox } from '@/packs/performance/onehr/yearend-talent-box-lock';
import { moveTalentBox } from '@/packs/performance/onehr/yearend-talent-box-service';

export async function moveOnTalentBox(pick: SeatPick, subjectId: number, perf: string, potential: string, remark: string): Promise<string> {
  await requireModule('performance');
  try {
    // No dates function yet, so the host refuses every move as closed.
    const res = await withTableDeps(pick, {}, (tx, deps) => moveTalentBox(tx, deps, Number(subjectId), String(perf), String(potential), String(remark)));
    if (!res) return "You can't do this.";
    return res.ok ? res.message : res.error;
  } catch {
    return "That change wasn't saved. Refresh the page and try again.";
  }
}

export async function lockOnTalentBox(pick: SeatPick): Promise<string> {
  await requireModule('performance');
  try {
    // No dates or curve wired yet, so every lock is refused and says which is missing.
    const res = await withTableDeps(pick, {}, async (tx, deps) =>
      lockTalentBox(tx, deps, { step: stepOf(await loadStepState(tx, deps.cycle.id, deps.scopeKey)) }));
    if (!res) return "You can't do this.";
    return res.ok ? res.message : res.error;
  } catch {
    return "The Talent Box wasn't locked. Refresh the page and try again.";
  }
}

export async function saveOnTalentBox(pick: SeatPick, axis: 'pm' | 'pot'): Promise<string> {
  await requireModule('performance');
  try {
    // No dates or curve wired yet, so every Save is refused and says which is missing.
    const res = await withTableDeps(pick, {}, (tx, deps) => saveStepPart(tx, deps, axis === 'pot' ? 'pot' : 'pm', {}));
    return res ?? "You can't do this.";
  } catch {
    return "That part wasn't saved. Refresh the page and try again.";
  }
}
