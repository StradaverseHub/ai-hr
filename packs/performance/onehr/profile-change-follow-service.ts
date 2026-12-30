/**
 * OneHR's profile-change engine, write side: `_profile_change_apply_many` for one person. Personnel writes the facts
 * and calls this once, in its own transaction (profile-change-store.ts, `withProfileFollowTx`); nothing here writes a
 * fact. The plan's refusals are worked out before any write. It never writes a result pin, a released band or the
 * organisation at release.
 * Not ported: the asks (competencies, out of Grade H) and the left-out-unit / below-lowest-grade rater path.
 */
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { profileChangePlan, type ProfileCycle, type ProfileFacts, type ProfileItem, type ProfileState } from './profile-change-model';

/** Every method runs in the caller's transaction. */
export interface ProfileFollowStore {
  /** Take the new facts onto OneHR's copy; false when the copy already holds them, so a repeat does nothing. */
  claim(): Promise<boolean>;
  state(): Promise<ProfileState>;
  cycle(): Promise<(ProfileCycle & { name: string }) | null>;
  /** The Calibration BU setting, else null. */
  calibUnitSetting(): Promise<{ businessGroup: string | null; company: string } | null>;
  /** Clear the setting, with its move row and activity log. */
  clearCalibUnit(): Promise<void>;
  /** The open review takes the new unit and grade: OneHR reads the person's own there. */
  moveReview(): Promise<void>;
  /** `_bg_move_apply`: KPI lines, BU KPI lines and picks follow; a line someone has acted on stays. */
  moveBusinessGroup(): Promise<string[]>;
  /** `_profile_unit_follow`. */
  followUnit(unitMoved: boolean): Promise<string[]>;
  /** `_profile_grade_follow`. */
  followGrade(): Promise<string[]>;
  /** BU calibration groups that name them but do not hold the new unit. */
  pickDrops(): Promise<readonly { id: number; name: string }[]>;
  removePicks(): Promise<void>;
  /** End their place in a calibration group of the unit they left. Returns how many. */
  leaveGroups(): Promise<number>;
  /** `_rated_360_sync`: archive or restore their ratings as the person rated. */
  syncRated360(): Promise<{ archived: number; restored: number; keptByCap: number }>;
  /** `_scope_moves_stamp`: when they came into their new scopes. */
  stampScopeMove(): Promise<void>;
  /** `_fb_retier_pending`: pending ratings only, never a submitted one. Returns how many moved. */
  retierPending(tier: number): Promise<number>;
  /** `_kpe_records_follow`: refresh the rating record; an organisation frozen at release stays. */
  refreshRatingRecord(event: 'bg_move' | 'profile_change'): Promise<void>;
}

export class ProfileChangeRefused extends Error {
  constructor(readonly refusals: readonly ProfileItem[]) {
    super(refusals.map((r) => r.words).join(' '));
    this.name = 'ProfileChangeRefused';
  }
}

export interface ProfileChangeInput {
  employmentId: string;
  old: ProfileFacts;
  new: ProfileFacts;
  /** Whether a refusal stops Personnel's write (Performance is on for the company); otherwise nothing is followed. */
  stops: () => Promise<boolean>;
}

/** Returns OneHR's plain sentences of what it did; empty when nothing changed or the change was already followed. */
export async function followProfileChangeTx(tx: Tx, ctx: SessionContext, store: ProfileFollowStore, p: ProfileChangeInput): Promise<string[]> {
  const state = await store.state();
  const cycle = await store.cycle();
  const drops = await store.pickDrops();
  const plan = profileChangePlan(p.old, p.new, state, cycle, drops.map((d) => d.name));
  const { flags } = plan;
  if (!flags.changed.length) return [];
  if (plan.refusals.length) {
    if (await p.stops()) throw new ProfileChangeRefused(plan.refusals);
    return [];
  }
  if (!(await store.claim())) return [];
  const { groupMoved, unitMoved, departmentChanged, gradeChanged } = flags;
  const words: string[] = [];

  if (groupMoved || unitMoved) {
    const set = await store.calibUnitSetting();
    if (set?.company && (set.businessGroup ?? '') === (p.new.businessGroup ?? '') && set.company === (p.new.company ?? '')) {
      await store.clearCalibUnit();
      words.push('Calibration BU cleared: same as unit on file now');
    }
  }
  await store.moveReview();
  if (groupMoved) words.push(...await store.moveBusinessGroup());
  else if (cycle && (unitMoved || departmentChanged)) words.push(...await store.followUnit(unitMoved));
  else if (cycle && gradeChanged) words.push(...await store.followGrade());

  if (unitMoved && drops.length) {
    await store.removePicks();
    const one = drops.length === 1;
    words.push(`taken out of ${drops.length} BU calibration group${one ? '' : 's'} (${drops.map((d) => d.name).join(', ')}) that ${one ? "doesn't" : "don't"} hold their new unit`);
  }
  if (groupMoved || unitMoved) {
    const n = await store.leaveGroups();
    if (n) words.push(`taken out of ${n} calibration group${n === 1 ? '' : 's'} of the unit they left`);
  }
  if (cycle && cycle.tookPart !== cycle.takesPart) {
    const r = await store.syncRated360();
    words.push(cycle.takesPart
      ? `takes part in ${cycle.name} again: ${r.restored} 360 rating${r.restored === 1 ? '' : 's'} as the person rated back${r.keptByCap ? ` (${r.keptByCap} kept back by a rater's cap)` : ''}`
      : `no longer takes part in ${cycle.name}: ${r.archived} of their 360 rating${r.archived === 1 ? '' : 's'} as the person rated archived (they come back if they take part again)`);
  }
  await store.stampScopeMove();
  if (cycle && gradeChanged && cycle.oldTier !== cycle.newTier) {
    const n = await store.retierPending(cycle.newTier);
    if (n) words.unshift(`${n} pending 360 rating${n === 1 ? '' : 's'} moved onto tier ${cycle.newTier}'s statements`);
  }
  if (cycle) await store.refreshRatingRecord(groupMoved || unitMoved ? 'bg_move' : 'profile_change');

  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.employmentId, eventType: 'onehr.person-profile-changed',
    actor: actorOf(ctx), payload: { from: p.old, to: p.new, done: words },
  });
  return words;
}
