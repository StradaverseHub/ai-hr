/**
 * Calibration groups: which units a group holds and how its two calls combine. Pure rules, refusals in OneHR's
 * words and order. A unit is a company under a business group node, so its id carries both. A unit is in a group
 * while the group holds live members who joined with it (source 'department').
 */
import { calibGroupModeFor, type GroupMode } from './yearend-calibration-group-model';

export const GROUP_STALE_MSG = 'Someone else changed this group since you opened it. Nothing was saved: look again, then make your change.';
export const groupFrozenMsg = (why: string) => `Not changed: ${why}, and changing who is in the group would change bands already called.`;

/** Why a group or a unit's people can no longer move, from the calibration work of the cycles still running. */
export type CalibrationWork = { cycle: string; locked: boolean; moved: boolean };
export function groupFrozen(work: readonly CalibrationWork[]): string | null {
  const locked = work.find((w) => w.locked);
  if (locked) return `its calibration is locked for ${locked.cycle}`;
  const moved = work.find((w) => w.moved);
  return moved ? `calls are already made for ${moved.cycle}` : null;
}
export function unitBlocked(work: readonly CalibrationWork[]): string | null {
  if (work.some((w) => w.locked)) return 'locked: it can\'t be joined now';
  return work.some((w) => w.moved) ? 'its BU CEO has started calibrating' : null;
}

export type Unit = { id: string; name: string; /** The group holding it now. */ groupId: string | null; groupName: string | null; blocked: string | null };

export function joinRefusal(groupId: string, picked: readonly string[], units: ReadonlyMap<string, Unit>, frozen: string | null): string | null {
  if (frozen) return groupFrozenMsg(frozen);
  if (!picked.length) return 'Tick one or more units.';
  if (picked.some((id) => !units.has(id))) return 'Choose units of one business group from the org master.';
  for (const id of picked) {
    const u = units.get(id)!;
    if (u.groupId && u.groupId !== groupId) return `${u.name} is already calibrated together with other units. Separate it first.`;
    if (u.blocked) return `${u.name} can't be joined: ${u.blocked}.`;
  }
  return null;
}

export function takeOutRefusal(groupId: string, unit: Unit | undefined, frozen: string | null): string | null {
  if (frozen) return groupFrozenMsg(frozen);
  return unit?.groupId === groupId ? null : 'Those units aren\'t calibrated together.';
}

/** Who joins with a unit: never the group's calibrator, never anyone a live group already holds. */
export function joiners(people: readonly string[], chief: string | null, held: ReadonlySet<string>): string[] {
  return people.filter((id) => id !== chief && !held.has(id));
}

/** The stored rule from the Group Chief's share of 100: all of it replaces the BG CEO's call, else both count. */
export function groupRules(share: number): { mode: GroupMode['mode']; bgWeight: number } {
  if (!Number.isInteger(share) || share < 1 || share > 100) throw Error('The Group Chief\'s share is between 1 and 100 (the BG CEO has the rest).');
  return share === 100 ? { mode: 'replace', bgWeight: 50 } : { mode: 'blend', bgWeight: 100 - share };
}

/** A person with no BG CEO follows their own mode under a split (100 : 0) when the group says so. */
export function personMode(mode: GroupMode, noBgceoRule: boolean, noBgceo: boolean): GroupMode {
  return calibGroupModeFor(1, mode, noBgceoRule, noBgceo);
}

export type JoinUnit = { id: string; name: string; businessGroupId: string; hasCeo: boolean; blocked: string | null };
export const UNIT_HAS_GROUPS = 'it has calibration groups. Remove them on Leaders first';
export type JoinPick = { companyIds: readonly string[]; leadId: string; curveId: string };

/** Units calibrated together: two or more of one business group, with one BU CEO and one PAT curve among them. */
export function unitJoinRefusal(pick: JoinPick, units: ReadonlyMap<string, JoinUnit>, joined: ReadonlySet<string>): string | null {
  const picked = pick.companyIds.map((id) => units.get(id));
  if (pick.companyIds.length < 2) return 'Tick two or more units to calibrate together.';
  if (picked.some((u) => !u) || new Set(picked.map((u) => u!.businessGroupId)).size !== 1) return 'Choose units of one business group from the org master.';
  if (!pick.companyIds.includes(pick.leadId)) return 'Choose whose BU CEO calibrates them: one of the units you ticked.';
  if (!pick.companyIds.includes(pick.curveId)) return 'Choose whose PAT curve they follow: one of the units you ticked.';
  // A unit's groups come first: that reason holds whichever unit leads and whatever order they were ticked in.
  const split = picked.find((u) => u!.blocked === UNIT_HAS_GROUPS);
  if (split) return `${split.name} can't be joined: ${split.blocked}.`;
  const lead = units.get(pick.leadId)!;
  if (!lead.hasCeo) return `${lead.name} has no BU CEO to calibrate them. Pick a unit with one, or give it one on Leaders.`;
  for (const u of picked) {
    if (joined.has(u!.id)) return `${u!.name} is already calibrated together with other units. Separate it first.`;
    if (u!.blocked) return `${u!.name} can't be joined: ${u!.blocked}.`;
  }
  return null;
}
