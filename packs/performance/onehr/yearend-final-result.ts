// Year-End step 6b-ii: OneHR 1b5dee4a `final_result` over the live rows of `loadLiveRows`, for one request. Mounted
// nowhere.
//
// One cache per request and per transaction. People are read in batches (`prime`), at a query count that does not depend
// on how many. A pin the request writes is picked up: once the release store has written a cycle's pins, that cycle's
// pins are read from the store (which holds the release lock) and no longer from the rows loaded before the write. A GET
// writes nothing, so it takes no lock. Everything else is read once, until `invalidate`: a band writer changes a session,
// adjustment, lock or overall and then asks again (`resultRepin`), so whoever re-pins forgets those people first.
//
// Step 7 adds `talent_status_for` over the same rows. The talent releases and HR's imported status are private: each is
// read only where OneHR reads it (the gate only when `releasedOnly`, the import only on a Year-End cycle).
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { finalResult, type Band, type BandSnapshot, type ResultKind } from './core-bands';
import { chairOn, liveSnapshots, type LivePerson } from './core-live-result';
import { requireYearendSuper } from './yearend-super-gate';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import { cycleYearHalf, talentStatusOver, type ImportedTalent, type TalentCycle, type TalentStatus } from './yearend-overalls';
import type { PinSubject } from './yearend-result-pin-service';
import type { YearendReleaseStore } from './yearend-release-store';

/** `pm_final_overalls`, as a caller that already read it passes it in. */
export type OverallMap = ReadonlyMap<number, { label: string | null } | null>;

export type FinalResultRead = { band: Band; final: boolean; stage: string; score_valid: boolean };

interface Batch {
  ids: number[];
  rows: Awaited<ReturnType<typeof loadLiveRows>>;
  live: Map<string, LivePerson>;
  under: WeakMap<OverallMap, Map<string, LivePerson>>;
  /** talent_releases of the batch, read on the first released-only ask and again once the store has written one (`at`):
   *  OneHR reads the table live. */
  released?: { at: number; ids: Set<number> };
  /** The cycle and HR's imported status for its year, read on the first ask that gets that far. */
  history?: { cycle: TalentCycle | null; imported: Map<number, ImportedTalent> };
}

