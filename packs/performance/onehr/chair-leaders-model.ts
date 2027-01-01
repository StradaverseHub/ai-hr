// The Executive Chairman's Talent Box of his own leaders: who is in it, the band shown, and why a move or the lock is refused.
// From OneHR's `_chairlead_state_raw`, `_chairlead_apply` and `_chairlead_lock`. Pure.
import { CHAIR_KIND_LABEL, CHAIR_PILL_LABEL } from './chair-model';
import { releaseDay } from './chair-review-model';
import { performanceChain, pmEffectiveBand, type Band } from './core-bands';
import { potBandPlaces, potEffectiveBand, type LivePerson } from './core-live-result';
import { wordCount } from './midyear-competency-model';
import { displayBg, displayCompany, displayMapOf } from './yearend-calibration-unit-model';
import { TABLE_BANDS } from './yearend-calib-table-model';
import { BOX_CHANGED } from './yearend-talent-box-lock';
import type { BoxPerson, TalentBox } from './yearend-talent-box-service';
import { boxStamp } from './yearend-talent-box-stamp';
import { NOTHING_MSG, talentCategory } from './yearend-talent-move-model';

export type LeaderKind = 'bg' | 'gc' | 'bu' | 'senior';
export interface LeadersRead {
  me: number; cycle: number; year: number; locked: boolean;
  people: { id: number; name: string; business_group: string | null; company: string | null; kind: LeaderKind; group: string; released: boolean;
    calls: Partial<Record<'pm' | 'pot', { band: string; reason: string }>>; locks: Partial<Record<'pm' | 'pot', string>> }[];
}
/** Each band as it came in, before him; null is not placed. */
export type StartBands = { pm: Band | null; pot: Band | null };
export interface ChairLeader { id: number; name: string; group: string; released: boolean; start: StartBands; shown: { pm: string | null; pot: string | null } }
export interface ChairLeaders { box: TalentBox; people: ChairLeader[]; groups: { key: string; label: string; n: number }[]; group: string; locked: boolean; stamp: string }

export const LEADERS_WORDS = {
  onlyHeMoves: 'Only the Executive Chairman places his leaders.',
  onlyHeLocks: 'Only the Executive Chairman locks his Talent Box.',
  himself: "You can't place yourself: your own band isn't in your Talent Box.",
  notInBox: "That person isn't in your Talent Box (a BU CEO comes once their BG CEO has locked their unit).",
  locked: 'Your Talent Box is locked: your decision is final.',
  released: 'Their results are released to leaders, so your Talent Box is read only for them now.',
  pm: 'Choose a performance band.',
  pot: 'Choose a potential band.',
  long: (n: number) => `Your remark is ${n} words: keep it to 300 or fewer.`,
  screened: "That remark can't be saved. Please reword it.",
  alreadyLocked: 'Your Talent Box is already locked.',
  empty: 'There is no one in your Talent Box yet.',
  unplaced: (n: number) => `${n} of your leaders ${n === 1 ? 'is' : 'are'} not placed yet: place them first.`,
  opens: (date: string) => `Your leaders' Talent Box opens on ${date}.`,
  notOpen: "Your leaders' Talent Box isn't open yet.",
} as const;

/** The band he starts from: his own tier left out, and a default band is no band. */
export function startBands(p: LivePerson | undefined, ownEntry: Band | null): StartBands {
  if (!p) return { pm: null, pot: null };
  const lm = p.pm.lmOverall;
  const [pm, from] = performanceChain({ ownMove: null, effective: pmEffectiveBand(p.pm, lm, ['chair']), lm, ownEntry });
  return {
    pm: from === 'default' ? null : pm,
    pot: potBandPlaces(potEffectiveBand(p.pot, p.potInput, ['chair']), Boolean(p.potInput.raw360?.scoreValid)),
  };
}

const ROLE: Record<LeaderKind, string> = { bg: 'BG CEO', gc: CHAIR_KIND_LABEL.gc, bu: 'BU CEO', senior: CHAIR_KIND_LABEL.senior };

/** The box as he sees it. `closed` is why nothing can be changed yet; a lock or a release closes on its own. */
export function chairLeaders(r: LeadersRead, starts: ReadonlyMap<number, StartBands>, closed: string | null, wanted = ''): ChairLeaders {
  const maps = displayMapOf({ w: { users: [], calib_unit_joins: [] }, calibu: false, cache: new Map() });
  const label = (kind: LeaderKind, group: string) => (kind === 'gc' || kind === 'senior' ? CHAIR_PILL_LABEL[kind] : displayBg(maps, group) || group);
  const groups = new Map<string, { key: string; label: string; n: number }>();
  const all = r.people.map((p) => {
    const start = starts.get(p.id) ?? { pm: null, pot: null };
    const call = p.released ? {} : p.calls;
    const axis = (k: 'pm' | 'pot') => {
      const band = p.locks[k] ?? call[k]?.band ?? start[k];
      return { band, isDefault: band === null, cameIn: start[k], remark: call[k]?.reason ?? '', setByGroupPeople: false };
    };
    const pm = axis('pm'), pot = axis('pot');
    const g = groups.get(p.group) ?? { key: p.group, label: label(p.kind, p.group), n: 0 };
    g.n += 1;
    groups.set(p.group, g);
    const unit = p.kind === 'bu' ? displayCompany(maps, p.business_group, p.company) : displayBg(maps, p.business_group);
    const person: BoxPerson = {
      id: p.id, name: p.name, company: [ROLE[p.kind], unit].filter(Boolean).join(' · '), pm, pot,
      placed: pm.band !== null && pot.band !== null,
      reason: r.locked ? LEADERS_WORDS.locked : p.released ? LEADERS_WORDS.released : closed,
    };
    return { person, leader: { id: p.id, name: p.name, group: p.group, released: p.released, start, shown: { pm: pm.band, pot: pot.band } } };
  });
  const group = groups.has(wanted) ? wanted : '';
  return {
    box: {
      people: all.filter((x) => !group || x.leader.group === group).map((x) => x.person), pat: null, locked: r.locked,
      closedReason: r.locked ? LEADERS_WORDS.locked : closed,
    },
    people: all.map((x) => x.leader), group, locked: r.locked,
    groups: [...groups.values()].sort((a, b) => a.label.localeCompare(b.label)),
    stamp: boxStamp(all.map((x) => x.person)),
  };
}

