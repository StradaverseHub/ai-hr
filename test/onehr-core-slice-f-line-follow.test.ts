// Performance Core slice F: line changes (OneHR _line_norm / _line_changed / LINE_COPY_COLUMNS). Synthetic only.
import { getTableConfig } from 'drizzle-orm/pg-core';
import type { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as coreSchema from '../db/onehr-core-schema';
import type { LineEvent, LineFollower } from '../packs/performance/onehr/core-line-follow';
import {
  CORE_LINE_COPY_COLUMNS, coreLineFollowers, createMemoryLineFollowStore, followLineEvents, lineChangePlan, lineChanged,
  lineChangesOfEvent, normaliseLineChanges,
} from '../packs/performance/onehr/core-line-follow';

describe('slice F: _line_norm', () => {
  it('drops unknown kinds and no person; keeps the first old and the last new; drops old == new', () => {
    const b = normaliseLineChanges([
      { uid: 'P1', kind: 'lm', old: 'M1', new: 'M2' }, { uid: 'P1', kind: 'lm', old: 'M2', new: 'M3' },
      { uid: 'P2', kind: 'hod', old: 'H1', new: 'H1' }, { uid: null, kind: 'lm', old: null, new: 'M1' },
      { uid: 'P3', kind: 'nope', old: null, new: 'x' },
      { uid: 'S1', kind: 'buceo', old: null, new: 'U1' }, { uid: 'S1', kind: 'buceo', old: 'U1', new: null },
    ]);
    expect(b.changes).toEqual([
      { uid: 'P1', kind: 'lm', old: 'M1', new: 'M3' },
      { uid: 'S1', kind: 'buceo', old: null, new: 'U1' }, { uid: 'S1', kind: 'buceo', old: 'U1', new: null },
    ]);
  });
  it('a person moved and moved back is a no-op; an unknown side is never a no-op', () => {
    expect(normaliseLineChanges([{ uid: 'P', kind: 'lm', old: 'A', new: 'B' }, { uid: 'P', kind: 'lm', old: 'B', new: 'A' }]).changes).toEqual([]);
    expect(normaliseLineChanges([{ uid: 'P', kind: 'lm', old: undefined, new: undefined }]).changes).toHaveLength(1);
  });
});

describe('slice F: ai-hr events as line changes', () => {
  const ev = (eventType: string, payload: unknown, subjectEmploymentId: string | null = 'P1'): LineEvent => ({ id: eventType, tenantId: 't', eventType, subjectEmploymentId, payload });
  it('an administrative reporting line only', () => {
    expect(lineChangesOfEvent(ev('reporting-line.set', { subordinateEmploymentId: 'P1', managerEmploymentId: 'M1', lineType: 'administrative' })))
      .toEqual([{ uid: 'P1', kind: 'lm', old: undefined, new: 'M1' }]);
    expect(lineChangesOfEvent(ev('reporting-line.set', { subordinateEmploymentId: 'P1', managerEmploymentId: 'M1', lineType: 'functional' }))).toEqual([]);
    expect(lineChangesOfEvent(ev('reporting-line.ended', { endDate: '2027-01-01' }))).toEqual([{ uid: 'P1', kind: 'lm', old: undefined, new: undefined }]);
  });
  it('HOD and seats; a new holder gains, the previous holder loses', () => {
    expect(lineChangesOfEvent(ev('performance.hod.assigned', { subjectEmploymentId: 'P1', fromHodEmploymentId: 'H1', toHodEmploymentId: 'H2' })))
      .toEqual([{ uid: 'P1', kind: 'hod', old: 'H1', new: 'H2' }]);
    expect(lineChangesOfEvent(ev('performance.leader-seat.appointed', { seatType: 'bu_ceo', companyId: 'U1', holderEmploymentId: 'N', previousHolderEmploymentId: 'O' })))
      .toEqual([{ uid: 'N', kind: 'buceo', old: null, new: 'U1' }, { uid: 'O', kind: 'buceo', old: 'U1', new: null }]);
    expect(lineChangesOfEvent(ev('performance.leader-seat.ended', { seatType: 'group_chief', calibrationGroupId: 'G1', holderEmploymentId: 'N' })))
      .toEqual([{ uid: 'N', kind: 'gc', old: 'G1', new: null }]);
    expect(lineChangesOfEvent(ev('performance.leader-seat.appointed', { seatType: 'other', holderEmploymentId: 'N' }))).toEqual([]);
    expect(lineChangesOfEvent(ev('something.else', {}))).toEqual([]);
  });
});

describe('slice F: _line_changed and following events once', () => {
  const seen: string[] = [];
  const spy: LineFollower<null> = {
    name: 'spy',
    plan: (b) => ({ lines: b.changes.map((c) => `${c.uid}:${c.kind}`), stays: [] }),
    apply: async (_ctx, b) => { seen.push(...b.changes.map((c) => `${c.uid}:${c.kind}`)); return [`moved ${b.changes.length}`]; },
  };
  const events: LineEvent[] = [
    { id: 'e1', tenantId: 't', eventType: 'performance.hod.assigned', subjectEmploymentId: 'P1', payload: { subjectEmploymentId: 'P1', fromHodEmploymentId: 'H1', toHodEmploymentId: 'H2' } },
    { id: 'e2', tenantId: 't', eventType: 'performance.hod.assigned', subjectEmploymentId: 'P1', payload: { subjectEmploymentId: 'P1', fromHodEmploymentId: 'H2', toHodEmploymentId: 'H1' } },
    { id: 'e3', tenantId: 't', eventType: 'reporting-line.set', subjectEmploymentId: 'P2', payload: { subordinateEmploymentId: 'P2', managerEmploymentId: 'M', lineType: 'administrative' } },
  ];
  it('Core has no follower today: a line change moves nothing stored', async () => {
    expect(coreLineFollowers()).toEqual([]);
    expect(await lineChanged(null, [{ uid: 'P', kind: 'lm', old: 'A', new: 'B' }], coreLineFollowers())).toEqual([]);
  });
  it('plan and apply read the same normalised batch; an empty batch runs no follower', async () => {
    expect(lineChangePlan([{ uid: 'P', kind: 'lm', old: 'A', new: 'B' }], [spy]).lines).toEqual(['P:lm']);
    seen.length = 0;
    expect(await lineChanged(null, [{ uid: 'P', kind: 'lm', old: 'A', new: 'A' }], [spy])).toEqual([]);
    expect(seen).toEqual([]);
  });
  it('each event once; the batch normalised together; repeats and re-runs skipped', async () => {
    seen.length = 0;
    const store = createMemoryLineFollowStore();
    const r1 = await followLineEvents(null, 't', [...events, events[0]], store, [spy]);
    expect(r1.followed).toEqual(['e1', 'e2', 'e3']);
    expect(seen).toEqual(['P2:lm']);                     // P1's HOD moved and moved back: a no-op
    const r2 = await followLineEvents(null, 't', events, store, [spy]);
    expect(r2).toEqual({ followed: [], alreadyFollowed: ['e1', 'e2', 'e3'], changes: 0, notes: [] });
    expect(seen).toEqual(['P2:lm']);
    // Marks are per tenant: another tenant's store has none.
    expect(await store.followed('t2', ['e1'])).toEqual(new Set());
  });
  it('an event of another tenant is refused', async () => {
    await expect(followLineEvents(null, 't', [{ ...events[0], tenantId: 'other' }], createMemoryLineFollowStore(), [spy])).rejects.toThrow();
  });
});

describe('slice F: LINE_COPY_COLUMNS lint (OneHR tests/test_line_follow.py)', () => {
  it('every Core column that holds an employment or user id is registered', () => {
    const found: string[] = [];
    for (const v of Object.values(coreSchema)) {
      if (!v || typeof v !== 'object' || !(Symbol.for('drizzle:IsDrizzleTable') in (v as object))) continue;
      const cfg = getTableConfig(v as PgTable);
      for (const c of cfg.columns) if (/(^|_)(employment|user)_id$/.test(c.name)) found.push(`${cfg.name}.${c.name}`);
    }
    expect(found.length).toBeGreaterThanOrEqual(5);
    for (const col of found) expect(CORE_LINE_COPY_COLUMNS, col).toHaveProperty([col]);
  });
});