export function createYearendFinalResults(
  tx: Tx, tenantId: string, deps: LiveLoaderDeps, store: Pick<YearendReleaseStore, 'pin' | 'wrotePins' | 'talentReleaseWrites'>,
) {
  const cycles = new Map<number, Map<number, Batch>>();

  /** Read, in one batch, whoever of these is not held yet. */
  async function prime(cycleId: number, subjectIds: readonly number[]): Promise<Map<number, Batch>> {
    let held = cycles.get(cycleId);
    if (!held) cycles.set(cycleId, held = new Map());
    const missing = [...new Set(subjectIds)].filter((id) => !held.has(id));
    if (cycleId && missing.length) {
      const rows = await loadLiveRows(tx, tenantId, cycleId, missing, deps);
      const batch: Batch = { ids: missing, rows, live: liveSnapshots(rows, chairOn(deps.env)), under: new WeakMap() };
      for (const id of missing) held.set(id, batch);
    }
    return held;
  }

  /** The batch's snapshots with the caller's overalls in place of the loaded ones: a person the map leaves out has none. */
  function under(batch: Batch, ovMap: OverallMap): Map<string, LivePerson> {
    let live = batch.under.get(ovMap);
    if (!live) {
      const lmOverall = batch.rows.people.map((p) => ({ subjectId: p.id, label: (ovMap.get(Number(p.id))?.label ?? null) as Band | null }));
      // the late pin's lock check still reads the loaded overalls, as `_late_pin_holds` does
      batch.under.set(ovMap, live = liveSnapshots({ ...batch.rows, lmOverall, holdsOverall: batch.rows.lmOverall }, chairOn(deps.env)));
    }
    return live;
  }

  async function released(cycleId: number, batch: Batch): Promise<Set<number>> {
    const at = store.talentReleaseWrites(cycleId);
    if (batch.released?.at !== at) {
      const t = y.onehrYeTalentRelease;
      const rows = await tx.select({ subjectId: t.subjectId }).from(t)
        .where(and(eq(t.tenantId, tenantId), eq(t.cycleId, cycleId), inArray(t.subjectId, batch.ids)));
      batch.released = { at, ids: new Set(rows.map((r) => r.subjectId)) };
    }
    return batch.released.ids;
  }

  /** `_imported_talent` for the batch. A release writes no history, so it is read once. */
  async function history(cycleId: number, batch: Batch): Promise<NonNullable<Batch['history']>> {
    if (!batch.history) {
      const c = y.onehrYeCycle;
      const [cycle] = await tx.select({ name: c.name, year: c.year, half: c.half }).from(c)
        .where(and(eq(c.tenantId, tenantId), eq(c.id, cycleId)));
      const imported = new Map<number, ImportedTalent>();
      const [year, half] = cycleYearHalf(cycle ?? null);
      const yearEnd = half === 2 && year ? year : null;
      // `loadLiveRows` has asked already, before the pins. Asked again beside the read it protects.
      if (!cycle || yearEnd) await requireYearendSuper(tx, tenantId, 'the imported talent history');
      if (yearEnd) {
        const h = y.onehrYeTalentHistory;
        for (const { subjectId, ...row } of await tx.select({ subjectId: h.subjectId, category: h.category,
          performanceBand: h.performanceBand, potentialBand: h.potentialBand }).from(h)
          .where(and(eq(h.tenantId, tenantId), inArray(h.subjectId, batch.ids), eq(h.year, yearEnd), eq(h.source, 'import'),
            isNull(h.endedAt))).orderBy(asc(h.id))) {
          imported.set(subjectId, row);
        }
      }
      batch.history = { cycle: cycle ?? null, imported };
    }
    return batch.history;
  }

  /** `talent_status_for(subject, cycle, released_only, use_pin)`. No defaults: each caller names what it may show. */
  async function talentStatusOf(subject: PinSubject | null, cycleId: number, releasedOnly: boolean, usePin: boolean): Promise<TalentStatus | null> {
    if (!cycleId || !subject) return null;
    const batch = (await prime(cycleId, [subject.id])).get(subject.id)!;
    const isReleased = releasedOnly && (await released(cycleId, batch)).has(subject.id);
    if (releasedOnly && !isReleased) return null;
    const person = batch.live.get(String(subject.id));
    if (!person) return null;
    let pinDetail: string | null = null;
    if (usePin) {
      pinDetail = store.wrotePins(cycleId)
        ? (await store.pin(cycleId, subject.id, 'talent'))?.detail ?? null
        : batch.rows.pins.find((r) => r.subjectId === subject.id && (r.kind as string) === 'talent')?.detail ?? null;
    }
    const { cycle, imported } = await history(cycleId, batch);
    const label = batch.rows.lmOverall.find((r) => r.subjectId === subject.id)?.label ?? null;
    return talentStatusOver({
      person, cycleId, cycle, released: isReleased, pinDetail,
      overall: () => (batch.rows.overallHeld.has(subject.id) ? { label } : null),
      imported: () => imported.get(subject.id) ?? null,
    }, releasedOnly, usePin);
  }

  return {
    /** What the person, their record and anything they can read may show: released talent status only. The pins and the imported history are
     *  readable by the tenant-wide super admin alone, so for anyone else it throws; the person and their leaders read theirs through
     *  `releasedImportedTalent` (yearend-released-talent.ts). */
    async talentStatusFor(subject: PinSubject | null, cycleId: number, usePin = true): Promise<TalentStatus | null> {
      return talentStatusOf(subject, cycleId, true, usePin);
    },
    /** `released_only=False`, past the release gate: only for a reader OneHR gives the unreleased status. */
    async unreleasedTalentStatus(subject: PinSubject | null, cycleId: number, usePin: boolean): Promise<TalentStatus | null> {
      return talentStatusOf(subject, cycleId, false, usePin);
    },
    /** `PinHooks.talentStatus`, what a pin freezes: unreleased, an earlier pin first. */
    async talentStatus(subject: PinSubject, cycleId: number): Promise<TalentStatus | null> {
      return talentStatusOf(subject, cycleId, false, true);
    },
    async prime(cycleId: number, subjectIds: readonly number[]): Promise<void> {
      await prime(cycleId, subjectIds);
    },
    /** Forget what is held for these people (with no ids, everyone of the cycle), so the next ask reads them again. */
    invalidate(cycleId: number, subjectIds?: readonly number[]): void {
      if (!subjectIds) cycles.delete(cycleId);
      else for (const id of subjectIds) cycles.get(cycleId)?.delete(id);
    },
    /** A fresh object each call. `ovMap` counts for `pm` only, as OneHR reads it. */
    async finalResult(
      subject: PinSubject | null, cycleId: number, kind: 'pm' | 'pot', usePin: boolean, ovMap: OverallMap | undefined,
    ): Promise<FinalResultRead | null> {
      if (!cycleId || !subject) return null;
      const batch = (await prime(cycleId, [subject.id])).get(subject.id)!;
      const live = kind === 'pm' && ovMap ? under(batch, ovMap) : batch.live;
      const person = live.get(String(subject.id));
      if (!person) return null;
      let snap: BandSnapshot = person.pm;
      if (!usePin) {
        snap = { ...snap, pins: {} };
      } else if (store.wrotePins(cycleId)) {
        const row = await store.pin(cycleId, subject.id, kind);
        snap = { ...snap, pins: row ? { [kind as ResultKind]: { band: row.band as Band | null, stage: row.stage, detail: row.detail } } : {} };
      }
      const r = finalResult(snap, kind);
      return r ? { band: r.band as Band, final: r.final, stage: r.stage as string, score_valid: r.scoreValid } : null;
    },
  };
}