/** Why this move is refused, in OneHR's order; null when it may be written. The file-pattern screen runs after this. */
export function moveRefusal(v: ChairLeaders, me: number, id: number, bands: { pm: string; pot: string }, remark: string): string | null {
  if (id === me) return LEADERS_WORDS.himself;
  const p = v.people.find((x) => x.id === id);
  if (!p) return LEADERS_WORDS.notInBox;
  if (v.locked) return LEADERS_WORDS.locked;
  if (p.released) return LEADERS_WORDS.released;
  for (const axis of ['pm', 'pot'] as const) if (!TABLE_BANDS[axis].some(([b]) => b === bands[axis])) return LEADERS_WORDS[axis];
  if (p.shown.pm === bands.pm && p.shown.pot === bands.pot) return NOTHING_MSG;
  const n = wordCount(remark);
  return n > 300 ? LEADERS_WORDS.long(n) : null;
}

/** Why the lock is refused. `seen` is the whole box as the page showed it. */
export function lockRefusal(v: ChairLeaders, seen: string): string | null {
  if (v.locked) return LEADERS_WORDS.alreadyLocked;
  if (!v.people.length) return LEADERS_WORDS.empty;
  const open = v.people.filter((p) => !p.released && !(p.shown.pm && p.shown.pot)).length;
  if (open) return LEADERS_WORDS.unplaced(open);
  return seen === v.stamp ? null : BOX_CHANGED;
}

/** What the lock sends: the bands as they came in, the final ones, and the talent status of the two. */
export const lockRows = (v: ChairLeaders) => v.people.map((p) => ({
  id: p.id, pm: p.start.pm, pot: p.start.pot, final_pm: p.shown.pm, final_pot: p.shown.pot, category: talentCategory(p.shown.pm, p.shown.pot),
}));

export interface ChairStepsRead { cycle: string | null; n: number; done: number; released_at: string | null }
/** One step: `say` names its words, `done` and `n` its count, `date` its day. Later steps, and done ones but a locked box, have no link. */
export interface ChairStep { key: 'ratings' | 'leaders' | 'results'; state: 'done' | 'turn' | 'later';
  say: 'doneOf' | 'ratedOf' | 'noRatings' | 'locked' | 'opensOn' | 'notOpen' | 'noLeaders' | 'placed' | 'released' | 'notYet';
  done: number; n: number; date: string | null; link: boolean }
/** `unavailable`: his leaders' box could not be read, so its step is left out. */
export interface ChairYearEnd { title: string | null; steps: ChairStep[]; unavailable?: boolean }

/** `_chair_leaders_step`. */
export function leadersStep(box: { locked: boolean; closed: boolean; opensOn: string | null; people: readonly Pick<ChairLeader, 'shown'>[] }): ChairStep {
  const n = box.people.length, done = box.people.filter((p) => p.shown.pm && p.shown.pot).length;
  const step = (state: ChairStep['state'], say: ChairStep['say'], link: boolean): ChairStep => ({ key: 'leaders', state, say, done, n, date: say === 'opensOn' ? box.opensOn : null, link });
  if (box.locked) return step('done', 'locked', !box.closed);
  if (box.closed) return step('later', box.opensOn ? 'opensOn' : 'notOpen', false);
  return n ? step('turn', 'placed', true) : step('later', 'noLeaders', false);
}

/** `_chair_dash`, the Year-End card: no cycle has no steps, only the line that it opens at Year-End. */
export function chairYearEnd(r: ChairStepsRead, box: Parameters<typeof leadersStep>[0] | null): ChairYearEnd {
  if (!r.cycle) return { title: null, steps: [] };
  const rated = r.n > 0 && r.done >= r.n, released = releaseDay(r.released_at);
  return { title: r.cycle, steps: [
    { key: 'ratings', state: rated ? 'done' : r.n ? 'turn' : 'later', say: rated ? 'doneOf' : r.n ? 'ratedOf' : 'noRatings', done: r.done, n: r.n, date: null, link: r.n > 0 && !rated },
    ...(box ? [leadersStep(box)] : []),
    { key: 'results', state: released ? 'done' : 'later', say: released ? 'released' : 'notYet', done: 0, n: 0, date: released, link: false },
  ] };
}
