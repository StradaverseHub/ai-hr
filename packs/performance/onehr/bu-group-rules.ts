/** Refusals for a calibration group inside one business unit (14103). Pure, so the page and the writer say the same. */
export type BuGroupPick = { name: string; calibratorId: string; employmentIds: readonly string[] };
export type BuGroupPerson = { id: string; personId: string; name: string; companyId: string; left: boolean };
export type BuGroupFacts = {
  unitName: string;
  /** Employment id to person: everyone picked, plus the calibrator. */
  people: ReadonlyMap<string, BuGroupPerson>;
  companyId: string;
  /** Names of the unit's other live groups. */
  otherNames: readonly string[];
  /** Employment id to the name of the other live group that holds them. */
  heldBy: ReadonlyMap<string, string>;
  /** Person ids of the unit's BU CEO today. */
  ceoPersonIds: ReadonlySet<string>;
  /** People are joining, and the unit's groups would then hold everyone but its BU CEO. */
  takesEveryone: boolean;
};
export const BU_GROUP_GONE = "That calibration group isn't there any more.";
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function buGroupRefusal(p: BuGroupPick, f: BuGroupFacts): string | null {
  if (!p.name) return 'Name the group, e.g. Finance.';
  if (p.name.length > 60) return "Keep the group's name under 60 characters.";
  const taken = f.otherNames.find((n) => sameName(n, p.name));
  if (taken) return `${f.unitName} has a group called ${taken} already.`;
  if (!p.employmentIds.length) return 'Pick at least one person for the group.';
  const people = p.employmentIds.map((id) => f.people.get(id));
  if (people.some((x) => !x || x.companyId !== f.companyId)) return `Pick people from ${f.unitName}'s list: only its own people can join its groups.`;
  for (const x of people) {
    const held = f.heldBy.get(x!.id);
    if (held) return `${x!.name} is in ${held} already: a person sits in one group.`;
  }
  const calibrator = f.people.get(p.calibratorId);
  if (!calibrator || calibrator.left) return 'Pick the calibrator from the list.';
  if (people.some((x) => x!.personId === calibrator.personId)) return `${calibrator.name} can't calibrate themselves: take them off their own people by name.`;
  if (f.ceoPersonIds.has(calibrator.personId)) return `${calibrator.name} is the BU CEO of that unit already: leave those people with them.`;
  const ceo = people.find((x) => f.ceoPersonIds.has(x!.personId));
  if (ceo) return `${ceo.name} is the BU CEO of that unit: they can't sit in one of its groups.`;
  if (f.takesEveryone) return `Leave someone of ${f.unitName} with its BU CEO. To hand a whole unit over, change its BU CEO instead.`;
  return null;
}

/** One running cycle, seen by the people who would join or leave a group. */
export type BuGroupCycle = {
  joined: boolean;
  /** The BG tier has locked people of this unit. */
  boxLocked: boolean;
  ceoLocked: boolean;
  calibratorLocked: boolean;
  /** Employment id to who has already moved them. */
  movedBy: ReadonlyMap<string, 'ceo' | 'calibrator'>;
};
/** Null when these people may change side. A new name or calibrator changes nobody, so it is never asked. */
export function buGroupChangeRefusal(changing: readonly { id: string; name: string }[], unitName: string, cycles: readonly BuGroupCycle[]): string | null {
  if (!changing.length) return null;
  const who = (side: 'ceo' | 'calibrator') => (side === 'ceo' ? `${unitName}'s BU CEO` : "The group's calibrator");
  for (const c of cycles) {
    if (c.joined) return `${unitName} is calibrated together with other units this cycle: separate them first.`;
    if (c.boxLocked) return `${unitName} is locked on the Talent Box, so its people stay where they are this cycle.`;
    for (const side of ['ceo', 'calibrator'] as const) {
      if (side === 'ceo' ? c.ceoLocked : c.calibratorLocked) return `${who(side)} locked this calibration, so its people stay where they are this cycle.`;
    }
    for (const p of changing) {
      const by = c.movedBy.get(p.id);
      if (by) return `${who(by)} has already moved ${p.name} this cycle, so they stay where they are.`;
    }
  }
  return null;
}
