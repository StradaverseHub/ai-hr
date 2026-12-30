// The fill of old cycles (OneHR's result_pin_backfill, plus the facts of migration 17100): every release with no pin is pinned by the release's
// own writer, then the facts are kept. A pin or a facts row already there is never touched, so running it again adds nothing. It takes the
// facts as they read on the day it runs, and the rows say 'fill'. Run by hand only: nothing calls this at start-up or on a schedule.
// Returns counts, never a person. Nothing here commits.
import { eq } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { keepReleaseFacts } from './yearend-release-facts';
import { lockYearendReleaseWrites } from './yearend-release-store';
import { resultPin, type PinHooks, type PinStore, type PinSubject } from './yearend-result-pin-service';
import { requireYearendSuper } from './yearend-super-gate';

export interface FillPorts {
  store: PinStore;
  hooks: PinHooks;
  /** The people behind these ids, as the release writer takes them. */
  subjects(ids: readonly number[]): Promise<PinSubject[]>;
}

export interface FillCounts {
  dry: boolean;
  /** Released (cycle, person, part) combinations looked at. */
  released: number;
  /** Pins added. */
  pinned: number;
  /** Releases with no pin and no result that reads: left alone. */
  unpinned: number;
  /** Facts rows added. */
  kept: number;
}

class DryRun extends Error {}

/** `ports` is called with the transaction the fill writes in, so that a dry run's store is thrown away with what it wrote. */
export async function fillReleaseFacts(tx: Tx, tenantId: string, ports: (tx: Tx) => FillPorts, opts: { by: number | null; dry: boolean; cycleId?: number }): Promise<FillCounts> {
  await lockYearendReleaseWrites(tx, tenantId);
  await requireYearendSuper(tx, tenantId, 'the fill of old cycles');
  const counts: FillCounts = { dry: opts.dry, released: 0, pinned: 0, unpinned: 0, kept: 0 };
  try {
    await tx.transaction(async (sp) => {
      const Res = y.onehrYeResultRelease, Lead = y.onehrYeLeaderRelease, Tal = y.onehrYeTalentRelease;
      const rows = [
        ...await sp.select({ cycleId: Res.cycleId, sid: Res.subjectId, kind: Res.kind }).from(Res).where(eq(Res.tenantId, tenantId)),
        ...await sp.select({ cycleId: Lead.cycleId, sid: Lead.subjectId, kind: Lead.kind }).from(Lead).where(eq(Lead.tenantId, tenantId)),
        ...(await sp.select({ cycleId: Tal.cycleId, sid: Tal.subjectId }).from(Tal).where(eq(Tal.tenantId, tenantId))).map((r) => ({ ...r, kind: 'talent' })),
      ].filter((r) => opts.cycleId === undefined || r.cycleId === opts.cycleId);
      const todo = [...new Map(rows.map((r) => [`${r.cycleId}:${r.sid}:${r.kind}`, r])).values()]
        .sort((a, b) => a.cycleId - b.cycleId || a.sid - b.sid || a.kind.localeCompare(b.kind));
      counts.released = todo.length;
      const { store, hooks, subjects } = ports(sp);
      const byId = new Map((await subjects([...new Set(todo.map((r) => r.sid))])).map((s) => [s.id, s]));
      const cycles = new Map<number, number[]>();
      for (const r of todo) {
        cycles.set(r.cycleId, [...(cycles.get(r.cycleId) ?? []), r.sid]);
        if (await store.pin(r.cycleId, r.sid, r.kind as Parameters<PinStore['pin']>[2])) continue;
        if (await resultPin(store, hooks, r.cycleId, byId.get(r.sid) ?? null, r.kind)) counts.pinned += 1;
        else counts.unpinned += 1;
      }
      for (const [cycleId, ids] of cycles) counts.kept += await keepReleaseFacts(sp as Tx, tenantId, cycleId, ids, opts.by, 'fill');
      if (opts.dry) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
  }
  return counts;
}
